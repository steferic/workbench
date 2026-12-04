# How to add an Ableton device

This file is for an agent that adds a device. Read `AGENTS.md`, `docs/projects.md` and
`docs/ableton-reference.md` first (the section "The structure of a device").

## Where a device lives

A device belongs to its **project**, not to this repo. A Max for Live project keeps
the device's UI files in the folders that its `.dsm/project.json` names
(`docs/projects.md`; `examples/project` is a sample with one device). This repo
gives the engine, the shared widgets, the generator library and the tools. Change
this repo only for an engine change or a new shared widget.

A device is a component with `"category": "device"`. It is a **model**: the
statechart of the device, its look, its motion, and a **host** that gives the
stage something to drive. The project's patch and DSP are the real device.

A device uses these files of its project (the folders are those of the sample):

| File | Content |
|---|---|
| `dsm/devgen/<name>.py` | Generates `dsm/components/<name>.json`. It starts with `import _dsm` (it finds this repo's `tools/devgen`) and `from common import *`, and uses `Frame` and the helpers of `common.py`. A helper that several scripts share has a name that starts with `_` |
| `dsm/devgen/decl/<name>.decl.json` | The invariants and ignore entries. `tools/devgen/decl.py` writes it; do not edit it by hand |
| `dsm/components/<name>.json` | The output. Its `"source"` field names the script that writes it. Never edit it by hand: change the script and run it. `python3 <dsm>/tools/devgen/verify.py --project .` fails if a generated file differs from its script, and `--write` regenerates all of them |
| `dsm/hosts/web/<name>.js` | The host of the stage and the canvas (see below) |
| `dsm/hosts/max/<name>.js` | The host in Max |
| `dsm/tests/<name>-device.test.js` | Tests of the device (structure, applicability, the display). It loads the DSM with `require('./_dsm.js')` |
| `dsm/kits/<name>.js` | Only if the device needs an engine or display marks (see "Engines"). It ends with `require('design-state-machine')` |
| `dsm/tests/<name>.test.js` | Only with a kit file: the tests of the engine |

`node <dsm>/tools/test.js --project <project>` runs the project's tests and the
completeness, model, device and style checks over its devices.

A widget that only your device uses has a name that starts with the device name
(`euclid-ring`). Generate it in the same script with `write(name, dict)`. Use the
kit widgets that exist first: `knob-lg`, `knob`, `knob-sm`, `numbox`, `numbox-mod`,
`numbox-boxed`, `menu`, `menu-wave`, `chip-panel`, `chip-lcd`, `chip-lcd-mod`,
`chip-map`, `plate`, `strip`, `dot-button`, `step-grid`, `scope`, `slot-row`, `path-row`,
and the colour widgets `tint-tag-*`, `tint-orb-*`, `tint-pill-*`, `tint-chip-*` (`tools/devgen/tintkit.py`).

## Steps

1. **Read the real device**: its patch, its DSP and its tests in the project. List its
   controls, its modes, its display and the states that change what more than one control shows.
2. **Write the script** `dsm/devgen/<name>.py` in the project:
   - `fr = Frame(name, title, PW, main_right, strip_label, open_path, open_events, right=None)`.
     **A panel is optional.** Give a device a panel only when it has something that does not
     belong in the main sections: a list, a browser, a set of settings that people use once.
     A device whose controls fit in the sections has **no panel**: use `PW=0`, `strip_label=None`,
     `open_path=None`, `open_events=()`, and start the sections at `fr.MX`. Put a panel on the
     **left** (`PW` > 0) when it is a source or an input side (a map, a sidechain, a browser), and on
     the **right** (`right={"PW":..., "label":..., "open_path":..., "events":(...)}`) when it is an
     output or a detail (help, a log, settings). One device can have one panel on each side, and each
     panel can hold several parts (plates and dividers). Read the docstring of `Frame` for the geometry.
     Add the parts of the left panel with `fr.add(name, part, True)` and of the right panel with
     `fr.add(name, part, "R")`.
   - The machine: the modes of the device, as regions of a parallel machine. Put
     only what changes more than one widget in the parent. `POWER_REGION`,
     `learn_region(n)` and the `panel` region are in the models.
   - `fr.add(name, part)` for every part; `fr.add(name, part, True)` for a part of the panel.
   - Shared surfaces use `tokens/styles.json`. `write` applies their named
     patterns through `apply_styles`. Put radii in `tokens/scale.json` and
     colours in the role themes.
   - Sections in columns: `sect([x, 22, w, 166])` on `surface.section`, and a group inset
     (`surface.group`), and the LCD (`surface.display`). Three sizes of knob.
   - Define `INV = [...]` (list of `{"never": [a, b], "why": "..."}`) and, if the
     check asks for ignore entries that the general rules do not explain,
     `RULES = [(event_regex, when_regex, "why")]`. Put both **above** the call of `dev(...)`.
   - End the script with `dev(name, description, machine, fr, slots, look, motion, stories)`.
3. **Generate and check**: `python3 <dsm>/tools/devgen/decl.py <name>` (it runs the script,
   writes the declarations and asks the check until nothing is missing; it takes
   about a minute). Then `DSM_PROJECT=. node <dsm>/tools/check.js <name>` must print `ok`. A `NO WHY` line
   means that `RULES` needs a rule with a real reason. A warning of twin states is fine.
4. **Write the host** `dsm/hosts/web/<name>.js` (see below) and look at it in
   the stage.
5. **Test**: `node <dsm>/tools/test.js --project .` (the project's tests and the checks over its devices).
6. **Look**: `DSM_PROJECT=<project> node adapters/web/stage.js` in this repo, then serve `dist/` (for example
   `cd dist && python3 -m http.server 5391`) and open `http://localhost:5391/stage.html`.
   Pick the device in the "Ableton devices" box. Click every story, drag every
   control, open the panel. Use Playwright to take a screenshot. Fix what looks wrong.

## The host

```js
// dsm/hosts/web/<name>.js: the host of <name> in the state stage.
(function () {
    'use strict';
    DSM.stageHosts = DSM.stageHosts || {};   // the stage makes it, and this file may load first
    DSM.stageHosts['<name>'] = function (c, api, K) {
        const { clamp, now } = K;
        const P = { /* id: { norm: () => 0..1, set: n => {...}, reset: () => {...} } */ };
        const ctl = K.controls(c, P, texts);
        function texts() {
            c.slots = { /* childId: { value: '1.00 Hz' }, ... */ };
            c.values = { /* knobId: { value: norm } (a bipolar knob: -1..1) */ };
        }
        const opts = {};
        for (const id of Object.keys(P)) { opts[id] = ctl.number(id); }
        opts.power = ctl.click(() => api.send(c.actor.matches('power.on') ? 'BYPASS' : 'ENABLE'));
        opts.strip = ctl.click(() => api.send('PANEL.TOGGLE'));
        return {
            live: true,                       // a frame loop: tick(t) runs each frame
            hint: 'One line for the caption.',
            mount() { texts(); K.wireChildren(c, api, opts); c.inst.settle(); },
            reset() { ctl.reset(); },
            after(event) { texts(); },        // after a machine event
            tick(t) { /* set c.data (marks, waves, cells) */ c.inst.motionFor(); c.anim.go(c.sceneNow(), [], t); }
        };
    };
})();
```

Do not send events from `mount()`: the stage is not ready. Send them on the first `tick`.

The models are the hosts inside `adapters/web/stage/client.js` (`HOSTS.lfocluster`,
`HOSTS.just`): a `marks` part gets `c.data = { partName: { marks } }`; a child's part
gets `c.data = { child: { part: { marks } } }`. Send `LIGHT_ON` or `LIGHT_OFF` to the
`strip` child when the panel holds something. Use `K.menuKit` for a menu. The host makes
the device feel alive with demo data: a moving display, a clock, a mock server. It
does not need the real audio.

## Engines

Port the engine of the real device only when a small, pure piece of JS drives the
display (a pattern, a chord table, a scale, a wave). Put it in
the project's `dsm/kits/<name>.js` as `DSM.<name>` with no clock (the host gives the time),
with the tests of the real device in `dsm/tests/<name>.test.js`. If the real engine is
an audio, video, network or native part, do not port it: the host makes demo data.
Say in the description of the device what is modelled and what is not.

## Rules for parallel work

Other agents add other devices at the same time. Edit **only** the files in the table
above. Do not edit `index.js`, `core/`, `adapters/web/stage/client.js`, the tokens, any
existing component or widget, `tools/devgen/common.py`, `tools/devgen/decl.py` or the
docs: a file that you need to change belongs to someone else, so write what you need in
your report. The DSM loads every file of the project's components, kits and hosts folders
by itself (`tools/sources.js`). Run only your own tests: a full run covers the work of the
others too, and it can fail for a reason that is not yours.

Write prose (descriptions, stories, comments) in ASD-STE100: short active sentences,
one word for one meaning.

A device is finished when: `DSM_PROJECT=. node <dsm>/tools/check.js <name>` prints `ok`; your tests pass;
you looked at it in the stage and it has the structure of Auto Filter (title bar with a
power dot, sections in columns, an inset group, an LCD, three sizes of knob; a strip and a panel only
if the device needs one); every control does something in the host; and the stage
shows no console error.
