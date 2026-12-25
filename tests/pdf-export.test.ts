import { degrees, PDFDocument, StandardFonts } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import type { Item } from "../src/core/model";
import { exportPdf, invertTransform, parseColor, type ExportOptions, type PageTransform } from "../src/core/pdf-export";

async function samplePdf(): Promise<Uint8Array> {
	const pdf = await PDFDocument.create();
	const font = await pdf.embedFont(StandardFonts.TimesRoman);
	for (const rotation of [0, 90, 180, 270]) {
		const page = pdf.addPage([600, 800]);
		page.drawText("Original", { x: 60, y: 700, size: 12, font });
		page.setCropBox(40, 30, 500, 700);
		page.setRotation(degrees(rotation));
	}
	return pdf.save();
}

const open = (bytes: Uint8Array) => getDocument({ data: bytes.slice(), verbosity: 0 }).promise;

async function transforms(bytes: Uint8Array): Promise<PageTransform[]> {
	const pdf = await open(bytes);
	const result: PageTransform[] = [];
	for (let i = 1; i <= pdf.numPages; i++) result.push((await pdf.getPage(i)).getViewport({ scale: 1 }).transform as PageTransform);
	return result;
}

const options = async (bytes: Uint8Array): Promise<ExportOptions> => ({
	transforms: await transforms(bytes),
	loadImage: async () => null,
	rasterizeText: async () => null,
});

const text = (page: number, content: string, x = 50, y = 100): Item => ({ id: content, type: "text", page, x, y, w: 200, size: 10, color: "#ff0000", text: content });

/** Texts with their position on the displayed page. */
async function displayedTexts(bytes: Uint8Array, pageNumber: number) {
	const page = await (await open(bytes)).getPage(pageNumber);
	const [a, b, c, d, e, f] = page.getViewport({ scale: 1 }).transform;
	const { items } = await page.getTextContent();
	return items.flatMap((item) => {
		if (!("str" in item) || !item.str.trim()) return [];
		const [, , , , x, y] = item.transform;
		return [{ text: item.str, x: Math.round(a * x + c * y + e), y: Math.round(b * x + d * y + f) }];
	});
}

describe("exportPdf", () => {
	it("places items where they were drawn, on rotated and cropped pages too", async () => {
		const source = await samplePdf();
		const items = [1, 2, 3, 4].map((page) => text(page, `Note ${page}`));
		const { bytes, skipped } = await exportPdf(source, items, await options(source));
		expect(skipped).toEqual([]);
		for (const page of [1, 2, 3, 4]) {
			const found = await displayedTexts(bytes, page);
			expect(found).toContainEqual({ text: `Note ${page}`, x: 50, y: 110 });
			expect(found.some((entry) => entry.text === "Original")).toBe(true);
		}
	});
	it("does not touch the source bytes", async () => {
		const source = await samplePdf();
		const before = source.slice();
		await exportPdf(source, [text(1, "x")], await options(source));
		expect(source).toEqual(before);
	});
	it("wraps text to the width of its box", async () => {
		const source = await samplePdf();
		const long = { ...text(1, "one two three four five six seven eight nine ten"), w: 80 } as Item;
		const { bytes } = await exportPdf(source, [long], await options(source));
		const lines = (await displayedTexts(bytes, 1)).filter((entry) => entry.text !== "Original");
		expect(lines.length).toBeGreaterThan(2);
		expect(lines[1].y - lines[0].y).toBeCloseTo(12.5, -0.5);
	});
	it("reports what it could not write", async () => {
		const source = await samplePdf();
		const items: Item[] = [text(1, "日本"), { id: "i", type: "image", page: 1, x: 0, y: 0, w: 10, h: 10, path: "gone.png" }, text(1, "äöü – €")];
		const { skipped } = await exportPdf(source, items, await options(source));
		expect(skipped.map((item) => item.id).sort()).toEqual(["i", "日本"]);
	});
	it("writes strokes and every shape", async () => {
		const source = await samplePdf();
		const base = { page: 1, color: "#0000ff", width: 2 };
		const items: Item[] = [
			{ ...base, id: "p", type: "stroke", tool: "pen", points: [[10, 10, 0.2], [50, 60, 0.9]] },
			{ ...base, id: "h", type: "stroke", tool: "highlighter", points: [[10, 10, 0.5], [50, 60, 0.5]] },
			...(["line", "arrow", "rect", "ellipse"] as const).map((shape): Item => ({ ...base, id: shape, type: "shape", shape, x1: 5, y1: 5, x2: 60, y2: 70 })),
		];
		const { bytes, skipped } = await exportPdf(source, items, await options(source));
		expect(skipped).toEqual([]);
		const operators = await (await (await open(bytes)).getPage(1)).getOperatorList();
		expect(operators.fnArray.length).toBeGreaterThan(20);
	});
});

describe("helpers", () => {
	it("inverts transforms", () => {
		const [a, b, c, d, e, f] = invertTransform([0, 2, 2, 0, 10, 20]);
		expect([a * 10 + c * 20 + e, b * 10 + d * 20 + f]).toEqual([0, 0]);
	});
	it("parses colors", () => {
		expect(parseColor("#ff0080")).toEqual([1, 0, 128 / 255]);
		expect(parseColor("auto")).toEqual([0, 0, 0]);
	});
});
