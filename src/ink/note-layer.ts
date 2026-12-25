import { type Extension, type Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { MarkdownView } from "obsidian";
import { makeAnchor, resolveAnchor } from "../core/anchors";
import { itemBounds } from "../core/geometry";
import { type Item, moveItem, round } from "../core/model";
import type InkleafPlugin from "../main";
import { LayerView } from "./layer";
import { Surface, type SurfaceSpace } from "./surface";

/** Free room below the last item while the layer is active. */
const BOTTOM_ROOM = 400;

interface PreviewSection {
	el: HTMLElement;
	start?: { line: number };
}

/** The parts of Obsidian used here that are not in its public typings. */
interface InternalMarkdownView {
	editor: { cm?: EditorView };
	previewMode: { containerEl: HTMLElement; renderer?: { sections?: PreviewSection[]; previewEl?: HTMLElement; sizerEl?: HTMLElement } };
}

const editors = new WeakMap<EditorView, NoteLayer>();

export function noteEditorExtension(): Extension {
	return EditorView.updateListener.of((update) => {
		const layer = editors.get(update.view);
		if (!layer) return;
		if (update.docChanged) layer.documentChanged(update.startState.doc, update.state.doc, (position) => update.changes.mapPos(position, 1), update.changes);
		if (update.docChanged || update.geometryChanged || update.viewportChanged) layer.refresh();
	});
}

export class NoteLayer extends LayerView {
	readonly kind = "note";
	surfaces: Surface[] = [];
	private surface: Surface | null = null;
	private container: HTMLElement | null = null;
	private editor: EditorView | null = null;
	private observer: ResizeObserver | null = null;
	private sections: MutationObserver | null = null;
	private columnX = 0;
	private contentY = 0;

	constructor(
		plugin: InkleafPlugin,
		readonly markdown: MarkdownView,
		path: string,
	) {
		super(plugin, markdown, path);
	}

	private get internal(): InternalMarkdownView {
		return this.markdown as unknown as InternalMarkdownView;
	}

	onload(): void {
		super.onload();
		this.resolveAnchors();
	}

	onunload(): void {
		this.detach();
		super.onunload();
	}

	private detach(): void {
		this.observer?.disconnect();
		this.sections?.disconnect();
		if (this.editor) editors.delete(this.editor);
		this.editor = null;
		this.surface?.destroy();
		this.surface = null;
		this.surfaces = [];
		if (this.container) {
			delete this.container.dataset.inkleafPaper;
			this.container.removeClass("inkleaf-scroller");
		}
		this.container = null;
	}

	protected scroller(): HTMLElement | null {
		return this.container;
	}

	private findContainer(): HTMLElement | null {
		if (this.markdown.getMode() === "source") return this.internal.editor.cm?.scrollDOM ?? null;
		const { previewMode } = this.internal;
		return previewMode.renderer?.previewEl ?? previewMode.containerEl.querySelector<HTMLElement>(".markdown-preview-view");
	}

	private get sizer(): HTMLElement | null {
		return this.container?.querySelector<HTMLElement>(":scope > .cm-sizer, :scope > .markdown-preview-sizer") ?? null;
	}

	protected sync(): void {
		const container = this.findContainer();
		if (container !== this.container || !this.surface?.element.isConnected) {
			this.detach();
			if (!container) return;
			this.container = container;
			container.addClass("inkleaf-scroller");
			if (this.markdown.getMode() === "source") {
				this.editor = this.internal.editor.cm ?? null;
				if (this.editor) editors.set(this.editor, this);
			}
			this.surface = new Surface(this, this.space, container);
			this.surfaces = [this.surface];
			this.observer = new ResizeObserver(() => this.refresh());
			this.observer.observe(container);
			const { sizer } = this;
			if (sizer) {
				this.observer.observe(sizer);
				if (!this.editor) {
					this.sections = new MutationObserver(() => this.refresh());
					this.sections.observe(sizer, { childList: true });
				}
			}
		}
		if (!this.container || !this.surface) return;

		const { sizer } = this;
		const top = this.surface.element.getBoundingClientRect();
		const column = (this.editor?.contentDOM ?? sizer)?.getBoundingClientRect();
		this.columnX = column ? column.left - top.left : 0;
		this.contentY = this.editor ? this.editor.documentTop - top.top : (sizer?.getBoundingClientRect().top ?? top.top) - top.top;

		const spacing = this.settings.spacing;
		this.container.dataset.inkleafPaper = this.paper;
		this.container.style.setProperty("--inkleaf-spacing", `${spacing}px`);
		this.container.style.setProperty("--inkleaf-paper-x", `${this.columnX}px`);
		this.container.style.setProperty("--inkleaf-paper-y", `${this.contentY}px`);

		// the layer covers the note, and more if items lie below its end
		let height = (sizer?.offsetTop ?? 0) + (sizer?.offsetHeight ?? 0);
		for (const item of this.file.items) {
			const box = this.surface.bounds(item);
			if (box) height = Math.max(height, box.y + box.h + (this.active ? BOTTOM_ROOM : 24));
		}
		this.surface.element.style.height = `${Math.max(height, this.active ? this.container.clientHeight : 0)}px`;
	}

	/** Number and top edge of the line at a height, both in surface coordinates. */
	private lineAt(y: number): { line: number; top: number } | null {
		if (this.editor) {
			const block = this.editor.lineBlockAtHeight(Math.max(0, y - this.contentY));
			return { line: this.editor.state.doc.lineAt(block.from).number - 1, top: this.contentY + block.top };
		}
		let best: { line: number; top: number } | null = null;
		for (const section of this.previewSections()) {
			const top = this.topOf(section.el);
			if (!best || top <= y) best = { line: section.start!.line, top };
		}
		return best;
	}

	private lineTop(line: number): number | null {
		if (this.editor) {
			const { doc } = this.editor.state;
			const position = doc.line(Math.min(line + 1, doc.lines)).from;
			return this.contentY + this.editor.lineBlockAt(position).top;
		}
		const sections = this.previewSections();
		const all = this.allSections();
		// the section may be scrolled out and not be rendered at the moment
		const owner = all.filter((section) => section.start!.line <= line).pop() ?? all[0];
		if (!owner || !sections.includes(owner)) return null;
		const next = all[all.indexOf(owner) + 1];
		const lines = Math.max(1, (next?.start!.line ?? this.lines().count) - owner.start!.line);
		const offset = ((line - Math.min(line, owner.start!.line)) / lines) * owner.el.offsetHeight;
		return this.topOf(owner.el) + offset;
	}

	private previewSections(): PreviewSection[] {
		return this.allSections().filter((section) => section.el.isConnected);
	}

	/** Sections with note content, without the title at the top and the backlinks at the bottom. */
	private allSections(): PreviewSection[] {
		return this.internal.previewMode.renderer?.sections?.filter((section) => section.start && section.el && !section.el.hasClass("mod-ui")) ?? [];
	}

	private topOf(element: HTMLElement): number {
		return element.getBoundingClientRect().top - this.surface!.element.getBoundingClientRect().top;
	}

	private readonly space: SurfaceSpace = {
		owns: () => true,
		origin: (item) => {
			const top = this.lineTop(item.anchor?.line ?? 0);
			return top === null ? null : { x: this.columnX, y: top };
		},
		place: (item) => {
			const box = itemBounds(item);
			const at = this.lineAt(box.y) ?? { line: 0, top: this.contentY };
			const lines = this.lines();
			return { ...moveItem(item, -this.columnX, -at.top), anchor: makeAnchor(at.line, lines.text(at.line)) };
		},
		paper: () => ({ style: this.paper, x: this.columnX, y: this.contentY }),
		textWidth: (x) => {
			const right = this.columnX + ((this.editor?.contentDOM ?? this.sizer)?.clientWidth ?? 600);
			return round(Math.max(120, Math.min(320, (x < right ? right : (this.container?.clientWidth ?? 0) - 16) - x)));
		},
	};

	private lines(): { count: number; text(line: number): string } {
		const doc = this.internal.editor.cm?.state.doc;
		if (this.markdown.getMode() === "source" && doc) return { count: doc.lines, text: (line) => (line < doc.lines ? doc.line(line + 1).text : "") };
		const lines = this.markdown.getViewData().split("\n");
		return { count: lines.length, text: (line) => lines[line] ?? "" };
	}

	/** Finds the anchor lines again, in case the note was changed elsewhere. */
	private resolveAnchors(): void {
		const lines = this.lines();
		this.file.mapItems((item) => this.anchored(item, item.anchor ? resolveAnchor(item.anchor, lines.count, lines.text) : 0, lines.text));
		this.file.anchorText = this.markdown.getMode() === "source" ? (this.internal.editor.cm?.state.doc ?? null) : null;
	}

	private anchored(item: Item, line: number, text: (line: number) => string): Item {
		const anchor = makeAnchor(line, text(line));
		return item.anchor?.line === anchor.line && item.anchor.text === anchor.text ? item : { ...item, anchor };
	}

	/** Moves anchors along with the text while it is edited. */
	documentChanged(before: Text, after: Text, mapPosition: (position: number) => number, changes: { iterChanges(f: (fromA: number, toA: number) => void): void }): void {
		const { file } = this;
		if (this.markdown.file?.path !== this.path) return;
		// a second pane with the same note reports the same change
		if (file.anchorText && !before.eq(file.anchorText) && after.eq(file.anchorText)) return;
		let replaced = false;
		changes.iterChanges((from, to) => (replaced ||= from === 0 && to === before.length && to > 0));
		if (replaced || (file.anchorText && !before.eq(file.anchorText))) {
			this.resolveAnchors();
			return;
		}
		const text = (line: number) => after.line(line + 1).text;
		file.mapItems((item) => {
			const line = Math.min(item.anchor?.line ?? 0, before.lines - 1);
			return this.anchored(item, after.lineAt(mapPosition(before.line(line + 1).from)).number - 1, text);
		});
		file.anchorText = after;
	}

	protected target(): { surface: Surface; x: number; y: number } | null {
		if (!this.surface || !this.container) return null;
		return { surface: this.surface, x: this.columnX + 24, y: this.container.scrollTop + this.container.clientHeight / 3 };
	}
}
