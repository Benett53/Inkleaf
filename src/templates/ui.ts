import { type App, type Editor, FuzzySuggestModal, MarkdownView, Modal, normalizePath, Notice, parseYaml, Setting, type TFile, TFolder } from "obsidian";
import { makeAnchor } from "../core/anchors";
import { type InkDocument, newId, serializeDocument, sidecarPath } from "../core/model";
import type InkleafPlugin from "../main";
import { type Field, fillTemplate, findFields, generalize, splitProperties } from "./engine";

const INVALID_NAME = /[\\/:*?"<>|#^[\]]/g;

export class Templates {
	constructor(private plugin: InkleafPlugin) {}

	private get app(): App {
		return this.plugin.app;
	}

	private get folder(): string {
		return normalizePath(this.plugin.settings.templateFolder);
	}

	list(): TFile[] {
		const prefix = this.folder + "/";
		return this.app.vault
			.getMarkdownFiles()
			.filter((file) => file.path.startsWith(prefix))
			.sort((a, b) => a.path.localeCompare(b.path));
	}

	choose(action: (template: TFile) => void): void {
		if (!this.list().length) {
			new Notice(`There are no templates in "${this.folder}" yet. Use "Save note as template" to create one.`, 8000);
			return;
		}
		new TemplateModal(this.app, this.list(), this.folder, action).open();
	}

	/** Asks for the values of a template and fills it in. Null if the user cancels. */
	private async fill(template: TFile, title: string, folder: string, selection: string) {
		const { settings } = this.plugin;
		const source = await this.app.vault.read(template);
		const fields = findFields(source);
		const answers = fields.length ? await new FieldModal(this.app, template.basename, fields).ask() : {};
		if (!answers) return null;
		const now = window.moment();
		return fillTemplate(source, {
			title,
			folder,
			selection,
			answers,
			formatDate: (format) => now.format(format),
			dateFormat: settings.dateFormat,
			timeFormat: settings.timeFormat,
		});
	}

	async insert(template: TFile, view: MarkdownView): Promise<void> {
		const { editor, file } = view;
		if (!file) return;
		const filled = await this.fill(template, file.basename, file.parent?.name ?? "", editor.getSelection());
		if (!filled) return;
		const { properties, body } = splitProperties(filled.text);
		const removed = filled.text.length - body.length;
		const from = editor.getCursor("from");
		const start = editor.posToOffset(from);
		editor.replaceSelection(body);
		this.placeCursors(editor, start, filled.cursors.map((offset) => offset - removed), body.length);
		const ink = await this.plugin.store.read(template.path);
		if (ink?.items.length) {
			const shift = from.line - filled.text.slice(0, removed).split("\n").length + 1;
			const lines = editor.getValue().split("\n");
			const target = await this.plugin.store.acquire(file.path);
			target.commit([
				...target.items,
				...ink.items.map((item) => {
					const line = Math.max(0, Math.min((item.anchor?.line ?? 0) + shift, lines.length - 1));
					return { ...item, id: newId(), anchor: makeAnchor(line, lines[line]) };
				}),
			]);
			this.plugin.store.release(target);
		}
		if (properties.trim()) {
			// otherwise the editor and the properties would be written at the same time
			await view.save();
			await this.mergeProperties(file, properties);
		}
	}

	/** Adds properties of the template that the note does not have yet. */
	private async mergeProperties(file: TFile, properties: string): Promise<void> {
		let values: unknown;
		try {
			values = parseYaml(properties);
		} catch {
			new Notice("The properties of the template are not valid and were skipped.");
			return;
		}
		if (typeof values !== "object" || values === null) return;
		await this.app.fileManager.processFrontMatter(file, (target: Record<string, unknown>) => {
			for (const [key, value] of Object.entries(values as Record<string, unknown>)) {
				const current = target[key];
				if (current === undefined || current === null) target[key] = value;
				else if (Array.isArray(current) && Array.isArray(value)) target[key] = [...new Set([...current, ...value])];
			}
		});
	}

	private placeCursors(editor: Editor, start: number, cursors: number[], length: number): void {
		const offsets = cursors.filter((offset) => offset >= 0);
		const positions = (offsets.length ? offsets : [length]).map((offset) => editor.offsetToPos(start + offset));
		editor.setSelections(positions.map((position) => ({ anchor: position, head: position })));
		editor.focus();
	}

	async createNote(template: TFile, folder?: TFolder): Promise<void> {
		const title = await new NameModal(this.app, "New note from template", "Create", window.moment().format("YYYY-MM-DD") + " " + template.basename).ask();
		if (!title) return;
		const parent = folder ?? (await this.newNoteFolder());
		const filled = await this.fill(template, title.name, parent.isRoot() ? "" : parent.name, "");
		if (!filled) return;
		const path = this.freePath(parent.path, title.name);
		const file = await this.app.vault.create(path, filled.text);
		await this.copyLayer(template.path, path, filled.text);
		const leaf = this.app.workspace.getLeaf(false);
		await leaf.openFile(file, { state: { mode: "source" } });
		if (leaf.view instanceof MarkdownView) this.placeCursors(leaf.view.editor, 0, filled.cursors, filled.text.length);
	}

	private async newNoteFolder(): Promise<TFolder> {
		const setting = this.plugin.settings.newNoteFolder.trim();
		if (setting) return this.ensureFolder(normalizePath(setting));
		return this.app.fileManager.getNewFileParent(this.app.workspace.getActiveFile()?.path ?? "");
	}

	private async ensureFolder(path: string): Promise<TFolder> {
		const existing = this.app.vault.getAbstractFileByPath(path);
		if (existing instanceof TFolder) return existing;
		return this.app.vault.createFolder(path);
	}

	/** Path that is not taken, with a number appended if necessary. */
	private freePath(folder: string, name: string, extension = "md"): string {
		const base = normalizePath(`${folder}/${name}`);
		let path = `${base}.${extension}`;
		for (let i = 1; this.app.vault.getAbstractFileByPath(path); i++) path = `${base} ${i}.${extension}`;
		return path;
	}

	private async copyLayer(from: string, to: string, text: string): Promise<void> {
		const ink = await this.plugin.store.read(from);
		if (!ink || (!ink.items.length && !ink.paper)) return;
		const lines = text.split("\n");
		const copy: InkDocument = {
			...ink,
			items: ink.items.map((item) => {
				const line = Math.min(item.anchor?.line ?? 0, lines.length - 1);
				return { ...item, id: newId(), anchor: makeAnchor(line, lines[line]) };
			}),
		};
		if (!this.app.vault.getAbstractFileByPath(sidecarPath(to))) await this.app.vault.create(sidecarPath(to), serializeDocument(copy));
	}

	async saveNote(view: MarkdownView): Promise<void> {
		const { file } = view;
		if (!file) return;
		const answer = await new NameModal(this.app, "Save note as template", "Save", file.basename, "Replace the note title with {{title}}").ask();
		if (!answer) return;
		const text = view.getViewData();
		const path = await this.save(answer.name, answer.option ? generalize(text, file.basename) : text);
		await this.copyLayer(file.path, path, text);
	}

	async saveSelection(editor: Editor): Promise<void> {
		const text = editor.getSelection();
		const answer = await new NameModal(this.app, "Save selection as template", "Save", "").ask();
		if (answer) await this.save(answer.name, text);
	}

	private async save(name: string, text: string): Promise<string> {
		await this.ensureFolder(this.folder);
		const path = this.freePath(this.folder, name);
		await this.app.vault.create(path, text);
		new Notice(`Template saved as ${path}.`);
		return path;
	}
}

class TemplateModal extends FuzzySuggestModal<TFile> {
	constructor(
		app: App,
		private templates: TFile[],
		private folder: string,
		private action: (template: TFile) => void,
	) {
		super(app);
		this.setPlaceholder("Choose a template");
	}

	getItems(): TFile[] {
		return this.templates;
	}

	getItemText(file: TFile): string {
		return file.path.slice(this.folder.length + 1, -3);
	}

	onChooseItem(file: TFile): void {
		this.action(file);
	}
}

/** Modal that resolves to a value, or to null when it is closed. */
abstract class QuestionModal<T> extends Modal {
	private resolve: (value: T | null) => void = () => {};
	private result: T | null = null;

	ask(): Promise<T | null> {
		return new Promise((resolve) => {
			this.resolve = resolve;
			this.open();
		});
	}

	protected answer(value: T): void {
		this.result = value;
		this.close();
	}

	protected submitOnEnter(submit: () => void): void {
		this.scope.register([], "Enter", (event) => {
			if (event.isComposing) return undefined;
			submit();
			return false;
		});
	}

	onClose(): void {
		this.contentEl.empty();
		this.resolve(this.result);
	}
}

class NameModal extends QuestionModal<{ name: string; option: boolean }> {
	constructor(
		app: App,
		private heading: string,
		private button: string,
		private initial: string,
		private option?: string,
	) {
		super(app);
	}

	onOpen(): void {
		let { initial: name } = this;
		let option = true;
		this.setTitle(this.heading);
		const submit = () => {
			const clean = name.replace(INVALID_NAME, " ").replace(/\s+/g, " ").trim();
			if (clean) this.answer({ name: clean, option });
		};
		new Setting(this.contentEl).setName("Name").addText((text) => {
			text.setValue(name).onChange((value) => (name = value));
			window.setTimeout(() => text.inputEl.select());
		});
		if (this.option) {
			new Setting(this.contentEl)
				.setName(this.option)
				.setDesc("Applies to headings and properties.")
				.addToggle((toggle) => toggle.setValue(option).onChange((value) => (option = value)));
		}
		new Setting(this.contentEl).addButton((button) => button.setButtonText(this.button).setCta().onClick(submit));
		this.submitOnEnter(submit);
	}
}

class FieldModal extends QuestionModal<Record<string, string>> {
	constructor(
		app: App,
		private heading: string,
		private fields: Field[],
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle(this.heading);
		const answers: Record<string, string> = {};
		this.fields.forEach((field, i) => {
			answers[field.name] = field.fallback;
			const setting = new Setting(this.contentEl).setName(field.name);
			if (field.kind === "choice") {
				setting.addDropdown((dropdown) => {
					for (const option of field.options) dropdown.addOption(option, option);
					dropdown.setValue(field.fallback).onChange((value) => (answers[field.name] = value));
				});
			} else {
				setting.addText((text) => {
					text.setValue(field.fallback).onChange((value) => (answers[field.name] = value));
					if (i === 0) window.setTimeout(() => text.inputEl.select());
				});
			}
		});
		const submit = () => this.answer(answers);
		new Setting(this.contentEl).addButton((button) => button.setButtonText("Insert").setCta().onClick(submit));
		this.submitOnEnter(submit);
	}
}
