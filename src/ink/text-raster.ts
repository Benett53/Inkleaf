import type { TextItem } from "../core/model";
import { BASELINE, LINE_HEIGHT } from "../core/pdf-export";
import { wrapText } from "../core/wrap";
import { findMath } from "../latex/context";

/** Fonts with the metrics of Helvetica, the font used in exported files. */
export const PDF_FONT = 'Helvetica, Arial, "Liberation Sans", Arimo, sans-serif';
const RASTER_SCALE = 4;
const FONT_TIMEOUT = 4000;

export function fontOf(size: number): string {
	return `${size}px ${PDF_FONT}`;
}

export function hasMath(text: string): boolean {
	return findMath(text).some((range) => range.closed);
}

let context: CanvasRenderingContext2D | null = null;

export function measureText(font: string): (text: string) => number {
	context ??= createEl("canvas").getContext("2d")!;
	return (text) => {
		context!.font = font;
		return context!.measureText(text).width;
	};
}

async function toPng(canvas: HTMLCanvasElement): Promise<Uint8Array> {
	const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
	if (!blob) throw new Error("The image is too large.");
	return new Uint8Array(await blob.arrayBuffer());
}

/** Draws text with characters outside of the standard PDF fonts, such as Greek or Japanese. */
export async function rasterizePlainText(item: TextItem, color: string) {
	const lines = wrapText(item.text, item.w, measureText(fontOf(item.size)));
	const width = item.w + item.size;
	const height = lines.length * item.size * LINE_HEIGHT + item.size * 0.3;
	const canvas = createEl("canvas");
	canvas.width = Math.ceil(width * RASTER_SCALE);
	canvas.height = Math.ceil(height * RASTER_SCALE);
	const target = canvas.getContext("2d")!;
	target.scale(RASTER_SCALE, RASTER_SCALE);
	target.font = fontOf(item.size);
	target.fillStyle = color;
	lines.forEach((line, i) => target.fillText(line, 0, (i * LINE_HEIGHT + BASELINE) * item.size));
	return { bytes: await toPng(canvas), width: canvas.width / RASTER_SCALE, height: canvas.height / RASTER_SCALE };
}

async function decode(url: string): Promise<HTMLImageElement | null> {
	const image = new Image();
	image.src = url;
	try {
		await image.decode();
		return image;
	} catch {
		return null;
	}
}

/** Converts any image the browser can show into a PNG. */
export async function imageToPng(url: string): Promise<Uint8Array | null> {
	const image = await decode(url);
	if (!image) return null;
	const canvas = createEl("canvas");
	canvas.width = image.naturalWidth || 800;
	canvas.height = image.naturalHeight || 800;
	canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
	return toPng(canvas);
}

/** Style sheets with embedded fonts, so that a formula can be drawn outside of the document. */
async function mathStyles(element: HTMLElement): Promise<string> {
	const families = new Set<string>();
	for (const node of element.querySelectorAll("mjx-container *")) {
		for (const family of getComputedStyle(node).fontFamily.split(",")) families.add(family.trim().replace(/"/g, ""));
	}
	const rules: string[] = [];
	for (const sheet of [...document.styleSheets]) {
		const id = (sheet.ownerNode as HTMLElement | null)?.id ?? "";
		if (!/^MJX/i.test(id)) continue;
		for (const rule of [...sheet.cssRules]) {
			let css = rule.cssText;
			const isFont = rule instanceof CSSFontFaceRule;
			if (isFont && !families.has(rule.style.getPropertyValue("font-family").replace(/"/g, ""))) continue;
			const url = isFont ? /url\("?([^")]+)"?\)/.exec(css)?.[1] : undefined;
			if (url && !url.startsWith("data:")) {
				const response = await fetch(new URL(url, sheet.href ?? document.baseURI));
				const bytes = new Uint8Array(await response.arrayBuffer());
				let binary = "";
				for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
				css = css.replace(url, `data:font/woff2;base64,${btoa(binary)}`);
			}
			rules.push(css);
		}
	}
	return rules.join("\n");
}

/** Draws a rendered text item with formulas into an image. */
export async function rasterizeElement(element: HTMLElement, width: number, extraCss: string) {
	// MathJax adds rules as new characters are used, so the styles are read every time
	const styles = await mathStyles(element);
	const height = element.offsetHeight;
	const padding = 4;
	const w = Math.ceil(width + 2 * padding);
	const h = Math.ceil(height + 2 * padding);
	const clone = element.cloneNode(true) as HTMLElement;
	const markup = new XMLSerializer().serializeToString(clone);
	const css = `${styles}\n${extraCss}`.replace(/&/g, "&amp;").replace(/</g, "&lt;");
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w * RASTER_SCALE}" height="${h * RASTER_SCALE}" viewBox="0 0 ${w} ${h}"><foreignObject x="${padding}" y="${padding}" width="${w}" height="${h}"><div xmlns="http://www.w3.org/1999/xhtml"><style>${css}</style>${markup}</div></foreignObject></svg>`;
	const image = await decode(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
	if (!image) return null;
	const canvas = createEl("canvas");
	canvas.width = w * RASTER_SCALE;
	canvas.height = h * RASTER_SCALE;
	const context = canvas.getContext("2d", { willReadFrequently: true })!;
	// The image counts as loaded before its embedded fonts do. Until then the characters stay invisible,
	// so it is drawn again until each of them has left a mark.
	const base = element.getBoundingClientRect();
	const characters = [...element.querySelectorAll("mjx-c")].flatMap((node) => {
		const rect = node.getBoundingClientRect();
		if (!node.textContent?.trim() || rect.width < 1 || rect.height < 1) return [];
		return [[rect.left - base.left + padding, rect.top - base.top + padding, rect.width, rect.height].map((value) => Math.round(value * RASTER_SCALE))];
	});
	const isDrawn = ([x, y, width, height]: number[]) => context.getImageData(x, y, width, height).data.some((value, i) => i % 4 === 3 && value > 0);
	for (const start = performance.now(); ; await sleep(40)) {
		context.clearRect(0, 0, canvas.width, canvas.height);
		context.drawImage(image, 0, 0);
		if (characters.every(isDrawn) || performance.now() - start > FONT_TIMEOUT) break;
	}
	return { bytes: await toPng(canvas), width: w, height: h, offset: padding };
}
