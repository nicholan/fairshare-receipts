import { describe, expect, test } from "vitest";

import { inspectImage } from "../src/http/image";

function writeU32BE(bytes: Uint8Array, offset: number, value: number): void {
	bytes[offset] = (value >>> 24) & 0xff;
	bytes[offset + 1] = (value >>> 16) & 0xff;
	bytes[offset + 2] = (value >>> 8) & 0xff;
	bytes[offset + 3] = value & 0xff;
}

function pngBytes(width: number, height: number): Uint8Array {
	const bytes = new Uint8Array(24);
	bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	bytes[8] = 0;
	bytes[9] = 0;
	bytes[10] = 0;
	bytes[11] = 13;
	bytes.set([0x49, 0x48, 0x44, 0x52], 12);
	writeU32BE(bytes, 16, width);
	writeU32BE(bytes, 20, height);
	return bytes;
}

function jpegBytes(width: number, height: number): Uint8Array {
	const bytes = new Uint8Array(21);
	bytes.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08]);
	bytes[7] = (height >>> 8) & 0xff;
	bytes[8] = height & 0xff;
	bytes[9] = (width >>> 8) & 0xff;
	bytes[10] = width & 0xff;
	return bytes;
}

function webpVp8xBytes(width: number, height: number): Uint8Array {
	const bytes = new Uint8Array(30);
	bytes.set([0x52, 0x49, 0x46, 0x46], 0);
	bytes.set([0x57, 0x45, 0x42, 0x50], 8);
	bytes.set([0x56, 0x50, 0x38, 0x58], 12);
	const widthMinusOne = width - 1;
	const heightMinusOne = height - 1;
	bytes[24] = widthMinusOne & 0xff;
	bytes[25] = (widthMinusOne >>> 8) & 0xff;
	bytes[26] = (widthMinusOne >>> 16) & 0xff;
	bytes[27] = heightMinusOne & 0xff;
	bytes[28] = (heightMinusOne >>> 8) & 0xff;
	bytes[29] = (heightMinusOne >>> 16) & 0xff;
	return bytes;
}

describe("receipt image inspection", () => {
	test("detects PNG dimensions from the IHDR header", () => {
		expect(inspectImage(pngBytes(640, 1200))).toEqual({
			contentType: "image/png",
			width: 640,
			height: 1200,
		});
	});

	test("detects JPEG dimensions from a start-of-frame segment", () => {
		expect(inspectImage(jpegBytes(800, 600))).toEqual({
			contentType: "image/jpeg",
			width: 800,
			height: 600,
		});
	});

	test("detects WebP VP8X canvas dimensions", () => {
		expect(inspectImage(webpVp8xBytes(1024, 2048))).toEqual({
			contentType: "image/webp",
			width: 1024,
			height: 2048,
		});
	});

	test("rejects unknown content and mismatched headers", () => {
		expect(inspectImage(new TextEncoder().encode("not an image"))).toBeNull();
		expect(inspectImage(pngBytes(0, 100))).toBeNull();
		const wrongSignature = pngBytes(100, 100);
		wrongSignature[0] = 0;
		expect(inspectImage(wrongSignature)).toBeNull();
	});
});
