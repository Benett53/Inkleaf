import { getStroke } from "perfect-freehand";
import { type Item, type Rect, type ShapeItem, type StrokeItem, round } from "./model";

/** Path commands with absolute coordinates, understood by both the SVG and the PDF output. */
export type PathCommand =
	| ["M", number, number]
	| ["L", number, number]
	| ["C", number, number, number, number, number, number]
	| ["Z"];

export interface Drawing {
	path: PathCommand[];
	paint: "fill" | "stroke";
	width: number;
	opacity: number;
}

export const HIGHLIGHT_OPACITY = 0.35;
const KAPPA = 0.5522847498;

function polygonToPath(outline: number[][]): PathCommand[] {
	if (outline.length < 3) return [];
	const mid = (a: number[], b: number[]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
	let from = mid(outline[outline.length - 1], outline[0]);
	const path: PathCommand[] = [["M", round(from[0]), round(from[1])]];
	outline.forEach((control, i) => {
		const to = mid(control, outline[(i + 1) % outline.length]);
		// quadratic curve written as a cubic one, since PDF has no quadratic segments
		path.push([
			"C",
			round(from[0] + (2 / 3) * (control[0] - from[0])),
			round(from[1] + (2 / 3) * (control[1] - from[1])),
			round(to[0] + (2 / 3) * (control[0] - to[0])),
			round(to[1] + (2 / 3) * (control[1] - to[1])),
			round(to[0]),
			round(to[1]),
		]);
		from = to;
	});
	path.push(["Z"]);
	return path;
}

function drawStroke(item: StrokeItem): Drawing {
	const pen = item.tool === "pen";
	const pressure = item.points.some((p) => p[2] !== 0.5);
	const outline = getStroke(item.points, {
		size: item.width * (pen && pressure ? 1.5 : 1),
		thinning: pen && pressure ? 0.6 : 0,
		smoothing: 0.5,
		streamline: 0.35,
		simulatePressure: false,
		last: true,
	});
	return { path: polygonToPath(outline), paint: "fill", width: 0, opacity: pen ? 1 : HIGHLIGHT_OPACITY };
}

function drawShape(item: ShapeItem): Drawing {
	const { x1, y1, x2, y2, width } = item;
	let path: PathCommand[];
	switch (item.shape) {
		case "rect":
			path = [["M", x1, y1], ["L", x2, y1], ["L", x2, y2], ["L", x1, y2], ["Z"]];
			break;
		case "ellipse": {
			const cx = (x1 + x2) / 2;
			const cy = (y1 + y2) / 2;
			const rx = Math.abs(x2 - x1) / 2;
			const ry = Math.abs(y2 - y1) / 2;
			const kx = rx * KAPPA;
			const ky = ry * KAPPA;
			path = [
				["M", cx + rx, cy],
				["C", cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry],
				["C", cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy],
				["C", cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry],
				["C", cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy],
				["Z"],
			];
			break;
		}
		default: {
			path = [["M", x1, y1], ["L", x2, y2]];
			if (item.shape === "arrow") {
				const angle = Math.atan2(y2 - y1, x2 - x1);
				const length = Math.min(8 + width * 3, Math.hypot(x2 - x1, y2 - y1));
				const tip = (offset: number): [number, number] => [
					x2 - length * Math.cos(angle + offset),
					y2 - length * Math.sin(angle + offset),
				];
				path.push(["M", ...tip(0.45)], ["L", x2, y2], ["L", ...tip(-0.45)]);
			}
		}
	}
	return { path, paint: "stroke", width, opacity: 1 };
}

export function drawItem(item: StrokeItem | ShapeItem): Drawing {
	return item.type === "stroke" ? drawStroke(item) : drawShape(item);
}

export function toSvgPath(path: PathCommand[]): string {
	return path.map(([command, ...numbers]) => command + numbers.map(round).join(" ")).join("");
}

/** Bounding box. The height of a text depends on its rendering and is passed in. */
export function itemBounds(item: Item, textHeight = 0): Rect {
	switch (item.type) {
		case "stroke": {
			let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
			for (const [x, y] of item.points) {
				left = Math.min(left, x);
				right = Math.max(right, x);
				top = Math.min(top, y);
				bottom = Math.max(bottom, y);
			}
			const pad = item.width / 2;
			return { x: left - pad, y: top - pad, w: right - left + item.width, h: bottom - top + item.width };
		}
		case "shape":
			return {
				x: Math.min(item.x1, item.x2),
				y: Math.min(item.y1, item.y2),
				w: Math.abs(item.x2 - item.x1),
				h: Math.abs(item.y2 - item.y1),
			};
		case "text":
			return { x: item.x, y: item.y, w: item.w, h: textHeight || item.size * 1.25 };
		case "image":
			return { x: item.x, y: item.y, w: item.w, h: item.h };
	}
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
	return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

export function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
	const dx = bx - ax;
	const dy = by - ay;
	const lengthSquared = dx * dx + dy * dy;
	const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared));
	return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/** True if the point touches the visible part of an item, not just its bounding box. */
export function hitItem(item: Item, x: number, y: number, tolerance: number, textHeight = 0): boolean {
	const box = itemBounds(item, textHeight);
	const inside = rectsOverlap(box, { x: x - tolerance, y: y - tolerance, w: 2 * tolerance, h: 2 * tolerance });
	if (!inside) return false;
	if (item.type === "text" || item.type === "image") return true;
	const reach = tolerance + item.width / 2;
	if (item.type === "stroke") {
		const { points } = item;
		if (points.length === 1) return Math.hypot(x - points[0][0], y - points[0][1]) <= reach;
		return points.some((p, i) => i > 0 && distanceToSegment(x, y, points[i - 1][0], points[i - 1][1], p[0], p[1]) <= reach);
	}
	const { x1, y1, x2, y2 } = item;
	if (item.shape === "rect") {
		return (
			distanceToSegment(x, y, x1, y1, x2, y1) <= reach ||
			distanceToSegment(x, y, x2, y1, x2, y2) <= reach ||
			distanceToSegment(x, y, x2, y2, x1, y2) <= reach ||
			distanceToSegment(x, y, x1, y2, x1, y1) <= reach
		);
	}
	if (item.shape === "ellipse") {
		const rx = Math.max(box.w / 2, 0.01);
		const ry = Math.max(box.h / 2, 0.01);
		const nx = (x - box.x - rx) / rx;
		const ny = (y - box.y - ry) / ry;
		const radius = Math.hypot(nx, ny);
		if (radius === 0) return Math.min(rx, ry) <= reach;
		// distance along the ray from the center to the outline
		return Math.hypot(nx * rx, ny * ry) * Math.abs(1 - 1 / radius) <= reach;
	}
	return distanceToSegment(x, y, x1, y1, x2, y2) <= reach;
}

/** Removes points that add nothing visible, to keep the files small. */
export function thinPoints(points: [number, number, number][], minDistance: number): [number, number, number][] {
	const result: [number, number, number][] = [];
	points.forEach((point, i) => {
		const last = result[result.length - 1];
		if (last && i < points.length - 1 && Math.hypot(point[0] - last[0], point[1] - last[1]) < minDistance) return;
		result.push([round(point[0]), round(point[1]), round(point[2])]);
	});
	return result;
}

export function snap(value: number, origin: number, spacing: number): number {
	return origin + Math.round((value - origin) / spacing) * spacing;
}

/** Scales an item from one box to another. Text keeps its font size and only changes its width. */
export function resizeItem<T extends Item>(item: T, from: Rect, to: Rect): T {
	const sx = from.w > 0 ? to.w / from.w : 1;
	const sy = from.h > 0 ? to.h / from.h : 1;
	const x = (value: number) => round(to.x + (value - from.x) * sx);
	const y = (value: number) => round(to.y + (value - from.y) * sy);
	switch (item.type) {
		case "stroke":
			return { ...item, points: item.points.map(([px, py, p]) => [x(px), y(py), p]) };
		case "shape":
			return { ...item, x1: x(item.x1), y1: y(item.y1), x2: x(item.x2), y2: y(item.y2) };
		case "text":
			return { ...item, w: round(to.w) };
		case "image":
			return { ...item, x: round(to.x), y: round(to.y), w: round(to.w), h: round(to.h) };
	}
}
