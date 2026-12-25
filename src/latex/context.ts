/** Finds LaTeX sections in Markdown the way Obsidian does. */

export interface MathRange {
	/** Offsets of the LaTeX source without the dollar signs. */
	from: number;
	to: number;
	display: boolean;
	/** False if the closing delimiter is missing, which is normal while typing. */
	closed: boolean;
}

export function findMath(text: string): MathRange[] {
	const ranges: MathRange[] = [];
	const length = text.length;
	let i = 0;
	let lineStart = true;

	if (/^---[ \t]*\r?\n/.test(text)) {
		const end = /\r?\n---[ \t]*(?:\r?\n|$)/.exec(text.slice(3));
		if (end) i = 3 + end.index + end[0].length;
	}

	while (i < length) {
		if (lineStart) {
			lineStart = false;
			const fence = /^[ \t>]*(`{3,}|~{3,})[^\n]*/.exec(text.slice(i, i + 200));
			if (fence && !(fence[1][0] === "`" && fence[0].slice(fence[0].indexOf(fence[1]) + fence[1].length).includes("`"))) {
				const close = new RegExp(`\\n[ \\t>]*${fence[1][0]}{${fence[1].length},}[ \\t]*(?=\\n|$)`, "g");
				close.lastIndex = i;
				const end = close.exec(text);
				if (!end) return ranges;
				i = end.index + end[0].length;
				continue;
			}
		}
		const char = text[i];
		if (char === "\n") {
			lineStart = true;
			i++;
		} else if (char === "\\") {
			i += 2;
		} else if (char === "`") {
			const ticks = /^`+/.exec(text.slice(i))![0];
			const end = findCodeEnd(text, i + ticks.length, ticks.length);
			i = end < 0 ? i + ticks.length : end;
		} else if (text.startsWith("%%", i)) {
			const end = text.indexOf("%%", i + 2);
			if (end < 0) return ranges;
			i = end + 2;
		} else if (text.startsWith("$$", i)) {
			const end = findClosing(text, i + 2, "$$", length);
			ranges.push({ from: i + 2, to: end < 0 ? length : end, display: true, closed: end >= 0 });
			if (end < 0) return ranges;
			i = end + 2;
		} else if (char === "$") {
			const next = text[i + 1];
			if (next === undefined || /\s/.test(next)) {
				i++;
				continue;
			}
			const newline = text.indexOf("\n", i);
			const limit = newline < 0 ? length : newline;
			let end = i + 1;
			do end = findClosing(text, end, "$", limit);
			while (end >= 0 && (/\s/.test(text[end - 1]) || /\d/.test(text[end + 1] ?? "")) && ++end);
			if (end < 0) {
				ranges.push({ from: i + 1, to: limit, display: false, closed: false });
				i++;
			} else {
				ranges.push({ from: i + 1, to: end, display: false, closed: true });
				i = end + 1;
			}
		} else i++;
	}
	return ranges;
}

function findClosing(text: string, from: number, delimiter: string, limit: number): number {
	for (let i = from; i < limit; i++) {
		if (text[i] === "\\") i++;
		else if (text.startsWith(delimiter, i)) return i;
	}
	return -1;
}

function findCodeEnd(text: string, from: number, count: number): number {
	const runs = /`+|\n[ \t]*\n/g;
	runs.lastIndex = from;
	for (let run = runs.exec(text); run; run = runs.exec(text)) {
		if (run[0][0] !== "`") return -1;
		if (run[0].length === count) return run.index + count;
	}
	return -1;
}

/** The section around an offset. Closed sections win over unfinished ones. */
export function mathAt(ranges: MathRange[], offset: number): MathRange | null {
	const around = ranges.filter((range) => range.from <= offset && offset <= range.to);
	return around.find((range) => range.closed) ?? around[around.length - 1] ?? null;
}

export interface Trigger {
	kind: "command" | "environment" | "end";
	query: string;
	/** Characters before the cursor that a completion replaces. */
	length: number;
}

/** Decides from the text before the cursor whether a completion makes sense. */
export function findTrigger(before: string): Trigger | null {
	const environment = /(\\+)(begin|end)\{([a-zA-Z*]*)$/.exec(before);
	if (environment && environment[1].length % 2 === 1) {
		return {
			kind: environment[2] === "begin" ? "environment" : "end",
			query: environment[3],
			length: environment[3].length + environment[2].length + 2,
		};
	}
	const command = /(\\+)([a-zA-Z]*)$/.exec(before);
	if (command && command[1].length % 2 === 1) {
		return { kind: "command", query: command[2], length: command[2].length + 1 };
	}
	return null;
}

/** Environments opened but not closed in the text, innermost last. */
export function openEnvironments(source: string): string[] {
	const open: string[] = [];
	for (const [, kind, name] of source.matchAll(/(?<!\\)(?:\\\\)*\\(begin|end)\{([^{}]*)\}/g)) {
		if (kind === "begin") open.push(name);
		else if (open[open.length - 1] === name) open.pop();
	}
	return open;
}
