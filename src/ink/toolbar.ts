import { Menu, setIcon, setTooltip } from "obsidian";
import { type Item, PAPER_STYLES } from "../core/model";
import type { Tool } from "../settings";
import type { LayerView } from "./layer";

const TOOLS: [Tool, string, string][] = [
	["select", "mouse-pointer-2", "Select and move (V)"],
	["text", "type", "Text (T)"],
	["pen", "pen", "Pen (P)"],
	["highlighter", "highlighter", "Highlighter (H)"],
	["eraser", "eraser", "Eraser (E)"],
	["line", "minus", "Line (L)"],
	["arrow", "move-up-right", "Arrow (A)"],
	["rect", "square", "Rectangle (R)"],
	["ellipse", "circle", "Ellipse (O)"],
];
const COLORS = ["auto", "#e03131", "#1971c2", "#2f9e44", "#f08c00", "#9c36b5", "#ffd43b"];
const PAPER_NAMES = { none: "No paper", ruled: "Ruled", grid: "Grid", dots: "Dots" };

export class Toolbar {
	readonly element: HTMLElement;
	private tools = new Map<Tool, HTMLElement>();
	private colors = new Map<string, HTMLElement>();
	private custom: HTMLInputElement;
	private size: HTMLInputElement;
	private undo: HTMLElement;
	private redo: HTMLElement;
	private remove: HTMLElement;

	constructor(private layer: LayerView) {
		const { file } = layer;
		this.element = createDiv({ cls: "inkleaf-toolbar", attr: { role: "toolbar", "aria-label": "Inkleaf", tabindex: "-1" } });
		const tools = this.group();
		for (const [tool, icon, label] of TOOLS) this.tools.set(tool, this.button(tools, icon, label, () => layer.setTool(tool)));
		this.button(tools, "image", "Insert image", () => layer.chooseImage());

		const style = this.group();
		for (const color of COLORS) {
			const swatch = style.createEl("button", { cls: "inkleaf-color clickable-icon" });
			swatch.style.setProperty("--inkleaf-color", color === "auto" ? "var(--text-normal)" : color);
			setTooltip(swatch, color === "auto" ? "Text color" : color);
			swatch.addEventListener("click", () => this.setColor(color));
			this.colors.set(color, swatch);
		}
		this.custom = style.createEl("input", { type: "color", cls: "inkleaf-custom-color", attr: { "aria-label": "Custom color" } });
		this.custom.addEventListener("change", () => this.setColor(this.custom.value));
		this.size = style.createEl("input", { type: "range", cls: "inkleaf-size" });
		this.size.addEventListener("input", () => this.setSize(Number(this.size.value), false));
		this.size.addEventListener("change", () => this.setSize(Number(this.size.value), true));

		const actions = this.group();
		this.undo = this.button(actions, "undo-2", "Undo (Ctrl+Z)", () => file.undo());
		this.redo = this.button(actions, "redo-2", "Redo (Ctrl+Y)", () => file.redo());
		this.remove = this.button(actions, "trash-2", "Delete selection (Del)", () => layer.deleteSelected());
		this.button(actions, "grid", "Paper", (event) => this.paperMenu(event));
		if (layer.kind === "pdf") {
			this.button(actions, "file-output", "Export annotated copy", () => void layer.plugin.exportPdf(layer.path));
		}
		this.button(actions, "check", "Done (Esc)", () => layer.setActive(false));
		this.update();
	}

	destroy(): void {
		this.element.remove();
	}

	private group(): HTMLElement {
		return this.element.createDiv({ cls: "inkleaf-toolbar-group" });
	}

	private button(parent: HTMLElement, icon: string, label: string, action: (event: MouseEvent) => void): HTMLElement {
		const button = parent.createEl("button", { cls: "clickable-icon" });
		setIcon(button, icon);
		setTooltip(button, label);
		button.addEventListener("click", action);
		return button;
	}

	private paperMenu(event: MouseEvent): void {
		const menu = new Menu();
		for (const style of PAPER_STYLES) {
			menu.addItem((item) =>
				item
					.setTitle(PAPER_NAMES[style])
					.setChecked(this.layer.paper === style)
					.onClick(() => this.layer.setPaper(style)),
			);
		}
		menu.showAtMouseEvent(event);
	}

	/** The property the size slider controls: that of the selection, or else that of the tool. */
	private get sizeKind(): "text" | "highlighter" | "pen" {
		const item = this.layer.selected.find((other) => other.type !== "image");
		if (item) return item.type === "text" ? "text" : item.type === "stroke" ? item.tool : "pen";
		const { tool } = this.layer.settings;
		return tool === "text" || tool === "highlighter" ? tool : "pen";
	}

	private setColor(color: string): void {
		const { layer } = this;
		if (this.sizeKind === "highlighter") layer.settings.highlightColor = color;
		else layer.settings.color = color;
		layer.changeSelected((item) => (item.type === "image" ? item : { ...item, color }));
		layer.saveSettings();
		layer.toolChanged();
	}

	private setSize(size: number, commit: boolean): void {
		const { layer } = this;
		const kind = this.sizeKind;
		if (kind === "text") layer.settings.textSize = size;
		else if (kind === "highlighter") layer.settings.highlightWidth = size;
		else layer.settings.penWidth = size;
		setTooltip(this.size, `Size ${size}`);
		if (!commit) return;
		layer.changeSelected((item): Item => {
			if (item.type === "text") return kind === "text" ? { ...item, size } : item;
			if (item.type === "image" || kind === "text") return item;
			return { ...item, width: size };
		});
		layer.saveSettings();
	}

	update(): void {
		const { layer } = this;
		const { settings, file } = layer;
		for (const [tool, button] of this.tools) button.toggleClass("is-active", settings.tool === tool);
		const kind = this.sizeKind;
		const first = layer.selected.find((item) => item.type !== "image");
		const color = first && "color" in first ? first.color : kind === "highlighter" ? settings.highlightColor : settings.color;
		for (const [value, swatch] of this.colors) swatch.toggleClass("is-active", value === color);
		this.custom.toggleClass("is-active", !this.colors.has(color));
		if (color.startsWith("#")) this.custom.value = color;
		const [min, max, step] = kind === "text" ? [8, 48, 1] : kind === "highlighter" ? [6, 40, 1] : [0.5, 12, 0.5];
		Object.assign(this.size, { min: String(min), max: String(max), step: String(step) });
		const size = first?.type === "text" ? first.size : first && "width" in first ? first.width : { text: settings.textSize, highlighter: settings.highlightWidth, pen: settings.penWidth }[kind];
		this.size.value = String(size);
		setTooltip(this.size, `${kind === "text" ? "Text size" : "Width"} ${size}`);
		this.undo.toggleClass("is-disabled", !file.history.canUndo);
		this.redo.toggleClass("is-disabled", !file.history.canRedo);
		this.remove.toggleClass("is-disabled", !layer.selection.size);
	}
}
