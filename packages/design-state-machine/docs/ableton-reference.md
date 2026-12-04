# The LFO as the reference for Ableton devices

`components/lfo.json` is the reference device. It is laid out like Ableton's LFO
and built from the widgets in the table below. Build a new Max for Live device
the same way. Run `npm run stage`, pick `lfo`, and use it before you read the
rest.

Sources: the layout and the maths come from the LFO node of a camera app
(its card, its scope and its processor). The maths is `DSM.lfo`
(`kits/audio-device/lfo.js`), and its tests are the reference tests of that
node.

## The idea: a device is a parent with widgets

A flat machine for a device with 20 controls has one state for every
combination of hover, drag, focus and mode. The check cannot list that many.
So a device has two levels:

| Level | Holds | Checked as |
|---|---|---|
| The **widget** (`knob`, `numbox`, `chip-*`, `scope`) | Its own interaction: hover, drag, focus, enabled, and its own modes | One small machine. Every state has a look, a motion and a key |
| The **device** (`lfo`) | The modes that change what the whole device shows: power, Mod or Remap, Hz or Sync, Hold, mapping, the list view, the clock | One machine of 9 regions (384 reachable combinations) |

The device drives its widgets with `bind` entries (see `docs/spec.md`, section
9). It never draws a widget's look. A widget is designed once and used many
times.

## The widgets

| Widget | Size | Use | States of its own |
|---|---|---|---|
| `knob` | 48 × 60 | A panel knob: label, ring with a value arc and a pointer, value text | availability, interaction (rest, hover, drag), focus, polarity (unipolar, bipolar) |
| `numbox` | 56 × 30 | An LCD value: label above, value below in amber | availability, interaction, focus |
| `numbox-mod` | 40 × 16 | A modulation amount in cyan | availability, interaction, focus |
| `numbox-boxed` | 58 × 16 | A light numbox on the panel (Phase) | availability, interaction, focus |
| `chip-lcd`, `chip-lcd-mod` | 48 × 16 | A small LCD button, amber or cyan; filled when on | availability, value, interaction, focus |
| `chip-panel` | 34 × 16 | A panel button: Hz, sync, ×10, Hold, Retrigger | as `chip-lcd` |
| `scope` | 260 × 44 | The wave, and a status text only when something needs attention | power, trace (live, held), learn, rate, clock |

A widget's size is its design size. A device places it with `at` and may
stretch it with `size` (boxes, texts, rings and plots stretch; arcs and paths
do not). The pointer touches the box that the widget names as `hit` (the
default is the part `hit`).

## Conventions that the widgets keep

- **Roles.** LCD ground `surface.display`, its guides `line.display`, its
  labels `text.display-label`. Amber is `signal.primary` and cyan (modulation)
  is `signal.secondary`. A panel button is `surface.raised` with a
  `line.control` border. Focus is `line.focus`. Every mark of a device that is
  off is `state.inactive`, and the state has the tag `inactive`.
- **Events.** A host event that sets a state has a pair of names: `POWER.ON` and
  `POWER.OFF`, `RATE.HZ` and `RATE.SYNC`. A click that toggles is one event:
  `HOLD.TOGGLE`, `MODE.TOGGLE`. The pointer events are `POINTER_ENTER`,
  `POINTER_LEAVE`, `POINTER_DOWN`, `POINTER_UP`. A key that acts on a widget is
  `KEY_ADJUST` or `KEY_ACTIVATE`, and it works only while the widget has focus.
- **Values are not states.** The position of a knob, the text of a value and
  the points of the wave belong to the host. The look reads them:
  `{ "input": "value", "scale": 0.75 }` for the arc of a knob, and a `plot`
  part for the wave. The machine never holds a number.
- **Bypass.** The device sends `DISABLE` to every widget, and `ENABLE` when it is
  on again. The widget fades to the inactive colour.
- **Layout.** Copy the numbers of `LfoNodeCard`: the device is 272 wide with
  6 units of padding, the LCD is 105 high, a knob is 30 units across, and a
  small button is 16 high. The LFO's own layout is in `components/lfo.json`.

## How to build the next device

Use the order of `AGENTS.md`, with these changes for a device (a mapping path or slot: `path-row` or `slot-row`, never a new row):

1. **List the widgets.** Each control of the device is a widget that exists, or
   a new widget with its own component file. A new widget needs the full
   declarations (invariants, ignored events, motion, keys) and its own stories.
2. **List the device modes.** Put in the parent machine only the modes that
   change what more than one widget shows. Name each region for what it is
   (`rate`, `hold`, `learn`). Do not put hover, drag or focus in the parent.
3. **Place the widgets** with `child` parts, in the order of drawing. Give every
   child a `bind` for power (`DISABLE` and `ENABLE`) and a `bind` for each mode
   that it shows.
4. **Give the host its work.** A host writes the text (`slots`), the numbers
   (`values`) and the lines (`data`), and turns a drag into a value. The stage
   host of `lfo` in `adapters/web/stage/client.js` is the model.
5. **Add stories.** Each mode is a story. A story may set the state of a child
   (`"children": { "rate": ["interaction.drag"] }`).
6. **Run** `npm run check`, then `npm run stage`. Drag every control.

The regions `lifecycle`, `host`, `hold`, `mapping` and `view` of the
audio-device kit map to the device modes above.

## The structure of a device (from Auto Filter)

This is the standard for every device of the kit. It comes from Ableton's Auto Filter. The LFO layout above is the small case of it. Read it as a set of rules.

**1. Levels.** A device has four levels of ground, each with a role. Nesting goes from the outer to the inner, and an
inner level is never lighter than the level around a group:

| Level | Role | What it is |
|---|---|---|
| 0 | `surface.device` | The body, with the title bar |
| 1 | `surface.section` | A section: a column, a panel, the display section |
| 2 | `surface.group` | A group inset in a section: a few related controls in a darker well (the Envelope group). The strip of a collapsible section is also level 2 |
| LCD | `surface.display` | The darkest: the display and its footer |

**2. A title bar.** The power dot (`dot-button`, 14) at the left and the name of the device. The dot follows the
`power` region and does not disable itself.

**3. A collapsible section at a side, only if the device needs one.** This is the Sidechain of Auto Filter. A device
that has an auxiliary section (a map, a sidechain, a list, help, a log) does it this way, and a device that has none has no
strip and no panel. A panel can be on the left (a source, an input) or on the right (an output, a detail), and a device can
have one on each side; each panel can hold several parts. The left panel:

- The `strip` (16 wide, the full height of the sections) is always there: a triangle at the top, the name of the
  section turned on its side (`angle: -90`), a light at the bottom. The light shows that the section holds something.
- The panel opens **to the left** of the main sections. The main sections do not move. The body grows to the left
  (its `rect` changes from `[LEFT, 0, W, H]` to `[0, 0, W + LEFT, H]`), and what is on the left of the panel (the strip,
  the power dot, the name) moves by `dx`. The stage sizes the drawing to the body (`frame`), so the device stays centred.
- The panel is in the coordinates of the open device. Its parts are hidden while it is closed.
- The panel has parts side by side, each with a `plate` (Paths, Shape; in Auto Filter, External and SC Filter), and a
  1-unit divider between them. Rows of a part are 16 apart.
- The device is never wider than its main sections when the panel is closed.

**4. Main sections in columns,** left to right: a control column (a large knob, its chips, a medium knob), the display
section (the LCD, a row of controls under it), and at the right a group. Sections are 4 apart, and a section has 4 of
padding. Every section is at the same top (22, under the title bar) and the same height (166).

**5. Three sizes of knob.** `knob-lg` (64 wide) for the main control of a section, `knob` (48) for the others, `knob-sm`
(40) for a control of second rank. A row of sections has one large knob in the column that holds the main control.
A knob that has two directions is bipolar (a bind sends `POLARITY.BIPOLAR`).

**6. The LCD holds what is read.** The display, and under it a footer (a line, then a name in bold and the status).
Panel chips (`chip-panel`) and a menu (`menu`) are on the section, under the LCD, not inside it.

**7. What the host owns** is the same as before: text, values, marks. The host wires the strip
(`PANEL.TOGGLE`) and the power dot (`BYPASS` or `ENABLE`), sends `LIGHT_ON` or `LIGHT_OFF` to the strip, and uses `menuKit` for a menu.

**8. Build a device with the helpers of the generator:** a `Frame` (the title bar, the strip, the panel, the look, the motion) and a list of
parts. A device does not draw these itself. The parts of the panel are added with `add(name, part, True)`, and they are cut to the body.

New widgets: `knob-lg`, `knob-sm`, `dot-button`, `strip`, `plate`. New roles: `surface.section`, `surface.group`
(in Max they map to `live_surface_bg` and `live_led_bg`; they were not probed in Live). New in the core: `dx` and the
`angle` of a text part. The reference device (`lfo`) has this structure, and so does every device of a project that follows this file (`docs/projects.md`).

## The earlier layout of the LFO (superseded)

This section is kept for its numbers. It was the layout of the first devices before they took the structure above. Use the structure above for a new device.

1. **An LCD** (`surface.display`, radius 4, 6 from the edge). A header of LCD chips
   (`chip-lcd`, 16 high, at y 11) with the status text on the same line. The display
   under it. A row of LCD numbers or menus (`numbox`, `menu`, 30 high) at the bottom.
2. **A panel row** under the LCD: knobs (`knob`, 48 × 60) for what the user turns, with their
   values, and panel chips (`chip-panel`, 16 high) beside them: Hz and the note chip for
   a rate, RND. A knob that has two directions is bipolar (a bind sends `POLARITY.BIPOLAR`).
3. **A second LCD for a side panel**, with the same top and the same height as the first.
   Its pages are hidden parts; the width of the body follows the page.
4. **Closed width 205.** The LCD holds what is read and the panel row holds what is turned.

## Width: pages and panels

A device should be narrow by default. LFO-Seq was 656 units wide; it is now **205**
(5/16), and the six mapping slots are in a **panel** that opens to the right (374
wide open). This follows the audio-device kit: the width of a device is the
primary width plus the panels that are open.

- **A panel is a state of the parent.** The region `panel` has `closed` and
  `open`, and the events are the kit's: `PANEL.MAP.OPEN`, `PANEL.MAP.CLOSE`,
  `PANEL.MAP.TOGGLE`. A chip in the primary view (`MAP`) shows it, with a bind:
  `panel.open` gives it `VALUE_ON`.
- **The body is the frame.** The `body` part has a `rect` of the closed width, and
  a look rule for `panel.open` gives it the open width. `"frame": "body"` tells a
  host to draw the device as wide as that part. `size` is the widest case.
- **The panel's parts are hidden when it is closed.** A base rule hides them, and
  `panel.open` shows them. A hidden part catches neither the pointer nor the Tab
  key (the web adapter turns off both for a wired part that cannot be seen).
- **Live changes the width at once.** So the body's motion is `snap`, and the
  content of the panel fades in with `panel-reveal`.
- **A page is the same idea with a region.** A device with pages has a region
  `view` (one state for each page); the parts of a page are hidden when it is not
  the current one, and the kit's events are `VIEW.<PAGE>`. Use a page when
  the two views share the same width; use a panel when the second view is
  wanted next to the first.
- **What stays in the primary view** is what the user touches most: the grid and
  its five numbers. What the user sets once (the mapping) goes in the panel.
- **A wait does not need the panel.** A slot can wait while the panel is closed;
  the status says `MAPPING`, and an edit shows over it.

## What the reference does not model yet

- The LFO's waveform menu, and the Rate menu of LFO-Seq. Each is a `numbox`; a click on it steps to the next
  wave. Ableton shows a list. The `select` component models a popup and could
  be used as an LCD menu.
- The mapping list rows are two fixed sample rows with their remove buttons
  left out.
- The scope turns on the host's clock. Live's scheduler is not modelled.
- The values that a mapped parameter shows while the LFO moves it.
- Max: `DSM.max.drawScene` paints a device, but the pointer, the drag and the
  scope data need a host in the device's own `js` code.

## Shared surface styles

Each device uses the patterns in `tokens/styles.json`. A box names its
pattern with `style`, for example `"style": "audio.display"`. The pattern
supplies its fill role, stroke role and radius token. Look rules can override
a pattern for a state, such as a failed display. Keep the base values in the
pattern. Do not copy them into each device.

`tokens/scale.json` supplies the radii. The themes supply the colours of the
roles. A change to one pattern reaches every device in the stage, gallery
and Max bundle. The Max layout export resolves the same tokens.

The generators apply the patterns through `apply_styles` in
`tools/devgen/common.py`. Edit the generator, then generate the component.
Generated component files are not a second source of design values.
