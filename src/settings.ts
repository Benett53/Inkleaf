import { type App, PluginSettingTab, Setting } from "obsidian";
import type { PaperStyle } from "./core/model";
import type InkleafPlugin from "./main";

export type Tool = "select" | "text" | "pen" | "highlighter" | "eraser" | "line" | "arrow" | "rect" | "ellipse";

export interface InkleafSettings {
	paper: PaperStyle;
	spacing: number;
	snap: boolean;
	fingerDrawing: boolean;
	latexComplete: boolean;
	latexPreview: boolean;
	latexCheck: boolean;
	latexMacros: string;
	latexUsage: Record<string, number>;
	templateFolder: string;
	newNoteFolder: string;
	dateFormat: string;
	timeFormat: string;
	tool: Tool;
	color: string;
	highlightColor: string;
	penWidth: number;
	highlightWidth: number;
	textSize: number;
}

export const DEFAULT_SETTINGS: InkleafSettings = {
	paper: "none",
	spacing: 24,
	snap: true,
	fingerDrawing: true,
	latexComplete: true,
	latexPreview: true,
	latexCheck: true,
	latexMacros: "\\RR = \\mathbb{R}\n\\NN = \\mathbb{N}\n\\abs = \\left| $1 \\right|",
	latexUsage: {},
	templateFolder: "Templates",
	newNoteFolder: "",
	dateFormat: "YYYY-MM-DD",
	timeFormat: "HH:mm",
	tool: "pen",
	color: "auto",
	highlightColor: "#ffd43b",
	penWidth: 2,
	highlightWidth: 14,
	textSize: 16,
};

type KeysOf<T> = { [K in keyof InkleafSettings]: InkleafSettings[K] extends T ? K : never }[keyof InkleafSettings];

export class InkleafSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private plugin: InkleafPlugin,
	) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl, plugin } = this;
		const { settings } = plugin;
		containerEl.empty();

		const toggle = (key: KeysOf<boolean>, name: string, desc: string) =>
			new Setting(containerEl)
				.setName(name)
				.setDesc(desc)
				.addToggle((control) =>
					control.setValue(settings[key]).onChange((value) => {
						settings[key] = value;
						void plugin.saveSettings();
					}),
				);
		const text = (key: "templateFolder" | "newNoteFolder" | "dateFormat" | "timeFormat", name: string, desc: string) =>
			new Setting(containerEl)
				.setName(name)
				.setDesc(desc)
				.addText((control) =>
					control
						.setPlaceholder(DEFAULT_SETTINGS[key])
						.setValue(settings[key])
						.onChange((value) => {
							settings[key] = value.trim() || DEFAULT_SETTINGS[key];
							void plugin.saveSettings();
						}),
				);

		new Setting(containerEl).setName("Drawing and free text").setHeading();
		new Setting(containerEl)
			.setName("Default paper")
			.setDesc("Background for notes that have no paper of their own.")
			.addDropdown((control) =>
				control
					.addOptions({ none: "None", ruled: "Ruled", grid: "Grid", dots: "Dots" })
					.setValue(settings.paper)
					.onChange((value) => {
						settings.paper = value as PaperStyle;
						void plugin.saveSettings();
					}),
			);
		new Setting(containerEl)
			.setName("Line spacing")
			.setDesc("Distance between the lines in pixels. In PDFs it is measured in points.")
			.addSlider((control) =>
				control
					.setLimits(10, 60, 1)
					.setValue(settings.spacing)
					.onChange((value) => {
						settings.spacing = value;
						void plugin.saveSettings();
					}),
			);
		toggle("snap", "Snap to paper", "Align new text and shapes with the lines while a paper is shown. Hold Alt to place freely.");
		toggle("fingerDrawing", "Draw with a finger", "If off, touch scrolls and only pen or mouse draw. A pen turns finger drawing off until restart.");

		new Setting(containerEl).setName("LaTeX").setHeading();
		toggle("latexComplete", "Complete commands", "Suggest commands and environments after a backslash inside math.");
		toggle("latexPreview", "Preview inline math", "Show the rendered formula while the cursor is inside it.");
		toggle("latexCheck", "Mark errors", "Underline unbalanced braces, unclosed environments and unknown commands.");
		new Setting(containerEl)
			.setName("Custom completions")
			.setDesc("One per line: \\name = replacement. Use $1, $2 for the places to fill in.")
			.addTextArea((control) => {
				control.inputEl.rows = 6;
				control.inputEl.addClass("inkleaf-macros");
				control.setValue(settings.latexMacros).onChange((value) => {
					settings.latexMacros = value;
					void plugin.saveSettings();
				});
			});

		new Setting(containerEl).setName("Templates").setHeading();
		text("templateFolder", "Template folder", "Every note in this folder is a template.");
		text("newNoteFolder", "Folder for new notes", "Leave empty to use the location for new notes from the Obsidian settings.");
		text("dateFormat", "Date format", "Used for {{date}}.");
		text("timeFormat", "Time format", "Used for {{time}}.");
	}
}
