# design-state-machine

A state-first design system. You design a product by its states first: which
states it can be in, how it looks in each state, and how it moves between
them. Colours, sizes and motion are named roles and tokens, so one design can
serve more than one platform.

The goal is a design tool for any product: an editor on a canvas (like
Paper), where each component is a statechart with a look for each state, a
layout and a motion for each transition. A check proves that the design is
complete before the design goes into code. The DOM adapter then binds the
same file to the markup of the application, so the design and the product
use one source.

A project (Max for Live devices for Ableton Live 12, the nodes of a camera app)
keeps its own devices and loads this repo for everything else (`docs/projects.md`).
The layers below keep the core free of Max and of audio: the audio roles are in
a kit, and a project can bring its own vocabulary.

## Layers

| Layer | Folder | Knows about |
|---|---|---|
| Core | `core/`, `tokens/`, `components/` | Nothing platform-specific: statecharts, role and motion tokens, component looks |
| Domain kit | `kits/audio-device/` | Audio devices: transport, signal, hold, map slots, section roles, collapsible panels |
| Adapter | `adapters/max/`, `adapters/web/`, `adapters/canvas/` | One platform each. `adapters/web/dom.js` binds a component to the markup of an application |

`tests/boundary.test.js` fails if a platform name gets into the core, the
tokens, the components or a kit.

## The model

1. **A device is a statechart of independent regions.** For example, `host`
   (enabled, bypassed), `transport` (stopped, armed, running, done), `hold`
   (live, held), and 1 region for each map slot. The regions change
   independently, so "frozen while a slot learns" is a normal state, not a
   special case. The machine holds modes only. Parameter values stay with the
   host (Live parameters in Max).
2. **A component has a look for each state.** `look` rules give each named
   part a role (`fill: "state.on"`). A later rule wins, so `disabled` wins over
   `hover`.
3. **A transition has a motion.** `motion` rules give a token (`settle`,
   `flash`, `pulse-beat`) to a transition. Each token also says what it
   becomes in the Reduced and Static display modes.
4. **Colours are roles, not values.** `signal.primary` is "the main trace".
   The Max adapter binds it to Live's `live_lcd_control_fg`, so the device
   follows the Live theme. The web adapter makes it a CSS variable.
5. **Sections have roles.** Each control belongs to Display, Source, Process,
   Shape, Modulate, Output or Actions. Shape and Modulate go into collapsible
   panels by default.

See [docs/spec.md](docs/spec.md) for the file formats.

## Canvas editor

Run `npm run canvas` and open `http://127.0.0.1:4191`. The local editor has an
infinite canvas, editable design-system boards, independent style files, live
state previews, and a shared MCP command interface. See [docs/canvas.md](docs/canvas.md)
for project integration, tool coverage, and current limits.

## Use

```sh
npm test                  # the tests whose inputs changed (Node 20+, no dependencies); npm run test:all for every test
npm run bundle:max        # dist/dsm.max.js: one classic script for Max v8/v8ui
npm run css > tokens.css  # role and motion tokens as CSS custom properties
node adapters/max/lab/serve.js --config <project>/lab.config.json   # the state lab
node adapters/max/tools/theme-report.js --defaults adapters/max/probe/*.json
```

In Node:

```js
const DSM = require('design-state-machine');
const spec = DSM.audioDevice.compose({
  id: 'euclid',
  regions: ['lifecycle', 'host', 'transport', 'signal', 'display', 'visibility'],
  panels: [{ name: 'shape', width: 96 }],
  primaryWidth: 272
});
const device = DSM.createMachine(spec).start();
device.send('ARM');
device.matches('transport.armed');        // true
DSM.audioDevice.width({ primaryWidth: 272, panels: [{ name: 'shape', width: 96 }] }, device); // 272
```

In Max, the consumer copies `dist/dsm.max.js` into its build and prepends it
to the scripts that use it. The header line records the version and the
commit, which pins it.

## Status

Phase 0 done, 24 September 2026.

- Done: the interpreter, tokens, 3 components, the audio-device kit, the Max
  bundle and theme runtime, the theme contrast report, and CSS output.
- Done: a probe device in the first Max for Live project (`DSM Probe`) answered
  the Live questions.
- Done: the state lab (`adapters/max/lab/`), which runs a device's real
  display scripts in a browser on a lab clock, with scenarios in place of the
  engine. See its [README](adapters/max/lab/README.md).
- Done: the Live role map (`adapters/max/roles.json`) is verified with 5
  theme dumps; see [docs/theme-report.md](docs/theme-report.md).
- Not started: the pilot devices (Euclid, FX Datamosh, LFO-Cluster).
