import type {
	OcrObservationSet,
	ReceiptScanErrorCode,
	ReceiptScanImageContentType,
} from "@fairshare/shared";

export interface OcrProviderImage {
	readonly bytes: Uint8Array;
	readonly contentType: ReceiptScanImageContentType;
}

export interface OcrProviderOutput {
	readonly observations: OcrObservationSet;
	/** Raw provider JSON text, stored privately for evaluation and debugging. */
	readonly rawResponse: string;
}

/**
 * Provider-neutral OCR port. Vendor request/response types and credentials
 * stay inside the implementation; callers receive only the shared observation
 * contract and raw response text for private storage.
 */
export interface OcrProvider {
	recognize(image: OcrProviderImage): Promise<OcrProviderOutput>;
}

/**
 * Expected provider failure with a client-safe category. The message is for
 * server-side diagnostics only and must not contain receipt contents, image
 * bytes, or credentials.
 */
export class OcrProviderError extends Error {
	readonly code: ReceiptScanErrorCode;

	constructor(code: ReceiptScanErrorCode, message: string) {
		super(message);
		this.name = "OcrProviderError";
		this.code = code;
	}
}
