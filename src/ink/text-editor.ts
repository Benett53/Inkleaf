import { completionStatus } from "@codemirror/autocomplete";
import { type Extension, EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";

/** Small editor that opens in place of a text item. */
export class TextEditor {
	private view: EditorView;
	private closed = false;

	constructor(parent: HTMLElement, text: string, extensions: Extension[], private done: (text: string) => void) {
		this.view = new EditorView({
			parent,
			state: EditorState.create({
				doc: text,
				selection: { anchor: text.length },
				extensions: [
					// Escape closes an open completion list first, but not one that is merely being looked up
					Prec.highest(
						keymap.of([
							{ key: "Escape", run: (view) => completionStatus(view.state) !== "active" && this.close() },
							{ key: "Mod-Enter", run: () => this.close() },
						]),
					),
					...extensions,
					Prec.low(keymap.of([...historyKeymap, ...defaultKeymap])),
					history(),
					EditorView.lineWrapping,
					EditorView.domEventHandlers({
						blur: () => {
							// the window losing focus is no reason to stop editing
							if (parent.ownerDocument.hasFocus()) this.close();
						},
					}),
				],
			}),
		});
		this.view.focus();
	}

	close(): boolean {
		if (!this.closed) {
			this.closed = true;
			const text = this.view.state.doc.toString();
			this.view.destroy();
			this.done(text);
		}
		return true;
	}
}
