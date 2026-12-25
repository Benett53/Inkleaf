/** Template placeholders. {{title}}, {{date}} and {{time}} work as in the core Templates plugin. */

export interface Field {
	kind: "prompt" | "choice";
	name: string;
	options: string[];
	fallback: string;
}

export interface TemplateContext {
	title: string;
	folder: string;
	selection: string;
	answers: Record<string, string>;
	formatDate(format: string): string;
	dateFormat: string;
	timeFormat: string;
}

export interface FilledTemplate {
	text: string;
	/** Offsets in the text where the cursor goes. */
	cursors: number[];
}

const PLACEHOLDER = /\{\{[ \t]*(title|folder|date|time|selection|cursor|prompt|choice)[ \t]*(?::([^{}\n]*))?\}\}/gi;

function parseField(kind: "prompt" | "choice", argument: string): Field {
	const [name, ...rest] = argument.split("|");
	const options = kind === "choice" ? rest.join("|").split(/[|,]/).map((option) => option.trim()).filter(Boolean) : [];
	return { kind, name: name.trim(), options, fallback: kind === "choice" ? (options[0] ?? "") : rest.join("|").trim() };
}

/** Questions to ask before the template can be filled in, each name once. */
export function findFields(template: string): Field[] {
	const fields = new Map<string, Field>();
	for (const match of template.matchAll(PLACEHOLDER)) {
		const kind = match[1].toLowerCase();
		if (kind !== "prompt" && kind !== "choice") continue;
		const field = parseField(kind, match[2] ?? "");
		const known = fields.get(field.name);
		if (field.name && (!known || (known.kind === "prompt" && field.kind === "choice"))) fields.set(field.name, field);
	}
	return [...fields.values()];
}

export function fillTemplate(template: string, context: TemplateContext): FilledTemplate {
	const cursors: number[] = [];
	let text = "";
	let last = 0;
	for (const match of template.matchAll(PLACEHOLDER)) {
		text += template.slice(last, match.index);
		last = match.index + match[0].length;
		const argument = match[2]?.trim() ?? "";
		switch (match[1].toLowerCase()) {
			case "title":
				text += context.title;
				break;
			case "folder":
				text += context.folder;
				break;
			case "date":
				text += context.formatDate(argument || context.dateFormat);
				break;
			case "time":
				text += context.formatDate(argument || context.timeFormat);
				break;
			case "selection":
				text += context.selection;
				break;
			case "cursor":
				cursors.push(text.length);
				break;
			case "prompt":
			case "choice": {
				const field = parseField(match[1].toLowerCase() as "prompt" | "choice", match[2] ?? "");
				text += context.answers[field.name] ?? field.fallback;
			}
		}
	}
	return { text: text + template.slice(last), cursors };
}

/** Splits off the properties block at the top of a note. */
export function splitProperties(text: string): { properties: string; body: string } {
	const match = /^---[ \t]*\r?\n([^]*?)(?:\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(text);
	return match ? { properties: match[1], body: text.slice(match[0].length) } : { properties: "", body: text };
}

/** Turns a note into a template by putting {{title}} where the note title occurs in headings and properties. */
export function generalize(text: string, title: string): string {
	if (!title.trim()) return text;
	const { body } = splitProperties(text);
	const head = text.slice(0, text.length - body.length);
	const replace = (line: string) => line.split(title).join("{{title}}");
	return head.split("\n").map(replace).join("\n") + body.replace(/^#{1,6} .*$/gm, replace);
}
