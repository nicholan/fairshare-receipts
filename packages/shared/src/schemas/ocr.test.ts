import { describe, expect, test } from "bun:test";
import * as v from "valibot";

import {
	MAX_OCR_PAGES,
	MAX_OCR_WORDS_PER_PARAGRAPH,
	OCR_COORDINATE_SCALE,
	type OcrObservationSet,
	ocrBoundingBoxSchema,
	ocrObservationSetSchema,
	receiptScanProcessResultSchema,
} from "./ocr";

const word = {
	text: "Coffee",
	boundingBox: { x: 0, y: 0, width: 500_000, height: 100_000 },
	confidence: 0.98,
	language: "en",
	breakAfter: "space" as const,
};

function observationSet(
	overrides: Partial<OcrObservationSet> = {},
): OcrObservationSet {
	return {
		version: 1,
		provider: "google_vision",
		providerVersion: "v1",
		model: "DOCUMENT_TEXT_DETECTION",
		text: "Coffee 3.50",
		pages: [
			{
				width: 1000,
				height: 1500,
				blocks: [
					{
						blockType: "TEXT",
						confidence: 0.9,
						paragraphs: [{ words: [word] }],
					},
				],
			},
		],
		...overrides,
	};
}

describe("OCR observation contract", () => {
	test("accepts a provider-neutral observation set", () => {
		const parsed = v.parse(ocrObservationSetSchema, observationSet());
		expect(parsed.pages[0]?.blocks[0]?.paragraphs[0]?.words[0]?.text).toBe(
			"Coffee",
		);
		expect(
			parsed.pages[0]?.blocks[0]?.paragraphs[0]?.words[0]?.boundingBox,
		).toEqual({
			x: 0,
			y: 0,
			width: 500_000,
			height: 100_000,
		});
	});

	test("rejects boxes outside the normalized page", () => {
		const result = v.safeParse(ocrBoundingBoxSchema, {
			x: 900_000,
			y: 900_000,
			width: 200_000,
			height: 200_000,
		});
		expect(result.success).toBe(false);
	});

	test("rejects invalid confidence and unknown fields", () => {
		expect(
			v.safeParse(ocrBoundingBoxSchema, {
				x: 0,
				y: 0,
				width: OCR_COORDINATE_SCALE,
				height: 1,
			}).success,
		).toBe(true);

		const badConfidence = v.safeParse(ocrObservationSetSchema, {
			...observationSet(),
			pages: [
				{
					width: 100,
					height: 100,
					blocks: [
						{
							paragraphs: [{ words: [{ ...word, confidence: 1.1 }] }],
						},
					],
				},
			],
		});
		expect(badConfidence.success).toBe(false);

		const unknownField = v.safeParse(ocrObservationSetSchema, {
			...observationSet(),
			rawProviderPayload: {},
		});
		expect(unknownField.success).toBe(false);
	});

	test("bounds untrusted arrays and text", () => {
		const tooManyPages = v.safeParse(ocrObservationSetSchema, {
			...observationSet(),
			pages: Array.from({ length: MAX_OCR_PAGES + 1 }, () => ({
				width: 100,
				height: 100,
				blocks: [],
			})),
		});
		expect(tooManyPages.success).toBe(false);

		const tooManyWords = v.safeParse(ocrObservationSetSchema, {
			...observationSet(),
			pages: [
				{
					width: 100,
					height: 100,
					blocks: [
						{
							paragraphs: [
								{
									words: Array.from(
										{ length: MAX_OCR_WORDS_PER_PARAGRAPH + 1 },
										() => ({ text: "x" }),
									),
								},
							],
						},
					],
				},
			],
		});
		expect(tooManyWords.success).toBe(false);
	});
});

describe("receipt scan process result", () => {
	test("parses a successful scan result", () => {
		const result = v.parse(receiptScanProcessResultSchema, {
			scanId: "scan_1",
			status: "succeeded",
			observations: observationSet(),
			errorCode: null,
		});
		expect(result.status).toBe("succeeded");
	});

	test("parses a failed scan result without observations", () => {
		const result = v.parse(receiptScanProcessResultSchema, {
			scanId: "scan_1",
			status: "failed",
			observations: null,
			errorCode: "no_text",
		});
		expect(result).toEqual({
			scanId: "scan_1",
			status: "failed",
			observations: null,
			errorCode: "no_text",
		});
	});

	test("rejects inconsistent success and failure payloads", () => {
		expect(
			v.safeParse(receiptScanProcessResultSchema, {
				scanId: "scan_1",
				status: "failed",
				observations: observationSet(),
				errorCode: null,
			}).success,
		).toBe(false);
		expect(
			v.safeParse(receiptScanProcessResultSchema, {
				scanId: "scan_1",
				status: "succeeded",
				observations: null,
				errorCode: null,
			}).success,
		).toBe(false);
	});
});
