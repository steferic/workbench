# DSM Design

DSM Design is the pure design section of the DSM. It has no state machines. A
design is HTML and CSS on a 2D canvas. The editor and the MCP tools copy the
Paper desktop app (paper.design), so an agent that knows Paper can use DSM
Design with no change.

## Open the editor

1. Start the canvas server: `npm run canvas -- --project <dir>` (port 4191 by
   default).
2. Open `http://127.0.0.1:4191/design`.

The canvas of the state machines stays at `/`. **Dashboard** in the tab row
goes back to it.

## The files

- `.dsm/design/<fileId>.json` holds 1 design file: its pages, its nodes and its
  design tokens. Keep these files in Git.
- `.dsm/design/workspace.json` holds the open tabs and the active file.
- `.dsm/design/assets/` holds the images that a design uses. The editor copies
  a local image into this folder, so the design keeps working when the source
  moves.
- `.dsm/design/exports/` holds the files of the export tools.

A file has pages. A page has a root node. The children of the root are the
artboards. A node is 1 of these types:

| Type | HTML | Content |
|---|---|---|
| Frame | `div` and the other block tags | Other nodes |
| Text | an element that holds only text | 1 string. A `<br>` is a line break. There is no rich text |
| Image | `img` | A source URL |
| SVG | `svg` | The SVG markup, without scripts, event attributes or links |

Styles are CSS in camelCase, as `React.CSSProperties`. A design token is a CSS
variable of the file, in the Tailwind v4 namespaces (`--color-*`,
`--spacing-*`, `--text-*` and the others).

## The editor

The layout is the layout of Paper:

- **Tabs.** 1 tab for each open file. **+** makes a new file.
- **Left panel, Design.** The pages (double-click to rename, **+** to add)
  and the layers of the active page. A click on a layer selects it. Shift adds
  it to the selection. A double-click renames it. The eye hides a layer and
  the lock locks it.
- **Left panel, Theme.** The design tokens by type. Edit a value in place.
  **+** adds a token. **Use colours of a DSM design system** makes a
  `--color-*` token for each role of the active DSM design system.
- **Toolbar.** Move (V), Hand (H), Frame (F), Rectangle (R), Text (T), Image
  and Artboard (A). The pen, components and insert are not available yet.
- **Canvas.** Each artboard is real DOM in a shadow root, so it looks the same
  as the export.
- **Right panel.** With no selection: the page colour and the MCP connection.
  With a selection: position, size (Fixed, Fill or Fit), flex layout
  (direction, alignment, gap, padding, clip), appearance, fill, stroke,
  shadow, typography, the image fit, the raw CSS and export. A field accepts a
  token: type `var(--name)` or choose it from the list.

### Selection and editing

- A click selects a layer at the level of the current selection. The first
  click in an artboard selects a direct child of the artboard.
- A double-click goes 1 level deeper. A double-click on a selected text edits
  it in place. Enter saves; Shift+Enter adds a line; Escape cancels.
- ⌘-click selects the deepest layer under the pointer.
- Drag an artboard, or a layer with an absolute position, to move it. Drag a
  layer in a flex layout to change its place among its siblings: a blue line
  shows the new place.
- Drag a handle to resize. Shift keeps the proportions.
- The arrow keys move a free layer by 1 px (10 px with Shift), or move a layer
  in a flex layout before or after its sibling.
- ⌘G groups the selection in a flex frame. ⌘⇧G ungroups.
- ⌘C, ⌘X and ⌘V copy, cut and paste as HTML. The HTML also goes to the system
  clipboard, so it pastes into another file. HTML or text from another program
  pastes as new layers.
- ⌘D duplicates. Delete removes. ⌘Z and ⌘⇧Z undo and redo.
- ⌘A selects the siblings of the selection, or all the artboards.
- Enter selects the first child; Shift+Enter and Escape select the parent.

### Canvas controls

- Scroll to pan. Pinch, or hold ⌘ and scroll, to zoom.
- Space and drag, the hand tool or the middle button pans.
- ⇧1 zooms to fit, ⇧2 zooms to the selection and ⇧0 goes to 100%.
- ⌘\ hides the panels.

## Connect an agent

**Connect more agents** in the right panel shows the configuration. The MCP
server has 2 transports:

- **HTTP:** `http://127.0.0.1:4191/design/mcp`, as Paper serves
  `http://127.0.0.1:29979/mcp`. For Claude Code:
  `claude mcp add --transport http dsm-design http://127.0.0.1:4191/design/mcp`.
- **stdio:** `node adapters/design/mcp.js --url http://127.0.0.1:4191`
  (`npm run design:mcp`). It sends each call to the running server and never
  opens a second store.

The server gives the 37 tools of the Paper MCP server, with the same names and
schemas (`adapters/design/paper-tools.json`). `get_guide` gives the work rules
(`adapters/design/guide.md`). The rules are the same as in Paper: send a brief
before a new design, write 1 visual group for each `write_html` call, check
each section with `get_screenshot`, use the tokens, and call
`finish_working_on_nodes` at the end. While an agent works, its artboards show
a purple **Agent working** frame.

Each reply holds `file`: the file ID, the file name and a hash of the tokens.
If the hash changes, another person or agent changed the tokens.

### Layout and screenshots

A headless Chrome, Chromium or Brave (`DSM_BROWSER`, as for the canvas screenshots)
measures each page and makes the screenshots. The positions, the sizes and
the computed styles of `get_basic_info`, `get_node_info`,
`get_computed_styles` and `find_nodes` come from it. The server keeps the
result for each revision of a file. With no browser, the sizes and the
positions are `null`, as in Paper for a page that is not open.

### What is different from Paper

- No comments: the comment tools reply with an empty list.
- No AI image generation: a `paper-gen://` URL gives an error. Use a solid
  fill, an SVG shape or a local image.
- No video export and no import from Figma.
- `export_combined_pdf` writes 1 PDF for each node, in order.
- `paper-asset://` URLs and absolute paths work for local images. The server
  copies each image into `.dsm/design/assets/`.
- The pen tool and components are not available yet.

## The code

| Path | Content |
|---|---|
| `adapters/design/html.js` | The HTML parser of `write_html`, the SVG sanitizer, the style parser |
| `adapters/design/model.js` | The node model: build nodes from HTML, copy, move, and the HTML, JSX and outline of a node |
| `adapters/design/store.js` | The design files of a project, undo, saves through a temporary file, imported images |
| `adapters/design/measure.js` | Layout, computed styles, screenshots and PDF from headless Chromium |
| `adapters/design/tools.js` | The 37 tools; `paper-tools.json` holds their schemas |
| `adapters/design/tailwind.js` | The Tailwind classes of `get_jsx` with `format: "tailwind"` |
| `adapters/design/mcp.js` | The MCP handler, and the stdio bridge |
| `adapters/design/server.js` | The routes on the canvas server |
| `adapters/design/design.*`, `inspector.js`, `tools-ui.js`, `theme.js` | The editor |
| `tests/design.test.js` | The tests |
