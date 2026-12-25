import { type App, type EventRef, Notice, type TAbstractFile, TFile } from "obsidian";
import type { Text } from "@codemirror/state";
import { History } from "../core/history";
import { emptyDocument, FormatError, type InkDocument, type Item, type PaperStyle, parseDocument, serializeDocument, SIDECAR_SUFFIX, sidecarPath } from "../core/model";

const SAVE_DELAY = 500;

/** The layer of one note or PDF, shared by all panes that show it. */
export class InkFile {
	readonly history = new History<InkDocument>(emptyDocument());
	readonly listeners = new Set<() => void>();
	/** Set if the sidecar could not be read. It is then never written, to keep its content. */
	error: string | null = null;
	/** Note text the anchors currently refer to. */
	anchorText: Text | null = null;
	users = 0;
	private generation = 0;
	private written: string | null = null;
	private timer: number | null = null;
	private writing: Promise<void> = Promise.resolve();

	constructor(
		private app: App,
		public path: string,
	) {}

	get items(): Item[] {
		return this.history.current.items;
	}

	get paper(): PaperStyle | undefined {
		return this.history.current.paper;
	}

	get dirty(): boolean {
		return this.timer !== null;
	}

	async load(): Promise<void> {
		await this.writing;
		const { generation } = this;
		const file = this.app.vault.getFileByPath(sidecarPath(this.path));
		let json: string | null = null;
		if (file) {
			try {
				json = await this.app.vault.read(file);
			} catch (error) {
				// a file that was deleted in the meantime is just gone, anything else must not look like an empty layer
				if (this.app.vault.getFileByPath(file.path) === file) {
					this.error = "The file cannot be opened.";
					console.error("Inkleaf: reading failed", error);
					return;
				}
			}
		}
		// own writes and content that is already outdated again are of no interest
		if (json === this.written || this.dirty || generation !== this.generation) return;
		this.error = null;
		let document = emptyDocument();
		if (json !== null) {
			try {
				document = parseDocument(json);
			} catch (error) {
				if (!(error instanceof FormatError)) throw error;
				this.error = error.message;
				new Notice(`Inkleaf cannot read ${sidecarPath(this.path)}. ${error.message} The file is left unchanged.`, 10000);
			}
		}
		this.written = json;
		this.anchorText = null;
		this.history.reset(document);
		this.emit();
	}

	commit(items: Item[]): void {
		this.push({ ...this.history.current, items });
	}

	setPaper(paper: PaperStyle | undefined): void {
		const next = { ...this.history.current, paper };
		if (!paper) delete next.paper;
		this.push(next);
	}

	undo(): void {
		if (!this.error && this.history.undo()) this.changed();
	}

	redo(): void {
		if (!this.error && this.history.redo()) this.changed();
	}

	/** Updates anchors in all undo steps. */
	mapItems(change: (item: Item) => Item): void {
		const cache = new Map<Item, Item>();
		let changed = false;
		const map = (item: Item): Item => {
			let result = cache.get(item);
			if (!result) {
				result = change(item);
				cache.set(item, result);
			}
			return result;
		};
		const before = this.items;
		this.history.transform((state) => ({ ...state, items: state.items.map(map) }));
		this.items.forEach((item, i) => (changed ||= item !== before[i]));
		if (changed) this.changed();
	}

	private push(document: InkDocument): void {
		if (this.error) {
			new Notice(`Inkleaf cannot save changes: ${this.error}`);
			return;
		}
		this.history.push(document);
		this.changed();
	}

	private changed(): void {
		if (this.timer !== null) window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => void this.flush(), SAVE_DELAY);
		this.emit();
	}

	private emit(): void {
		for (const listener of this.listeners) listener();
	}

	/** Writes pending changes now. */
	flush(): Promise<void> {
		if (this.timer !== null) {
			window.clearTimeout(this.timer);
			this.timer = null;
			return this.enqueue(() => this.write());
		}
		return this.writing;
	}

	/** Runs file operations of this layer one after the other. */
	enqueue(task: () => Promise<void>): Promise<void> {
		this.writing = this.writing.then(task).catch((error) => {
			console.error("Inkleaf: saving failed", error);
			new Notice(`Inkleaf could not save ${sidecarPath(this.path)}.`);
		});
		return this.writing;
	}

	private async write(): Promise<void> {
		const { vault } = this.app;
		const { current } = this.history;
		const file = vault.getFileByPath(sidecarPath(this.path));
		if (!file && !current.items.length && !current.paper) return;
		const json = serializeDocument(current);
		if (json === this.written && file) return;
		this.written = json;
		this.generation++;
		if (file) await vault.modify(file, json);
		else await vault.create(sidecarPath(this.path), json);
	}
}

export class InkStore {
	private files = new Map<string, InkFile>();

	constructor(private app: App) {}

	events(): EventRef[] {
		const { vault } = this.app;
		const reload = (file: TAbstractFile) => {
			if (file.path.endsWith(SIDECAR_SUFFIX)) void this.files.get(file.path.slice(0, -SIDECAR_SUFFIX.length))?.load();
		};
		return [
			vault.on("modify", reload),
			vault.on("create", reload),
			vault.on("delete", reload),
			vault.on("rename", (file, oldPath) => this.renamed(file, oldPath)),
		];
	}

	async acquire(path: string): Promise<InkFile> {
		let file = this.files.get(path);
		if (!file) {
			file = new InkFile(this.app, path);
			this.files.set(path, file);
		}
		file.users++;
		await file.load();
		return file;
	}

	release(file: InkFile): void {
		file.users--;
		if (file.users > 0) return;
		void file.flush().then(() => {
			if (file.users <= 0 && this.files.get(file.path) === file) this.files.delete(file.path);
		});
	}

	async flush(): Promise<void> {
		await Promise.all([...this.files.values()].map((file) => file.flush()));
	}

	/** Reads the layer of a file that may not be open. */
	async read(path: string): Promise<InkDocument | null> {
		const open = this.files.get(path);
		if (open?.users) return open.error ? null : open.history.current;
		const file = this.app.vault.getFileByPath(sidecarPath(path));
		if (!file) return null;
		try {
			return parseDocument(await this.app.vault.read(file));
		} catch {
			return null;
		}
	}

	/**
	 * Moves the layer along with its file. The entry changes its path at once, and everything that reads
	 * or writes it waits for the sidecar, so that no pane sees or saves an empty layer in between.
	 */
	private renamed(file: TAbstractFile, oldPath: string): void {
		if (!(file instanceof TFile) || oldPath.endsWith(SIDECAR_SUFFIX)) return;
		const { vault } = this.app;
		const open = this.files.get(oldPath);
		if (!open && !vault.getFileByPath(sidecarPath(oldPath))) return;
		const target = open ?? new InkFile(this.app, file.path);
		this.files.delete(oldPath);
		target.path = file.path;
		this.files.set(file.path, target);
		target.users++;
		void target
			.enqueue(async () => {
				// when a folder is renamed, the sidecar has already moved along
				const sidecar = vault.getFileByPath(sidecarPath(oldPath));
				if (!sidecar) return;
				if (vault.getAbstractFileByPath(sidecarPath(file.path))) {
					new Notice(`Inkleaf left ${sidecar.path} in place, because ${sidecarPath(file.path)} already exists.`, 10000);
					return;
				}
				await vault.rename(sidecar, sidecarPath(file.path));
			})
			.then(() => this.release(target));
	}
}
