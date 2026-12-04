import type { SupportedStorage } from "@supabase/supabase-js";
import * as SecureStore from "expo-secure-store";

import { utf8CodePointLength } from "./utf8";

/**
 * SecureStore has no documented hard value limit, but the underlying
 * platforms have historically rejected payloads above roughly 2 KiB. A
 * Supabase session JSON (JWT + refresh token + user object) routinely exceeds
 * that, so values are chunked and reassembled here.
 *
 * Only Supabase auth state uses this adapter. The local FairShare session
 * token is a short fixed-size value stored separately in `local-session.ts`.
 */
const MAX_CHUNK_BYTES = 1800;
const META_SUFFIX = "__meta";

interface ChunkMeta {
	readonly generation: string;
	readonly chunks: number;
}

const locks = new Map<string, Promise<unknown>>();

export const authStorage: SupportedStorage = {
	getItem(key) {
		return withLock(key, async () => {
			const meta = await readMeta(key);
			if (meta === null) {
				// A value written before chunking (or by a future migration).
				return SecureStore.getItemAsync(key);
			}

			const parts = await Promise.all(
				Array.from({ length: meta.chunks }, (_, index) =>
					SecureStore.getItemAsync(chunkKey(key, meta.generation, index)),
				),
			);
			if (parts.some((part) => part === null)) {
				return null;
			}
			return parts.join("");
		});
	},

	setItem(key, value) {
		return withLock(key, async () => {
			const previous = await readMeta(key);
			const generation = createGenerationId();
			const parts = splitUtf8(value, MAX_CHUNK_BYTES);

			// Chunks are written before the metadata commits the new generation,
			// so an interrupted write leaves the previous value readable.
			await Promise.all(
				parts.map((part, index) =>
					SecureStore.setItemAsync(chunkKey(key, generation, index), part),
				),
			);
			await SecureStore.setItemAsync(
				metaKey(key),
				JSON.stringify({
					generation,
					chunks: parts.length,
				} satisfies ChunkMeta),
			);

			if (previous !== null) {
				await deleteChunks(key, previous);
			}
			// Remove a legacy single-value entry once the chunked copy is live.
			await deleteQuietly(key);
		});
	},

	removeItem(key) {
		return withLock(key, async () => {
			const meta = await readMeta(key);
			if (meta !== null) {
				await deleteChunks(key, meta);
			}
			await deleteQuietly(metaKey(key));
			await deleteQuietly(key);
		});
	},
};

function metaKey(key: string): string {
	return `${key}${META_SUFFIX}`;
}

function chunkKey(key: string, generation: string, index: number): string {
	return `${key}__${generation}__${index}`;
}

function createGenerationId(): string {
	return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

async function readMeta(key: string): Promise<ChunkMeta | null> {
	const raw = await SecureStore.getItemAsync(metaKey(key));
	if (raw === null) {
		return null;
	}

	try {
		const parsed: unknown = JSON.parse(raw);
		if (
			typeof parsed !== "object" ||
			parsed === null ||
			!("generation" in parsed) ||
			!("chunks" in parsed)
		) {
			return null;
		}
		const generation = parsed.generation;
		const chunks = parsed.chunks;
		if (
			typeof generation !== "string" ||
			!/^[a-z0-9]+$/.test(generation) ||
			typeof chunks !== "number" ||
			!Number.isInteger(chunks) ||
			chunks < 1 ||
			chunks > 64
		) {
			return null;
		}
		return { generation, chunks };
	} catch {
		return null;
	}
}

async function deleteChunks(key: string, meta: ChunkMeta): Promise<void> {
	await Promise.all(
		Array.from({ length: meta.chunks }, (_, index) =>
			deleteQuietly(chunkKey(key, meta.generation, index)),
		),
	);
}

async function deleteQuietly(key: string): Promise<void> {
	try {
		await SecureStore.deleteItemAsync(key);
	} catch {
		// Deleting an absent or already-invalidated key is not an auth failure.
	}
}

/**
 * Chunks on code-point boundaries so a UTF-8 character is never split across
 * SecureStore entries. The output joined in order is byte-identical to input.
 */
export function splitUtf8(value: string, maxBytes: number): readonly string[] {
	if (maxBytes < 4) {
		throw new Error("maxBytes must leave room for one UTF-8 code point");
	}

	const chunks: string[] = [];
	let current = "";
	let currentBytes = 0;

	for (const character of value) {
		const characterBytes = utf8CodePointLength(character.codePointAt(0) ?? 0);
		if (currentBytes + characterBytes > maxBytes && current !== "") {
			chunks.push(current);
			current = "";
			currentBytes = 0;
		}
		current += character;
		currentBytes += characterBytes;
	}

	if (current !== "" || chunks.length === 0) {
		chunks.push(current);
	}
	return chunks;
}

/**
 * Serializes reads and writes per key. Supabase can refresh a session while a
 * caller reads it; letting those overlap could return a half-written value.
 */
function withLock<T>(key: string, task: () => Promise<T>): Promise<T> {
	const previous = locks.get(key) ?? Promise.resolve();
	const run = previous.then(task, task);
	const settled = run.then(
		() => undefined,
		() => undefined,
	);
	locks.set(key, settled);
	void settled.finally(() => {
		if (locks.get(key) === settled) {
			locks.delete(key);
		}
	});
	return run;
}
