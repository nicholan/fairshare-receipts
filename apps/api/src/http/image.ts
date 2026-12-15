import type { ReceiptScanImageContentType } from "@fairshare/shared";

export const MAX_RECEIPT_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_RECEIPT_IMAGE_EDGE = 6_000;

export interface InspectedImage {
	readonly contentType: ReceiptScanImageContentType;
	readonly width: number;
	readonly height: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

function readU16BE(bytes: Uint8Array, offset: number): number {
	return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function readU16LE(bytes: Uint8Array, offset: number): number {
	return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function readU24LE(bytes: Uint8Array, offset: number): number {
	return (
		(bytes[offset] ?? 0) |
		((bytes[offset + 1] ?? 0) << 8) |
		((bytes[offset + 2] ?? 0) << 16)
	);
}

function readU32BE(bytes: Uint8Array, offset: number): number {
	return (
		(bytes[offset] ?? 0) * 0x1_000_000 +
		(bytes[offset + 1] ?? 0) * 0x1_0000 +
		(bytes[offset + 2] ?? 0) * 0x100 +
		(bytes[offset + 3] ?? 0)
	);
}

function readU32LE(bytes: Uint8Array, offset: number): number {
	return (
		(bytes[offset] ?? 0) +
		(bytes[offset + 1] ?? 0) * 0x100 +
		(bytes[offset + 2] ?? 0) * 0x1_0000 +
		(bytes[offset + 3] ?? 0) * 0x1_000_000
	);
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
	let value = "";
	for (let index = 0; index < length; index += 1) {
		value += String.fromCharCode(bytes[offset + index] ?? 0);
	}
	return value;
}

function inspectPng(bytes: Uint8Array): InspectedImage | null {
	if (bytes.length < 24) {
		return null;
	}
	for (let index = 0; index < PNG_SIGNATURE.length; index += 1) {
		if (bytes[index] !== PNG_SIGNATURE[index]) {
			return null;
		}
	}
	if (ascii(bytes, 12, 4) !== "IHDR") {
		return null;
	}
	const width = readU32BE(bytes, 16);
	const height = readU32BE(bytes, 20);
	return width > 0 && height > 0
		? { contentType: "image/png", width, height }
		: null;
}

function inspectJpeg(bytes: Uint8Array): InspectedImage | null {
	if (
		bytes.length < 4 ||
		bytes[0] !== 0xff ||
		bytes[1] !== 0xd8 ||
		bytes[2] !== 0xff
	) {
		return null;
	}

	let offset = 2;
	while (offset + 1 < bytes.length) {
		if (bytes[offset] !== 0xff) {
			offset += 1;
			continue;
		}
		let marker = bytes[offset + 1] ?? 0;
		while (marker === 0xff) {
			offset += 1;
			marker = bytes[offset + 1] ?? 0;
		}
		if (
			marker === 0xd8 ||
			marker === 0x01 ||
			(marker >= 0xd0 && marker <= 0xd7)
		) {
			offset += 2;
			continue;
		}
		if (marker === 0xd9 || marker === 0xda) {
			return null;
		}
		if (offset + 4 > bytes.length) {
			return null;
		}
		const segmentLength = readU16BE(bytes, offset + 2);
		if (segmentLength < 2 || offset + 2 + segmentLength > bytes.length) {
			return null;
		}
		const isStartOfFrame =
			marker >= 0xc0 &&
			marker <= 0xcf &&
			marker !== 0xc4 &&
			marker !== 0xc8 &&
			marker !== 0xcc;
		if (isStartOfFrame) {
			if (segmentLength < 8 || offset + 9 > bytes.length) {
				return null;
			}
			const height = readU16BE(bytes, offset + 5);
			const width = readU16BE(bytes, offset + 7);
			return width > 0 && height > 0
				? { contentType: "image/jpeg", width, height }
				: null;
		}
		offset += 2 + segmentLength;
	}
	return null;
}

function inspectWebp(bytes: Uint8Array): InspectedImage | null {
	if (
		bytes.length < 30 ||
		ascii(bytes, 0, 4) !== "RIFF" ||
		ascii(bytes, 8, 4) !== "WEBP"
	) {
		return null;
	}

	const chunk = ascii(bytes, 12, 4);
	let width = 0;
	let height = 0;
	if (chunk === "VP8X") {
		width = readU24LE(bytes, 24) + 1;
		height = readU24LE(bytes, 27) + 1;
	} else if (chunk === "VP8L") {
		if (bytes[20] !== 0x2f) {
			return null;
		}
		const bits = readU32LE(bytes, 21);
		width = (bits & 0x3fff) + 1;
		height = ((bits >> 14) & 0x3fff) + 1;
	} else if (chunk === "VP8 ") {
		if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
			return null;
		}
		width = readU16LE(bytes, 26) & 0x3fff;
		height = readU16LE(bytes, 28) & 0x3fff;
	} else {
		return null;
	}

	return width > 0 && height > 0
		? { contentType: "image/webp", width, height }
		: null;
}

/**
 * Inspects image headers to identify the actual type and pixel dimensions
 * without decoding the image. Upload validation uses this instead of trusting
 * the client's declared content type or filename.
 */
export function inspectImage(bytes: Uint8Array): InspectedImage | null {
	return inspectPng(bytes) ?? inspectJpeg(bytes) ?? inspectWebp(bytes);
}
