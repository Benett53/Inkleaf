/** Greedy line wrapping. Used for display and export, so both break lines at the same places. */
export function wrapText(text: string, width: number, measure: (text: string) => number): string[] {
	const lines: string[] = [];
	for (const paragraph of text.split("\n")) {
		let line = "";
		for (const word of paragraph.split(/(?<=\s)(?=\S)/)) {
			if (measure((line + word).trimEnd()) <= width) {
				line += word;
				continue;
			}
			if (line.trim()) {
				lines.push(line.trimEnd());
				line = "";
			}
			let rest = line + word;
			while (measure(rest.trimEnd()) > width && [...rest].length > 1) {
				const characters = [...rest];
				let count = characters.length - 1;
				while (count > 1 && measure(characters.slice(0, count).join("")) > width) count--;
				lines.push(characters.slice(0, count).join(""));
				rest = characters.slice(count).join("");
			}
			line = rest;
		}
		lines.push(line.trimEnd());
	}
	return lines;
}
