// Collects the license texts of everything that ends up in main.js.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import esbuild from "esbuild";

const result = await esbuild.build({
	entryPoints: ["src/main.ts"],
	bundle: true,
	write: false,
	metafile: true,
	format: "cjs",
	external: ["obsidian", "electron", "@codemirror/*", "@lezer/*"],
});
const packages = new Set();
for (const input of Object.keys(result.metafile.inputs)) {
	const match = /^.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(input);
	if (match) packages.add(match[0]);
}
let text = "# Third-party licenses\n\nmain.js contains the following packages.\n";
for (const folder of [...packages].sort()) {
	const info = JSON.parse(readFileSync(folder + "package.json", "utf8"));
	const file = readdirSync(folder).find((name) => /^licen[sc]e/i.test(name));
	text += `\n## ${info.name} ${info.version} (${info.license})\n\n`;
	text += file && existsSync(folder + file) ? "```\n" + readFileSync(folder + file, "utf8").trim() + "\n```\n" : `No license file in the package. Source: ${info.repository?.url ?? info.homepage}\n`;
}
writeFileSync("THIRD_PARTY_LICENSES.md", text);
console.log([...packages].join("\n"));
