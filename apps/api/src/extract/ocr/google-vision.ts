import {
	MAX_OCR_PAGE_DIMENSION,
	MAX_OCR_PAGES,
	MAX_OCR_TEXT_LENGTH,
	MAX_OCR_TOTAL_WORDS,
	MAX_OCR_WORD_TEXT_LENGTH,
	OCR_COORDINATE_SCALE,
	OCR_OBSERVATION_VERSION,
	type OcrBlock,
	type OcrBoundingBox,
	type OcrPage,
	type OcrParagraph,
	type OcrWord,
	ocrObservationSetSchema,
} from "@fairshare/shared";
import * as v from "valibot";

import {
	type OcrProvider,
	OcrProviderError,
	type OcrProviderImage,
	type OcrProviderOutput,
} from "./provider";

const GOOGLE_VISION_ENDPOINT =
	"https://vision.googleapis.com/v1/images:annotate";
const DEFAULT_TIMEOUT_MS = 15_000;
/** Bounds a single provider response before parsing it into memory. */
const MAX_RESPONSE_CHARS = 5_000_000;

/** Vision bounding polygons normally have four vertices; cap untrusted input. */
const MAX_GOOGLE_BOUNDING_VERTICES = 16;

const googleVertexSchema = v.object({
	x: v.optional(v.nullable(v.number())),
	y: v.optional(v.nullable(v.number())),
});

const googleBoundingPolySchema = v.object({
	vertices: v.optional(v.nullable(v.array(googleVertexSchema))),
});

const googleTextPropertySchema = v.object({
	detectedBreak: v.optional(
		v.nullable(
			v.object({
				type: v.optional(v.nullable(v.string())),
			}),
		),
	),
	detectedLanguages: v.optional(
		v.nullable(
			v.array(
				v.object({
					languageCode: v.optional(v.nullable(v.string())),
				}),
			),
		),
	),
});

const googleSymbolSchema = v.object({
	property: v.optional(v.nullable(googleTextPropertySchema)),
	text: v.optional(v.nullable(v.string())),
});

const googleWordSchema = v.object({
	boundingBox: v.optional(v.nullable(googleBoundingPolySchema)),
	property: v.optional(v.nullable(googleTextPropertySchema)),
	text: v.optional(v.nullable(v.string())),
	/** Live Vision responses often omit `text` and provide `symbols` instead. */
	symbols: v.optional(v.nullable(v.array(googleSymbolSchema))),
	confidence: v.optional(v.nullable(v.number())),
});

const googleParagraphSchema = v.object({
	boundingBox: v.optional(v.nullable(googleBoundingPolySchema)),
	property: v.optional(v.nullable(googleTextPropertySchema)),
	confidence: v.optional(v.nullable(v.number())),
	words: v.optional(v.nullable(v.array(googleWordSchema))),
});

const googleBlockSchema = v.object({
	boundingBox: v.optional(v.nullable(googleBoundingPolySchema)),
	property: v.optional(v.nullable(googleTextPropertySchema)),
	blockType: v.optional(v.nullable(v.string())),
	confidence: v.optional(v.nullable(v.number())),
	paragraphs: v.optional(v.nullable(v.array(googleParagraphSchema))),
});

const googlePageSchema = v.object({
	width: v.optional(v.nullable(v.number())),
	height: v.optional(v.nullable(v.number())),
	property: v.optional(v.nullable(googleTextPropertySchema)),
	blocks: v.optional(v.nullable(v.array(googleBlockSchema))),
});

const googleFullTextAnnotationSchema = v.object({
	text: v.optional(v.nullable(v.string())),
	pages: v.optional(v.nullable(v.array(googlePageSchema))),
});

const googleApiErrorSchema = v.object({
	code: v.optional(v.nullable(v.number())),
	message: v.optional(v.nullable(v.string())),
	status: v.optional(v.nullable(v.string())),
});

const googleResponseItemSchema = v.object({
	error: v.optional(v.nullable(googleApiErrorSchema)),
	fullTextAnnotation: v.optional(v.nullable(googleFullTextAnnotationSchema)),
});

const googleVisionResponseSchema = v.object({
	responses: v.pipe(
		v.array(googleResponseItemSchema),
		v.minLength(1, "Google Vision returned no response"),
	),
});

type GoogleApiError = v.InferOutput<typeof googleApiErrorSchema>;
type GoogleBoundingPoly = v.InferOutput<typeof googleBoundingPolySchema>;
type GoogleTextProperty = v.InferOutput<typeof googleTextPropertySchema>;
type GoogleWord = v.InferOutput<typeof googleWordSchema>;

export interface GoogleVisionOcrProviderOptions {
	readonly apiKey?: string;
	readonly fetchImpl?: typeof fetch;
	readonly timeoutMs?: number;
}

function invalidResponse(message: string): OcrProviderError {
	return new OcrProviderError("invalid_response", message);
}

function encodeBase64(bytes: Uint8Array): string {
	const chunkSize = 0x2000;
	let binary = "";
	for (let offset = 0; offset < bytes.length; offset += chunkSize) {
		const chunk = bytes.subarray(offset, offset + chunkSize);
		let part = "";
		for (let index = 0; index < chunk.length; index += 1) {
			part += String.fromCharCode(chunk[index] ?? 0);
		}
		binary += part;
	}
	return btoa(binary);
}

function sanitizeConfidence(
	value: number | null | undefined,
): number | undefined {
	return typeof value === "number" &&
		Number.isFinite(value) &&
		value >= 0 &&
		value <= 1
		? value
		: undefined;
}

function firstLanguage(
	property: GoogleTextProperty | null | undefined,
): string | undefined {
	const language = property?.detectedLanguages?.find(
		(item) =>
			typeof item.languageCode === "string" &&
			item.languageCode.length > 0 &&
			item.languageCode.length <= 35,
	);
	return language?.languageCode ?? undefined;
}

function breakAfter(
	property: GoogleTextProperty | null | undefined,
): OcrWord["breakAfter"] {
	const type = property?.detectedBreak?.type;
	switch (type) {
		case "SPACE":
		case "SURE_SPACE":
			return "space";
		case "LINE_BREAK":
		case "EOL_SURE_SPACE":
			return "line_break";
		case "HYPHEN":
			return "hyphen";
		case undefined:
		case null:
			return undefined;
		default:
			return "other";
	}
}

function clampCoordinate(value: number, maximum: number): number {
	return Math.max(0, Math.min(maximum, value));
}

function normalizeBox(
	poly: GoogleBoundingPoly | null | undefined,
	width: number,
	height: number,
): OcrBoundingBox | undefined {
	const vertices = poly?.vertices;
	if (
		vertices === undefined ||
		vertices === null ||
		vertices.length === 0 ||
		vertices.length > MAX_GOOGLE_BOUNDING_VERTICES
	) {
		return undefined;
	}

	const points: { readonly x: number; readonly y: number }[] = [];
	for (const vertex of vertices) {
		const x = vertex.x ?? 0;
		const y = vertex.y ?? 0;
		if (!Number.isFinite(x) || !Number.isFinite(y)) {
			return undefined;
		}
		points.push({ x, y });
	}
	if (points.length === 0) {
		return undefined;
	}

	const minX = clampCoordinate(
		Math.min(...points.map((point) => point.x)),
		width,
	);
	const maxX = clampCoordinate(
		Math.max(...points.map((point) => point.x)),
		width,
	);
	const minY = clampCoordinate(
		Math.min(...points.map((point) => point.y)),
		height,
	);
	const maxY = clampCoordinate(
		Math.max(...points.map((point) => point.y)),
		height,
	);
	if (maxX < minX || maxY < minY) {
		return undefined;
	}

	const x0 = Math.round((minX / width) * OCR_COORDINATE_SCALE);
	const x1 = Math.round((maxX / width) * OCR_COORDINATE_SCALE);
	const y0 = Math.round((minY / height) * OCR_COORDINATE_SCALE);
	const y1 = Math.round((maxY / height) * OCR_COORDINATE_SCALE);
	if (
		x0 < 0 ||
		y0 < 0 ||
		x1 > OCR_COORDINATE_SCALE ||
		y1 > OCR_COORDINATE_SCALE ||
		x1 < x0 ||
		y1 < y0
	) {
		return undefined;
	}

	return {
		x: x0,
		y: y0,
		width: x1 - x0,
		height: y1 - y0,
	};
}

function withOptional<T extends object, K extends string, V>(
	object: T,
	key: K,
	value: V | undefined,
): T & Partial<Record<K, V>> {
	return value === undefined ? object : { ...object, [key]: value };
}

function mapWord(
	word: GoogleWord,
	pageWidth: number,
	pageHeight: number,
): OcrWord | null {
	const symbols = word.symbols ?? [];
	const directText =
		typeof word.text === "string" && word.text.length > 0 ? word.text : null;
	const symbolText =
		directText === null
			? symbols
					.map((symbol) => (typeof symbol.text === "string" ? symbol.text : ""))
					.join("")
			: "";
	const text = directText ?? symbolText;
	if (text.length === 0) {
		return null;
	}
	if (text.length > MAX_OCR_WORD_TEXT_LENGTH) {
		throw invalidResponse("Google Vision word exceeds the text limit");
	}

	const box = normalizeBox(word.boundingBox, pageWidth, pageHeight);
	const confidence = sanitizeConfidence(word.confidence);
	const language = firstLanguage(word.property);
	const lastSymbol = symbols[symbols.length - 1];
	const hint = breakAfter(word.property) ?? breakAfter(lastSymbol?.property);

	let mapped: OcrWord = { text };
	mapped = withOptional(mapped, "boundingBox", box);
	mapped = withOptional(mapped, "confidence", confidence);
	mapped = withOptional(mapped, "language", language);
	mapped = withOptional(mapped, "breakAfter", hint);
	return mapped;
}

function mapParagraph(
	paragraph: v.InferOutput<typeof googleParagraphSchema>,
	pageWidth: number,
	pageHeight: number,
): OcrParagraph {
	const words: OcrWord[] = [];
	for (const word of paragraph.words ?? []) {
		const mapped = mapWord(word, pageWidth, pageHeight);
		if (mapped !== null) {
			words.push(mapped);
		}
	}

	let mapped: OcrParagraph = { words };
	mapped = withOptional(
		mapped,
		"boundingBox",
		normalizeBox(paragraph.boundingBox, pageWidth, pageHeight),
	);
	mapped = withOptional(
		mapped,
		"confidence",
		sanitizeConfidence(paragraph.confidence),
	);
	mapped = withOptional(mapped, "language", firstLanguage(paragraph.property));
	return mapped;
}

function mapBlock(
	block: v.InferOutput<typeof googleBlockSchema>,
	pageWidth: number,
	pageHeight: number,
): OcrBlock {
	const paragraphs = (block.paragraphs ?? []).map((paragraph) =>
		mapParagraph(paragraph, pageWidth, pageHeight),
	);
	const blockType =
		typeof block.blockType === "string" &&
		block.blockType.length > 0 &&
		block.blockType.length <= 64
			? block.blockType
			: undefined;

	let mapped: OcrBlock = { paragraphs };
	mapped = withOptional(mapped, "blockType", blockType);
	mapped = withOptional(
		mapped,
		"boundingBox",
		normalizeBox(block.boundingBox, pageWidth, pageHeight),
	);
	mapped = withOptional(
		mapped,
		"confidence",
		sanitizeConfidence(block.confidence),
	);
	mapped = withOptional(mapped, "language", firstLanguage(block.property));
	return mapped;
}

function mapPage(page: v.InferOutput<typeof googlePageSchema>): OcrPage {
	const width = page.width;
	const height = page.height;
	if (
		typeof width !== "number" ||
		typeof height !== "number" ||
		!Number.isInteger(width) ||
		!Number.isInteger(height) ||
		width <= 0 ||
		height <= 0 ||
		width > MAX_OCR_PAGE_DIMENSION ||
		height > MAX_OCR_PAGE_DIMENSION
	) {
		throw invalidResponse("Google Vision returned invalid page dimensions");
	}

	return {
		width,
		height,
		blocks: (page.blocks ?? []).map((block) => mapBlock(block, width, height)),
	};
}

function countRawWords(
	pages: readonly v.InferOutput<typeof googlePageSchema>[],
): number {
	let count = 0;
	for (const page of pages) {
		for (const block of page.blocks ?? []) {
			for (const paragraph of block.paragraphs ?? []) {
				count += paragraph.words?.length ?? 0;
			}
		}
	}
	return count;
}

function classifyGoogleApiError(error: GoogleApiError): OcrProviderError {
	const status = error.status?.toUpperCase();
	if (
		status === "INVALID_ARGUMENT" ||
		status === "FAILED_PRECONDITION" ||
		error.code === 3
	) {
		return new OcrProviderError(
			"invalid_image",
			"Google Vision could not read the image",
		);
	}
	if (status === "RESOURCE_EXHAUSTED" || error.code === 8) {
		return new OcrProviderError(
			"rate_limited",
			"Google Vision rate limit reached",
		);
	}
	if (
		status === "PERMISSION_DENIED" ||
		status === "UNAUTHENTICATED" ||
		status === "NOT_FOUND" ||
		error.code === 7 ||
		error.code === 16 ||
		error.code === 5
	) {
		return new OcrProviderError(
			"configuration",
			"Google Vision is not configured correctly",
		);
	}
	if (status === "DEADLINE_EXCEEDED" || error.code === 4) {
		return new OcrProviderError("timeout", "Google Vision timed out");
	}
	return new OcrProviderError("unavailable", "Google Vision is unavailable");
}

function classifyHttpStatus(status: number): OcrProviderError {
	if (status === 400 || status === 413) {
		return new OcrProviderError(
			"invalid_image",
			"Google Vision rejected the image",
		);
	}
	if (status === 401 || status === 403 || status === 404) {
		return new OcrProviderError(
			"configuration",
			"Google Vision is not configured correctly",
		);
	}
	if (status === 408) {
		return new OcrProviderError("timeout", "Google Vision timed out");
	}
	if (status === 429) {
		return new OcrProviderError(
			"rate_limited",
			"Google Vision rate limit reached",
		);
	}
	return new OcrProviderError("unavailable", "Google Vision is unavailable");
}

function parseGoogleVisionResponse(responseText: string): OcrProviderOutput {
	let decoded: unknown;
	try {
		decoded = JSON.parse(responseText);
	} catch {
		throw invalidResponse("Google Vision returned invalid JSON");
	}

	const parsed = v.safeParse(googleVisionResponseSchema, decoded);
	if (!parsed.success) {
		throw invalidResponse("Google Vision returned an unexpected response");
	}
	const response = parsed.output.responses[0];
	if (response === undefined) {
		throw invalidResponse("Google Vision returned no response");
	}
	if (response.error !== undefined && response.error !== null) {
		throw classifyGoogleApiError(response.error);
	}

	const annotation = response.fullTextAnnotation;
	if (annotation === undefined || annotation === null) {
		throw invalidResponse("Google Vision returned no full text annotation");
	}
	const text = annotation.text ?? "";
	if (text.trim().length === 0) {
		throw new OcrProviderError("no_text", "No text was recognized");
	}
	if (text.length > MAX_OCR_TEXT_LENGTH) {
		throw invalidResponse("Google Vision text exceeds the limit");
	}

	const rawPages = annotation.pages ?? [];
	if (rawPages.length > MAX_OCR_PAGES) {
		throw invalidResponse("Google Vision returned too many pages");
	}
	if (countRawWords(rawPages) > MAX_OCR_TOTAL_WORDS) {
		throw invalidResponse("Google Vision returned too many words");
	}

	const candidate = {
		version: OCR_OBSERVATION_VERSION,
		provider: "google_vision",
		providerVersion: "v1",
		model: "DOCUMENT_TEXT_DETECTION",
		text,
		pages: rawPages.map(mapPage),
	};
	const observations = v.safeParse(ocrObservationSetSchema, candidate);
	if (!observations.success) {
		throw invalidResponse("Google Vision observations failed validation");
	}

	return { observations: observations.output, rawResponse: responseText };
}

/**
 * Google Cloud Vision adapter for the server-side OCR layer. It requests only
 * DOCUMENT_TEXT_DETECTION (one billable feature) and no language hints; mixed
 * Finnish/Swedish/English receipts are left to Vision's language detection
 * until a corpus shows a need for hints.
 */
export class GoogleVisionOcrProvider implements OcrProvider {
	private readonly apiKey: string | undefined;
	private readonly fetchImpl: typeof fetch;
	private readonly timeoutMs: number;

	constructor(options: GoogleVisionOcrProviderOptions) {
		this.apiKey = options.apiKey?.trim() || undefined;
		this.fetchImpl = options.fetchImpl ?? fetch;
		this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	}

	async recognize(image: OcrProviderImage): Promise<OcrProviderOutput> {
		if (this.apiKey === undefined) {
			throw new OcrProviderError(
				"configuration",
				"Google Vision API key is not configured",
			);
		}

		const url = new URL(GOOGLE_VISION_ENDPOINT);
		url.searchParams.set("key", this.apiKey);
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

		try {
			const response = await this.fetchImpl(url.toString(), {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					requests: [
						{
							image: { content: encodeBase64(image.bytes) },
							features: [{ type: "DOCUMENT_TEXT_DETECTION" }],
						},
					],
				}),
				signal: controller.signal,
			});

			if (!response.ok) {
				throw classifyHttpStatus(response.status);
			}

			const responseText = await response.text();
			if (responseText.length > MAX_RESPONSE_CHARS) {
				throw invalidResponse("Google Vision response is too large");
			}
			return parseGoogleVisionResponse(responseText);
		} catch (error) {
			if (error instanceof OcrProviderError) {
				throw error;
			}
			if (controller.signal.aborted) {
				throw new OcrProviderError("timeout", "Google Vision timed out");
			}
			throw new OcrProviderError("unavailable", "Google Vision request failed");
		} finally {
			clearTimeout(timeout);
		}
	}
}

export function createGoogleVisionOcrProvider(
	apiKey: string | undefined,
	fetchImpl?: typeof fetch,
): OcrProvider {
	return new GoogleVisionOcrProvider({ apiKey, fetchImpl });
}
