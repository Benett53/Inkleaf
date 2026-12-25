import {
	BlendMode,
	PDFDocument,
	PDFName,
	PDFOperator,
	PDFOperatorNames as Op,
	PDFNumber,
	StandardFonts,
	type PDFFont,
	type PDFImage,
	type PDFPage,
} from "pdf-lib";
import { drawItem, type PathCommand } from "./geometry";
import type { Item, TextItem } from "./model";
import { wrapText } from "./wrap";

export const LINE_HEIGHT = 1.25;
/** Distance from the top of a line box to the baseline, relative to the font size. */
export const BASELINE = 0.98;

/** Maps PDF user space to the page as displayed (scale 1, y down), as reported by PDF.js. */
export type PageTransform = [number, number, number, number, number, number];

export interface ExportImage {
	bytes: Uint8Array;
	type: "png" | "jpg";
}

export interface TextRaster {
	/** PNG */
	bytes: Uint8Array;
	/** Size in points. */
	width: number;
	height: number;
	/** Empty border around the text. */
	offset?: number;
}

export interface ExportOptions {
	/** One transform per page. */
	transforms: PageTransform[];
	loadImage(path: string): Promise<ExportImage | null>;
	/** Draws text that the standard PDF fonts cannot represent. */
	rasterizeText(item: TextItem): Promise<TextRaster | null>;
	needsRaster?(item: TextItem): boolean;
}

export interface ExportResult {
	bytes: Uint8Array;
	/** Items that could not be written, for example because an image is missing. */
	skipped: Item[];
}

export function invertTransform([a, b, c, d, e, f]: PageTransform): PageTransform {
	const det = a * d - b * c;
	return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

export function parseColor(color: string): [number, number, number] {
	const match = /^#([0-9a-f]{6})$/i.exec(color);
	if (!match) return [0, 0, 0];
	const value = parseInt(match[1], 16);
	return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

const num = (value: number) => PDFNumber.of(Math.round(value * 10000) / 10000);
const op = (name: Op, ...values: number[]) => PDFOperator.of(name, values.map(num));

function pathOperators(path: PathCommand[]): PDFOperator[] {
	return path.map(([command, ...values]) => {
		switch (command) {
			case "M":
				return op(Op.MoveTo, ...values);
			case "L":
				return op(Op.LineTo, ...values);
			case "C":
				return op(Op.AppendBezierCurve, ...values);
			case "Z":
				return op(Op.ClosePath);
		}
	});
}

function canEncode(font: PDFFont, text: string): boolean {
	try {
		font.encodeText(text.replace(/\n/g, " "));
		return true;
	} catch {
		return false;
	}
}

/** Writes the items into a copy of the PDF. The passed bytes are not modified. */
export async function exportPdf(source: ArrayBuffer | Uint8Array, items: Item[], options: ExportOptions): Promise<ExportResult> {
	const pdf = await PDFDocument.load(source, { updateMetadata: false });
	const pages = pdf.getPages();
	const skipped: Item[] = [];
	const images = new Map<string, PDFImage | null>();
	let font: PDFFont | undefined;

	const embedImage = async (path: string): Promise<PDFImage | null> => {
		if (!images.has(path)) {
			let embedded: PDFImage | null = null;
			try {
				const image = await options.loadImage(path);
				if (image) embedded = await (image.type === "png" ? pdf.embedPng(image.bytes) : pdf.embedJpg(image.bytes));
			} catch {
				embedded = null;
			}
			images.set(path, embedded);
		}
		return images.get(path) ?? null;
	};

	const drawImage = (page: PDFPage, image: PDFImage, x: number, y: number, w: number, h: number): PDFOperator[] => {
		const name = page.node.newXObject("InkleafImage", image.ref);
		return [
			op(Op.PushGraphicsState),
			op(Op.ConcatTransformationMatrix, w, 0, 0, -h, x, y + h),
			PDFOperator.of(Op.DrawObject, [name]),
			op(Op.PopGraphicsState),
		];
	};

	for (const [index, page] of pages.entries()) {
		const pageItems = items.filter((item) => item.page === index + 1);
		const transform = options.transforms[index];
		if (!pageItems.length || !transform) continue;
		const operators: PDFOperator[] = [
			op(Op.PushGraphicsState),
			op(Op.ConcatTransformationMatrix, ...invertTransform(transform)),
			op(Op.SetLineCapStyle, 1),
			op(Op.SetLineJoinStyle, 1),
		];
		const states = new Map<number, PDFName>();

		// same order as on screen: images, drawings, text
		const order = { image: 0, stroke: 1, shape: 1, text: 2 };
		for (const item of [...pageItems].sort((a, b) => order[a.type] - order[b.type])) {
			if (item.type === "image") {
				const image = await embedImage(item.path);
				if (image) operators.push(...drawImage(page, image, item.x, item.y, item.w, item.h));
				else skipped.push(item);
			} else if (item.type === "text") {
				font ??= await pdf.embedFont(StandardFonts.Helvetica);
				if (options.needsRaster?.(item) || !canEncode(font, item.text)) {
					const raster = await options.rasterizeText(item);
					if (!raster) {
						skipped.push(item);
						continue;
					}
					const image = await pdf.embedPng(raster.bytes);
					const { offset = 0 } = raster;
					operators.push(...drawImage(page, image, item.x - offset, item.y - offset, raster.width, raster.height));
					continue;
				}
				const helvetica = font;
				const fontName = page.node.newFontDictionary("InkleafFont", helvetica.ref);
				const lines = wrapText(item.text, item.w, (text) => helvetica.widthOfTextAtSize(text, item.size));
				operators.push(
					op(Op.BeginText),
					op(Op.NonStrokingColorRgb, ...parseColor(item.color)),
					PDFOperator.of(Op.SetFontAndSize, [fontName, num(item.size)]),
				);
				lines.forEach((line, i) => {
					const baseline = item.y + (i * LINE_HEIGHT + BASELINE) * item.size;
					operators.push(
						op(Op.SetTextMatrix, 1, 0, 0, -1, item.x, baseline),
						PDFOperator.of(Op.ShowText, [helvetica.encodeText(line)]),
					);
				});
				operators.push(op(Op.EndText));
			} else {
				const drawing = drawItem(item);
				if (!drawing.path.length) continue;
				operators.push(op(Op.PushGraphicsState));
				if (drawing.opacity < 1) {
					let state = states.get(drawing.opacity);
					if (!state) {
						state = page.node.newExtGState(
							"InkleafState",
							pdf.context.obj({ Type: "ExtGState", ca: drawing.opacity, CA: drawing.opacity, BM: BlendMode.Normal }),
						);
						states.set(drawing.opacity, state);
					}
					operators.push(PDFOperator.of(Op.SetGraphicsStateParams, [state]));
				}
				const color = parseColor(item.color);
				if (drawing.paint === "fill") {
					operators.push(op(Op.NonStrokingColorRgb, ...color), ...pathOperators(drawing.path), op(Op.FillNonZero));
				} else {
					operators.push(
						op(Op.StrokingColorRgb, ...color),
						op(Op.SetLineWidth, drawing.width),
						...pathOperators(drawing.path),
						op(Op.StrokePath),
					);
				}
				operators.push(op(Op.PopGraphicsState));
			}
		}
		operators.push(op(Op.PopGraphicsState));
		page.pushOperators(...operators);
	}
	return { bytes: await pdf.save(), skipped };
}
