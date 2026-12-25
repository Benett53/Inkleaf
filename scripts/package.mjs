// Puts the release files into dist/.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";

const { version } = JSON.parse(readFileSync("manifest.json", "utf8"));
const known = JSON.parse(readFileSync("versions.json", "utf8"));
if (version !== JSON.parse(readFileSync("package.json", "utf8")).version) throw new Error("manifest.json and package.json have different versions");
if (!known[version]) throw new Error(`versions.json has no entry for ${version}`);
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist/inkleaf", { recursive: true });
for (const file of ["main.js", "manifest.json", "styles.css"]) {
	cpSync(file, `dist/${file}`);
	cpSync(file, `dist/inkleaf/${file}`);
}
for (const file of ["LICENSE", "THIRD_PARTY_LICENSES.md"]) cpSync(file, `dist/inkleaf/${file}`);
execFileSync("zip", ["-qr", `inkleaf-${version}.zip`, "inkleaf"], { cwd: "dist" });
rmSync("dist/inkleaf", { recursive: true });
