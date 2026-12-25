import { FileView, loadPdfJs, MarkdownRenderer, MarkdownView, Notice, Plugin, TFile, TFolder, type WorkspaceLeaf } from "obsidian";
import { PAPER_STYLES, type TextItem } from "./core/model";
import { exportPdf, type ExportImage, type PageTransform, type TextRaster } from "./core/pdf-export";
import type { LayerView } from "./ink/layer";
import { NoteLayer, noteEditorExtension } from "./ink/note-layer";
import { PdfLayer } from "./ink/pdf-layer";
import { InkStore } from "./ink/store";
import { hasMath, imageToPng, PDF_FONT, rasterizeElement, rasterizePlainText } from "./ink/text-raster";
import { LatexSuggest, LatexSupport } from "./latex/editor";
import { DEFAULT_SETTINGS, type InkleafSettings, InkleafSettingTab } from "./settings";
import { Templates } from "./templates/ui";

export default class InkleafPlugin extends Plugin {
	declare settings: InkleafSettings;
	store!: InkStore;
	latex!: LatexSupport;
	templates!: Templates;
	readonly layers = new Map<FileView, LayerView>();
	penSeen = false;

	async onload(): Promise<void> {
		this.settings = { ...DEFAULT_SETTINGS, ...((await this.loadData()) as Partial<InkleafSettings> | null) };
		this.settings.latexUsage = { ...this.settings.latexUsage };
		this.store = new InkStore(this.app);
		this.latex = new LatexSupport(this);
		this.templates = new Templates(this);
		void this.latex.load();

		this.addSettingTab(new InkleafSettingTab(this.app, this));
		this.registerEditorExtension([noteEditorExtension(), ...this.latex.editorExtensions()]);
		this.registerEditorSuggest(new LatexSuggest(this.latex));
		this.addCommands();
		this.addMenus();

		this.app.workspace.onLayoutReady(() => {
			for (const event of this.store.events()) this.registerEvent(event);
			const update = () => this.updateLayers();
			this.registerEvent(this.app.workspace.on("layout-change", update));
			this.registerEvent(this.app.workspace.on("active-leaf-change", update));
			this.registerEvent(this.app.workspace.on("file-open", update));
			this.registerEvent(this.app.vault.on("rename", () => window.setTimeout(update)));
			this.registerEvent(this.app.workspace.on("css-change", () => this.layers.forEach((layer) => layer.invalidate())));
			this.registerEvent(this.app.workspace.on("quit", (tasks) => tasks.addPromise(this.store.flush())));
			update();
		});
	}

	onunload(): void {
		for (const layer of this.layers.values()) layer.stop();
		this.layers.clear();
		void this.store.flush();
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		this.layers.forEach((layer) => layer.refresh());
	}

	/** Gives every open note and PDF its layer and removes those that are no longer shown. */
	private updateLayers(): void {
		const views = new Set<FileView>();
		this.app.workspace.iterateAllLeaves((leaf: WorkspaceLeaf) => {
			const { view } = leaf;
			if (!(view instanceof FileView) || !view.file) return;
			const isPdf = view.getViewType() === "pdf";
			if (!isPdf && !(view instanceof MarkdownView)) return;
			views.add(view);
			const { path } = view.file;
			const current = this.layers.get(view);
			if (current?.path === path) {
				current.refresh();
				return;
			}
			current?.stop();
			const layer = isPdf ? new PdfLayer(this, view, path) : new NoteLayer(this, view as MarkdownView, path);
			this.layers.set(view, layer);
			void layer.start();
		});
		for (const [view, layer] of this.layers) {
			if (views.has(view)) continue;
			layer.stop();
			this.layers.delete(view);
		}
	}

	private get activeLayer(): LayerView | undefined {
		const view = this.app.workspace.getActiveViewOfType(FileView);
		const layer = view ? this.layers.get(view) : undefined;
		return layer?.ready ? layer : undefined;
	}

	private addCommands(): void {
		const layerCommand = (id: string, name: string, icon: string, run: (layer: LayerView) => void, kind?: LayerView["kind"]) =>
			this.addCommand({
				id,
				name,
				icon,
				checkCallback: (checking) => {
					const layer = this.activeLayer;
					if (!layer || (kind && layer.kind !== kind)) return false;
					if (!checking) run(layer);
					return true;
				},
			});
		layerCommand("toggle-drawing", "Draw and write on this file", "pen-line", (layer) => layer.setActive(!layer.active));
		layerCommand("add-text", "Add free text", "type", (layer) => {
			layer.setActive(true);
			layer.setTool("text");
		});
		layerCommand("cycle-paper", "Switch paper: none, ruled, grid, dots", "grid", (layer) =>
			layer.setPaper(PAPER_STYLES[(PAPER_STYLES.indexOf(layer.paper) + 1) % PAPER_STYLES.length]),
		);
		layerCommand("export-pdf", "Export annotated copy of this PDF", "file-output", (layer) => void this.exportPdf(layer.path), "pdf");

		this.addCommand({
			id: "insert-template",
			name: "Insert template",
			icon: "layout-template",
			editorCallback: (_editor, context) => {
				if (context instanceof MarkdownView) this.templates.choose((template) => void this.templates.insert(template, context));
			},
		});
		this.addCommand({
			id: "new-from-template",
			name: "New note from template",
			icon: "file-plus-2",
			callback: () => this.templates.choose((template) => void this.templates.createNote(template)),
		});
		this.addCommand({
			id: "save-template",
			name: "Save note as template",
			icon: "save",
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(MarkdownView);
				if (!view?.file) return false;
				if (!checking) void this.templates.saveNote(view);
				return true;
			},
		});
		this.addCommand({
			id: "save-selection-template",
			name: "Save selection as template",
			icon: "save",
			editorCheckCallback: (checking, editor) => {
				if (!editor.somethingSelected()) return false;
				if (!checking) void this.templates.saveSelection(editor);
				return true;
			},
		});
		this.addRibbonIcon("file-plus-2", "New note from template", () => this.templates.choose((template) => void this.templates.createNote(template)));
	}

	private addMenus(): void {
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file) => {
				if (file instanceof TFolder) {
					menu.addItem((item) =>
						item
							.setTitle("New note from template")
							.setIcon("file-plus-2")
							.setSection("action-primary")
							.onClick(() => this.templates.choose((template) => void this.templates.createNote(template, file))),
					);
				} else if (file instanceof TFile && file.extension === "pdf") {
					menu.addItem((item) =>
						item
							.setTitle("Export annotated copy")
							.setIcon("file-output")
							.setSection("action")
							.onClick(() => void this.exportPdf(file.path)),
					);
				}
			}),
		);
		this.registerEvent(
			this.app.workspace.on("editor-menu", (menu, editor, context) => {
				if (!(context instanceof MarkdownView)) return;
				menu.addItem((item) =>
					item
						.setTitle("Insert template")
						.setIcon("layout-template")
						.onClick(() => this.templates.choose((template) => void this.templates.insert(template, context))),
				);
				if (editor.somethingSelected()) {
					menu.addItem((item) =>
						item
							.setTitle("Save selection as template")
							.setIcon("save")
							.onClick(() => void this.templates.saveSelection(editor)),
					);
				}
			}),
		);
	}

	/** Writes a copy of a PDF with its layer. The original file is only read. */
	async exportPdf(path: string): Promise<void> {
		const { vault, workspace } = this.app;
		const file = vault.getFileByPath(path);
		if (!file) return;
		const ink = await this.store.read(path);
		if (!ink?.items.length) {
			new Notice("There is nothing to export on this PDF yet.");
			return;
		}
		const notice = new Notice("Exporting PDF…", 0);
		try {
			const source = await vault.readBinary(file);
			const { bytes, skipped } = await exportPdf(source, ink.items, {
				transforms: await this.readTransforms(source),
				loadImage: (image) => this.loadImage(image),
				needsRaster: (item) => hasMath(item.text),
				rasterizeText: (item) => this.rasterizeText(item, path),
			});
			const folder = file.parent?.isRoot() === false ? file.parent.path + "/" : "";
			let target = `${folder}${file.basename} (annotated).pdf`;
			for (let i = 2; vault.getAbstractFileByPath(target); i++) target = `${folder}${file.basename} (annotated ${i}).pdf`;
			await vault.createBinary(target, bytes.slice().buffer);
			const missing = skipped.length ? ` ${skipped.length} item(s) could not be exported, for example because an image is missing.` : "";
			new Notice(`Saved as ${target}.${missing}`, 8000).messageEl.addEventListener("click", () => void workspace.openLinkText(target, "", "tab"));
		} catch (error) {
			console.error("Inkleaf: export failed", error);
			const encrypted = String(error).includes("encrypted");
			new Notice(encrypted ? "This PDF is encrypted and cannot be exported. Your layer is unchanged." : `The export failed: ${String(error)}`, 10000);
		} finally {
			notice.hide();
		}
	}

	private async readTransforms(source: ArrayBuffer): Promise<PageTransform[]> {
		const pdfjs = await loadPdfJs();
		// PDF.js takes ownership of the buffer
		const task = pdfjs.getDocument({ data: new Uint8Array(source.slice(0)) });
		try {
			const pdf = await task.promise;
			const transforms: PageTransform[] = [];
			for (let i = 1; i <= pdf.numPages; i++) transforms.push((await pdf.getPage(i)).getViewport({ scale: 1 }).transform as PageTransform);
			return transforms;
		} finally {
			await task.destroy();
		}
	}

	private async loadImage(path: string): Promise<ExportImage | null> {
		const file = this.app.vault.getFileByPath(path);
		if (!file) return null;
		const bytes = new Uint8Array(await this.app.vault.readBinary(file));
		if (bytes[0] === 0xff && bytes[1] === 0xd8) return { bytes, type: "jpg" };
		if (bytes[0] === 0x89 && bytes[1] === 0x50) return { bytes, type: "png" };
		// loaded from memory, since a canvas with content from the vault address cannot be read back
		const url = URL.createObjectURL(new Blob([bytes], { type: file.extension.toLowerCase() === "svg" ? "image/svg+xml" : "" }));
		try {
			const png = await imageToPng(url);
			return png && { bytes: png, type: "png" };
		} finally {
			URL.revokeObjectURL(url);
		}
	}

	private async rasterizeText(item: TextItem, path: string): Promise<TextRaster | null> {
		const color = item.color === "auto" ? "#000000" : item.color;
		if (!hasMath(item.text)) return rasterizePlainText(item, color);
		const holder = document.body.createDiv({ cls: "inkleaf-offscreen" });
		const element = holder.createDiv({ cls: "inkleaf-text" });
		Object.assign(element.style, { width: `${item.w}px`, fontSize: `${item.size}px`, color });
		try {
			await MarkdownRenderer.render(this.app, item.text, element, path, this);
			const css = `.inkleaf-text { font-family: ${PDF_FONT}; line-height: 1.25; } .inkleaf-text p { margin: 0 0 0.4em; }`;
			return await rasterizeElement(element, item.w, css);
		} finally {
			holder.remove();
		}
	}
}
