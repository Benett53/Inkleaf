# Inkleaf

Obsidian plugin for writing on PDFs and notes, with LaTeX completion and templates.

| PDF | Note |
| --- | --- |
| ![Highlighted and annotated PDF page](docs/pdf.png) | ![Note with grid, free text and a drawing](docs/note.png) |

| LaTeX completion | Template with questions |
| --- | --- |
| ![Completion list with rendered previews](docs/latex.png) | ![Dialog asking for template values](docs/template.png) |

## Installation

1. Download `inkleaf-<version>.zip` from the [latest release](../../releases/latest).
2. Extract it into `<vault>/.obsidian/plugins/`, so that `<vault>/.obsidian/plugins/inkleaf/main.js` exists.
3. Enable Inkleaf in the settings under Community plugins.

To update, replace the files in the same folder. Settings are kept in `data.json`. Requires Obsidian 1.16.

## Drawing and free text

Open a note or a PDF and select the pen icon in the view header, or run the command "Draw and write on this file".

| Key | Tool | Key | Tool |
| --- | --- | --- | --- |
| V | Select, move, resize | L | Line |
| T | Text (Markdown and LaTeX) | A | Arrow |
| P | Pen | R | Rectangle |
| H | Highlighter | O | Ellipse |
| E | Eraser | Esc | Done |

- Images can be inserted from the vault or pasted.
- Shift keeps lines straight and shapes regular, Alt ignores the paper lines.
- The paper button shows ruled lines, a grid or dots. New text and shapes align with them.
- In notes, every item belongs to a line of text and moves along when text is added above.
- A pen reports pressure. Once a pen was used, fingers scroll instead of drawing.

"Export annotated copy" writes a new PDF that contains all items. The original PDF is never changed. In PDFs, Markdown formatting is shown only in text that contains a formula. Such text, and characters outside of the standard PDF fonts, are exported as images.

### Files

Items are stored as JSON next to the file they belong to, for example `Lecture.pdf.inkleaf.json`. The file moves along when the note or PDF is renamed within Obsidian. Notes themselves are not changed. If you use Obsidian Sync, enable syncing of all other file types.

## LaTeX

- Commands and environments are suggested after a backslash inside `$…$` and `$$…$$`, with a rendered preview. They are found by name, abbreviation or keyword, for example `\infinity`.
- Enter or Tab inserts, Tab and Shift+Tab move between the fields.
- `\begin{` inserts the complete environment, `\end{` closes the open one.
- Macros defined in the note with `\newcommand` and custom completions from the settings are suggested as well.
- Inline formulas are previewed while editing. Unbalanced braces, unclosed environments and unknown commands are underlined.

## Templates

"Save note as template" and "Save selection as template" store a template in the template folder. "New note from template" and "Insert template" use one. Drawings and paper of the template are copied too.

| Placeholder | Result |
| --- | --- |
| `{{title}}`, `{{folder}}` | Name of the note and of its folder |
| `{{date}}`, `{{time}}`, `{{date:dddd}}` | Current date and time, optionally with a format |
| `{{prompt:Topic}}`, `{{prompt:Topic\|Default}}` | Asks for a text |
| `{{choice:Status\|open,done}}` | Asks for one of the options |
| `{{selection}}` | Text selected before inserting |
| `{{cursor}}` | Cursor position afterwards |

Templates for the core Templates plugin work unchanged.

## Limitations

- Drawings do not appear in embeds, in the PDF export of notes or on Obsidian Publish.
- Encrypted PDFs can be annotated but not exported.
- Renaming files outside of Obsidian does not move the JSON file.
- Tested on desktop (Linux). Mobile is untested.

## Development

```
npm install
npm test
npm run package
```

## License

MIT. Licenses of bundled packages are listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

Parts of this project were created with AI assistance.
