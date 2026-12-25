import type { Extension } from "@codemirror/state";
import { Component, type FileView, FuzzySuggestModal, MarkdownRenderer, Notice, type TFile } from "obsidian";
import { type Item, moveItem, newId, type PaperStyle, type TextItem } from "../core/model";
import type InkleafPlugin from "../main";
import type { InkleafSettings, Tool } from "../settings";
import type { InkFile } from "./store";
import type { Surface, SurfaceHost } from "./surface";
import { Toolbar } from "./toolbar";

export const IMAGE_TYPES = ["png", "jpg", "jpeg", "webp", "gif", "svg", "bmp", "avif"];
const SHORTCUTS: Record<string, Tool> = { v: "select", t: "text", p: "pen", h: "highlighter", e: "eraser", l: "line", a: "arrow", r: "rect", o: "ellipse" };

/** Items copied with the layer active, shared by all panes. */
let clipboard: Item[] = [];

/** Connects the layer of a file with the view that shows it. */
export abstract class LayerView extends Component implements SurfaceHost {
	file!: InkFile;
	active = false;
	selection = new Set<string>();
	autoColor = "currentColor";
	private toolbar: Toolbar | null = null;
	private action: HTMLElement | null = null;
	private frame: number | null = null;
	private readonly listener = () => this.changed();

	constructor(
		readonly plugin: InkleafPlugin,
		readonly view: FileView,
		readonly path: string,
	) {
		super();
	}

	abstract readonly kind: "note" | "pdf";
	abstract readonly surfaces: Surface[];
	/** Brings surfaces in line with the view. Called at most once per frame. */
	protected abstract sync(): void;
	/** Surface that receives pasted and inserted items, and the visible point on it. */
	protected abstract target(): { surface: Surface; x: number; y: number } | null;
	protected abstract scroller(): HTMLElement | null;

	async start(): Promise<void> {
		this.file = await this.plugin.store.acquire(this.path);
		if (this.stopped) {
			this.plugin.store.release(this.file);
			return;
		}
		this.load();
	}

	private stopped = false;
	private started = false;

	onload(): void {
		this.started = true;
		this.file.listeners.add(this.listener);
		this.action = this.view.addAction("pen-line", "Draw and write (Inkleaf)", () => this.setActive(!this.active));
		this.registerDomEvent(this.view.containerEl, "keydown", (event) => this.keydown(event), { capture: true });
		this.registerDomEvent(this.view.containerEl, "paste", (event) => void this.paste(event), { capture: true });
		this.registerDomEvent(this.view.containerEl, "copy", (event) => this.copy(event, false), { capture: true });
		this.registerDomEvent(this.view.containerEl, "cut", (event) => this.copy(event, true), { capture: true });
		this.refresh();
	}

	stop(): void {
		if (this.stopped) return;
		this.stopped = true;
		if (this.started) this.unload();
	}

	onunload(): void {
		for (const surface of [...this.surfaces]) surface.destroy();
		this.file.listeners.delete(this.listener);
		if (this.frame !== null) window.cancelAnimationFrame(this.frame);
		this.toolbar?.destroy();
		this.action?.remove();
		this.plugin.store.release(this.file);
	}

	get settings(): InkleafSettings {
		return this.plugin.settings;
	}

	get editorExtensions(): Extension[] {
		return this.plugin.latex.textEditorExtensions();
	}

	get penSeen(): boolean {
		return this.plugin.penSeen;
	}

	set penSeen(value: boolean) {
		this.plugin.penSeen = value;
	}

	saveSettings(): void {
		void this.plugin.saveSettings();
	}

	get paper(): PaperStyle {
		return this.file.paper ?? (this.kind === "note" ? this.settings.paper : "none");
	}

	setPaper(paper: PaperStyle): void {
		this.file.setPaper(paper);
	}

	refresh(): void {
		if (this.frame !== null || !this.ready) return;
		this.frame = window.requestAnimationFrame(() => {
			this.frame = null;
			if (this.stopped) return;
			this.sync();
			for (const surface of this.surfaces) surface.render();
		});
	}

	/** False until the sidecar has been read, and after the view was closed. */
	get ready(): boolean {
		return this.started && !this.stopped;
	}

	invalidate(): void {
		this.refresh();
		for (const surface of this.surfaces) surface.invalidate();
	}

	private changed(): void {
		const ids = new Set(this.file.items.map((item) => item.id));
		for (const id of this.selection) if (!ids.has(id)) this.selection.delete(id);
		this.toolbar?.update();
		this.refresh();
	}

	setActive(active: boolean): void {
		if (this.active === active) return;
		if (active && this.file.error) {
			new Notice(`Inkleaf cannot edit this layer: ${this.file.error}`);
			return;
		}
		for (const surface of this.surfaces) surface.finishEditing();
		this.active = active;
		this.selection.clear();
		this.action?.toggleClass("is-active", active);
		if (active) {
			this.toolbar = new Toolbar(this);
			this.view.contentEl.before(this.toolbar.element);
			this.toolbar.element.focus({ preventScroll: true });
		} else {
			this.toolbar?.destroy();
			this.toolbar = null;
			void this.file.flush();
		}
		this.view.containerEl.toggleClass("inkleaf-active", active);
		this.refresh();
	}

	setTool(tool: Tool): void {
		this.settings.tool = tool;
		if (tool !== "select") this.selection.clear();
		this.saveSettings();
		this.toolChanged();
	}

	toolChanged(): void {
		this.plugin.layers.forEach((layer) => layer.toolbar?.update());
		this.refresh();
	}

	select(ids: Iterable<string>): void {
		this.selection = new Set(ids);
		this.toolbar?.update();
		this.refresh();
	}

	get selected(): Item[] {
		return this.file.items.filter((item) => this.selection.has(item.id));
	}

	changeSelected(change: (item: Item) => Item): void {
		if (!this.selection.size) return;
		this.file.commit(this.file.items.map((item) => (this.selection.has(item.id) ? change(item) : item)));
	}

	deleteSelected(): void {
		if (!this.selection.size) return;
		this.file.commit(this.file.items.filter((item) => !this.selection.has(item.id)));
	}

	renderText(item: TextItem, element: HTMLElement): void {
		void MarkdownRenderer.render(this.plugin.app, item.text, element, this.path, this).then(() => this.refresh());
	}

	imageUrl(path: string): string | null {
		const file = this.plugin.app.vault.getFileByPath(path);
		return file && this.plugin.app.vault.getResourcePath(file);
	}

	scrollBy(dx: number, dy: number): void {
		this.scroller()?.scrollBy(dx, dy);
	}

	/** True if a key press or paste is meant for the layer and not for an editor or input. */
	private hasFocus(target: EventTarget | null): boolean {
		return this.active && (target as Element | null)?.instanceOf(HTMLElement) === true && !!(target as HTMLElement).closest(".inkleaf-layer, .inkleaf-toolbar") && !(target as HTMLElement).closest(".inkleaf-editor, input, select");
	}

	private keydown(event: KeyboardEvent): void {
		if (!this.hasFocus(event.target)) return;
		const key = event.key.toLowerCase();
		const mod = event.ctrlKey || event.metaKey;
		if (mod && key === "z") event.shiftKey ? this.file.redo() : this.file.undo();
		else if (mod && key === "y") this.file.redo();
		else if (mod && key === "a") {
			this.setTool("select");
			this.select(this.file.items.map((item) => item.id));
		} else if (mod) return;
		else if (key === "delete" || key === "backspace") this.deleteSelected();
		else if (key === "escape") {
			if (this.selection.size) this.select([]);
			else this.setActive(false);
		} else if (key.startsWith("arrow") && this.selection.size) {
			const step = event.shiftKey ? 10 : 1;
			const [dx, dy] = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] }[key] ?? [0, 0];
			this.changeSelected((item) => moveItem(item, dx, dy));
		} else if (SHORTCUTS[key] && !event.altKey) this.setTool(SHORTCUTS[key]);
		else return;
		event.preventDefault();
		event.stopPropagation();
	}

	/** Copy of an item in surface coordinates, without its page or anchor. */
	private detached(item: Item): Item {
		const surface = this.surfaces.find(({ space }) => space.owns(item));
		const { page: _page, anchor: _anchor, ...rest } = surface ? surface.toSurface(item) : item;
		return rest as Item;
	}

	private copy(event: ClipboardEvent, cut: boolean): void {
		if (!this.hasFocus(event.target) || !this.selection.size) return;
		clipboard = this.selected.map((item) => this.detached(item));
		const text = clipboard.flatMap((item) => (item.type === "text" ? [item.text] : [])).join("\n\n");
		event.clipboardData?.setData("text/plain", text);
		event.clipboardData?.setData("application/x-inkleaf", "items");
		event.preventDefault();
		event.stopPropagation();
		if (cut) this.deleteSelected();
	}

	private async paste(event: ClipboardEvent): Promise<void> {
		const data = event.clipboardData;
		if (!data || !this.hasFocus(event.target)) return;
		event.preventDefault();
		event.stopPropagation();
		const image = [...data.files].find((file) => file.type.startsWith("image/"));
		if (image) {
			const extension = image.type.slice(6).replace("jpeg", "jpg").replace(/\+.*/, "");
			const { fileManager, vault } = this.plugin.app;
			const path = await fileManager.getAvailablePathForAttachment(`Pasted image ${window.moment().format("YYYYMMDDHHmmss")}.${extension}`, this.path);
			await this.insertImage(await vault.createBinary(path, await image.arrayBuffer()));
		} else if (data.types.includes("application/x-inkleaf")) this.insert(clipboard);
		else {
			const text = data.getData("text/plain").trimEnd();
			const target = text && this.target();
			if (!target) return;
			const { color, textSize } = this.settings;
			const item: TextItem = { id: newId(), type: "text", x: target.x, y: target.y, w: target.surface.space.textWidth(target.x), size: textSize, color, text };
			this.setTool("select");
			this.select([target.surface.add(item).id]);
		}
	}

	/** Inserts detached items slightly offset, so that copies do not hide their originals. */
	private insert(items: Item[]): void {
		const target = this.target();
		if (!target || !items.length) return;
		const placed = items.map((item) => target.surface.space.place({ ...moveItem(item, 12, 12), id: newId() }));
		this.file.commit([...this.file.items, ...placed]);
		this.setTool("select");
		this.select(placed.map((item) => item.id));
	}

	chooseImage(): void {
		new ImageModal(this).open();
	}

	async insertImage(file: TFile): Promise<void> {
		const url = this.plugin.app.vault.getResourcePath(file);
		const image = new Image();
		image.src = url;
		try {
			await image.decode();
		} catch {
			new Notice(`Inkleaf cannot display ${file.name}.`);
			return;
		}
		const target = this.target();
		if (!target) return;
		const width = image.naturalWidth || 200;
		const height = image.naturalHeight || 200;
		const scale = Math.min(1, 240 / width, 240 / height);
		const added = target.surface.add({ id: "", type: "image", x: target.x, y: target.y, w: width * scale, h: height * scale, path: file.path });
		this.setTool("select");
		this.select([added.id]);
	}

}

class ImageModal extends FuzzySuggestModal<TFile> {
	constructor(private layer: LayerView) {
		super(layer.plugin.app);
		this.setPlaceholder("Choose an image from the vault");
		this.emptyStateText = "No images in this vault. You can also paste one.";
	}

	getItems(): TFile[] {
		return this.app.vault
			.getFiles()
			.filter((file) => IMAGE_TYPES.includes(file.extension.toLowerCase()))
			.sort((a, b) => b.stat.mtime - a.stat.mtime);
	}

	getItemText(file: TFile): string {
		return file.path;
	}

	onChooseItem(file: TFile): void {
		void this.layer.insertImage(file);
	}
}
