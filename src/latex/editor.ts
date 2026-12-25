import { acceptCompletion, autocompletion, type Completion as EditorCompletion, type CompletionContext, type CompletionResult, snippet } from "@codemirror/autocomplete";
import { insertTab } from "@codemirror/commands";
import { type Diagnostic, linter } from "@codemirror/lint";
import { type EditorState, type Extension, StateField } from "@codemirror/state";
import { EditorView, keymap, showTooltip, type Tooltip, tooltips } from "@codemirror/view";
import { type Editor, type EditorPosition, EditorSuggest, type EditorSuggestContext, type EditorSuggestTriggerInfo, finishRenderMath, loadMathJax, renderMath, type TFile } from "obsidian";
import type InkleafPlugin from "../main";
import { checkLatex } from "./check";
import { completeLatex, type Completion, findDefinitions, parseMacros, type UserMacro } from "./complete";
import { findMath, findTrigger, mathAt, type MathRange, type Trigger } from "./context";

/** Notes beyond this size get no preview and no error marks, to keep typing smooth. */
const SIZE_LIMIT = 400_000;

interface Match {
	trigger: Trigger;
	/** LaTeX between the opening delimiter and the cursor. */
	before: string;
	macros: UserMacro[];
}

function renderInto(element: HTMLElement, source: string, display = false): void {
	try {
		element.replaceChildren(renderMath(source, display));
	} catch {
		element.setText(source);
	}
}

export class LatexSupport {
	private macros: UserMacro[] = [];
	private macroSetting: string | null = null;
	private errors = new Map<string, string | null>();

	constructor(readonly plugin: InkleafPlugin) {}

	async load(): Promise<void> {
		await loadMathJax();
	}

	private get userMacros(): UserMacro[] {
		const { latexMacros } = this.plugin.settings;
		if (this.macroSetting !== latexMacros) {
			this.macroSetting = latexMacros;
			this.macros = parseMacros(latexMacros);
		}
		return this.macros;
	}

	/** Everything needed to complete at an offset, or null outside of math. */
	match(text: string, offset: number, bare = false): Match | null {
		const lineStart = text.lastIndexOf("\n", offset - 1) + 1;
		const trigger = findTrigger(text.slice(lineStart, offset));
		if (!trigger) return null;
		const ranges = findMath(text);
		const range = mathAt(ranges, offset);
		if (!range && !bare) return null;
		const sources = ranges.map(({ from, to }) => text.slice(from, to));
		return { trigger, before: text.slice(range?.from ?? 0, offset), macros: [...this.userMacros, ...findDefinitions(sources)] };
	}

	complete(match: Match): Completion[] {
		return completeLatex(match.trigger, match.before, match.macros, this.plugin.settings.latexUsage);
	}

	/** Inserts a completion with its fields. Tab and Shift+Tab move between them. */
	apply(view: EditorView, completion: Completion, from: number, to: number): void {
		// closing braces that the editor added for an environment name are replaced as well
		if (/^\\(begin|end)\{./.test(completion.template) && view.state.sliceDoc(to, to + 1) === "}") to++;
		snippet(completion.template)(view, { label: completion.label }, from, to);
		const { latexUsage } = this.plugin.settings;
		const key = completion.label.replace(/^\\/, "");
		latexUsage[key] = (latexUsage[key] ?? 0) + 1;
		void this.plugin.saveSettings();
	}

	/** Completion source for the editors of text items. */
	private source(bare: boolean) {
		return (context: CompletionContext): CompletionResult | null => {
			if (!this.plugin.settings.latexComplete) return null;
			const match = this.match(context.state.doc.toString(), context.pos, bare);
			if (!match) return null;
			return {
				from: context.pos - match.trigger.length,
				filter: false,
				options: this.complete(match).map(
					(completion): EditorCompletion => ({
						label: completion.label,
						detail: completion.detail,
						apply: (view, _option, from, to) => this.apply(view, completion, from, to),
						info: completion.preview
							? () => {
									const element = createDiv({ cls: "inkleaf-math-info" });
									renderInto(element, completion.preview);
									void finishRenderMath();
									return element;
								}
							: undefined,
					}),
				),
			};
		};
	}

	textEditorExtensions(): Extension[] {
		return [
			autocompletion({ override: [this.source(false)], icons: false, activateOnTyping: true, activateOnCompletion: (completion) => completion.label === "\\begin" }),
			// Tab must not leave the editor, since that would end editing
			keymap.of([{ key: "Tab", run: acceptCompletion }, { key: "Tab", run: insertTab }]),
			tooltips({ parent: document.body, position: "fixed" }),
			this.previewExtension(),
		];
	}

	editorExtensions(): Extension[] {
		return [this.previewExtension(), this.checkExtension()];
	}

	private previewExtension(): Extension {
		const compute = (state: EditorState): Tooltip | null => {
			if (!this.plugin.settings.latexPreview || state.doc.length > SIZE_LIMIT) return null;
			const { main } = state.selection;
			const line = state.doc.lineAt(main.head);
			if (!main.empty || !line.text.includes("$")) return null;
			const text = state.doc.toString();
			const range = mathAt(findMath(text), main.head);
			if (!range || range.display || !range.closed || !text.slice(range.from, range.to).trim()) return null;
			const source = text.slice(range.from, range.to);
			return {
				pos: range.from,
				above: true,
				create: () => {
					const dom = createDiv({ cls: "inkleaf-math-preview" });
					const [problem] = this.plugin.settings.latexCheck ? this.check(text, range) : [];
					if (problem) dom.createDiv({ cls: "inkleaf-math-problem", text: problem.message });
					else renderInto(dom, source);
					void finishRenderMath();
					return { dom };
				},
			};
		};
		return StateField.define<Tooltip | null>({
			create: compute,
			update: (value, transaction) => (transaction.docChanged || transaction.selection ? compute(transaction.state) : value),
			provide: (field) => showTooltip.from(field),
		});
	}

	private checkExtension(): Extension {
		return linter(
			(view) => {
				const { state } = view;
				if (!this.plugin.settings.latexCheck || state.doc.length > SIZE_LIMIT) return [];
				const text = state.doc.toString();
				return findMath(text).flatMap((range) => (range.closed ? this.check(text, range) : []));
			},
			{ delay: 700 },
		);
	}

	private check(text: string, range: MathRange): Diagnostic[] {
		const source = text.slice(range.from, range.to);
		const problems = checkLatex(source);
		if (!problems.length) {
			const message = this.renderError(source, range.display);
			if (message) {
				const command = /\\[a-zA-Z]+/.exec(message)?.[0];
				const index = command ? source.search(new RegExp(command.replace("\\", "\\\\") + "(?![a-zA-Z])")) : -1;
				const from = Math.max(index, 0);
				problems.push({ from, to: index >= 0 ? from + command!.length : source.trimEnd().length, message });
			}
		}
		return problems.map((problem) => ({ from: range.from + problem.from, to: range.from + problem.to, message: problem.message, severity: "error", source: "LaTeX" }));
	}

	/** Error text of MathJax for a formula, or null if it renders. */
	private renderError(source: string, display: boolean): string | null {
		const key = (display ? "D" : "I") + source;
		let message = this.errors.get(key);
		if (message === undefined) {
			message = null;
			try {
				const element = renderMath(source, display);
				const failed = element.querySelector("mjx-merror");
				if (failed) message = failed.getAttribute("data-mjx-error") ?? failed.getAttribute("title") ?? "Invalid formula";
				else {
					const unknown = [...element.querySelectorAll<HTMLElement>("mjx-mtext, mjx-mstyle")].find(
						(node) => node.style.color === "red" && /^\\[a-zA-Z]+$/.test(node.textContent ?? ""),
					);
					if (unknown) message = `Unknown command ${unknown.textContent}`;
				}
			} catch (error) {
				message = String(error);
			}
			if (this.errors.size > 2000) this.errors.clear();
			this.errors.set(key, message);
		}
		return message;
	}
}

interface Suggestion extends Completion {
	match: Match;
}

/** Completion popup of the note editor. */
export class LatexSuggest extends EditorSuggest<Suggestion> {
	constructor(private support: LatexSupport) {
		super(support.plugin.app);
		this.limit = 30;
		this.scope.register([], "Tab", (event) => {
			(this as unknown as { suggestions: { useSelectedItem(event: KeyboardEvent): void } }).suggestions.useSelectedItem(event);
			return false;
		});
	}

	onTrigger(cursor: EditorPosition, editor: Editor, _file: TFile | null): EditorSuggestTriggerInfo | null {
		if (!this.support.plugin.settings.latexComplete) return null;
		const before = editor.getLine(cursor.line).slice(0, cursor.ch);
		// cheap check first, this runs on every key press
		if (!findTrigger(before)) return null;
		const match = this.support.match(editor.getValue(), editor.posToOffset(cursor));
		if (!match) return null;
		this.current = match;
		return { start: { line: cursor.line, ch: cursor.ch - match.trigger.length }, end: cursor, query: match.trigger.query };
	}

	private current: Match | null = null;

	getSuggestions(_context: EditorSuggestContext): Suggestion[] {
		const match = this.current;
		if (!match) return [];
		const found = this.support.complete(match);
		// nothing left to complete once a plain command is typed out
		if (found.length === 1 && found[0].template === "\\" + match.trigger.query) return [];
		return found.map((completion) => ({ ...completion, match }));
	}

	renderSuggestion(value: Suggestion, element: HTMLElement): void {
		element.addClass("inkleaf-suggestion");
		element.createSpan({ cls: "inkleaf-suggestion-name", text: value.label });
		element.createSpan({ cls: "inkleaf-suggestion-detail", text: value.detail });
		const preview = element.createSpan({ cls: "inkleaf-suggestion-preview" });
		if (value.preview) renderInto(preview, value.preview);
		void finishRenderMath();
	}

	selectSuggestion(value: Suggestion): void {
		const { context } = this;
		if (!context) return;
		const view = (context.editor as unknown as { cm: EditorView }).cm;
		this.support.apply(view, value, context.editor.posToOffset(context.start), context.editor.posToOffset(context.end));
		if (!value.template.endsWith("{")) this.close();
	}
}

