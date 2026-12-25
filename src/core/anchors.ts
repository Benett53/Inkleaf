import type { Anchor } from "./model";

const TEXT_LENGTH = 80;

export function makeAnchor(line: number, lineText: string): Anchor {
	return { line, text: lineText.trim().slice(0, TEXT_LENGTH) };
}

/**
 * Finds the line an anchor belongs to after the note may have changed outside of the editor.
 * Prefers the stored line, then the nearest line with the same text, then the stored number.
 */
export function resolveAnchor(anchor: Anchor, lineCount: number, lineText: (line: number) => string): number {
	const matches = (line: number) => makeAnchor(line, lineText(line)).text === anchor.text;
	const last = Math.max(0, lineCount - 1);
	if (anchor.line <= last && matches(anchor.line)) return anchor.line;
	if (anchor.text) {
		for (let distance = 1; distance <= Math.max(anchor.line, last); distance++) {
			const above = anchor.line - distance;
			const below = anchor.line + distance;
			if (above >= 0 && above <= last && matches(above)) return above;
			if (below <= last && matches(below)) return below;
		}
	}
	return Math.min(anchor.line, last);
}
