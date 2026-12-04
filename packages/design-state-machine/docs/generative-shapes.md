# Local shape studies

The local catalogue has 57 patterns from Book of Shapes. The shared engine
evaluates their equations and parameters. It has no internal clock.

## Start the lab

```sh
npm install
npm run shapes:import
npm run shapes:lab
```

Run `npm run stage`. Open `dist/stage.html` and use the **Shape animations**
select box. All 57 patterns are available. The build writes `dist/shapes.html`
with its data, so the main stage also works without a server. Keep both files
in the same directory.

The server also shows the main stage at `http://127.0.0.1:4177/stage.html`.
Open `http://127.0.0.1:4177` for the separate lab. Select a pattern. Change its parameters, then
press Play. Use the speed control to inspect motion at one quarter speed.
The Movement list starts with two presets for the motion family. It also
lists reviewed form controls. One cycle takes 16 beats at the selected tempo.
The timeline can move in either direction. Setup controls rebuild the drawing
and pause playback. They cannot drive continuous motion. The main selector
groups the drawings into six motion families.

The large view shows SVG geometry. The small view uses the device marks
renderer. All 57 studies shows each local result next to its reference image.
The reference image is a fixed preview. It can have different parameters from
the live page. Use the Original link to compare the live controls.

The server listens only on `127.0.0.1`. It serves the lab, the built stage, and the pattern files.
It does not serve other repository files.

## Files

| Path | Content |
|---|---|
| `kits/generative/geometry.js` | Shape geometry, bounds, SVG output and device marks |
| `kits/generative/operations.js` | Math, noise, curves, grids and transforms |
| `kits/generative/flow.js` | Formula parser, streamlines and dot spacing |
| `kits/generative/player.js` | Parameter binding, host time and dependency cache |
| `kits/generative/motion.js` | Motion families, reviewed form controls and continuous loops |
| `adapters/web/shapes/render.js` | SVG elements retained between frames |
| `kits/generative/defaults.json` | Default operation parameters |
| `tools/shapes/import.py` | Read the public pattern data and compile local recipes |
| `tools/shapes/font.js` | Convert the local Inter Bold font to glyph geometry |
| `.local/book-of-shapes/` | Recipes, reference images, glyphs and source records |

The `.local` directory is ignored by Git. The stage build copies this data
into the local `dist/shapes.html` file. The gallery and Max bundle do not
include these recipes. The Max bundle includes the shared engine. A host must
supply the selected recipe. The source records keep the author, source URL,
and page hash. This local study does not assert redistribution permission.

## Use a pattern in a device

```js
const DSM = require('./index.js');
const recipe = require('./.local/book-of-shapes/recipes/lissajous_field.json');
const pattern = DSM.generative.create(recipe, { seed: 42 });

// The host supplies seconds. It can use transport time or a free-running clock.
const marks = pattern.marks(seconds, {
    'x-frequency': 3,
    'y-frequency': 2,
    'line-length': 4
}, {
    w: 164,
    h: 94,
    pad: 6,
    role: 'signal.primary',
    ground: 'surface.display',
    width: 0.7
});

// Write this data to an existing marks part in the device.
const data = { figure: { marks } };
```

Create the player once. Do not create it each frame. The player caches values
that do not change. Give it a fixed time to hold the picture. Give its marks
the `state.inactive` role when the host bypasses the device.

`pattern.frame(seconds, parameters)` returns geometry and the canvas size.
`pattern.svg(seconds, parameters)` returns an SVG document. `pattern.controls`
lists the labels, keys, initial values and limits. Load the local `glyphs.json`
into `DSM.generativeOps.glyphs` before you use the lettering pattern.

Path marks have `paths`, `closed`, `fill`, `stroke`, and `width`. Each path is
an array of points. Colours are role names. Separate contours preserve holes
in letters. Both device adapters draw these marks. A mark can also have a
`clip` rectangle in the coordinates of its part.

## Continuous motion

Use `DSM.generativeMotion.create(recipe)` for animation. It accepts the same
recipe as the static player. Its `controls` give each control a `motion` value:
`form` or `structure`. Only reviewed form controls can drive motion.

```js
const motion = DSM.generativeMotion.create(recipe);
const settings = { mode: 'form:gap', depth: 0.65, bpm: 60, beats: 16 };
// Use a mode from motion.profile.modes for a family preset.
const marks = motion.marks(seconds, parameters, { w: 164, h: 94 }, settings);
```

The motion player freezes native recipe time at zero. It uses a continuous
family deformation or one reviewed form control. Fractional form values are
allowed. Counts, random assignments and connections remain fixed. A new set
of base parameters resets the reference bounds. During playback, both SVG and
device marks use the same fixed viewport. `still` holds the reference drawing.

The web host preserves phase when the tempo changes. It reuses SVG elements
between frames and updates the device preview at most ten times per second
while the main drawing follows the display clock.

The flow presets deform existing paths. They do not solve a changing flow
field or move particles along paths. Isometric presets move each cube as a
rigid unit in the existing projection. They do not provide a rotating 3D
camera or a new depth solver. Tile presets preserve clipping rectangles.

## Fidelity and limits

- The imported recipes retain the exposed controls and numerical operations.
  They omit editor positions, notes and site UI code.
- The local noise table uses a fixed seed. The source site makes a new table
  when it loads. A noisy picture can thus differ from the source preview.
- Device marks approximate curves with line segments. The large SVG view uses
  font outlines and native circle and rectangle elements. A match at every
  pixel has not been certified for all 57 patterns.
- Dense patterns can take more time than a device can spend on each frame.
  Reduce their density or update them less often. The marks converter rejects
  a frame that exceeds its point budget.
- The existing devices keep their current displays. The library is available
  to their hosts; the lab shows how it fits a small display.

## Check

```sh
npm run shapes:check
npm run check
```

The tests check coordinates, seeded noise, point spacing, packed cells,
clipping, filled paths in both adapters, parameter updates, and reverse time.
When the local catalogue is present, they also render every recipe at several
times. Motion tests check both presets for each drawing, loop closure, local
continuity, fixed framing, cube rigidity, masks and reviewed form controls. These checks do not replace a visual comparison.
