import { COMMANDS, ENVIRONMENT_ARGUMENTS, ENVIRONMENTS, type LatexCommand } from "./commands";
import { openEnvironments, type Trigger } from "./context";

export interface Completion {
	label: string;
	detail: string;
	/** LaTeX shown as a rendered preview. */
	preview: string;
	/** CodeMirror snippet template that replaces the trigger text. */
	template: string;
}

export interface UserMacro {
	name: string;
	template: string;
	preview: string;
}

/** Escapes text for use in a CodeMirror snippet template. */
export function escapeTemplate(text: string): string {
	return text.replace(/\\(?=[{}])/g, "\\\\").replace(/([#$])\{/g, "$1\\{");
}

/** Lower is better, null means no match. */
export function matchScore(query: string, name: string, keywords = ""): number | null {
	if (!query) return 5;
	const lowerQuery = query.toLowerCase();
	const lowerName = name.toLowerCase();
	const extra = name.length / 100;
	if (name === query) return 0;
	if (name.startsWith(query)) return 1 + extra;
	if (lowerName.startsWith(lowerQuery)) return 2 + extra;
	if (keywords.split(" ").some((word) => word.startsWith(lowerQuery))) return 3 + extra;
	if (lowerQuery.length >= 2 && lowerName.includes(lowerQuery)) return 4 + extra;
	if (lowerQuery.length >= 3) {
		let position = -1;
		for (const char of lowerQuery) {
			position = lowerName.indexOf(char, position + 1);
			if (position < 0) return null;
		}
		return lowerName[0] === lowerQuery[0] ? 6 + extra : null;
	}
	return null;
}

/** Adds a last field at the end, so that Tab leaves the inserted text. */
function withExit(template: string): string {
	return /[#$]\{/.test(template) && !template.endsWith("${}") ? template + "${}" : template;
}

function rank<T>(entries: readonly T[], query: string, usage: Record<string, number>, key: (entry: T) => [string, string?]): T[] {
	return entries
		.flatMap((entry, index) => {
			const [name, keywords] = key(entry);
			const score = matchScore(query, name, keywords);
			if (score === null) return [];
			// frequently used entries move up within, but not across, match classes
			const used = Math.min(usage[name] ?? 0, 50) / 51;
			return [{ entry, index, group: Math.floor(score), used, score }];
		})
		.sort((a, b) => a.group - b.group || b.used - a.used || a.score - b.score || a.index - b.index)
		.map(({ entry }) => entry);
}

export function completeLatex(
	trigger: Trigger,
	mathBefore: string,
	macros: UserMacro[] = [],
	usage: Record<string, number> = {},
	limit = 30,
): Completion[] {
	const open = openEnvironments(mathBefore.slice(0, mathBefore.length - trigger.length));
	if (trigger.kind === "end") {
		return [...new Set(open.reverse())]
			.filter((name) => name.startsWith(trigger.query))
			.map((name) => ({ label: `\\end{${name}}`, detail: "Environment", preview: "", template: `\\end{${name}}` }));
	}
	if (trigger.kind === "environment") {
		return rank(ENVIRONMENTS, trigger.query, usage, (env) => [env.name])
			.slice(0, limit)
			.map((env) => ({
				label: env.name,
				detail: "Environment",
				preview: env.preview,
				template: `\\begin{${env.name}}${ENVIRONMENT_ARGUMENTS[env.name] ?? ""}\n${env.body}\n\\end{${env.name}}\${}`,
			}));
	}
	const own: LatexCommand[] = macros.map((macro) => ({ ...macro, category: "Custom" }));
	const names = new Set(own.map((entry) => entry.name));
	const entries = [...own, ...COMMANDS.filter((entry) => !names.has(entry.name))];
	const result = rank(entries, trigger.query, usage, (entry) => [entry.name.slice(1), entry.keywords]).map((entry) => ({
		label: entry.name,
		detail: entry.category,
		preview: entry.preview,
		template: withExit(entry.template ?? entry.name),
	}));
	const innermost = open[open.length - 1];
	if (innermost && matchScore(trigger.query, "end") !== null) {
		const end = { label: `\\end{${innermost}}`, detail: "Environment", preview: "", template: `\\end{${innermost}}` };
		result.splice(trigger.query ? 0 : result.length, 0, end);
	}
	return result.slice(0, limit);
}

/** Reads \newcommand, \renewcommand, \DeclareMathOperator and \def definitions from the note. */
export function findDefinitions(math: string[]): UserMacro[] {
	const macros = new Map<string, UserMacro>();
	const pattern = /\\(?:(?:re)?newcommand\*?\{?(\\[a-zA-Z]+)\}?(?:\[(\d)\])?|DeclareMathOperator\*?\{(\\[a-zA-Z]+)\}|def(\\[a-zA-Z]+)((?:#\d)*))/g;
	for (const source of math) {
		for (const match of source.matchAll(pattern)) {
			const name = match[1] ?? match[3] ?? match[4];
			const count = Number(match[2] ?? (match[5]?.length ?? 0) / 2);
			macros.set(name, { name, template: name + "{${}}".repeat(count), preview: name + "{x}".repeat(count) });
		}
	}
	return [...macros.values()];
}

/** Parses the setting for custom completions, one "\name = replacement" per line. "$1" to "$9" become fields. */
export function parseMacros(setting: string): UserMacro[] {
	return setting.split("\n").flatMap((line) => {
		const match = /^\s*(\\[a-zA-Z]+)\s*=\s*(.+?)\s*$/.exec(line);
		if (!match) return [];
		const template = match[2]
			.split(/\$\d/)
			.map(escapeTemplate)
			.join("${}");
		return [{ name: match[1], template, preview: match[2].replace(/\$\d/g, "x") }];
	});
}
