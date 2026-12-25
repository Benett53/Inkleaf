import esbuild from "esbuild";

const watch = process.argv.includes("--watch");
const context = await esbuild.context({
	entryPoints: ["src/main.ts"],
	bundle: true,
	outfile: "main.js",
	format: "cjs",
	platform: "browser",
	target: "es2023",
	external: ["obsidian", "electron", "@codemirror/*", "@lezer/*"],
	minify: !watch,
	sourcemap: watch ? "inline" : false,
	legalComments: "none",
	logLevel: "info",
	banner: {
		js: "/* Inkleaf, MIT license. Bundles pdf-lib (MIT) and perfect-freehand (MIT), see THIRD_PARTY_LICENSES.md. */",
	},
});
if (watch) await context.watch();
else {
	await context.rebuild();
	await context.dispose();
}
