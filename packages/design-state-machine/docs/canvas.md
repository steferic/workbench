# DSM Canvas

DSM Canvas is a local editor for state-first components. It adds an infinite
canvas to a project. The browser and the MCP server use the same document
store. No cloud account is required.

## Start the editor

From this repository, run:

```sh
npm run canvas
```

Open `http://127.0.0.1:4191`. The server binds to the local loopback address.
Keep the process running while you use the editor or its MCP tools.

To attach the editor to another project, run:

```sh
node /absolute/path/to/design-state-machine/adapters/canvas/server.js \
  --project /absolute/path/to/your-project --port 4192
```

You can also install this repository as a local development dependency:

```sh
npm install --save-dev /absolute/path/to/design-state-machine
npx dsm-canvas
```

The editor uses the bundled DSM components. A project can override them with
`components/<name>.json` files that use `dsm-component-v1`. This release does
not import arbitrary React, Vue, or application source into editable nodes.

## Use the canvas

- Drag a board header to move a board. Drag its bottom-right handle to resize it.
- Scroll with 2 fingers on the trackpad (or with the mouse wheel) to pan.
  Hold Shift to scroll sideways with a mouse wheel.
- Pinch on the trackpad, or hold Cmd or Ctrl and scroll, to zoom.
- Hold Space and drag to pan.
- Click **Fit canvas** to see all boards. Use **Fit width** to read a long board from its top. Click a row in the sidebar to focus it.
- Click **Add component** to open the component library.
- On the Pages canvas, use **Show labels** in the toolbar to show or hide item names and origins. Labels start hidden. The browser keeps your choice after a refresh. This setting is independent of **Edit layout** in the inspector. Only the selected item shows resize handles.
- Click a design system in the lower sidebar to apply it to all component
  boards. Undo restores their previous systems. This does not change the native
  build system or the design-system reference boards.
- Select a component board. Choose its design system in the inspector.
- Click a story below a component to play its state transitions. Choose
  **¼× · Review motion** in the inspector to examine the motion.
- Use **Check this component** to check reachable states, declarations, contrast,
  and motion in the selected system. A saved design is not necessarily a valid
  design. Resolve the errors before you mark it complete.
- Use the toolbar or Command/Ctrl+Z to undo. Use Command/Ctrl+Shift+Z to redo.
  Undo and redo apply to both browser and MCP edits. History lasts for the
  current server session.

The canvas and stage share the web preview hosts. Each board has its own engine,
clock, controls, and display data. Quatro and QuatroPoly start a demo note player.
Use **Live preview** in the inspector to play notes or provide demo input. Turn
knobs in the device to change the preview. Click a story to set a device state.

Hidden boards pause their preview clocks. Small overview boards draw at a lower
frame rate. The inspector's motion speed also changes the preview clock. These
hosts use demo input. They do not run Max audio processing or write to Live.
Just has an optional browser sound button; it is off until you press it.

## Browse the M4L collection

The canvas contains all 36 production devices from the current M4L catalog.
The left sidebar shows a tree of the project: collection, group, item. Click
the arrow of a row to open or close it. A name part that 2 or more items
share becomes a folder: " · " separates the parts of a name, and "-" also
separates the parts of a base component name. Click an item to focus it. The tree
groups the devices into instruments, MIDI and harmony, modulation, audio effects, video
controllers, and capture and composition. **Fit canvas** shows the whole collection.

The five video-controller variants have separate boards. Each uses the shared
`fxknobs` component with its own effect state, labels, and source parameter defaults.
All-Pass is included. Diagnostic probes, the reference LFO, and the older separate
Songbook models are not additional production plugins.

For another project, click **Add all M4L devices**, or call `add_m4l_devices` via
MCP. The operation adds missing device boards and preserves existing boards. It
can be undone as one edit. Each device board can use any design-system file.
These are design previews; audio processing still runs in Max for Live.

## Browse the nodes of the camera app

A camera app is a project with the adapter `camera-app`.
Its manifest names an exporter (`catalog`, default `scripts/dsm-node-catalog.mjs`):

```json
{ "schema": "dsm-project-v2", "adapter": "camera-app", "catalog": "scripts/dsm-node-catalog.mjs",
  "components": "design/canvas/components", "systems": "design/canvas/systems",
  "kits": "dsm/kits", "hosts": { "web": "dsm/hosts/web" }, "nodes": "dsm/nodes", "effects": "dsm/camera-effects.json", "tests": "dsm/tests" }
```

The exporter loads the registry of the app in Node and prints every node with
its params (`camera-node-catalog-v1`). It writes nothing. When the canvas
starts, `adapters/canvas/camera.js` builds a card for each node with the
camera-node kit. A node with options in the app's `nodes` folder (`<id>.js`: Datamosh,
Risograph) keeps its tuned card and its display. A node whose id is the name of
a toolkit component that is not a camera node gets the suffix `-node` (`lfo-node`,
`field-node`). A component file of the project with the same name replaces the
built card.

The Components page adds a board for each node that is not on the canvas yet,
with one row for each category in the order of the app. The MCP tool
`add_camera_nodes` does the same. Each board is live: the camera host drives
its knobs, menus, chips and stories. A node with no tuned card has an empty
display well, because the app draws its displays in React.

Start it from the camera app with `npm run design:canvas`
(http://127.0.0.1:4195). The canvas reads the catalog again each time it starts.

## Edit a design system

Each system has a reference board on the canvas and an independent JSON file.
The supplied files are:

- `design-systems/ableton.json`: dark surfaces and precise controls.
- `design-systems/neomorphic.json`: light surfaces and raised or inset controls.

Click a system board to edit its colors, type, corner radii, surface depth,
motion timing, shared patterns, and component look overrides. Color text fields
accept six- or eight-digit hex values. Press Enter or leave a field to save it.
The color picker changes the color to an opaque six-digit value.

Click **Fork this design system** to make an independent file. The new file
starts with the selected system's tokens and rules. It does not inherit future
changes from the source system. Each board keeps its own `systemId`. Two boards
can show the same component through two different systems.

All systems use the component's original machine, events, bindings, and stories.
A system changes the visual treatment. It does not fork the behavior.

The file contains:

| Field | Use |
|---|---|
| `roles` | Semantic colors |
| `font` | Font-family list |
| `scale` | Type, space, strokes, radii, and target sizes |
| `motion` | Named motion tokens |
| `patterns` | Shared part styles, such as `audio.body` |
| `surfaces` | Default looks for a shared style or a control boundary |
| `componentLooks` | Final look rules for a component in this system only |
| `layouts` | Optional. Maps a component to one of its variants, which is the layout of the component in this system |

A `componentLooks` key can end with `*`. For example, `knob*` applies one set of
rules to `knob`, `knob-sm`, and `knob-lg`. The neomorphic file uses this to keep
the knob surface treatment in one place.

A system can also change the layout of a component, not only its look. The
`layouts` map names a variant of the component (a component with `variantOf`).
For example, `"layouts": {"quatro": "quatro--toybox"}` shows the Toybox variant
in each Quatro board of that system. The variant keeps its own name, so its own
host and its own `componentLooks` apply. The variant must have every story of
the component, because a board keeps its story when the system changes. A
`null` value in `update_system` removes the entry. The build uses the same map:
it bakes the variant under the name of the device. The build stops if the
variant has no Max host of its own (`<variant>.js` in the project's Max hosts).

The order of visual rules is: shared pattern, system surface default, component
look, system family look, exact system-specific component look. Later values override earlier values.
Use role names for colors in look rules. Use radius names from the system scale.

The component inspector also has **Save component look**. This writes a rule to
`components/<name>.json` in the project. It applies to all systems. Undo restores
the previous source file. For generated components, update their generator before
you next regenerate them; this editor does not rewrite Python generators.

## Files and concurrent edits

- `.dsm/canvas.json` stores the board layout, references, selection, and revision.
- `design-systems/*.json` stores the independent design systems.
- `components/*.json` stores component edits made with **Save component look**.
- `.dsm/editor.lock` prevents a second server from writing the same project.
  Exclude this lock from Git. Keep the other files in Git.

Each successful command saves its files. The store replaces each file through a
temporary file. It rolls back writes if a write reports an error. This is not a
crash-safe transaction across all files; use Git for durable recovery.

The editor checks file contents before it writes. If another program changes a
file, the editor refuses to overwrite it. The watcher of a running server loads
a changed design system or visual pattern again (see "Reload without a
restart"). This release does not merge external edits with the edits of the
editor.

A board can name a component or a visual pattern that the project does not have
any more (its file moved to another project, or a person deleted it). The editor
starts all the same. It keeps that board in `.dsm/canvas.json` and puts it in
`document.missing`, not in `document.boards`. The canvas shows a placeholder with
a dashed red border, and a banner counts these boards. **Remove board** deletes a
board, and Undo brings it back. When the file of the component comes back, the
board comes back after the next reload. `get_basic_info` lists these boards
under `missing`.

## Connect an MCP client

Click **Connect an agent** in the sidebar for configuration with the actual local
path. A typical configuration is:

```json
{
  "mcpServers": {
    "dsm-canvas": {
      "command": "node",
      "args": [
        "/absolute/path/to/design-state-machine/adapters/canvas/mcp.js",
        "--url",
        "http://127.0.0.1:4191"
      ]
    }
  }
}
```

The bridge uses MCP stdio with protocol version `2025-11-25`. It forwards calls
to the running editor. It does not start a second document store. Read
`get_basic_info` first. Use its revision as `expectedRevision` on edits to detect
intervening changes. The tools return an error if the revision is stale.

The MCP list has 34 tools. Several use Paper-style names, but their schemas
and node model are specific to this editor. This is not a drop-in Paper server.
A tool that has an `op` argument does the work of several older tools. The
server also accepts the older names (for example `rename_nodes`,
`insert_page_item` and `add_camera_nodes`), so an older agent or script still
works. The older names are not in the list, because each listed tool costs
tokens at each connection.

| Group | Tools |
|---|---|
| Read | `get_basic_info`, `get_tree_summary`, `get_node_info`, `get_selection`, `get_selection_context`, `get_project_info` |
| Components | `get_component`, `validate_component`, `set_component_look` |
| Look at a board | `get_screenshot`, `get_property_sources`, `get_composition`, `export` |
| Boards | `create_artboard`, `update_board`, `delete_nodes`, `duplicate_nodes`, `add_project_boards` |
| Pages | `edit_page` (op `create`, `insert`, `update`, `move`, `remove`, `promote`, `resize`), `set_layout`, `set_item_constraints`, `edit_instance` (op `slot`, `content`, `override`, `reset`), `page_scenario` (op `set`, `delete`, `preview`, `viewport`) |
| Systems | `get_tokens`, `set_tokens`, `create_design_system`, `set_build_design_system` |
| References and visuals | `get_references`, `get_reference_image`, `edit_reference` (op `add`, `update`, `remove`), `get_visual_patterns`, `edit_visual_pattern` (op `create`, `update`, `board`, `enable`) |
| History | `undo`, `redo` |

The read tools give small replies, because an agent pays for each byte:

- `get_basic_info` gives the count of boards of each kind, not the boards.
- `get_tree_summary` gives one line for each board (`id | name | component |
  story`). `filter` finds boards by id, name or component. `limit` (80 by
  default) and `offset` divide a long list into pages.
- `get_component` gives an outline by default: the axes, the events, one line
  for each part, the stories and the counts. With `part`, it gives one part:
  its definition, its look, motion and still rules, and its look in each
  story. The look rules that set the same values are in one group. With
  `full: true`, it gives the whole definition and its state space. The state
  space of a device can be 1.5 MB, so do not use `full` to read a component.

### The tools from a shell

An agent with no MCP (Codex, a subagent) uses the same tools with
`npm run dsm -- <tool> '<json>'` (`tools/dsm.js`):

```sh
npm run dsm -- list
npm run dsm -- help get_component
npm run dsm -- get_component '{"component":"risograph","part":"palette"}'
npm run dsm -- get_screenshot '{"nodeId":"cam-risograph"}' --out shot.png
```

The CLI sends the call to the server of the project in the current directory
(or `--project <dir>`). The server writes its port to `.dsm/editor.port`. When
no server runs, the CLI opens the project store itself. An image goes to a PNG
file, and the reply gives its path.

### Reload without a restart

`npm run canvas` watches the files that the server reads once. After an edit
of a kit, a node options file, a host (the DSM's or the project's folders),
`svg.js`, `live.js` or a component file, the
server loads the file again, builds the browser runtime again and tells the
open pages to reload. An edit of `core/`, `tokens/` or the server code
(`adapters/canvas/*.js`, but not `live.js`) still needs a restart. The server
log says so. `--no-watch` stops the watcher.

The watcher also reads the design systems and the visual patterns of the
project. If a person or an agent changes one of these files outside the editor,
the store loads all the files again, and the open pages show the new state. The
undo history becomes empty. If the file is not valid, the canvas keeps the last
valid version, and the banner shows the error until a person fixes the file.

The server sends its state to each open page (`GET /api/server`, and the event
`server` on `/api/events`). A banner at the bottom of the canvas shows these
problems:

- The server runs old code. A file of its code (`core/`, `tokens/`, the server
  files in `adapters/canvas/`) is different from the file at the start.
  Restart the server. If the file becomes the same again, the note goes away.
- The browser code changed after the page loaded. This also occurs after a
  restart with new code. Choose **Reload page**.
- A design system or a visual pattern did not load.
- Some boards use a source that is missing.

At `initialize`, the bridge gives the agent a flow that keeps the token cost
low (`WORKFLOW` in `adapters/canvas/tools.js`). The canvas chat puts the same
flow in each prompt. The agent reads only the part of a component that it
changes. It uses the errors of `validate_component` as the task list. After the
check passes, it calls `get_screenshot` for each board that it changed.

`get_screenshot` returns a PNG of a board in its current story, scenario and
viewport. A headless Chrome, Chromium or Brave makes it. The server operates
the browser through the DevTools protocol on a pipe
(`adapters/canvas/browser.js`), with a temporary profile and no open port. If
no browser is installed, the server uses `rsvg-convert`. Set `DSM_BROWSER` to
use a different browser. A
small board grows to 400 px on its long side, and the long side of any image
stays at 1568 px or less.

The server owns one project, with `fileId: "project"`. Nodes are artboards.
`update_board` changes the board geometry, name, story and design system. `export` returns SVG for a component
or JSON for a design system. These are rendered through the selected system.

Not implemented in this release: arbitrary HTML import, nested DOM editing,
JSX export, comments, collaboration between
people on separate computers, source-code adapters for other frameworks, and
full Paper tool/schema compatibility. Add those through the shared command
store. Do not give the browser and MCP separate mutation implementations.

## Check the implementation

```sh
node --test tests/canvas.test.js
npm run check
```

The canvas tests cover file persistence, independent system forks, undo/redo,
stale revisions, external file conflicts, component source writes, theme
isolation, SVG export, validation, classic-script bundling, and local HTTP access.

## Connect the first native project

The `m4l-devices` adapter reads the device inventory from native Python generators.
It disables patch writes during this read. It requires a known DSM model for each
device. It does not import the native DSP into the browser.

From this repository, run:

```sh
node adapters/canvas/project-cli.js init <project>
node adapters/canvas/server.js --project <project> --port 4193
```

The project manifest is `.dsm/project.json`:

```json
{
  "schema": "dsm-project-v1",
  "adapter": "m4l-devices",
  "components": "design/canvas/components",
  "systems": "design/canvas/systems",
  "buildSystem": "ableton"
}
```

The project owns its systems, component overrides, and canvas document. Shared
DSM definitions are the base. The inspector shows the native generator, local
override, shared model, generated contract, and build artifact for each device.
`get_project_info` returns these paths and the preview capabilities to MCP clients.

Select **Build design system** in **Project source** to choose the native export.
This selection is separate from the system on each board. It is saved in
`.dsm/canvas.json`; the manifest value is the initial default.

```sh
node adapters/canvas/project-cli.js check <project>
node adapters/canvas/project-cli.js sync <project>
```

Export checks every device model and child widget in the selected system. An
error stops the export before generated files change. Export writes the Max
bundle and native contracts. It does not build or install an `.amxd` file.
The native `tools/sync_dsm.py` calls this export; it is the only native export path.
The Max bundle follows Live's theme: each role that `adapters/max/roles.json` binds
reads Live's colour, and the system colour is the fallback outside Live. A system
with `"liveTheme": false` gives the bundle no bindings, so Max draws the system's
fixed palette. Export writes `design/dsm/suite.json` as compact JSON. Its
`project` field names the system file and the theme mode.

This adapter is the first implementation of the project boundary. Phoenix,
Python web frameworks, Next.js, and Storybook need separate preview and source
adapters. They do not need to use the Max export.

## Visual patterns

Use **Visual patterns** in the lower sidebar to browse animated recipes, create
variations, and put them on the canvas. The section is optional per project.
See [Visual patterns](visual-patterns.md) for files, controls, and the host API.

## Canvas pages and local agent chat

Use **Components** to see composed controls and devices. Use **Design systems**
to see the token and style reference boards. Use **Visuals** to
see each saved visual recipe on its own board. The first visit adds missing
recipe boards. It does not change component positions. Both pages share tokens,
selection, and undo history.

Click a component or a part of a component. The outline shows the selection.
For a child widget, the selection includes its path, such as `attack/hit`.
**Details** shows the selected widget's look rules. A rule on a shared widget
applies to every use of that widget. Use a design-system rule for a style variant.
Visual recipes have continuous motion controls in Details.

Use **AI Chat** to send a request to the local `codex` or `claude` CLI. Install
and sign in to the CLI first. The agent menu shows the local sign-in status.
The server uses the CLI on its PATH. It does not ask for or store an API key.
The canvas sends the selected board, exact part, definition, recipe, and project
paths with the request. The selection is fixed for that request. A later click
does not change its target.

This chat is a separate conversation from an open coding-agent app. Recent
messages are supplied to each CLI turn. In **Canvas edits only** mode, the agent uses the canvas MCP tools to edit
recipes, component looks, tokens, and boards. Use **Code + canvas** for a new
renderer or another source-code change. **Connect an
agent** shows the MCP configuration. External agents can call
`get_selection_context` to read the same selection.

Canvas-tool edits use the same store and undo history as manual edits. The UI shows
replies, tool activity, errors, and the start and end document revision. A
completed reply alone does not prove that an edit occurred. Use the preview,
Details, or saved file to check it. **Stop** cancels the current local agent
process. Edits that finished before cancellation remain saved. Use canvas Undo
for canvas-tool edits and version control for source-code edits.

`.dsm/chat.json` stores messages and selection context on this computer. Exclude
this file from version control. CLI requests use the selected provider account;
the prompt and selected project context are sent to that provider. The server
keeps the CLI configuration separate from the user's global configuration.

## Collections and browsing

The navigation separates these collections:

- **Pages**: complete screens or page compositions. This item is available
  in all projects, including M4L.
- **Components**: composed controls and complete features. In the M4L project,
  this collection contains the full plugins.
- **Base components**: reusable controls such as knobs, menus, and number boxes.
  In M4L, the available widgets come from the devices' component dependencies.
- **Visuals**: saved drawing recipes.
- **Design systems**: the token and style reference boards.

Select **All on canvas** to see the current collection. Select **One at a time**,
click an item in the list, or use the arrow buttons to inspect one item. The
Left and Right keys move through the list and stop at its ends. These keys do
not change the selected item while you type, edit Details, use a dialog, or
operate a live component preview. The list filter also limits the browse order.

The URL stores the collection, view mode, and focused board. Board positions
stay unchanged when you switch views. The first visit to Base components adds
missing widget boards. Later visits do not add duplicates.

Use **Collection** in a component's Details to move that board between Pages,
Components, and Base components. The change does not alter its definition or
state machine. It is saved in `.dsm/canvas.json` and supports Undo. The MCP tool
`set_collection` makes the same change. `create_artboard` also accepts a
`collection` argument. A definition with category `page` belongs to Pages by
default. These are DSM compositions; this feature does not discover or render
Phoenix, Python, or Next.js routes without a project adapter.

## Source-code access from chat

**Code + canvas** is the default agent access mode. It uses the local Codex or
Claude CLI to read and edit source files and run project checks. Its working
folder is the connected project. The shared DSM toolkit is an additional
working folder, so the agent can change a drawing engine or preview adapter.
It uses the existing CLI login. It does not attach to this app's current coding
conversation or copy that conversation's full history.

**Canvas edits only** keeps the original MCP-only behavior. It can edit saved
tokens, recipes, component looks, and boards. It cannot edit source code or run
shell commands. You can change the mode before a request. The selected mode is
stored with each message.

In code mode, each reply lists files that changed during the request and shows
small text files before and after the change. The comparison starts with the
current working files, so pre-existing uncommitted changes are not reported as
new changes. Concurrent edits by another process can also appear in this list.
Build output, dependencies, environment files, and local chat state are excluded.
Large or binary files have a path and status without text contents.

Source edits remain in the working tree and are not part of canvas Undo. MCP
edits still support Undo. After direct edits to saved design data, the server
reloads that data and clears the earlier canvas undo history. This prevents an
old undo snapshot from overwriting a source edit. Invalid saved data causes a
visible reload error; the server does not overwrite that file.

Use **Reload preview** after a code change. Changes to server code, the core,
or token vocabulary need a canvas-server restart; the reply shows this. The
agent must follow project instructions, preserve unrelated work, and run the
checks that apply to its change. A build is not an installation in Live.

## Compose a page

Select **Pages**, then **Add page**. Set its name and coordinate size. The page
has a saved DSM definition and its own state machine. It uses the same roles,
motion tokens and validation as other components.

Use **Insert into page** to add a linked component, text, a box or a group.
A group belongs to the page and can contain more items. Choose **Screenshot or image** to insert a PNG, JPEG or WebP file (up to 12 MB) as page content. Select it to replace the file or choose contain/cover fit. Images use the same geometry, groups, Undo and revision checks as other page items. Select a group as the
insertion parent. The component library can also insert into the selected page.

With **Edit layout** on, drag an item or its label to move it. Drag its lower
right handle to resize it. The inspector also has numeric position and size
fields. **Parent group** moves an item into another group; its coordinates are
relative to the new parent. **Earlier** and **Later** change paint order.
Turn off **Edit layout** to operate the component preview.

The anatomy tree and canvas labels identify these item types:

- **Component**: a reference to a composed shared definition.
- **Base component**: a reference to a shared control or primitive definition.
- **Page only**: an element or group owned by this page.
- **Definition part**: an internal part of a shared component.

The tree shows whether a linked definition comes from the toolkit, the project,
or a project override. **Source & impact** gives its source file, definition
references, canvas boards, instance text overrides and design-system look rules.
Reference counts include loaded definitions, even if they have no canvas board.
The page summary counts composition items, not all internal parts of a shared
control. Repeated page-only primitives with the same content and look are listed
as possible reuse candidates. This is a limited comparison, not a code audit.

Edit instance text in the page inspector. Use **Reset instance text** to use the
shared defaults again. Use **Open shared definition** for changes to all uses.
Shared internal parts cannot be changed with page-local structural commands.

**Make reusable** saves a new definition and replaces the selected page-only
item with a reference. A promoted group also gets independent shared definitions
for its private descendants. Existing shared children remain linked. Removing
an item or a canvas board does not delete its definition files.

Page operations support Undo, revision checks and the composition MCP tools.
Selection context includes the anatomy and source report for the AI agent.
Generated definitions must pass schema and completeness checks in every saved
design system before the operation saves. The renderer permits eight nesting
levels. Arbitrary HTML and application-route imports are not supported.

## Layout and responsive previews

Open **Layout** in the inspector. Select free, row or column layout. Gap and
padding use spacing tokens. Alignment, distribution and wrapping apply to the
items in that container. Select a page-owned group to edit its layout separately.
For a shared definition, its layout affects all linked instances.

**Sizing & constraints** sets fixed, fill or hug sizes, minimum and maximum
sizes, and free-layout pins. Fill divides the available main-axis space among
fill items. Hug uses a child composition's content bounds. Primitive drawings
retain their declared intrinsic bounds. Wrapping moves items onto another row
or column; it does not implement browser text wrapping.

Use **Responsive rules** to choose a different layout direction at a named
breakpoint. Use **Responsive preview** to change a page's viewport without
rewriting its authored size or item coordinates. Gaps, padding and breakpoints
can be edited in a design system's **shape** tab. The same layout calculation
runs in the web renderer, SVG export and Max bundle.

Auto-layout owns item positions. Use **Earlier** and **Later** to change their
order. Dragging an item in auto-layout selects it and explains this rule.
The numeric item fields retain authored geometry; the canvas shows the computed
geometry. Size limits can make a row overflow if its items cannot fit.

## Property sources and local looks

The canvas inspector reads the current preview state. The MCP tool reads the
saved board story and scenario; it does not read live pointer or audio events
from a browser.

Select an item and open **Why this looks this way**. Select a property to see
its definition, pattern, active and inactive state rules, design-system rules,
and instance overrides in order. The winning rule and resolved token value are
shown. **Refresh current values** reads the current preview state again.

For a linked instance in a page, the inspector can override supported look
properties without editing the shared definition. Colours and radii use tokens.
**Reset to shared** removes only that instance property. Text and content-slot
resets have their own controls. Local overrides are listed in the anatomy tree.
The checks reject an override that removes required focus feedback.

## Reusable content slots

Insert **Content slot (default group)** while composing a group. It starts with
page-owned default content. Promote the containing group with **Make reusable**.
You can also select an unbound child in a shared definition and choose
**Expose as content slot → Replaceable content**.

A linked instance lists these slots under **Composition slots**. Choose a
component for each slot or choose **Default** to inherit the original content.
The supplied content is a reference, not a copied definition. Each instance has
its own child state machines. Text slots and content slots are separate.
A slot with active content overrides cannot be removed until those overrides
are reset. Bound children cannot be exposed as replaceable content.

## Page scenarios

Open **Page scenario** and add a named scenario with a purpose. Select a target
and choose an existing child story, text fixtures, numeric input values or
visibility. The name suggestions include Loading, Empty, Error, Disabled and
Populated. The scenario does not create new states in the child machines.

A scenario starts from a fresh page instance. Parent stories run before child
stories. Switching to **Default** removes the fixtures and restores the initial
preview. Hidden items leave auto-layout flow. SVG export uses the selected
scenario and viewport. Scenarios are deterministic fixtures, not a connection
to a backend service.

Saved targets and values are checked. A content-slot change that makes a saved
scenario invalid is rejected. Update or remove the affected scenario first.
These operations save through the same command store and support revision
checks, Undo, and MCP. Property-source and composition reads are available to
an agent through `get_property_sources` and `get_composition`.


## Reference images

Select a page or component. In Details, open **Reference images**. Use **Add
reference images**, drop files into the image area, or paste a screenshot when
no text field is active. You can add multiple PNG, JPEG, WebP or GIF files. Each
file can be up to 12 MB. Click a thumbnail to view the full image. Press Escape
or Close to return. Add notes to explain which details matter. The optional
source URL records where the image came from; it does not import a remote file.

References belong to the definition in this project. All boards and instances
of that definition share them, across design systems. To attach an image to a
nested component, select it and choose its name in **References for**. The root
page or component is the default target. References do not change the component
look, state machine or native device build.

A reference can also belong to the whole project. Choose **Project (every
board)** in **References for**, or open **Open all references** under
**References** in the left sidebar and add the images there. Use a project
reference for a source that applies to many components, for example a
screenshot of the host application.

A component board shows its references in a strip under the stories: first a
**Project** button with the number of project references, then the references
of the component. Click a thumbnail to view the full image. Click **Project**
to open the gallery of all references. **Open all references** shows every reference of the
project in one gallery: the project references, then the references of each
page or component, with **Go to board** for each.

The MCP tools take the component name `@project` for a project reference.

The canvas saves reference records in `.dsm/canvas.json` and image files in
`.dsm/references/`. Keep both paths when you move or version the project. Equal
image files share one stored asset. Add, edit and remove support Undo and Redo.
Removal detaches the record; stored assets remain so Undo can restore them.

The AI selection includes reference names, notes, source URLs and local paths
for the selected definition and its containing page or component. It also
includes the project references, in `projectReferences`. The MCP
`get_reference_image` tool returns the image as image content so an agent can
view it. It must call this tool to inspect the pixels; selection text alone is
not an image. The MCP tools can also add, edit, list and remove references.


## Menus and popup previews

Click a menu to open its choices. Use Up and Down to browse an open list, Enter
or Space to choose, and Escape to close. Click outside the list to dismiss it.
A disabled control does not open. Lists use the active design system and stay
inside the browser viewport. They are drawn above the canvas, outside board
clipping. Changing a board or removing its preview removes its open lists.

The shared preview host supplies demo choices for `menu`, `menu-wave` and
`select` when they appear on their own or inside a generic composition. Device
hosts supply the device's parameter choices. The same list renderer serves both.
Content-slot replacements use the supplied component's controls. On a page,
turn off **Edit layout** to operate its controls.

A pointer or keyboard action cancels a pending story transition for that preview.
The action therefore takes control before a delayed story load can reset it.

### Embedded product images

A page can place a raster render with an `image` part:

```json
{"kind":"image","rect":[20,40,640,480],"src":"data:image/webp;base64,...","fit":"contain"}
```

Use an embedded PNG, JPEG or WebP. Remote URLs and SVG sources are rejected.
The `fit` value is `contain` (default) or `cover`. The image keeps its aspect
ratio. Looks can hide or move the part. The web canvas and SVG export draw the
image. Other adapters must add a renderer before they can draw image parts.
A static render in a design board does not replace a product's live 3D host.


## Screenshot walkthroughs

A page can combine text, numbered steps and embedded screenshots. Text slots
render explicit line breaks in the web canvas and SVG export. Use the Text
area in Details to edit these lines. Text does not reflow when its rectangle
changes size.

Use `edit_page` with `op: "insert"`, `kind: "image"`, `src` (an embedded
PNG, JPEG or WebP data URL), `fit: "contain"` or `"cover"`, and the item
geometry. `op: "update"` can change `src` and `fit` in `patch`. Remote image
URLs and SVG payloads are rejected. A page image is visible content; a
reference image is supporting material in the inspector.

See [the Higgsfield walkthrough example](../examples/higgsfield-workflows/README.md)
for two editable pages with 12 captured screenshots and a local design system.
