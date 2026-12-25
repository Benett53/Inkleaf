/** Data model shared by PDF and note layers. Everything here is plain JSON. */

export const FORMAT_VERSION = 1;
export const SIDECAR_SUFFIX = ".inkleaf.json";

/** Ties an item to a line of a note, so it moves along with the text around it. */
export interface Anchor {
	line: number;
	text: string;
}

interface ItemBase {
	id: string;
	/** PDF items: one-based page number. Coordinates are PDF points from the top left of the page. */
	page?: number;
	/** Note items: anchor line. Coordinates are pixels from the column edge and the top of that line. */
	anchor?: Anchor;
}

export interface StrokeItem extends ItemBase {
	type: "stroke";
	tool: "pen" | "highlighter";
	color: string;
	width: number;
	/** x, y, pressure */
	points: [number, number, number][];
}

export type ShapeKind = "line" | "arrow" | "rect" | "ellipse";

export interface ShapeItem extends ItemBase {
	type: "shape";
	shape: ShapeKind;
	color: string;
	width: number;
	x1: number;
	y1: number;
	x2: number;
	y2: number;
}

export interface TextItem extends ItemBase {
	type: "text";
	x: number;
	y: number;
	w: number;
	size: number;
	color: string;
	text: string;
}

export interface ImageItem extends ItemBase {
	type: "image";
	x: number;
	y: number;
	w: number;
	h: number;
	/** Vault path of the image. */
	path: string;
}

export type Item = StrokeItem | ShapeItem | TextItem | ImageItem;

export type PaperStyle = "none" | "ruled" | "grid" | "dots";
export const PAPER_STYLES: PaperStyle[] = ["none", "ruled", "grid", "dots"];

export interface InkDocument {
	version: number;
	/** Unset means: use the default from the settings. */
	paper?: PaperStyle;
	items: Item[];
}

export interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
}

export function emptyDocument(): InkDocument {
	return { version: FORMAT_VERSION, items: [] };
}

export function newId(): string {
	return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

export class FormatError extends Error {}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isString = (value: unknown): value is string => typeof value === "string";

function isItem(value: unknown): value is Item {
	if (typeof value !== "object" || value === null) return false;
	const item = value as Record<string, unknown>;
	if (!isString(item.id)) return false;
	if (item.page !== undefined && !isNumber(item.page)) return false;
	if (item.anchor !== undefined) {
		const anchor = item.anchor as Record<string, unknown> | null;
		if (!anchor || !isNumber(anchor.line) || !isString(anchor.text)) return false;
	}
	const numbers = (...keys: string[]) => keys.every((key) => isNumber(item[key]));
	switch (item.type) {
		case "stroke":
			return (
				isString(item.color) &&
				numbers("width") &&
				Array.isArray(item.points) &&
				item.points.length > 0 &&
				item.points.every((p) => Array.isArray(p) && p.length === 3 && p.every(isNumber))
			);
		case "shape":
			return isString(item.color) && isString(item.shape) && numbers("width", "x1", "y1", "x2", "y2");
		case "text":
			return isString(item.color) && isString(item.text) && numbers("x", "y", "w", "size");
		case "image":
			return isString(item.path) && numbers("x", "y", "w", "h");
		default:
			return false;
	}
}

/**
 * Reads a sidecar file. Throws instead of dropping anything it does not understand,
 * because the caller would otherwise save the reduced document over the original.
 */
export function parseDocument(json: string): InkDocument {
	let data: unknown;
	try {
		data = JSON.parse(json);
	} catch {
		throw new FormatError("The file is not valid JSON.");
	}
	if (typeof data !== "object" || data === null) throw new FormatError("The file has no content.");
	const raw = data as Record<string, unknown>;
	if (!isNumber(raw.version)) throw new FormatError("The file has no format version.");
	if (raw.version > FORMAT_VERSION) throw new FormatError("The file was written by a newer version of Inkleaf.");
	if (!Array.isArray(raw.items)) throw new FormatError("The file has no item list.");
	const broken = raw.items.findIndex((item) => !isItem(item));
	if (broken >= 0) throw new FormatError(`Item ${broken + 1} is damaged.`);
	const document: InkDocument = { version: FORMAT_VERSION, items: raw.items as Item[] };
	if (PAPER_STYLES.includes(raw.paper as PaperStyle)) document.paper = raw.paper as PaperStyle;
	return document;
}

/** One item per line, so that version control and sync tools produce readable diffs. */
export function serializeDocument(document: InkDocument): string {
	const head = [`"version": ${FORMAT_VERSION}`];
	if (document.paper) head.push(`"paper": ${JSON.stringify(document.paper)}`);
	const items = document.items.map((item) => "\n    " + JSON.stringify(item)).join(",");
	return `{\n  ${head.join(",\n  ")},\n  "items": [${items}${items ? "\n  " : ""}]\n}\n`;
}

export function sidecarPath(path: string): string {
	return path + SIDECAR_SUFFIX;
}

export function moveItem<T extends Item>(item: T, dx: number, dy: number): T {
	switch (item.type) {
		case "stroke":
			return { ...item, points: item.points.map(([x, y, p]) => [round(x + dx), round(y + dy), p]) };
		case "shape":
			return {
				...item,
				x1: round(item.x1 + dx),
				y1: round(item.y1 + dy),
				x2: round(item.x2 + dx),
				y2: round(item.y2 + dy),
			};
		default:
			return { ...item, x: round(item.x + dx), y: round(item.y + dy) };
	}
}

export function round(value: number): number {
	return Math.round(value * 100) / 100;
}
