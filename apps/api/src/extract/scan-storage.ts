/**
 * Server-generated R2 key layout for receipt scans. Client filenames and
 * receipt ids are never part of these keys. The image and OCR artifacts stay
 * private; no public object URL is ever produced.
 */
export function receiptScanImageKey(scanId: string): string {
	return `receipt-scans/${scanId}/original`;
}

export function receiptScanRawResponseKey(scanId: string): string {
	return `receipt-scans/${scanId}/google-vision-response.json`;
}

export function receiptScanObservationsKey(scanId: string): string {
	return `receipt-scans/${scanId}/observations.json`;
}
