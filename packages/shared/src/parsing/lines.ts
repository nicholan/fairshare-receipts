import type { OcrObservationSet, OcrPage, OcrWord } from "../schemas/ocr";

export interface ParsedOcrLine {
	readonly text: string;
	readonly hasGeometry: boolean;
}

export interface ParsedOcrLines {
	readonly lines: readonly ParsedOcrLine[];
	readonly missingGeometry: boolean;
}

interface WordWithGeometry {
	readonly word: OcrWord;
	readonly x: number;
	readonly centerY: number;
	readonly height: number;
}

function collapseWhitespace(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

function wordText(words: readonly OcrWord[]): string {
	let text = "";
	for (const word of words) {
		if (text.length > 0) {
			text += " ";
		}
		text += word.text;
	}
	return collapseWhitespace(text);
}

function wordsInPage(page: OcrPage): OcrWord[] {
	const words: OcrWord[] = [];
	for (const block of page.blocks) {
		for (const paragraph of block.paragraphs) {
			words.push(...paragraph.words);
		}
	}
	return words;
}

function hasUsableBox(word: OcrWord): boolean {
	const box = word.boundingBox;
	return box !== undefined && box.width > 0 && box.height > 0;
}

function collectBoxedWords(page: OcrPage): WordWithGeometry[] {
	const entries: WordWithGeometry[] = [];
	for (const block of page.blocks) {
		for (const paragraph of block.paragraphs) {
			for (const word of paragraph.words) {
				const box = word.boundingBox;
				if (box === undefined || box.width <= 0 || box.height <= 0) {
					continue;
				}
				entries.push({
					word,
					x: box.x,
					centerY: box.y + box.height / 2,
					height: box.height,
				});
			}
		}
	}
	return entries;
}

function compareText(left: string, right: string): number {
	if (left === right) {
		return 0;
	}
	return left < right ? -1 : 1;
}

function lineTextFromEntries(entries: readonly WordWithGeometry[]): string {
	const sorted = [...entries].sort(
		(left, right) =>
			left.x - right.x ||
			left.centerY - right.centerY ||
			compareText(left.word.text, right.word.text),
	);
	return wordText(sorted.map((entry) => entry.word));
}

/**
 * Groups boxed words by vertical proximity and orders each line left to right.
 * The returned line order is top to bottom. The caller handles the fallback
 * when any word on the page lacks usable geometry.
 */
function linesFromGeometry(page: OcrPage): ParsedOcrLine[] {
	const entries = collectBoxedWords(page);
	if (entries.length === 0) {
		return [];
	}

	const sorted = [...entries].sort(
		(left, right) =>
			left.centerY - right.centerY ||
			left.x - right.x ||
			compareText(left.word.text, right.word.text),
	);

	const lineGroups: WordWithGeometry[][] = [];
	let currentGroup: WordWithGeometry[] = [];
	let currentCenterY = 0;
	let currentHeight = 0;

	const flush = (): void => {
		if (currentGroup.length > 0) {
			lineGroups.push(currentGroup);
			currentGroup = [];
		}
	};

	for (const entry of sorted) {
		if (currentGroup.length === 0) {
			currentGroup = [entry];
			currentCenterY = entry.centerY;
			currentHeight = entry.height;
			continue;
		}

		const tolerance = Math.max(currentHeight, entry.height) * 0.6;
		if (Math.abs(entry.centerY - currentCenterY) <= tolerance) {
			currentGroup.push(entry);
			currentCenterY =
				(currentCenterY * (currentGroup.length - 1) + entry.centerY) /
				currentGroup.length;
			currentHeight =
				(currentHeight * (currentGroup.length - 1) + entry.height) /
				currentGroup.length;
			continue;
		}

		flush();
		currentGroup = [entry];
		currentCenterY = entry.centerY;
		currentHeight = entry.height;
	}
	flush();

	return lineGroups
		.map((group) => ({
			text: lineTextFromEntries(group),
			hasGeometry: true,
		}))
		.filter((line) => line.text.length > 0);
}

function linesFromWordOrder(page: OcrPage): ParsedOcrLine[] {
	const lines: ParsedOcrLine[] = [];
	for (const block of page.blocks) {
		for (const paragraph of block.paragraphs) {
			let buffer: OcrWord[] = [];
			const flush = (): void => {
				const text = wordText(buffer);
				if (text.length > 0) {
					lines.push({ text, hasGeometry: false });
				}
				buffer = [];
			};

			for (const word of paragraph.words) {
				buffer.push(word);
				if (word.breakAfter === "line_break") {
					flush();
				}
			}
			flush();
		}
	}
	return lines;
}

/**
 * Reconstructs text lines from provider-neutral OCR observations. Geometry is
 * preferred; if any word on a page lacks usable box dimensions, that page
 * falls back to paragraph/word order and reports the fallback so the parser can
 * surface a review issue.
 */
export function reconstructOcrLines(
	observation: OcrObservationSet,
): ParsedOcrLines {
	const lines: ParsedOcrLine[] = [];
	let missingGeometry = false;

	for (const page of observation.pages) {
		const words = wordsInPage(page);
		if (words.length === 0) {
			continue;
		}

		if (words.every(hasUsableBox)) {
			lines.push(...linesFromGeometry(page));
		} else {
			missingGeometry = true;
			lines.push(...linesFromWordOrder(page));
		}
	}

	return { lines, missingGeometry };
}
