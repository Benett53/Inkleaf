import { snippet } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { checkLatex } from "../src/latex/check";
import { COMMANDS, ENVIRONMENTS } from "../src/latex/commands";
import { completeLatex, findDefinitions, matchScore, parseMacros } from "../src/latex/complete";
import { findMath, findTrigger, mathAt, openEnvironments } from "../src/latex/context";

const sources = (text: string) => findMath(text).map((r) => (r.closed ? "" : "?") + text.slice(r.from, r.to));

/** Text after inserting a completion for the given text before the cursor. */
function insert(before: string, label: string, macros = parseMacros("")): string {
	const trigger = findTrigger(before)!;
	const completion = completeLatex(trigger, before, macros).find((c) => c.label === label);
	if (!completion) throw new Error(`${label} not offered`);
	let state = EditorState.create({ doc: before });
	snippet(completion.template)(
		{ state, dispatch: (tr) => (state = tr.state) },
		{ label },
		before.length - trigger.length,
		before.length,
	);
	return state.doc.toString();
}

describe("findMath", () => {
	it("finds inline and display math", () => {
		expect(sources("a $x$ b $$y\nz$$ c")).toEqual(["x", "y\nz"]);
	});
	it("ignores code, comments, escapes and prices", () => {
		expect(sources("`$a$` \\$b\\$ %%$c$%% it costs $5 and $6 today")).toEqual(["?5 and $6 today", "?6 today"]);
		expect(sources("```\n$a$\n```\n$b$")).toEqual(["b"]);
		expect(sources("~~~tex\n$$\n~~~\n$b$")).toEqual(["b"]);
		expect(sources("---\nprice: $1$\n---\n$b$")).toEqual(["b"]);
	});
	it("reports unfinished math at the cursor", () => {
		const text = "text $\\alp";
		expect(mathAt(findMath(text), text.length)).toMatchObject({ closed: false, display: false });
		expect(mathAt(findMath("a $x$ b"), 7)).toBeNull();
		expect(mathAt(findMath("$$\n\\fr"), 6)).toMatchObject({ display: true, closed: false });
	});
	it("handles escaped dollars inside math and an unclosed code fence", () => {
		expect(sources("$a\\$b$")).toEqual(["a\\$b"]);
		expect(sources("```\n$a$")).toEqual([]);
	});
	it("stays fast on long notes", () => {
		const text = "Some text with $x^2$ and `code`.\n".repeat(5000);
		const start = performance.now();
		expect(findMath(text)).toHaveLength(5000);
		expect(performance.now() - start).toBeLessThan(500);
	});
});

describe("findTrigger", () => {
	it("recognizes commands and environments", () => {
		expect(findTrigger("x + \\al")).toEqual({ kind: "command", query: "al", length: 3 });
		expect(findTrigger("\\begin{pm")).toEqual({ kind: "environment", query: "pm", length: 9 });
		expect(findTrigger("\\end{")).toEqual({ kind: "end", query: "", length: 5 });
	});
	it("does not mistake a line break for a command", () => {
		expect(findTrigger("a \\\\")).toBeNull();
		expect(findTrigger("a \\\\alpha")).toBeNull();
		expect(findTrigger("a \\\\\\alpha")).toMatchObject({ query: "alpha" });
	});
});

describe("completeLatex", () => {
	const labels = (before: string, usage = {}) => completeLatex(findTrigger(before)!, before, [], usage).map((c) => c.label);
	it("ranks exact and prefix matches first", () => {
		expect(labels("\\in")[0]).toBe("\\in");
		expect(labels("\\alp")[0]).toBe("\\alpha");
		expect(labels("\\Del")[0]).toBe("\\Delta");
	});
	it("finds entries by keyword and by abbreviation", () => {
		expect(labels("\\infinity")[0]).toBe("\\infty");
		expect(labels("\\fraction")).toContain("\\frac");
		expect(labels("\\lngrarr")).toContain("\\longrightarrow");
	});
	it("prefers frequently used entries within the same match class", () => {
		expect(labels("\\var", { varphi: 9 })[0]).toBe("\\varphi");
		expect(labels("\\in", { infty: 50 })[0]).toBe("\\in");
	});
	it("inserts templates literally correct", () => {
		expect(insert("\\frac", "\\frac")).toBe("\\frac{}{}");
		expect(insert("\\sum", "\\sum")).toBe("\\sum_{i=1}^{n}");
		expect(insert("\\lim", "\\lim")).toBe("\\lim_{n \\to \\infty}");
		expect(insert("\\left", "\\left\\{")).toBe("\\left\\{  \\right\\}");
		expect(insert("\\left", "\\left\\|")).toBe("\\left\\|  \\right\\|");
		expect(insert("\\left", "\\left<")).toBe("\\left\\langle  \\right\\rangle");
		expect(insert("\\int", "\\int_a^b")).toBe("\\int_{a}^{b} f(x) \\,dx");
		expect(insert("\\begin{pma", "pmatrix")).toBe("\\begin{pmatrix}\n &  \\\\\n & \n\\end{pmatrix}");
		expect(insert("\\substack", "\\substack")).toBe("\\substack{ \\\\ }");
		expect(insert("\\argmax", "\\argmax")).toBe("\\operatorname*{arg\\,max}_{}");
	});
	it("offers the open environment for closing", () => {
		expect(labels("\\begin{cases} a \\end{")).toEqual(["\\end{cases}"]);
		expect(labels("\\begin{cases} a \\e")[0]).toBe("\\end{cases}");
		expect(openEnvironments("\\begin{a}\\begin{b}\\end{b}")).toEqual(["a"]);
	});
	it("has unique names and balanced templates", () => {
		const names = COMMANDS.map((c) => c.name);
		expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
		for (const { name } of COMMANDS) if (name !== "\\begin") expect(checkLatex(insert(/^\\[a-zA-Z]+/.exec(name)![0], name)), name).toEqual([]);
		for (const { name } of ENVIRONMENTS) expect(checkLatex(insert("\\begin{" + name, name)), name).toEqual([]);
	});
	it("returns nothing for text that matches no command", () => {
		expect(matchScore("zzz", "alpha")).toBeNull();
	});
});

describe("custom macros", () => {
	it("parses the setting", () => {
		const macros = parseMacros("\\RR = \\mathbb{R}\nnonsense\n\\norm = \\left\\{ $1 \\right\\}");
		expect(macros.map((m) => m.name)).toEqual(["\\RR", "\\norm"]);
		expect(insert("\\RR", "\\RR", macros)).toBe("\\mathbb{R}");
		expect(insert("\\norm", "\\norm", macros)).toBe("\\left\\{  \\right\\}");
	});
	it("finds definitions in the note", () => {
		const found = findDefinitions(["\\newcommand{\\foo}[2]{#1 #2} \\def\\bar{x} \\DeclareMathOperator{\\rank}{rank}"]);
		expect(found.map((m) => m.template)).toEqual(["\\foo{${}}{${}}", "\\bar", "\\rank"]);
	});
});

describe("checkLatex", () => {
	const messages = (source: string) => checkLatex(source).map((p) => `${source.slice(p.from, p.to)}: ${p.message}`);
	it("accepts correct input", () => {
		expect(messages("\\left\\{ \\frac{a}{b} \\right. \\begin{a}x\\end{a} \\leftarrow \\{ % {")).toEqual([]);
	});
	it("reports problems at their position", () => {
		expect(messages("\\frac{a}{b")).toEqual(["{: Missing closing brace"]);
		expect(messages("a}")).toEqual(["}: Closing brace without an opening one"]);
		expect(messages("\\begin{a}x\\end{b}")).toEqual([
			"\\begin{a}: \\begin{a} without \\end{a}",
			"\\end{b}: \\end{b} without \\begin{b}",
		]);
		expect(messages("\\left( x")).toEqual(["\\left: \\left without \\right"]);
	});
});
