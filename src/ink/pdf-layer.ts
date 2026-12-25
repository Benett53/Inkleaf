import { debounce } from "obsidian";
import { LINE_HEIGHT } from "../core/pdf-export";
import { type Item, round, type TextItem } from "../core/model";
import { wrapText } from "../core/wrap";
import { LayerView } from "./layer";
import { Surface, type SurfaceSpace } from "./surface";
import { fontOf, hasMath, measureText } from "./text-raster";

interface Page {
	number: number;
	element: HTMLElement;
	width: number;
	height: number;
	surface: Surface;
}

/** Page size in points. PDF.js writes it into the style of the page element. */
function pageSize(element: HTMLElement): { width: number; height: number } | null {
	const read = (value: string) => Number(/\*\s*([\d.]+)px/.exec(value)?.[1]);
	const width = read(element.style.width);
	const height = read(element.style.height);
	return width > 0 && height > 0 ? { width, height } : null;
}

/** Puts a layer on every rendered page of the built-in PDF viewer. */
export class PdfLayer extends LayerView {
	readonly kind = "pdf";
	private pages = new Map<number, Page>();
	private observer: MutationObserver | null = null;
	private sizes = new ResizeObserver(() => this.refresh());

	get surfaces(): Surface[] {
		return [...this.pages.values()].map((page) => page.surface);
	}

	onload(): void {
		super.onload();
		const update = debounce(() => this.refresh(), 30);
		this.observer = new MutationObserver((records) => {
			const own = (node: Node) => node.instanceOf(Element) && !!node.closest(".inkleaf-layer");
			if (records.some((record) => !own(record.target))) update();
		});
		this.observer.observe(this.view.contentEl, { childList: true, subtree: true });
	}

	onunload(): void {
		this.observer?.disconnect();
		this.sizes.disconnect();
		super.onunload();
		this.pages.clear();
	}

	protected scroller(): HTMLElement | null {
		return this.view.contentEl.querySelector<HTMLElement>(".pdf-viewer-container");
	}

	protected sync(): void {
		// pages recolored by "adapt to theme" need light ink on dark ground
		const themed = !!this.view.contentEl.querySelector(".pdf-container.mod-themed, .pdfViewer.mod-themed");
		this.autoColor = themed ? "var(--text-normal)" : "#000000";
		const found = new Set<number>();
		for (const element of this.view.contentEl.findAll(".pdfViewer .page[data-page-number]")) {
			const number = Number(element.dataset.pageNumber);
			// pages that are not rendered yet have a preliminary size
			if (!element.querySelector(".canvasWrapper")) continue;
			const size = pageSize(element);
			if (!size) continue;
			found.add(number);
			let page = this.pages.get(number);
			if (!page || page.element !== element) {
				page?.surface.destroy();
				page = { number, element, ...size, surface: new Surface(this, this.space(number), element) };
				this.pages.set(number, page);
				this.sizes.observe(element);
			}
			Object.assign(page, size);
			// PDF.js empties the page element when it renders again
			if (page.surface.element.parentElement !== element) element.appendChild(page.surface.element);
			page.surface.scale = element.clientWidth / size.width;
		}
		for (const [number, page] of this.pages) {
			if (found.has(number)) continue;
			page.surface.destroy();
			this.sizes.unobserve(page.element);
			this.pages.delete(number);
		}
	}

	private space(number: number): SurfaceSpace {
		return {
			owns: (item) => item.page === number,
			origin: () => ({ x: 0, y: 0 }),
			place: (item): Item => ({ ...item, page: number }),
			paper: () => ({ style: this.paper, x: 0, y: 0 }),
			textWidth: (x) => round(Math.max(60, Math.min(240, (this.pages.get(number)?.width ?? 595) - x - 20))),
		};
	}

	renderText(item: TextItem, element: HTMLElement): void {
		if (hasMath(item.text)) {
			super.renderText(item, element);
			return;
		}
		element.addClass("is-plain");
		element.style.lineHeight = String(LINE_HEIGHT);
		const measure = measureText(fontOf(item.size));
		element.setText(wrapText(item.text, item.w, measure).join("\n"));
	}

	protected target(): { surface: Surface; x: number; y: number } | null {
		const container = this.scroller()?.getBoundingClientRect();
		if (!container) return null;
		const middle = container.top + container.height / 3;
		let best: { page: Page; distance: number; y: number } | null = null;
		for (const page of this.pages.values()) {
			const rect = page.element.getBoundingClientRect();
			const inside = Math.max(rect.top, Math.min(rect.bottom, middle));
			const distance = Math.abs(inside - middle);
			if (!best || distance < best.distance) best = { page, distance, y: (inside - rect.top) / page.surface.scale };
		}
		return best && { surface: best.page.surface, x: 60, y: Math.min(best.y, best.page.height - 60) };
	}
}
