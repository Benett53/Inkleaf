export interface Problem {
	from: number;
	to: number;
	message: string;
}

/** Structural checks with exact positions: braces, environments and \left/\right pairs. */
export function checkLatex(source: string): Problem[] {
	const problems: Problem[] = [];
	const stack: { kind: "{" | "left" | "begin"; name: string; from: number; to: number }[] = [];
	const token = /\\(begin|end)\s*\{([^{}]*)\}|\\(left|right)(?![a-zA-Z])|\\[a-zA-Z]+|\\[^]|%[^\n]*|[{}]/g;
	const describe = (entry: (typeof stack)[number]) =>
		entry.kind === "{" ? "Missing closing brace" : entry.kind === "left" ? "\\left without \\right" : `\\begin{${entry.name}} without \\end{${entry.name}}`;

	const close = (kind: (typeof stack)[number]["kind"], name: string, from: number, to: number, message: string) => {
		const index = stack.findLastIndex((entry) => entry.kind === kind && entry.name === name);
		if (index < 0) {
			problems.push({ from, to, message });
			return;
		}
		for (const entry of stack.splice(index).slice(1)) problems.push({ from: entry.from, to: entry.to, message: describe(entry) });
	};

	for (const match of source.matchAll(token)) {
		const from = match.index;
		const to = from + match[0].length;
		if (match[1] === "begin") stack.push({ kind: "begin", name: match[2], from, to });
		else if (match[1] === "end") close("begin", match[2], from, to, `\\end{${match[2]}} without \\begin{${match[2]}}`);
		else if (match[3] === "left") stack.push({ kind: "left", name: "", from, to });
		else if (match[3] === "right") close("left", "", from, to, "\\right without \\left");
		else if (match[0] === "{") stack.push({ kind: "{", name: "", from, to });
		else if (match[0] === "}") close("{", "", from, to, "Closing brace without an opening one");
	}
	for (const entry of stack) problems.push({ from: entry.from, to: entry.to, message: describe(entry) });
	return problems.sort((a, b) => a.from - b.from);
}
