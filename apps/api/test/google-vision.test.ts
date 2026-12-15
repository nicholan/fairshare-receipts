import { ocrObservationSetSchema } from "@fairshare/shared";
import * as v from "valibot";
import { describe, expect, test } from "vitest";

import {
	createGoogleVisionOcrProvider,
	GoogleVisionOcrProvider,
} from "../src/extract/ocr/google-vision";
import { OcrProviderError } from "../src/extract/ocr/provider";

function fakeFetch(
	handler: (
		input: Parameters<typeof fetch>[0],
		init?: Parameters<typeof fetch>[1],
	) => Response | Promise<Response>,
): typeof fetch {
	return (async (input, init) => handler(input, init)) as typeof fetch;
}

function visionSuccessResponse(): Record<string, unknown> {
	return {
		responses: [
			{
				fullTextAnnotation: {
					text: "Coffee 3.50\nTOTAL 3.50",
					pages: [
						{
							width: 1000,
							height: 2000,
							blocks: [
								{
									blockType: "TEXT",
									confidence: 0.95,
									boundingBox: {
										vertices: [
											{ x: 100, y: 200 },
											{ x: 900, y: 200 },
											{ x: 900, y: 1000 },
											{ x: 100, y: 1000 },
										],
									},
									paragraphs: [
										{
											confidence: 0.97,
											words: [
												{
													text: "Coffee",
													confidence: 0.98,
													boundingBox: {
														vertices: [
															{ x: 100, y: 200 },
															{ x: 300, y: 200 },
															{ x: 300, y: 400 },
															{ x: 100, y: 400 },
														],
													},
													property: {
														detectedBreak: { type: "SPACE" },
														detectedLanguages: [{ languageCode: "en" }],
													},
												},
												{
													// Real Vision responses may omit word.text and
													// attach the break to the final symbol.
													confidence: 0.99,
													symbols: [
														{ text: "3" },
														{ text: "." },
														{ text: "5" },
														{
															text: "0",
															property: {
																detectedBreak: { type: "LINE_BREAK" },
															},
														},
													],
												},
											],
										},
									],
								},
							],
						},
					],
				},
			},
		],
	};
}

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

async function providerError(
	promise: Promise<unknown>,
): Promise<OcrProviderError> {
	try {
		await promise;
	} catch (error) {
		if (error instanceof OcrProviderError) {
			return error;
		}
		throw error;
	}
	throw new Error("Expected an OcrProviderError");
}

describe("Google Vision OCR provider", () => {
	test("sends one document text request and maps observations", async () => {
		let requestUrl: string | null = null;
		let requestBody: unknown = null;
		const raw = JSON.stringify(visionSuccessResponse());
		const provider = new GoogleVisionOcrProvider({
			apiKey: "test-key",
			fetchImpl: fakeFetch(async (input, init) => {
				requestUrl = String(input);
				requestBody = JSON.parse(String(init?.body));
				return new Response(raw, { status: 200 });
			}),
		});

		const result = await provider.recognize({
			bytes: new Uint8Array([1, 2, 3]),
			contentType: "image/jpeg",
		});

		expect(requestUrl).not.toBeNull();
		const parsedUrl = new URL(requestUrl ?? "");
		expect(parsedUrl.origin + parsedUrl.pathname).toBe(
			"https://vision.googleapis.com/v1/images:annotate",
		);
		expect(parsedUrl.searchParams.get("key")).toBe("test-key");
		expect(requestBody).toEqual({
			requests: [
				{
					image: { content: "AQID" },
					features: [{ type: "DOCUMENT_TEXT_DETECTION" }],
				},
			],
		});

		const parsed = v.parse(ocrObservationSetSchema, result.observations);
		expect(parsed.provider).toBe("google_vision");
		expect(parsed.providerVersion).toBe("v1");
		expect(parsed.model).toBe("DOCUMENT_TEXT_DETECTION");
		expect(parsed.text).toBe("Coffee 3.50\nTOTAL 3.50");
		expect(parsed.pages[0]).toMatchObject({ width: 1000, height: 2000 });

		const firstWord = parsed.pages[0]?.blocks[0]?.paragraphs[0]?.words[0];
		expect(firstWord).toEqual({
			text: "Coffee",
			boundingBox: {
				x: 100_000,
				y: 100_000,
				width: 200_000,
				height: 100_000,
			},
			confidence: 0.98,
			language: "en",
			breakAfter: "space",
		});
		const secondWord = parsed.pages[0]?.blocks[0]?.paragraphs[0]?.words[1];
		expect(secondWord?.text).toBe("3.50");
		expect(secondWord?.breakAfter).toBe("line_break");
		expect(result.rawResponse).toBe(raw);
	});

	test("requires a configured API key without making a request", async () => {
		let called = false;
		const provider = createGoogleVisionOcrProvider(
			undefined,
			fakeFetch(async () => {
				called = true;
				return jsonResponse({});
			}),
		);
		const error = await providerError(
			provider.recognize({
				bytes: new Uint8Array([1]),
				contentType: "image/png",
			}),
		);
		expect(error.code).toBe("configuration");
		expect(called).toBe(false);
	});

	test("classifies HTTP failures", async () => {
		const cases = [
			[400, "invalid_image"],
			[403, "configuration"],
			[429, "rate_limited"],
			[503, "unavailable"],
		] as const;

		for (const [status, expected] of cases) {
			const provider = new GoogleVisionOcrProvider({
				apiKey: "test-key",
				fetchImpl: fakeFetch(async () => jsonResponse({}, status)),
			});
			const error = await providerError(
				provider.recognize({
					bytes: new Uint8Array([1]),
					contentType: "image/png",
				}),
			);
			expect(error.code).toBe(expected);
		}
	});

	test("classifies a per-image API error returned with HTTP 200", async () => {
		const provider = new GoogleVisionOcrProvider({
			apiKey: "test-key",
			fetchImpl: fakeFetch(async () =>
				jsonResponse({
					responses: [
						{
							error: {
								code: 3,
								status: "INVALID_ARGUMENT",
								message: "Bad image data.",
							},
						},
					],
				}),
			),
		});
		const error = await providerError(
			provider.recognize({
				bytes: new Uint8Array([1]),
				contentType: "image/png",
			}),
		);
		expect(error.code).toBe("invalid_image");
	});

	test("rejects invalid, empty, and timed-out responses", async () => {
		const invalidJson = new GoogleVisionOcrProvider({
			apiKey: "test-key",
			fetchImpl: fakeFetch(
				async () => new Response("{not-json", { status: 200 }),
			),
		});
		expect(
			(
				await providerError(
					invalidJson.recognize({
						bytes: new Uint8Array([1]),
						contentType: "image/png",
					}),
				)
			).code,
		).toBe("invalid_response");

		const emptyText = new GoogleVisionOcrProvider({
			apiKey: "test-key",
			fetchImpl: fakeFetch(async () =>
				jsonResponse({
					responses: [{ fullTextAnnotation: { text: "  ", pages: [] } }],
				}),
			),
		});
		expect(
			(
				await providerError(
					emptyText.recognize({
						bytes: new Uint8Array([1]),
						contentType: "image/png",
					}),
				)
			).code,
		).toBe("no_text");

		const timedOut = new GoogleVisionOcrProvider({
			apiKey: "test-key",
			timeoutMs: 5,
			fetchImpl: fakeFetch(
				(_input, init) =>
					new Promise<Response>((_resolve, reject) => {
						init?.signal?.addEventListener("abort", () => {
							reject(new Error("aborted"));
						});
					}),
			),
		});
		expect(
			(
				await providerError(
					timedOut.recognize({
						bytes: new Uint8Array([1]),
						contentType: "image/png",
					}),
				)
			).code,
		).toBe("timeout");
	});
});
