import { describe, expect, it } from "vitest";
import { fillTemplate, findFields, generalize, splitProperties, type TemplateContext } from "../src/templates/engine";

const context: TemplateContext = {
	title: "Lecture 3",
	folder: "Math",
	selection: "selected",
	answers: { Topic: "Series" },
	formatDate: (format) => `<${format}>`,
	dateFormat: "YYYY-MM-DD",
	timeFormat: "HH:mm",
};
const fill = (template: string) => fillTemplate(template, context);

describe("fillTemplate", () => {
	it("fills the core placeholders", () => {
		expect(fill("# {{title}}\n{{date}} {{time}} {{date:dddd, D. MMM}} {{ folder }}").text).toBe(
			"# Lecture 3\n<YYYY-MM-DD> <HH:mm> <dddd, D. MMM> Math",
		);
	});
	it("uses answers and falls back to defaults", () => {
		expect(fill("{{prompt:Topic}} {{prompt:Room|A1}} {{choice:Status|open, done}}").text).toBe("Series A1 open");
	});
	it("reports cursor positions in the filled text", () => {
		expect(fill("{{title}}: {{cursor}}!\n{{cursor}}")).toEqual({ text: "Lecture 3: !\n", cursors: [11, 13] });
	});
	it("leaves unknown placeholders and inserted text alone", () => {
		expect(fill("{{other}} {{x:y}}").text).toBe("{{other}} {{x:y}}");
		expect(fillTemplate("{{selection}}", { ...context, selection: "{{title}} $& $1" }).text).toBe("{{title}} $& $1");
	});
});

describe("findFields", () => {
	it("lists each question once", () => {
		expect(findFields("{{prompt:A}} {{prompt:A|x}} {{choice:B|1,2}} {{date}}")).toEqual([
			{ kind: "prompt", name: "A", options: [], fallback: "" },
			{ kind: "choice", name: "B", options: ["1", "2"], fallback: "1" },
		]);
	});
});

describe("helpers", () => {
	it("splits properties", () => {
		expect(splitProperties("---\na: 1\n---\nText")).toEqual({ properties: "a: 1", body: "Text" });
		expect(splitProperties("---\n---\nText")).toEqual({ properties: "", body: "Text" });
		expect(splitProperties("Text\n---\n")).toEqual({ properties: "", body: "Text\n---\n" });
	});
	it("replaces the title in headings and properties only", () => {
		expect(generalize("---\nname: Foo\n---\n# Foo\nFoo text", "Foo")).toBe("---\nname: {{title}}\n---\n# {{title}}\nFoo text");
	});
});
