import { describe, expect, it } from "vitest";
import { makeAnchor, resolveAnchor } from "../src/core/anchors";
import { drawItem, hitItem, itemBounds, resizeItem, thinPoints, toSvgPath } from "../src/core/geometry";
import { History } from "../src/core/history";
import { FormatError, moveItem, parseDocument, serializeDocument, type InkDocument, type ShapeItem, type StrokeItem } from "../src/core/model";
import { wrapText } from "../src/core/wrap";

const stroke: StrokeItem = { id: "a", type: "stroke", tool: "pen", color: "auto", width: 2, points: [[0, 0, 0.5], [10, 0, 0.5], [20, 10, 0.5]] };
const shape = (kind: ShapeItem["shape"]): ShapeItem => ({ id: "b", type: "shape", shape: kind, color: "#ff0000", width: 2, x1: 0, y1: 0, x2: 100, y2: 50 });

describe("documents", () => {
	const document: InkDocument = {
		version: 1,
		paper: "grid",
		items: [
			{ ...stroke, page: 1 },
			{ id: "t", type: "text", x: 1, y: 2, w: 100, size: 14, color: "auto", text: "Hi\n$x$", anchor: { line: 3, text: "abc" } },
		],
	};
	it("survive a round trip", () => {
		expect(parseDocument(serializeDocument(document))).toEqual(document);
		expect(parseDocument(serializeDocument({ version: 1, items: [] }))).toEqual({ version: 1, items: [] });
	});
	it("are rejected instead of silently reduced", () => {
		const bad = ["", "[]", "{}", '{"version":2,"items":[]}', '{"version":1}', '{"version":1,"items":[{"id":"x","type":"new"}]}', '{"version":1,"items":[{"id":"x","type":"stroke","color":"","width":1,"points":[[1,2]]}]}'];
		for (const json of bad) expect(() => parseDocument(json), json).toThrow(FormatError);
	});
});

describe("geometry", () => {
	it("draws strokes as closed outlines, also for a single dot", () => {
		expect(toSvgPath(drawItem(stroke).path)).toMatch(/^M.*Z$/);
		const dot = drawItem({ ...stroke, points: [[5, 5, 0.5]] });
		expect(dot.path.length).toBeGreaterThan(3);
		expect(JSON.stringify(dot.path)).not.toContain("null");
	});
	it("hits outlines, not empty interiors", () => {
		expect(hitItem(stroke, 5, 1, 2)).toBe(true);
		expect(hitItem(stroke, 5, 9, 2)).toBe(false);
		expect(hitItem(shape("rect"), 50, 25, 3)).toBe(false);
		expect(hitItem(shape("rect"), 50, 49, 3)).toBe(true);
		expect(hitItem(shape("ellipse"), 50, 0, 3)).toBe(true);
		expect(hitItem(shape("ellipse"), 0, 0, 3)).toBe(false);
		expect(hitItem(shape("line"), 50, 25, 3)).toBe(true);
	});
	it("moves items without changing their size", () => {
		const moved = moveItem(shape("rect"), 5, -5);
		expect(itemBounds(moved)).toEqual({ x: 5, y: -5, w: 100, h: 50 });
		expect(moveItem(stroke, 1, 1).points[0]).toEqual([1, 1, 0.5]);
	});
	it("resizes items to a new box", () => {
		const from = { x: 0, y: 0, w: 100, h: 50 };
		expect(itemBounds(resizeItem(shape("rect"), from, { x: 0, y: 0, w: 50, h: 100 }))).toEqual({ x: 0, y: 0, w: 50, h: 100 });
		expect(resizeItem(shape("line"), { ...from, h: 0 }, { ...from, w: 200, h: 0 })).toMatchObject({ x2: 200, y2: 50 });
	});
	it("thins points but keeps both ends", () => {
		const points = Array.from({ length: 101 }, (_, i): [number, number, number] => [i / 10, 0, 0.5]);
		const thin = thinPoints(points, 1);
		expect(thin.length).toBeLessThan(13);
		expect(thin[0][0]).toBe(0);
		expect(thin[thin.length - 1][0]).toBe(10);
	});
});

describe("anchors", () => {
	const resolve = (lines: string[], line: number, text: string) => resolveAnchor({ line, text }, lines.length, (i) => lines[i]);
	it("follow their text", () => {
		expect(resolve(["a", "b", "c"], 1, "b")).toBe(1);
		expect(resolve(["new", "a", "b", "c"], 1, "b")).toBe(2);
		expect(resolve(["c"], 5, "c")).toBe(0);
	});
	it("choose the nearest of several matches and never leave the note", () => {
		expect(resolve(["x", "", "", "", "x"], 3, "x")).toBe(4);
		expect(resolve(["a"], 9, "gone")).toBe(0);
		expect(resolve([""], 4, "")).toBe(0);
	});
	it("match long lines by their beginning", () => {
		const long = "word ".repeat(40);
		expect(resolve(["", long], 0, makeAnchor(0, long).text)).toBe(1);
	});
});

describe("history", () => {
	it("undoes, redoes and rewrites all states", () => {
		const history = new History(1);
		history.push(2);
		history.push(3);
		history.undo();
		history.transform((n) => n * 10);
		expect(history.current).toBe(20);
		expect(history.redo()).toBe(true);
		expect(history.current).toBe(30);
		history.undo();
		history.undo();
		expect(history.current).toBe(10);
		expect(history.undo()).toBe(false);
	});
});

describe("wrapText", () => {
	const wrap = (text: string, width: number) => wrapText(text, width, (s) => s.length);
	it("breaks at spaces, keeps line breaks and splits long words", () => {
		expect(wrap("aa bb cc", 5)).toEqual(["aa bb", "cc"]);
		expect(wrap("a\n\nb", 5)).toEqual(["a", "", "b"]);
		expect(wrap("abcdefgh", 3)).toEqual(["abc", "def", "gh"]);
		expect(wrap("a  b", 9)).toEqual(["a  b"]);
	});
	it("always ends, even without any space", () => {
		expect(wrap("abc", 0)).toEqual(["a", "b", "c"]);
	});
});
