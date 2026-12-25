import type { Extension } from "@codemirror/state";
import { drawItem, hitItem, itemBounds, rectsOverlap, resizeItem, snap, thinPoints, toSvgPath } from "../core/geometry";
import { type Item, moveItem, newId, type PaperStyle, type Rect, type ShapeKind, type TextItem } from "../core/model";
import type { InkleafSettings } from "../settings";
import type { InkFile } from "./store";
import { TextEditor } from "./text-editor";

const SVG = "http://www.w3.org/2000/svg";
const MIN_SIZE = 12;

/** What a surface needs to know about the page or note it lies on. */
export interface SurfaceHost {
	readonly file: InkFile;
	readonly settings: InkleafSettings;
	readonly active: boolean;
	readonly selection: Set<string>;
	readonly editorExtensions: Extension[];
	autoColor: string;
	select(ids: Iterable<string>): void;
	saveSettings(): void;
	toolChanged(): void;
	renderText(item: TextItem, element: HTMLElement): void;
	imageUrl(path: string): string | null;
	/** Scrolls the content, used for touch input that does not draw. */
	scrollBy(dx: number, dy: number): void;
	/** True once a pen was used. Fingers scroll from then on. */
	penSeen: boolean;
}

/** Position of an item on the surface: PDF pages use the page, notes the anchor line. */
export interface SurfaceSpace {
	owns(item: Item): boolean;
	/** Offset of the coordinates of an item, null while its place is not rendered. */
	origin(item: Item): { x: number; y: number } | null;
	/** Turns an item in surface coordinates into its stored form. */
	place(item: Item): Item;
	paper(): { style: PaperStyle; x: number; y: number };
	/** Width available for new text. */
	textWidth(x: number): number;
}

interface Rendered {
	item: Item;
	element: HTMLElement | SVGElement;
	color: string;
	version: number;
}

type Point = { x: number; y: number };

export class Surface {
	readonly element: HTMLElement;
	private stage: HTMLElement;
	private images: SVGGElement;
	private drawings: SVGGElement;
	private live: SVGPathElement;
	private texts: HTMLElement;
	private frame: HTMLElement;
	private rendered = new Map<string, Rendered>();
	/** Changed copies shown while dragging, before they are committed. */
	private overrides = new Map<string, Item>();
	private editor: { id: string; element: HTMLElement; editor: TextEditor; item: TextItem } | null = null;
	private gesture: { pointer: number; move(event: PointerEvent): void; end(cancelled: boolean): void } | null = null;
	private version = 0;
	scale = 1;

	constructor(
		private host: SurfaceHost,
		readonly space: SurfaceSpace,
		parent: HTMLElement,
	) {
		this.element = parent.createDiv({ cls: "inkleaf-layer" });
		this.element.tabIndex = -1;
		this.stage = this.element.createDiv({ cls: "inkleaf-stage" });
		const svg = this.stage.appendChild(parent.ownerDocument.createElementNS(SVG, "svg"));
		this.images = svg.appendChild(parent.ownerDocument.createElementNS(SVG, "g"));
		this.drawings = svg.appendChild(parent.ownerDocument.createElementNS(SVG, "g"));
		this.live = svg.appendChild(parent.ownerDocument.createElementNS(SVG, "path"));
		this.texts = this.stage.createDiv();
		this.frame = this.element.createDiv({ cls: "inkleaf-frame" });
		this.frame.createDiv({ cls: "inkleaf-handle" });
		this.frame.hide();
		this.element.addEventListener("pointerdown", (event) => this.pointerDown(event));
		this.element.addEventListener("pointermove", (event) => {
			if (event.pointerId === this.gesture?.pointer) this.gesture.move(event);
		});
		const end = (cancelled: boolean) => (event: PointerEvent) => {
			if (event.pointerId !== this.gesture?.pointer) return;
			const gesture = this.gesture;
			this.gesture = null;
			gesture.end(cancelled);
		};
		this.element.addEventListener("pointerup", end(false));
		this.element.addEventListener("pointercancel", end(true));
		this.element.addEventListener("dblclick", (event) => {
			const hit = this.active && this.hit(this.point(event));
			if (hit && hit.type === "text") this.edit(hit);
		});
	}

	private get active(): boolean {
		return this.host.active;
	}

	destroy(): void {
		this.finishEditing();
		this.element.remove();
	}

	finishEditing(): void {
		this.editor?.editor.close();
	}

	/** Draws every text again, for example after the theme changed. */
	invalidate(): void {
		this.version++;
		this.render();
	}

	get items(): Item[] {
		return this.host.file.items.filter((item) => this.space.owns(item)).map((item) => this.overrides.get(item.id) ?? item);
	}

	render(): void {
		this.element.toggleClass("is-active", this.active);
		this.element.dataset.tool = this.active ? this.host.settings.tool : "";
		this.stage.style.transform = this.scale === 1 ? "" : `scale(${this.scale})`;
		this.renderPaper();

		const seen = new Set<string>();
		const next = { image: 0, draw: 0, text: 0 };
		for (const item of this.items) {
			const origin = this.space.origin(item);
			if (!origin) continue;
			seen.add(item.id);
			const element = this.renderItem(item, origin);
			const [parent, kind] =
				item.type === "image" ? ([this.images, "image"] as const) : item.type === "text" ? ([this.texts, "text"] as const) : ([this.drawings, "draw"] as const);
			const position = next[kind]++;
			if (parent.children[position] !== element) parent.insertBefore(element, parent.children[position] ?? null);
		}
		for (const [id, entry] of this.rendered) {
			if (seen.has(id)) continue;
			entry.element.remove();
			this.rendered.delete(id);
		}
		this.renderFrame();
		this.placeEditor();
	}

	private renderPaper(): void {
		const { style, x, y } = this.space.paper();
		const { element } = this;
		element.dataset.paper = style;
		const spacing = this.host.settings.spacing * this.scale;
		element.style.setProperty("--inkleaf-spacing", `${spacing}px`);
		element.style.setProperty("--inkleaf-paper-x", `${x * this.scale}px`);
		element.style.setProperty("--inkleaf-paper-y", `${y * this.scale}px`);
	}

	private color(color: string): string {
		return color === "auto" ? this.host.autoColor : color;
	}

	private renderItem(item: Item, origin: Point): Element {
		const color = "color" in item ? this.color(item.color) : "";
		let entry = this.rendered.get(item.id);
		const doc = this.element.ownerDocument;
		if (!entry || entry.item !== item || entry.color !== color || (item.type === "text" && entry.version !== this.version)) {
			const old = entry && entry.item.type === item.type ? entry.element : null;
			if (entry && !old) entry.element.remove();
			let element: HTMLElement | SVGElement;
			if (item.type === "text") {
				const div = (old as HTMLElement) ?? doc.createElement("div");
				div.className = "inkleaf-text";
				div.style.width = `${item.w}px`;
				div.style.fontSize = `${item.size}px`;
				div.style.color = color;
				const previous = entry?.item.type === "text" ? entry.item : null;
				// moving a text must not render its Markdown again
				if (!previous || previous.text !== item.text || previous.w !== item.w || previous.size !== item.size || entry?.version !== this.version) {
					div.replaceChildren();
					this.host.renderText(item, div);
				}
				element = div;
			} else if (item.type === "image") {
				const image = (old as SVGImageElement) ?? doc.createElementNS(SVG, "image");
				const url = this.host.imageUrl(item.path);
				if (url && image.getAttribute("href") !== url) image.setAttribute("href", url);
				image.setAttribute("preserveAspectRatio", "none");
				for (const [name, value] of Object.entries({ x: item.x, y: item.y, width: item.w, height: item.h })) image.setAttribute(name, String(value));
				element = image;
			} else {
				const path = (old as SVGPathElement) ?? doc.createElementNS(SVG, "path");
				this.paint(path, item);
				element = path;
			}
			entry = { item, element, color, version: this.version };
			this.rendered.set(item.id, entry);
		}
		if (item.type === "text") {
			const div = entry.element as HTMLElement;
			div.style.left = `${origin.x + item.x}px`;
			div.style.top = `${origin.y + item.y}px`;
			div.style.visibility = this.editor?.id === item.id ? "hidden" : "";
		} else {
			entry.element.setAttribute("transform", `translate(${origin.x} ${origin.y})`);
		}
		return entry.element;
	}

	private paint(path: SVGPathElement, item: Item): void {
		if (item.type !== "stroke" && item.type !== "shape") return;
		const drawing = drawItem(item);
		const color = this.color(item.color);
		path.setAttribute("d", toSvgPath(drawing.path));
		path.setAttribute("fill", drawing.paint === "fill" ? color : "none");
		path.setAttribute("stroke", drawing.paint === "stroke" ? color : "none");
		path.setAttribute("stroke-width", String(drawing.width));
		path.setAttribute("opacity", String(drawing.opacity));
	}

	/** Box in surface coordinates. */
	bounds(item: Item): Rect | null {
		const origin = this.space.origin(item);
		if (!origin) return null;
		const element = this.rendered.get(item.id)?.element;
		const height = item.type === "text" && element ? (element as HTMLElement).offsetHeight : 0;
		const box = itemBounds(item, height);
		return { ...box, x: box.x + origin.x, y: box.y + origin.y };
	}

	private selectionBounds(): Rect | null {
		let box: Rect | null = null;
		for (const item of this.items) {
			if (!this.host.selection.has(item.id)) continue;
			const other = this.bounds(item);
			if (!other) continue;
			if (!box) box = { ...other };
			else {
				const right = Math.max(box.x + box.w, other.x + other.w);
				const bottom = Math.max(box.y + box.h, other.y + other.h);
				box.x = Math.min(box.x, other.x);
				box.y = Math.min(box.y, other.y);
				box.w = right - box.x;
				box.h = bottom - box.y;
			}
		}
		return box;
	}

	private renderFrame(box: Rect | null = this.active ? this.selectionBounds() : null, marquee = false): void {
		this.frame.toggle(!!box && !this.editor);
		this.frame.toggleClass("is-marquee", marquee);
		if (!box) return;
		const pad = marquee ? 0 : 4;
		Object.assign(this.frame.style, {
			left: `${box.x * this.scale - pad}px`,
			top: `${box.y * this.scale - pad}px`,
			width: `${box.w * this.scale + 2 * pad}px`,
			height: `${box.h * this.scale + 2 * pad}px`,
		});
	}

	private point(event: MouseEvent): Point {
		const rect = this.element.getBoundingClientRect();
		return { x: (event.clientX - rect.left) / this.scale, y: (event.clientY - rect.top) / this.scale };
	}

	private snapped(point: Point, event: MouseEvent): Point {
		const paper = this.space.paper();
		const { snap: enabled, spacing } = this.host.settings;
		if (!enabled || paper.style === "none" || event.altKey) return point;
		return { x: paper.style === "ruled" ? point.x : snap(point.x, paper.x, spacing), y: snap(point.y, paper.y, spacing) };
	}

	/** Topmost item under a point. */
	private hit(point: Point, filter: (item: Item) => boolean = () => true): Item | null {
		const tolerance = 6 / this.scale;
		const layer = { image: 0, stroke: 1, shape: 1, text: 2 };
		let best: Item | null = null;
		for (const item of this.items) {
			const origin = this.space.origin(item);
			if (!origin || !filter(item)) continue;
			const height = item.type === "text" ? this.bounds(item)!.h : 0;
			if (!hitItem(item, point.x - origin.x, point.y - origin.y, tolerance, height)) continue;
			if (!best || layer[item.type] >= layer[best.type]) best = item;
		}
		return best;
	}

	private pointerDown(event: PointerEvent): void {
		if (!this.active || (event.target as Element).closest(".inkleaf-editor")) return;
		if (event.pointerType === "pen") this.host.penSeen = true;
		if (this.gesture) return;
		// middle button and context menu stay with Obsidian, the eraser end of a pen reports button 5
		if (event.button !== 0 && event.button !== 5) return;
		event.preventDefault();
		event.stopPropagation();
		if (this.editor) {
			this.finishEditing();
			return;
		}
		this.element.focus({ preventScroll: true });
		this.element.setPointerCapture(event.pointerId);
		if (event.pointerType === "touch" && (this.host.penSeen || !this.host.settings.fingerDrawing)) {
			this.startScroll(event);
			return;
		}
		const tool = event.button === 5 ? "eraser" : this.host.settings.tool;
		switch (tool) {
			case "pen":
			case "highlighter":
				this.startStroke(event, tool);
				break;
			case "eraser":
				this.startErase(event);
				break;
			case "select":
				this.startSelect(event);
				break;
			case "text":
				this.startText(event);
				break;
			default:
				this.startShape(event, tool);
		}
	}

	private startScroll(event: PointerEvent): void {
		let { clientX, clientY } = event;
		this.gesture = {
			pointer: event.pointerId,
			move: (next) => {
				this.host.scrollBy(clientX - next.clientX, clientY - next.clientY);
				({ clientX, clientY } = next);
			},
			end: () => {},
		};
	}

	private startStroke(event: PointerEvent, tool: "pen" | "highlighter"): void {
		const { settings } = this.host;
		const pressure = (e: PointerEvent) => (e.pointerType === "pen" && e.pressure > 0 ? e.pressure : 0.5);
		const read = (e: PointerEvent): [number, number, number] => {
			const { x, y } = this.point(e);
			return [x, y, pressure(e)];
		};
		let points = [read(event)];
		const item = (): Item => ({
			id: "live",
			type: "stroke",
			tool,
			color: tool === "pen" ? settings.color : settings.highlightColor,
			width: tool === "pen" ? settings.penWidth : settings.highlightWidth,
			points,
		});
		this.paint(this.live, item());
		this.gesture = {
			pointer: event.pointerId,
			move: (next) => {
				if (next.shiftKey) points = [points[0], read(next)];
				else {
					const events = next.getCoalescedEvents?.() ?? [];
					for (const e of events.length ? events : [next]) points.push(read(e));
				}
				this.paint(this.live, item());
			},
			end: (cancelled) => {
				this.live.removeAttribute("d");
				if (cancelled) return;
				points = thinPoints(points, 0.6 / this.scale);
				this.add(item());
			},
		};
	}

	private startShape(event: PointerEvent, shape: ShapeKind): void {
		const { settings } = this.host;
		const start = this.snapped(this.point(event), event);
		let end = start;
		const item = (): Item => ({
			id: "live",
			type: "shape",
			shape,
			color: settings.color,
			width: settings.penWidth,
			x1: start.x,
			y1: start.y,
			x2: end.x,
			y2: end.y,
		});
		this.gesture = {
			pointer: event.pointerId,
			move: (next) => {
				end = this.snapped(this.point(next), next);
				if (next.shiftKey) {
					const dx = end.x - start.x;
					const dy = end.y - start.y;
					if (shape === "rect" || shape === "ellipse") {
						const side = Math.max(Math.abs(dx), Math.abs(dy));
						end = { x: start.x + side * (Math.sign(dx) || 1), y: start.y + side * (Math.sign(dy) || 1) };
					} else {
						const angle = (Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * Math.PI) / 12;
						const length = Math.hypot(dx, dy);
						end = { x: start.x + length * Math.cos(angle), y: start.y + length * Math.sin(angle) };
					}
				}
				this.paint(this.live, item());
			},
			end: (cancelled) => {
				this.live.removeAttribute("d");
				if (!cancelled && Math.hypot(end.x - start.x, end.y - start.y) > 3) this.add(item());
			},
		};
	}

	private startErase(event: PointerEvent): void {
		const erased = new Set<string>();
		let last = this.point(event);
		const erase = (next: Point) => {
			const steps = Math.max(1, Math.ceil(Math.hypot(next.x - last.x, next.y - last.y) / (5 / this.scale)));
			for (let i = 1; i <= steps; i++) {
				const point = { x: last.x + ((next.x - last.x) * i) / steps, y: last.y + ((next.y - last.y) * i) / steps };
				for (let hit; (hit = this.hit(point, (item) => (item.type === "stroke" || item.type === "shape") && !erased.has(item.id))); ) {
					erased.add(hit.id);
					this.rendered.get(hit.id)?.element.setAttribute("opacity", "0.1");
				}
			}
			last = next;
		};
		erase(last);
		this.gesture = {
			pointer: event.pointerId,
			move: (next) => erase(this.point(next)),
			end: (cancelled) => {
				for (const id of erased) {
					this.rendered.get(id)?.element.remove();
					this.rendered.delete(id);
				}
				if (cancelled || !erased.size) this.render();
				else this.host.file.commit(this.host.file.items.filter((item) => !erased.has(item.id)));
			},
		};
	}

	private startText(event: PointerEvent): void {
		const start = this.point(event);
		this.gesture = {
			pointer: event.pointerId,
			move: () => {},
			end: (cancelled) => {
				if (cancelled) return;
				const hit = this.hit(start, (item) => item.type === "text");
				if (hit?.type === "text") {
					this.edit(hit);
					return;
				}
				const { color, textSize } = this.host.settings;
				// text sits on the line it was started at
				const paper = this.space.paper().style !== "none";
				const at = paper ? this.snapped(start, event) : { x: start.x, y: start.y - textSize * 0.6 };
				this.edit({ id: newId(), type: "text", x: at.x, y: at.y, w: this.space.textWidth(at.x), size: textSize, color, text: "" }, true);
			},
		};
	}

	private startSelect(event: PointerEvent): void {
		const { host } = this;
		const start = this.point(event);
		if ((event.target as Element).hasClass("inkleaf-handle")) {
			this.startResize(event);
			return;
		}
		const hit = this.hit(start);
		if (!hit) {
			const kept = event.shiftKey ? [...host.selection] : [];
			host.select(kept);
			this.gesture = {
				pointer: event.pointerId,
				move: (next) => {
					const now = this.point(next);
					const box = { x: Math.min(start.x, now.x), y: Math.min(start.y, now.y), w: Math.abs(now.x - start.x), h: Math.abs(now.y - start.y) };
					const inside = this.items.filter((item) => {
						const bounds = this.bounds(item);
						return bounds && rectsOverlap(bounds, box);
					});
					host.select([...kept, ...inside.map((item) => item.id)]);
					this.renderFrame(box, true);
				},
				end: () => this.renderFrame(),
			};
			return;
		}
		if (event.shiftKey) {
			const ids = new Set(host.selection);
			if (!ids.delete(hit.id)) ids.add(hit.id);
			host.select(ids);
		} else if (!host.selection.has(hit.id)) host.select([hit.id]);
		const moving = this.items.filter((item) => host.selection.has(item.id));
		this.dragItems(event, moving, (item, next) => {
			const now = this.point(next);
			let dx = now.x - start.x;
			let dy = now.y - start.y;
			if (hit.type === "text" || hit.type === "image") {
				// align the item under the pointer, the others keep their distance to it
				const origin = this.space.origin(hit)!;
				const corner = { x: origin.x + hit.x + dx, y: origin.y + hit.y + dy };
				const aligned = this.snapped(corner, next);
				dx += aligned.x - corner.x;
				dy += aligned.y - corner.y;
			}
			return moveItem(item, dx, dy);
		});
	}

	private startResize(event: PointerEvent): void {
		const box = this.selectionBounds();
		if (!box) return;
		const items = this.items.filter((item) => this.host.selection.has(item.id));
		const keepRatio = items.some((item) => item.type === "image" || item.type === "stroke");
		this.dragItems(event, items, (item, next) => {
			const now = this.snapped(this.point(next), next);
			const to = { ...box, w: Math.max(MIN_SIZE, now.x - box.x), h: Math.max(MIN_SIZE, now.y - box.y) };
			if (keepRatio !== next.shiftKey) {
				const factor = Math.max(to.w / Math.max(box.w, 1), to.h / Math.max(box.h, 1));
				to.w = box.w * factor;
				to.h = box.h * factor;
			}
			if (box.w < 1) to.w = box.w;
			if (box.h < 1) to.h = box.h;
			const origin = this.space.origin(item) ?? { x: 0, y: 0 };
			const shift = (rect: Rect) => ({ ...rect, x: rect.x - origin.x, y: rect.y - origin.y });
			return resizeItem(item, shift(box), shift(to));
		});
	}

	private dragItems(event: PointerEvent, items: Item[], change: (item: Item, event: PointerEvent) => Item): void {
		let moved = false;
		const { clientX, clientY } = event;
		this.gesture = {
			pointer: event.pointerId,
			move: (next) => {
				if (!moved && Math.hypot(next.clientX - clientX, next.clientY - clientY) < 3) return;
				moved = true;
				for (const item of items) this.overrides.set(item.id, change(item, next));
				this.render();
			},
			end: (cancelled) => {
				const changed = new Map(this.overrides);
				this.overrides.clear();
				if (cancelled || !moved) {
					this.render();
					return;
				}
				this.host.file.commit(
					this.host.file.items.map((item) => {
						const result = changed.get(item.id);
						return result ? this.space.place(this.toSurface(result)) : item;
					}),
				);
			},
		};
	}

	/** Item with its coordinates relative to the surface instead of its anchor. */
	toSurface(item: Item): Item {
		const origin = this.space.origin(item) ?? { x: 0, y: 0 };
		return moveItem(item, origin.x, origin.y);
	}

	/** Adds an item given in surface coordinates. */
	add(item: Item): Item {
		const placed = this.space.place(moveItem({ ...item, id: newId() }, 0, 0));
		this.host.file.commit([...this.host.file.items, placed]);
		return placed;
	}

	edit(item: TextItem, created = false): void {
		this.finishEditing();
		this.host.select([]);
		const element = this.element.createDiv({ cls: "inkleaf-editor" });
		const target = created ? (this.space.place(item) as TextItem) : item;
		const editor = new TextEditor(element, item.text, this.host.editorExtensions, (text) => {
			const focused = element.contains(element.ownerDocument.activeElement) || element.ownerDocument.activeElement === element.ownerDocument.body;
			element.remove();
			this.editor = null;
			if (focused && this.active) this.element.focus({ preventScroll: true });
			const { file } = this.host;
			const clean = text.trimEnd();
			const existing = file.items.find((other) => other.id === item.id);
			if (created && clean) file.commit([...file.items, { ...target, text: clean }]);
			else if (existing && !clean) file.commit(file.items.filter((other) => other !== existing));
			else if (existing?.type === "text" && existing.text !== clean) {
				file.commit(file.items.map((other) => (other === existing ? { ...existing, text: clean } : other)));
			} else this.render();
		});
		this.editor = { id: item.id, element, editor, item: target };
		this.render();
	}

	private placeEditor(): void {
		if (!this.editor) return;
		const { element, item } = this.editor;
		const origin = this.space.origin(item);
		if (!origin) return;
		Object.assign(element.style, {
			left: `${(origin.x + item.x) * this.scale}px`,
			top: `${(origin.y + item.y) * this.scale}px`,
			width: `${item.w * this.scale}px`,
			fontSize: `${item.size * this.scale}px`,
			color: this.color(item.color),
		});
	}
}
