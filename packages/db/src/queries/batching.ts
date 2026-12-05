/**
 * D1 allows at most 100 bound parameters per query. Keep headroom for any
 * additional bound value added to the same statement.
 *
 * https://developers.cloudflare.com/d1/platform/limits/
 */
export const D1_BOUND_PARAMETER_CHUNK_SIZE = 90;

/**
 * Splits values into chunks that can safely be bound into one D1 query.
 * Returns no chunks for an empty input, so callers must skip the query.
 */
export function chunkValues<T>(
	values: readonly T[],
	size: number = D1_BOUND_PARAMETER_CHUNK_SIZE,
): T[][] {
	if (!Number.isInteger(size) || size < 1) {
		throw new RangeError(`Invalid chunk size: ${size}`);
	}

	const chunks: T[][] = [];
	for (let index = 0; index < values.length; index += size) {
		chunks.push(values.slice(index, index + size));
	}
	return chunks;
}
