/**
 * SQLite / D1 reports unique-index violations through the error message rather
 * than a typed code. Callers that intentionally race a unique constraint (for
 * example join-code generation) use this narrow check to retry once instead of
 * treating every database error as retryable.
 */
export function isUniqueConstraintError(error: unknown): boolean {
	return (
		error instanceof Error && /UNIQUE constraint failed/i.test(error.message)
	);
}
