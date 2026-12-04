# Camera nodes: the primitives, and how to add a node

A camera app is a chain of **nodes**. A node is a definition: a label, a description and a list of params. This repo
describes such a node as a component (a statechart, a look for each state, a motion), with a **kit of primitives** that is the same
for every node: `kits/camera-node/nodekit.js` (`DSM.nodekit`) turns a definition into a component. The nodes themselves belong to
the app, a project of adapter `camera-app` (`docs/projects.md`): the options of its tuned cards (`nodes`), the engines and displays
of its nodes (`kits`), their hosts (`hosts.web`), the definitions of the nodes (`effects`) and their tests. The canvas builds every
node of the app from its registry (`docs/canvas.md`, "Browse the nodes of the camera app"). Do not edit the app from a task of this
repo.

## The primitives

| Primitive | What it is |
|---|---|
| **The card** | Level 0 body; a title bar (bypass dot, name, info / dice as bare icons of one size, and the cost badge at the far right; no reset icon: a double-click on a control sets its default); an optional display well (an LCD); the grid of controls on a section (level 1); the output section inset as a group (level 2). Mix is always the bottom-right control: the last knob of the output section, or the last control of the grid when there is no output section (`inGrid` keeps an output knob in the grid). Every box has the margin `PAD` to the edge of the card on each side and `GAP` to the next box. The card is at least 200 px wide and as wide as its title bar; a narrow grid sits in the middle of its section |
| **The display** | **Never a long strip over the top of the controls.** It is a well at the **left** as high as the grid (`display.mode: 'side'`), or in the **middle** with a grid of controls on each side (`'center'`, for a node with many controls). Its width is `display.w` (default 168) |
| **Sections** | `source, shape, color, motion, response, output`, in that order (`SECTIONS`); actions last; Mix last |
| **Density** | `compact` (small knobs), `cozy` (medium), `spacious` (large): the size of the cell (`DENSITIES`) |
| **A control for each param type** | range: `knob-sm` / `knob` / `knob-lg` (a range that goes below 0 is bipolar); select: `menu`; toggle: `chip-panel`; button: `chip-panel`; color: `swatch`; file and text: `chip-lcd`; header: `dot-button`, `icon-button` |
| **The grid** | `pack(items, rows, density)`: fills down a column and then across; a knob is one cell; a select, a colour, a file is a wide cell (half high); a toggle or a button is a third high. The knobs after a column of wide cells first fill the rows that the wide cells leave free, two to a row |
| **Controllers** | A param that another param's `visibleWhen` reads is a **region** of the machine: its states are the values that matter and `other`; its events are `KEY.STATE` (`MODE.MELT`, `SCREEN.ON`) |
| **Reflow** | When a controller changes, the visible controls move to the first cells (a `dx`, `dy` and `hidden` look rule for each control and each combination): the card keeps its width, and Mix stays at the bottom right. With more than 32 combinations, the controls stay in place and hide. A toggle in a `visibleWhen` may be `true` or the string `'true'` |
| **The header regions** | `power` (bypass), `load` (cheap, moderate, heavy: the colour of the cost badge), `info` (closed, open: the description and the tips of the params, drawn over the body) |
| **The host** | `DSM.stageCameraNode.make(c, api, K, effect, options)` (`adapters/web/stage/hosts/_camera-node.js`) drives any built card: values, drags, menus, chips, colours (the picker), the controllers, reset and dice, the cost badge. A node adds a **display**: `options.display({ w, h, t, params, off })` returns marks (lines, dots, texts, and `rect` marks with a literal colour such as `#ff48b0` for the user's colours) |

## A tuned node

A node with a picture that explains it gets its own files (a node with none is built by the kit alone, and the stage lists it in "More camera
effects (generated)"):

| File | Content |
|---|---|
| `<nodes>/<id>.js` | The options for `DSM.nodekit.build`: `{ density, rows, display: { mode: 'side' \| 'center', w }, stories, extraParts, extraLook, extraSlots, extraMotion }` |
| `<components>/<id>.json` | The output of `DSM_PROJECT=<app> node tools/gen-camera-node.js <id>`. Do not edit by hand. Then `DSM_PROJECT=<app> node tools/check.js <id>` must print `ok` |
| `<hosts.web>/<id>.js` | Registers `DSM.stageHosts['<id>']` with `DSM.stageCameraNode.make(...)` (`adapters/web/stage/hosts/_camera-node.js`) and the `display` of the node |
| `<kits>/<id>.js` | Only if a small pure JS engine draws the display (`DSM.<id>`), with its tests |
| `<tests>/<id>-node.test.js` | The tests of the node: the layout, what applies in each mode, the display marks |

The folders are those that the app's `.dsm/project.json` names; `node tools/test.js --project <app>` runs the tests.

The stage lists tuned nodes in the "Camera nodes" box (the category is `camera-node`).

A node that has no entry in the definitions (`effects`) can still get a display: add only its host and, for the drawing, its kit.
The canvas builds the card from the app's definition and uses the host of the same name. A node with a display in the app has a port of it in the app's kits, with its tests (`DSM.rgbShift`, `DSM.rgbTear`, `DSM.objectStage`); `DSM.objectStage` is the app's `ObjectDisplay`, and the other nodes that draw an object in 3D can use it too. Every node of the app has an options file; a node with no display in the app has `display: { mode: 'none' }`.

**One height.** On the canvas every card of a node is 228 px high: 3 rows of controls. `standard()` in `adapters/canvas/camera.js` sets `rows: 3`
and `minHeight: 228` for every card (a card with `density: 'compact'` grows to that height). Write `rows: 3` in an options file.

**Look at a card without the canvas.** `node tools/camera-node-shot.js <id> --out card.png [--params '{"key": value}'] [--t 2.5]` builds the card as
the canvas does, puts the values of the params and the display of its host on it, writes a PNG and runs the check (it prints the size and the errors).
It reads the catalog from `dist/camera-catalog.json`; `--refresh` writes the catalog again from the app's exporter (`DSM_PROJECT=<app>`).

## A node in another style

A node may be a variation of another node. The file `<nodes>/<id>.js` then sets `base` (the id of the effect in the
definitions), and `DSM_PROJECT=<app> node tools/gen-camera-node.js <id>` writes `<components>/<id>.json` with the name `<id>`. The kit
options that make a style:

| Option | Use |
|---|---|
| `theme` | The theme that the card is designed for (`neumorphic`). The component gets `"theme"` |
| `widgets` | Replaces a standard widget: `knob`, `knob-sm`, `knob-lg`, `chip-panel`, `chip-lcd`, `swatch`, `menu`, `dot-button`, `icon-info`, `icon-reset`, `icon-dice`, and `key` |
| `widgets.menu: 'keys'` | A select of up to 8 options becomes a group of `key` widgets (2 wide, `keys: { cols, w, h, gap }`), bound to the states of the select. The select becomes a controller, so its events are `KEY.VALUE` (`AXIS.QUAD`). A select with more options stays a menu. `keyLabels` gives shorter labels |
| `chrome` | Look properties for the boxes of the card (`body`, `lcd`, `secParams`, `grpOutput`, `infoBox`): fill, stroke, radius and `elevation` |
| `aboutHead` | The role of the heading in the info text |
| `inDisplay` | The keys of selects that sit in the display well, at its bottom left, not in the grid (`shader-rgb-shift`, `rgbTear`, `puppet2d`) |
| `labels` | A shorter label for a control whose label does not fit its cell (`rgbTear`, `puppet2d`) |
| `inGrid` | The keys of output knobs that stay in the main grid. With no output knob left, the card has no output section |
| `valueLabels` | `{ key: { value: 'short' } }`: a shorter text for a value of a menu that does not fit. The host shows it. A menu in the display is as wide as its longest value needs |

`datamosh-neu` is the example: the same card as Datamosh, in the neumorphic style. Its host (`hosts/datamosh-neu.js`) calls the host of Datamosh and
gives the display its own colours. The generic host (`_camera-node.js`) finds a group of keys by the ids `<param>_k_<value>` and sends the event of the select when a key is pressed.

## Rules for parallel work

Other agents add other nodes at the same time. Edit **only** the files of your node (the table above). Do not edit `kits/camera-node/nodekit.js`,
`adapters/web/stage/hosts/_camera-node.js`, `adapters/web/stage/client.js`, `index.js`, `core/`, any other component, or these docs: if you need a
change in one of them, write what you need in your report. Run only your own tests (`node --test tests/<id>-node.test.js`) and
`node tools/check.js <id>`. Write prose in ASD-STE100. Do not commit.
