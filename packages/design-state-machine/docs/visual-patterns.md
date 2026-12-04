# Visual patterns

A visual pattern is a reusable drawing recipe. It is separate from a component
statechart and from the surface patterns in a design-system file. A recipe names
a renderer, its parameters, and a semantic color role. The host supplies time
and input. The renderer has no clock and returns the standard DSM marks scene.

## Use the library

Open **Visual patterns** below **Design systems**. The library is enabled by
default in DSM and in an M4L project. In another project, select **Enable visual
patterns**. **Visuals** opens a separate infinite canvas with a board for every
recipe. **Search library** opens search, category filters, and animated previews.

The starter recipes are Signal ribbon, Flow contours, Particle cloud, Orbital
rings, and Voxel lattice. Categories separate signals, fields, and forms, and
identify 2D or 3D geometry. These are original starter renderers. The library
does not import all of the Book of Shapes collection.

Select a board, or use **Open** in the search library. Use **Details** to
change its renderer, description, color role, and parameters. **Create variation**
makes an independent recipe. All boards that refer to a recipe share its edits.
The lower design-system buttons change the theme of visual boards too.

Speed, motion depth, and spread are continuous controls. Their values move
smoothly while you drag them. Detail changes the number of elements. It is a
structural control; do not use it as a continuous animation input.

Each preview has a playback statechart: playing, paused, and reduced. Reduced
motion shows a still frame. The preview reads the operating system's motion
preference on mount. Hidden previews pause their clocks. The browser supplies
demo input; it does not read audio or MIDI from Live.

The library footer can disable the section for this project. This keeps saved
recipes and existing boards. Undo and redo apply to recipe edits and board
changes. Export on a visual board writes an SVG still. MCP export with format
`json` returns the recipe.

## Files and host API

M4L recipes are saved in `design/canvas/visual-patterns/*.json`. Other projects
use `visual-patterns/*.json`. A project manifest can set `visualPatterns` to a
relative directory. The shared defaults are in `kits/visual-patterns/defaults.json`.
Project recipes override defaults with the same ID.

```json
{
  "schema": "dsm-visual-pattern-v1",
  "id": "slow-orbit",
  "name": "Slow orbit",
  "description": "A small field of breathing rings.",
  "renderer": "orbit",
  "role": "signal.primary",
  "params": {"speed": 0.2, "amount": 0.4, "spread": 0.7, "detail": 8}
}
```

`kits/visual-patterns/engine.js` runs as a classic script or a CommonJS module:

```js
const scene = DSM.visualPatterns.frame(recipe, {
  time: seconds,
  level: normalizedLevel,
  width: 320,
  height: 140
});
```

For variable speed, integrate `phase += dt * speed` in the host and pass `phase`
to `frame`. This preserves the phase when speed changes. Level is clamped to
0–1. Use a smoothed level from an envelope, velocity, or another input.
`DSM.web.svg` or `DSM.max.drawScene` can draw the returned scene.

Native project export writes `design/dsm/visual-patterns.json` and includes the
recipes as `DSM.visualPatternData` in the Max bundle. It includes the shared
renderer as `DSM.visualPatterns`. An existing device must explicitly select a
recipe and connect its inputs. Creating a recipe does not replace a device's
current display or install a plugin.

## Extend the library

Users can fork recipes and choose among registered renderers in the UI. To add
an algorithm, add its metadata to `renderers` and its drawing branch to `frame`
in `kits/visual-patterns/engine.js`. Return DSM marks with role names. Keep time,
input, random seeds, and geometry deterministic. Keep topology fixed while time
advances. Add a recipe and tests for finite output, stable vertex counts, and
small coordinate changes for small time and continuous-parameter changes.

The shared control schema defines bounds and marks each control as continuous
or structural. Do not accept source code in recipe JSON. A new renderer is a
code change that needs review and tests.

The MCP tools are `get_visual_patterns`, `create_visual_pattern`,
`update_visual_pattern`, `add_visual_pattern_board`, and `enable_visual_patterns`.
They share the canvas store and revision checks.

Run `node --test tests/visual-patterns.test.js` to check geometry, persistence,
validation, playback states, and Max parity.
