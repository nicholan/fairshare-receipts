import * as v from "valibot";

import { idSchema } from "./common";

/**
 * Version of the provider-neutral OCR observation contract. Bump it when the
 * persisted observation shape changes in a way that affects consumers.
 */
export const OCR_OBSERVATION_VERSION = 1;

/**
 * Bounding boxes use integer coordinates on a 0..1,000,000 square. Integers
 * avoid floating-point differences between providers and keep persisting and
 * comparing observations deterministic.
 */
export const OCR_COORDINATE_SCALE = 1_000_000;

export const MAX_OCR_PAGES = 10;
export const MAX_OCR_BLOCKS_PER_PAGE = 250;
export const MAX_OCR_PARAGRAPHS_PER_BLOCK = 200;
export const MAX_OCR_WORDS_PER_PARAGRAPH = 400;
export const MAX_OCR_TOTAL_WORDS = 5_000;
export const MAX_OCR_WORD_TEXT_LENGTH = 200;
export const MAX_OCR_TEXT_LENGTH = 200_000;
export const MAX_OCR_PAGE_DIMENSION = 100_000;

const providerNameSchema = v.pipe(
	v.string(),
	v.trim(),
	v.minLength(1, "OCR provider is required"),
	v.maxLength(64, "OCR provider is too long"),
);

const providerVersionSchema = v.pipe(
	v.string(),
	v.trim(),
	v.minLength(1, "OCR provider version is required"),
	v.maxLength(64, "OCR provider version is too long"),
);

const providerModelSchema = v.pipe(
	v.string(),
	v.trim(),
	v.minLength(1, "OCR model is required"),
	v.maxLength(80, "OCR model is too long"),
);

const ocrLanguageSchema = v.pipe(
	v.string(),
	v.minLength(1, "Language code cannot be empty"),
	v.maxLength(35, "Language code is too long"),
);

export const ocrConfidenceSchema = v.pipe(
	v.number(),
	v.minValue(0, "Confidence must be between 0 and 1"),
	v.maxValue(1, "Confidence must be between 0 and 1"),
);

export const ocrBreakHintSchema = v.picklist([
	"space",
	"line_break",
	"hyphen",
	"other",
]);

const normalizedCoordinateSchema = v.pipe(
	v.number(),
	v.integer("Image coordinates must be integers"),
	v.minValue(0, "Image coordinates cannot be negative"),
	v.maxValue(
		OCR_COORDINATE_SCALE,
		"Image coordinates must stay within the normalized page",
	),
);

const normalizedSizeSchema = v.pipe(
	v.number(),
	v.integer("Image dimensions must be integers"),
	v.minValue(0, "Image dimensions cannot be negative"),
	v.maxValue(
		OCR_COORDINATE_SCALE,
		"Image dimensions must stay within the normalized page",
	),
);

/**
 * A box in the normalized page coordinate system. Provider output is
 * normalized before it reaches this contract; callers never see pixel
 * coordinates. Boxes with zero width or height are valid because a provider can
 * report a degenerate word or paragraph without making the whole scan invalid.
 */
export const ocrBoundingBoxSchema = v.pipe(
	v.strictObject({
		x: normalizedCoordinateSchema,
		y: normalizedCoordinateSchema,
		width: normalizedSizeSchema,
		height: normalizedSizeSchema,
	}),
	v.check(
		(box) =>
			box.x + box.width <= OCR_COORDINATE_SCALE &&
			box.y + box.height <= OCR_COORDINATE_SCALE,
		"Bounding box exceeds the normalized page",
	),
);

const ocrWordTextSchema = v.pipe(
	v.string(),
	v.minLength(1, "OCR word text cannot be empty"),
	v.maxLength(MAX_OCR_WORD_TEXT_LENGTH, "OCR word text is too long"),
);

export const ocrWordSchema = v.strictObject({
	text: ocrWordTextSchema,
	boundingBox: v.optional(ocrBoundingBoxSchema),
	confidence: v.optional(ocrConfidenceSchema),
	language: v.optional(ocrLanguageSchema),
	/** Provider-reported break after this word, normalized to a small vocabulary. */
	breakAfter: v.optional(ocrBreakHintSchema),
});

export const ocrParagraphSchema = v.strictObject({
	boundingBox: v.optional(ocrBoundingBoxSchema),
	confidence: v.optional(ocrConfidenceSchema),
	language: v.optional(ocrLanguageSchema),
	words: v.pipe(
		v.array(ocrWordSchema),
		v.maxLength(MAX_OCR_WORDS_PER_PARAGRAPH, "Too many words in paragraph"),
	),
});

export const ocrBlockSchema = v.strictObject({
	blockType: v.optional(
		v.pipe(v.string(), v.maxLength(64, "OCR block type is too long")),
	),
	boundingBox: v.optional(ocrBoundingBoxSchema),
	confidence: v.optional(ocrConfidenceSchema),
	language: v.optional(ocrLanguageSchema),
	paragraphs: v.pipe(
		v.array(ocrParagraphSchema),
		v.maxLength(MAX_OCR_PARAGRAPHS_PER_BLOCK, "Too many paragraphs in block"),
	),
});

const pageDimensionSchema = v.pipe(
	v.number(),
	v.integer("Page dimensions must be integers"),
	v.minValue(1, "Page dimensions must be positive"),
	v.maxValue(MAX_OCR_PAGE_DIMENSION, "Page dimensions are too large"),
);

export const ocrPageSchema = v.strictObject({
	width: pageDimensionSchema,
	height: pageDimensionSchema,
	blocks: v.pipe(
		v.array(ocrBlockSchema),
		v.maxLength(MAX_OCR_BLOCKS_PER_PAGE, "Too many blocks on page"),
	),
});

interface OcrWordContainer {
	readonly blocks: readonly {
		readonly paragraphs: readonly {
			readonly words: readonly unknown[];
		}[];
	}[];
}

function countWords(pages: readonly OcrWordContainer[]): number {
	let count = 0;
	for (const page of pages) {
		for (const block of page.blocks) {
			for (const paragraph of block.paragraphs) {
				count += paragraph.words.length;
			}
		}
	}
	return count;
}

/**
 * Provider-neutral raw OCR observations. Vendor response types stay in the
 * integration layer; this is the only shape that crosses it. The complete
 * receipt candidate stays separate in `receiptExtractionSchema` because it is
 * a different stage of the pipeline and has different completeness rules.
 */
export const ocrObservationSetSchema = v.pipe(
	v.strictObject({
		version: v.literal(OCR_OBSERVATION_VERSION),
		/** Stable provider identifier, for example `google_vision`. */
		provider: providerNameSchema,
		providerVersion: providerVersionSchema,
		model: providerModelSchema,
		/** Full recognized text, retained as a convenience for review. */
		text: v.pipe(
			v.string(),
			v.maxLength(MAX_OCR_TEXT_LENGTH, "OCR text is too long"),
		),
		pages: v.pipe(v.array(ocrPageSchema), v.maxLength(MAX_OCR_PAGES)),
	}),
	v.check(
		(value) => countWords(value.pages) <= MAX_OCR_TOTAL_WORDS,
		"OCR observations contain too many words",
	),
);

export type OcrObservationSet = v.InferOutput<typeof ocrObservationSetSchema>;
export type OcrPage = v.InferOutput<typeof ocrPageSchema>;
export type OcrBlock = v.InferOutput<typeof ocrBlockSchema>;
export type OcrParagraph = v.InferOutput<typeof ocrParagraphSchema>;
export type OcrWord = v.InferOutput<typeof ocrWordSchema>;
export type OcrBoundingBox = v.InferOutput<typeof ocrBoundingBoxSchema>;

/** Image types accepted by the scan upload boundary. */
export const receiptScanImageContentTypeSchema = v.picklist([
	"image/jpeg",
	"image/png",
	"image/webp",
]);

export type ReceiptScanImageContentType = v.InferOutput<
	typeof receiptScanImageContentTypeSchema
>;

export const receiptScanStatusSchema = v.picklist([
	"uploaded",
	"processing",
	"succeeded",
	"failed",
]);

export type ReceiptScanStatus = v.InferOutput<typeof receiptScanStatusSchema>;

/**
 * Client-safe failure categories for a scan. Provider details and raw
 * messages never cross the API boundary.
 */
export const receiptScanErrorCodeSchema = v.picklist([
	"configuration",
	"invalid_image",
	"invalid_response",
	"no_text",
	"rate_limited",
	"storage_error",
	"timeout",
	"unavailable",
]);

export type ReceiptScanErrorCode = v.InferOutput<
	typeof receiptScanErrorCodeSchema
>;

export const receiptScanUploadResponseSchema = v.strictObject({
	scanId: idSchema,
});

export type ReceiptScanUploadResponse = v.InferOutput<
	typeof receiptScanUploadResponseSchema
>;

export const receiptScanProcessInputSchema = v.strictObject({
	scanId: idSchema,
});

export type ReceiptScanProcessInput = v.InferOutput<
	typeof receiptScanProcessInputSchema
>;

export const receiptScanSucceededSchema = v.strictObject({
	scanId: idSchema,
	status: v.literal("succeeded"),
	observations: ocrObservationSetSchema,
	errorCode: v.null(),
});

export const receiptScanFailedSchema = v.strictObject({
	scanId: idSchema,
	status: v.literal("failed"),
	observations: v.null(),
	errorCode: receiptScanErrorCodeSchema,
});

export const receiptScanProcessResultSchema = v.variant("status", [
	receiptScanSucceededSchema,
	receiptScanFailedSchema,
]);

export type ReceiptScanProcessResult = v.InferOutput<
	typeof receiptScanProcessResultSchema
>;
