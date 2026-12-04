# File formats

All formats are JSON. A file that is not a statechart has a `schema` field.

## Sections

Do not read this file in full. Run `grep -n '^## ' docs/spec.md` to get the
line number of each section. Then read 1 section with
`sed -n '<start>,<end>p' docs/spec.md`, where `<end>` is the line before the
next heading. The error and warning codes of the check are in section 7.

1. Statechart: the subset of XState that the interpreter accepts
2. Component: the file format of `dsm-component-v1`
3. Roles: the colour roles and the roles of a project
4. Motion: the motion tokens
5. Audio-device kit: the regions for Max for Live devices
6. Shapes and fields: `core/geometry.js` and `core/draw.js`
7. Completeness: the check, its error codes and its warning codes
8. Motion on the web: the animator and the stage
9. Devices of widgets: `core/instance.js`
10. A component in an application: `adapters/web/dom.js`

The section "Shared part styles" (no number) comes before section 10.

## 1. Statechart (a subset of XState v5 JSON)

```json
{
  "id": "slot",
  "initial": "stable",
  "context": {},
  "states": {
    "stable": {
      "initial": "unmapped",
      "on": { "MAP": "learning", "CLEAR": ".unmapped" },
      "states": { "unmapped": {}, "mapped": {}, "last": { "type": "history" } }
    },
    "learning": { "tags": ["waiting"], "on": { "SELECT": "stable.mapped", "CANCEL": "stable.last" } }
  }
}
```

| Field | Meaning |
|---|---|
| `type` | `parallel`, `history`, `final`, or none (compound when it has states, atomic when it has none) |
| `initial` | The first child of a compound state. If there is no `initial`, the first child is used |
| `history` | For a history state: `shallow` (default) or `deep` |
| `target` | For a history state: where to go when there is no history yet |
| `on` | `EVENT: target`, or `{ target, guard, actions, reenter }`, or a list of these (the first with a passing guard wins). `*` matches every event |
| `entry`, `exit` | Action names, or `{ type, params }` objects |
| `tags` | Names that `actor.hasTag()` reads, for example `inactive`, `still`, `unseen`, `waiting`, `held`, `alert` |
| `meta` | Free data for adapters, for example a label |

**Targets:** `"sibling"` or `"sibling.child"` is relative to the parent of the
source. `".child"` is relative to the source. `"#id"` names a state by id; the
default id of a state is `<machine id>.<path>`.

**Events** are UPPER_SNAKE. A dot makes a namespace: `SLOT3.MAP`,
`PANEL.SHAPE.TOGGLE`, `VIEW.BROWSE`.

**Guards and actions** are names. The host supplies the code:
`DSM.createMachine(spec, { guards, actions })`. A guard gets
`(context, event, params)` and returns true or false. An action gets
`(context, event, params, actor)`; if it returns an object, the object is
merged into the context. The built-in guard `{ "type": "in", "params": { "state": "a.b" } }`
is true when that state is active. `state` may be a list (every state must be
active), and `not` is a list of states that must all be inactive: `{ "type": "in",
"params": { "state": ["a.b"], "not": ["c.d"] } }`.

**Not supported:** `after`, `always`, `invoke`. The host sends an event when
time, a beat or the engine says so.

**Semantics:** run to completion. An event sent from an action waits until
the current step ends. Exit actions run from the deepest state out, then the
transition actions, then entry actions from the outermost state in. A
transition to a descendant of its source does not exit the source, unless
`reenter` is true. A transition from 1 region of a parallel state to a state of
another region exits the parallel state and enters it again: every other
region goes to its initial state (or its history), as in SCXML and XState.
To change 2 regions and keep the others, give both regions the same event. `actor.lastChange` lists the states that were exited and
entered, which is what motion rules read.

## 2. Component (`dsm-component-v1`)

```json
{
  "schema": "dsm-component-v1",
  "name": "toggle",
  "machine": { "...": "a statechart" },
  "look": [
    { "part": "body", "set": { "fill": "surface.device" } },
    { "when": "value.on", "part": "body", "set": { "fill": "state.on" } },
    { "when": ["availability.disabled", "value.on"], "part": "body", "set": { "fill": "state.inactive" } }
  ],
  "motion": [
    { "to": "interaction.hover", "part": "body", "token": "hover" },
    { "from": "interaction.pressed", "to": "interaction.hover", "token": "flash" },
    { "event": "VALUE_ON", "token": "snap" }
  ]
}
```

- `look` rules apply in order, and a later rule wins. A rule without `when`
  is the base look. A `when` list needs every path to be active.
- The values of `fill`, `stroke` and `text` must be roles from
  `tokens/roles.json`. Other properties (`alpha`, `width`) are free.
- A `motion` rule matches the last change on each field it names: `event`,
  `from` (a state that was exited) and `to` (a state that was entered).
- `DSM.component.validate(component, { roles, motion })` checks the state
  paths, the roles and the tokens.
- A `from` or `to` in a motion rule (or in a `still` entry) names the state
  itself. A move inside a compound state does not enter the compound state.

### Anatomy: `size`, `slots`, `parts`

```json
"size":  { "w": 120, "h": 32 },
"slots": { "label": "Random" },
"parts": {
  "body":  { "kind": "box",  "rect": [0, 0, 120, 32], "radius": "control", "boundary": true },
  "text":  { "kind": "text", "slot": "label", "rect": [0, 0, 120, 32], "align": "center", "type": "label", "on": "body" },
  "focus": { "kind": "ring", "around": "body", "outset": 3 }
}
```

Units are abstract (1 unit = 1 device pixel at 100% zoom). Parts are drawn in
the order listed. `slots` holds sample content; a consumer overrides it.

| Part `kind` | Fields |
|---|---|
| `box` | `rect` `[x, y, w, h]`, `radius` (a number or a `scale.json` name), `boundary` (true: the stroke identifies the component, so the check tests its contrast) |
| `text` | `slot`, `rect`, `align` (`left`, `center`, `right`), `type` (a `scale.json` type name), `on` (the box that it sits on, for the contrast check) |
| `ring` | `around` (a box listed before it), `outset` |
| `path` | `points` `[[x, y], ...]`: a line that a look can draw part of (`reveal`, 0 to 1), such as a tick |
| `arc` | `center`, `r`, `sweep` (the part of the circle that shows), `spin` (a periodic motion token: the adapter turns the arc) |

A `text` part may also set `size` (a number of units) instead of a scale `type`.

A look rule sets these properties of a part: `fill`, `stroke`, `text` (roles),
`alpha`, `width`, and more: `hidden` (true or false), `slot` (which content a
text part shows, for example a placeholder), `rect` and `radius` (a box or a
text that changes size or place in a state: a button that becomes a circle),
`dy` and `dx` (move any part up or down, left or right; a device uses `dx` to move what is on the left of a panel that opens to the left), `reveal` (how much of a `path` is drawn) and
`sweep` (how much of an `arc` is drawn). A ring with no `stroke`
is hidden. `DSM.component.scene(component, actor, { slots })` joins the parts
to the look of the current state and returns the display list
`{ size, items }`. An adapter only paints the list:

### Elevation

A look rule may set `elevation` on a `box` or an `arc`: `flat` (the default), `raised-sm`, `raised`, `raised-lg`, `inset-sm` or `inset`. The
part then stands out of its ground (raised) or sinks into it (inset). The check of `validate` refuses an unknown level, and refuses
`elevation` on a part that is not a box or an arc. The scene holds a number (`DSM.component.ELEVATIONS`: 1.6, 1, 0.55, 0, -0.55, -1), so
that an animator can move between levels. A hover look can raise a part a little, and a press look can lower it. A state that changes
the elevation of a part needs a motion rule for that part, like any other change (the token `press` is a quick spring for this).

Two roles give the colours: `shadow.highlight` (the light edge, at the top left) and `shadow.drop` (the dark edge, at the bottom right).
Every theme gives a colour to both. Use a part that has a fill: the shadows follow its shape.

The web adapter draws an elevation as an SVG filter of the part. A raised part has two soft shadows outside its shape. A sunken part has
the same two shadows inside its shape, swapped. The offset and the blur grow with the number and with the size of the part (a dot has tight
shadows). Each filter has an id, `${idPrefix}-${part}`: a page that holds more than one SVG gives each one its own
`DSM.web.svg(scene, { idPrefix })`. The Max adapter ignores `elevation`.

A box or an arc may have `"surface"`: `button` (the crisp key of the neumorphic widgets: a light edge and a dark edge inside, 5 tight shadows outside; a sunken key holds 2 soft shadows inside) or `classic` (the tighter shadows of the first neumorphic knobs). Without `surface`, the shadows are soft. `DSM.web.tune` holds multipliers of these shadows (1 is the built-in look). The Tune panel of the stage (DialKit, `vendor/dialkit.js`, `npm run vendor:dialkit`) changes them live, with the radius of the keys, 4 colours of the neumorphic theme and the springs `press` and `spring-morph`. Copy in the panel gives the values; put them in the files to keep them.

A theme may also name a `font` (a CSS font family): `DSM.web.svg(scene, { font })` and the `font` option of the animator give it to the text.
The stage reads it from the theme. The theme `neumorphic` (`tokens/themes/neumorphic.json`) uses this: grey shapes on a grey page, a monospace font,
and an orange-red LED for a selected state. Its widgets are `neu-*` (`tools/devgen/neu_widgets.py`).

| Adapter | Call |
|---|---|
| Web | `DSM.web.svg(scene, { color })` gives an SVG string. `DSM.web.patch(svgEl, scene)` updates it in place, so that CSS transitions play |
| Max | `DSM.max.drawScene(mgraphics, scene, { x, y })` |

### Themes and stories

`"theme": "light"` names a file of `tokens/themes/` (a colour for every role of
`tokens/roles.json`). The contrast checks use it, and the gallery and the
stage draw the component in it. A component that names no theme uses the
fallback palette of `tokens/roles.json`. A theme is data, so a page, an app
or a plugin can each have its own, and no component changes.

`"themes": ["daylight", "midnight"]` names the other themes in which the
component must pass the contrast checks too. The adapters do not read it: they
draw the component in `theme`. Name a theme here when a product shows the
component in that theme. `npm run check -- --themes` tests every component in
every theme (section 7).

A theme file may have `"general": true`. A general theme is for every
component: `tests/completeness.test.js` tests each component in each general
theme (`daylight`, `ember`, `light`, `midnight`). A theme without the flag is
only for the components that name it. The `neumorphic` theme is such a theme:
its low contrast between the signal colours and the grounds fits the `neu-`
components, not the widgets of the dark audio theme.

```json
"stories": [{ "name": "Sending", "why": "The button becomes a circle.", "state": ["submission.submitting"] }]
```

A story is a named state that a person must see. `state` names some of the
states, not all of them: the story is the nearest reachable combination that
has all of them. The stage lists the stories on the left.

### Variants

A variant is another design of a component, for a design review. It is a
component of its own (a file of `components/`, with its own machine, parts and
looks), and it names the component that it is a variant of:

```json
{ "name": "knob--flat", "variant": "B · Flat", "variantOf": "knob" }
```

- `variant` is a short label of the design. The component that the variants
  name can have one too.
- `variantOf` names an existing component of the same category. Give a
  variant the name `<component>--<design>`.
- The canvas shows a component and all its variants on one board, one preview
  above the other, with the label of each. A story button walks every preview
  to that story. Only the first preview gives parts to the inspector.
- A variant uses the stage host of the component that it names.
- The library and the collections of the canvas do not list a variant. A
  device export takes only the components that a device uses, so a variant
  does not go into a build.
- The check tests a variant as it tests every component. When the review
  chooses a design, delete the variants or make the chosen one the component.

### Intents and keys

```json
"intents": [{ "name": "open", "pointer": ["POINTER_DOWN"], "keyboard": ["KEY_OPEN"] }],
"keys":    [{ "key": "Enter", "event": "KEY_OPEN", "when": "popup.closed" }]
```

An intent is what the user means. It names the pointer events and the
keyboard events that say it. A `keys` entry binds a `KeyboardEvent.key` value
(or `Character` for any printable key) to an event. An adapter sends the first
binding whose `when` holds and whose event the machine accepts. Give the
machine `tags` for the states that the checks need: `inactive` (a disabled
state: contrast is not tested there) and `focused` (a focus state: it must
show a focus ring).

### Accessibility: `a11y`

```json
"a11y": { "role": "button", "label": "label", "states": { "busy": "job.sending" } }
```

`a11y` says what the component is to a person who uses assistive technology
(a screen reader). It describes the root of the component.

| Field | Meaning |
|---|---|
| `role` | The kind of control: `button`, `switch`, `checkbox`, `radio`, `tab`, `link`, `menuitem`, `option`, `textbox`, `combobox`, `slider`, `group`, `form` and the others in `DSM.component.A11Y.roles` |
| `label` | A slot. Its text is the name of the control. Without `label`, the name is the text that the control shows |
| `states` | A map from `checked`, `pressed`, `expanded`, `selected`, `invalid` or `busy` to a state path of the machine, or to a list of paths. The state is true while every path is active |

The `inactive` tag of the machine gives the disabled state: do not put it in
`states`. The tables of roles and states follow WAI-ARIA 1.2
(`DSM.component.A11Y`). The check tests these rules (section 7):

- A role has the states that it needs: `checked` for a switch, a checkbox and
  a radio; `expanded` for a combobox.
- A state suits the role: `pressed` is only for a button.
- A state changes: an entry that is always true or never true is an error.
- The control has a name in every reachable state. A button that hides its
  label while it sends has no name in that state, so it needs `label`.

The DOM adapter writes these as attributes (section 10). A component with no
`a11y` gets none of these checks, and the DOM adapter gives it no role:
`npm run dom -- export` prints a note for such a component if it has intents.
A part of a component cannot have a role of its own. For a component that
holds more than one control (a form with an input and a button), the
application uses the native elements for those parts.

## 3. Roles (`dsm-roles-v1`)

`roles` maps a role name to `{ use, fallback }`. `contrast` lists the pairs
that a theme must pass: `{ fg, bg, min, use }`. Use 4.5 for text and 3.0 for
graphics and control boundaries.

`tokens/roles.json` holds the base roles that any product needs. A kit adds
its own roles in `kits/<kit>/roles.json`. The audio-device kit adds the
display roles, the signals, `state.held` and `state.modulation`.
`tokens/vocabulary.js` merges the base roles and the kit roles. A role that
is defined 2 times is an error.

### The vocabulary of a project

A project outside this repository names its vocabulary in
`.dsm/project.json`:

```json
{
  "schema": "dsm-project-v1",
  "adapter": "web",
  "components": "ui",
  "vocabulary": {
    "kits": [],
    "roles": "design/roles.json",
    "motion": "design/motion.json",
    "scale": "design/scale.json",
    "themes": "design/themes",
    "replace": false
  }
}
```

| Field | Meaning |
|---|---|
| `kits` | The kits whose roles the project uses. The default is every kit. `[]` gives the base roles only |
| `roles`, `motion` | Files whose roles or tokens the project adds. A name that exists already is an error |
| `scale` | A file whose entries the project adds or changes |
| `themes` | A folder of themes, added to the base themes |
| `replace` | `true`: the files of the project replace the base files and the kits |

All paths are relative to the project, and must stay in it. Give
`--project <dir>` to `npm run check` and to `node tools/dom.js`. The canvas
reads the manifest when it opens a project (`adapter` `web`, `m4l-devices` or
`camera-app`; `docs/projects.md` gives the folders of a project's own devices). A bundled design system gives a role that the project adds
its fallback colour. A design system of the project must give every role a
colour.

## 4. Motion (`dsm-motion-v1`)

`tokens` maps a name to `{ duration, curve, onset, unit, period, reduced, static, use }`.

- `unit` is `ms` (default) or `beat`. A token with a `period` repeats; read
  it with `DSM.motion.phase(token, position)`. A one-shot token is read with
  `DSM.motion.progress(token, elapsed)`.
- `reduced` and `static` replace only the fields they name. In static mode,
  every one-shot token must have duration 0 and every periodic token must
  use the `hold` curve. A test checks this.
- Curves: `linear`, `out-quad`, `out-cubic`, `in-out-cubic`, `out-expo`,
  `decay`, `pulse`, `square`, `hold`, `step`.

## 5. Audio-device kit

`DSM.audioDevice.compose(options)` returns a statechart:

| Option | Meaning |
|---|---|
| `id` | The machine id |
| `regions` | Kit region names (`lifecycle`, `host`, `preview`, `transport`, `signal`, `hold`, `display`, `visibility`), or `{ name, spec }` for a device region |
| `slots` | The number of map slots. Each slot gets its own events (`SLOT1.MAP`); only 1 slot learns at a time |
| `pages` | View page names. Events: `VIEW.<PAGE>` |
| `panels` | Collapsible panels, `{ name, width, open }`. Events: `PANEL.<NAME>.OPEN`, `.CLOSE`, `.TOGGLE` |
| `labels` | The device word for a shared state, for example `{ hold: "Freeze" }`. It goes into `meta.label` |
| `extend` | Extra states merged into a kit region |
| `primaryWidth` | Read by `width()` |

`DSM.audioDevice.width(options, actor)` is the primary width plus the width
of each open panel. `DSM.audioDevice.drawing(actor)` returns
`{ draw, motion, inactive }` from the tags `unseen`, `still` and `inactive`.

`sections.json` lists the section roles in reading order, their default
placement (`primary` or `panel`), and the regions each one listens to.

## 6. Shapes and fields (`core/geometry.js`, `core/draw.js`)

A shape is `{ dim, points, edges, curves, closed }`, centred and inside the
unit ball. `DSM.draw.render(shape, camera, opts)` gives depth-sorted marks
(`line`, `dot`) with fog, `reveal` (part of each curve) and `pulses` (bright
runs that travel along curves). The Max adapter draws marks with
`DSM.max.drawMarks(mgraphics, marks, { glow, inactive })`, batching equal
lines into one path.

| Family | Shapes |
|---|---|
| 3D solids | `cube`, `sphere`, `fibonacciSphere(n)`, `icosahedron(freq)` (geodesic), `torus`, `torusKnot(p, q)`, `mobius`, `helix` |
| 3D curves | `lissajous3(a, b, c, phase)`, `lorenz()` |
| 4D | `tesseract`, `cell16`, `cliffordTorus`, `hopf` (3D circles from the 3-sphere); take 4D shapes to 3D with `to3(shape, { xw, yw, zw, xy, xz, yz })` |
| 2D curves | `superformula(m, n1, n2, n3)`, `rose(n, d)`, `spirograph(R, r, d)`, `lissajous(a, b, phase)`, `phyllotaxis(n, angle)`, `polygon(n, k)` (stars) |
| Noise | `makeNoise(seed)` → `n2`, `n3`, `rnd`; `fbm`; `noiseSphere(noise, t, amount)` |
| Fields | `curl2` (divergence-free flow), `streamlines`, `contours` (marching squares), `interference(sources)`; `DSM.draw.fieldMarks` (arrows), `DSM.draw.Flow` (particles with trails) |

Everything takes time or phase as an argument; nothing reads a clock. A
gallery device of a Max for Live project (DSM Shapes) shows each one animated,
with its mark count and paint time.

## 7. Completeness (`core/explore.js`)

A component is complete when `DSM.explore.check(component).errors` is empty.
`npm run check` runs it for every file in `components/`, and `npm test` does
the same. `DSM.explore(machine)` finds the state space: the `product` (every
combination of the parallel regions), the `reachable` combinations, the
`unreachable` rest, every `edge` and every `ignored` pair. `check` compares
that with three declarations, which are optional fields of a component. Each
entry needs a `why`.

| Field | Entry | Says |
|---|---|---|
| `invariants` | `{ "never": ["a.x", "b.y"], "why": "..." }` | These states never occur together |
| `ignore` | `{ "event": "E", "when": ["a.x"], "why": "..." }` | The machine does nothing with `E` while `when` is active. `event` may be a list; no `when` means always |
| `still` | `{ "event"?, "from"?, "to"?, "part"?, "why": "..." }` | The change that a matching transition makes (same fields as a motion rule) snaps on purpose. With a `part`, it covers that part only; without one, every part |

Errors (the build fails):

| Code | Meaning |
|---|---|
| `impossible-undeclared` | A combination that no event reaches has no invariant |
| `invariant-violated` | An invariant names a combination that an event reaches |
| `invariant-stale` | An invariant matches no combination |
| `ignore-undeclared` | An event does nothing in a state, no `ignore` entry says so, and the check cannot derive the reason (see below) |
| `ignore-contradicted` | An `ignore` entry covers a state in which the machine handles the event |
| `ignore-stale` | An `ignore` entry covers no ignored event |
| `unstyled-state` | A state that is not the initial state of its region has no look rule |
| `motion-undeclared` | A transition changes the look of a part, and no motion rule for that part (or `root`) and no `still` entry covers that part |
| `still-stale` | A `still` entry matches no transition |
| `why-todo` | A declaration has a reason that starts with TODO |
| `no-parts` | The component has no `parts` |
| `contrast-text` | A text part has less than 4.5 contrast on its `on` box (or the surround), in a state without the tag `inactive` |
| `contrast-boundary` | A `boundary` box has a stroke with less than 3 contrast on the surround |
| `contrast-focus` | A focus ring has less than 3 contrast on the surround |
| `focus-invisible` | A state with the tag `focused` shows no ring |
| `no-intents` | The machine takes pointer events, but no intent is declared |
| `no-keyboard` | An intent has no keyboard event |
| `keyboard-is-pointer` | An intent names a POINTER_ event as its keyboard event |
| `keyboard-dead` / `pointer-dead` | An intent event is handled in no reachable state |
| `keyboard-unfocused` | A keyboard event acts in a state without focus (unless it moves into focus) |
| `key-unbound` | A keyboard event of an intent has no entry in `keys` |
| `key-dead` | A `keys` entry does nothing in any state where its `when` holds |
| `unknown-theme` | `theme` or `themes` names a theme that does not exist |
| `a11y-state-missing` | The role of `a11y` needs a state that `a11y.states` does not have (a switch with no `checked`) |
| `a11y-state-unsupported` | `a11y.states` has a state that the role cannot have (`pressed` on a switch) |
| `a11y-state-constant` | An entry of `a11y.states` is true in every reachable combination, or in none |
| `a11y-no-name` | The control has no name: the `label` slot is empty, or the role does not take its name from its content and there is no `label`, or the control shows no text in a reachable state |
| `story-unreachable` | A story names states that no reachable combination has together |
| `story-duplicate` | Two stories have the same name |
| `invalid` | The file does not match this spec. This includes the layout: a part that has no `rect` and no size from its container (section "Layout"), a `flow` on a part that is not a box, an `in` that names no box or makes a cycle |

**Derived reasons.** An ignored event needs no `ignore` entry when the
machine itself shows the reason (`DSM.explore.derivedReason`):

| Kind | When | Example |
|---|---|---|
| `already` | Every transition on the event leads to a state that is active already. No such transition has an action, and no target has an entry action, so to take it would change nothing | `DISABLE` while disabled |
| `guarded` | Every transition on the event from an active state has a built-in `in` guard, and the guard fails | `POINTER_ENTER` while disabled, with a guard on `availability.enabled` |

A guard that the host supplies, a transition with an action, and an event
that no active state handles still need a written reason. `check` returns
the pairs in `derived`. It returns in `derivable` the written entries that
cover only derived pairs. `npm run check -- --prune [names]` deletes those
entries from the component file and from its `tools/devgen/decl` file. It
does not change a file that a rewrite would reformat, unless you also give
`--reformat`. The camera-node kit writes no `ignore` entries: the check
derives all of them. `--suggest` does not
suggest an entry for a derived pair.

Warnings (shown, not enforced): `look-dead` (a look rule that never applies),
`twin-states` (reachable combinations with the same look, grouped by what
differs: review each one), and `motion-dead` (a motion rule that matches no
transition), and `motion-idle` (a motion rule for a part that never changes in
the transitions that it matches) and `no-stories`. A component with a layout
also gets `layout-overflow` (the parts of a row or a column need more room
than their container has) and `text-overflow` (a text is wider than its
rect). The check tests both in every reachable state, at the size of the
component, at each of its `viewports`, and with each of its `samples`. The
width of a text is an estimate (`DSM.layout.measureText`), so these are
warnings: confirm them in a browser.

In a component with a layout, a part that moves or changes size because
another part changes (a part hides, and its siblings close the gap) is a
changed part. `motion-undeclared` applies to it.

The contrast checks use the fallback palette of `tokens/roles.json`, or the
`theme` of the component. They run again in each theme that `themes` names.
An error from one of those themes starts with "In the theme <name>", and it
has the name in its `theme` field. `focus-invisible` does not depend on a
theme, so the check reports it 1 time.

`npm run check -- --themes` adds every theme of `tokens/themes/` to the themes
of each component, and `--theme=<name>` adds 1 theme (give it again for each
more theme). After the components, the tool prints 1 line for each theme with
the components that fail in it. These flags answer the question "which
components can a product show in this theme?". Without them, a theme that no
component names is not tested. In code, the option is
`DSM.explore.check(component, { themes: { <name>: <roles> } })`.

A region may leave one of its states without a look rule (its base look); two
or more unnamed states are errors.

Motion is checked per part. The check compares the look of each part before
and after a transition. Each part that changed needs a motion rule that names
it (a rule with part `root`, or with no part, covers every part), or a `still`
entry that covers it. A self-transition, and a part that does not change,
need no motion. An event trace such as a flash on a key press is a motion rule
with an `event` and no state change; it is never idle.

`npm run check -- <name> --suggest` (or `DSM.explore.suggestInvariants` and
`suggestIgnores`) returns the invariants and the `ignore` entries that would
cover the undeclared ones, with TODO reasons: write the reasons, because the
check fails on a TODO. `DSM.explore.route(result, fromKey, toKey)` gives the
shortest list of events between two combinations, and `resolveStory` finds the
combination of a story. `DSM.explore.audit(component)` returns the facts without judgement, and
`DSM.explore.actorAt(machine, config)` returns an actor in a reachable
combination. `npm run gallery` writes `dist/gallery.html`: for each component
a live copy (pointer, keyboard through `keys`, and event buttons), a tile for
every reachable state (with the reason for each impossible one), the
transition table and the findings.

`tests/model.test.js` runs for every component with no new test code. It
walks every transition through the web adapter, and checks that the SVG of a
state does not depend on the path to it, that it shows what the scene says,
and that an ignored event changes nothing.

## 8. Motion on the web (`adapters/web/animator.js`) and the stage

The animator moves a painted component from the scene that it shows to the
scene that the machine asks for. It has no DOM code: a page gives it a `draw`
function (`DSM.web.apply` for SVG).

```js
const anim = DSM.web.animator({ rgba: DSM.web.rgbaFrom(theme), mode: () => 'full', draw });
anim.snap(scene, now);
anim.go(scene, DSM.component.motionFor(component, actor), now);
anim.step(now);            // true while something still moves
```

Every number of a part is a channel: the rect, the radius, the stroke width,
the opacity, each of the four numbers of a colour, how much of a path or an arc
shows, and `dy`. A channel follows the motion token of the rule for its part
(a rule with no `event`, `from` or `to` is a default for its part; a later
rule wins):

| Token | The channel |
|---|---|
| `kind: "spring"` | A spring. A change in mid-move keeps its speed |
| a duration and a curve | A tween along the curve (`onset` delays it) |
| no rule | It snaps |
| a trace curve (`decay`, `shake`) | Not a move: an effect on top of the parts (a flash, a shake), for the length of the token. `amplitude` is in units |

Text that changes fades out, is replaced, and fades in over the token's
duration. Text that no one can see is replaced at once. An arc with `spin`
turns for as long as it shows. In Static mode every change arrives at once and
the arc holds still.

`npm run stage` writes `dist/stage.html`: the states (stories first, then
every reachable state) on the left, and the live component on the right. A
click on a state plays the events of the shortest route to it, so the motion
that you see is the motion of the real transitions. The Speed control slows
the animation clock (springs too). A host in `adapters/web/stage/client.js`
turns typing, pointing and a server's answer into events: the generic host
reads `keys` and the boundary part, and `email-signup` has its own.

## 9. Devices of widgets (`core/instance.js`)

A part of `kind: "child"` is another component with a machine of its own. A
device does not have one machine for the product of its widgets: each widget is
designed and checked alone, and the device is checked alone.

```json
"rate": { "kind": "child", "component": "knob", "at": [6, 117], "size": [48, 60],
          "slots": { "label": "Rate" },
          "bind": [{ "when": ["rate.sync"], "send": "SYNC", "otherwise": "HZ" }] }
```

`at` places the child. `size` stretches it (boxes, texts, rings and plots; not
arcs or paths). A look rule of the parent may `hide` or move (`dy`) a child. A
child's name may not be the name of a slot of the parent.

A `bind` is `{ when?, any?, not?, groups?, send?, otherwise?, slot?, otherwiseSlot? }`.
The bind holds when every state of `when` is active, one of `any` is active (if it
is given), no state of `not` is active, and every state of one list in `groups` is
active (if it is given: `groups` is a list of lists, an "or" of "and" conditions).
If it holds, the child gets `send` and the text `slot`; else it gets `otherwise`
and `otherwiseSlot`. An empty `when` is always true. An event that the child cannot take is skipped.
Binds run in order, so a later bind wins: put a condition for two causes in one
bind (`any`), not in two.

`DSM.instance(component)` runs a device:

```js
const inst = DSM.instance(DSM.components.lfo);
inst.send('HOLD.TOGGLE');                    // the device's machine; the binds follow
inst.sendTo('rate', 'POINTER_DOWN');         // a child's machine
inst.scene({ slots, values, data });         // every part of the device and of its children, in one list
inst.motionFor();                            // the motion rules of what changed since the last call
```

A part of a child is named `child/part`. A motion rule of a child names its part
the same way, and a rule that names a child (`"part": "scope"`) covers all of its
parts. `slots`, `values` and `data` of the options hold a child's entries under
the child's name: `values: { rate: { value: 0.4 } }`.

**Values.** A look value may read an input that the host gives: `{ "input":
"value", "scale": 0.75, "offset": 0, "min": 0, "max": 1 }`. The component
declares its inputs in `values: { "value": { "min": 0, "max": 1, "default": 0.5 } }`.
Look properties that take a number or an input: `rect` parts aside, `dy`,
`reveal`, `sweep`, `start` and `rotate`.

**More part kinds.** `arc` has `start` (degrees from the top) and a `sweep` that
may be negative. A `path` with a `pivot` turns about it by `rotate` (a knob's
pointer). A `plot` (`rect`, `samples`) is a line that the host draws from
`data`: one number in -1..1 for each sample. Any part may `pulse` (a periodic
token) so that it breathes.

**A grid of cells.** A part of `kind: "cells"` (`rect`, `pad`, `bottom`, `maxCols`,
`maxRows`) draws up to 64 cells from `data`: `{ cols, rows, values, trigs, current, edit }`.
The look gives the roles: `stroke` (the outline of a cell), `fill` (the square
whose size is the value), `dot` (a cell with no trigger), `current` (the playhead)
and `edit` (the cell being dragged); a role that is `null` or not given is not
drawn. `DSM.component.cellMarks(item)` gives the marks, and every adapter draws
those.

**A drawing that the host fills.** A part of `kind: "marks"` (`rect`) draws the marks that
the host gives in `data`: `{ marks: [...] }`, in the coordinates of the part.
`{ t: 'line', points, role, alpha, width }`, `{ t: 'dot', x, y, r, fill, stroke, alpha,
width }` and `{ t: 'text', text, x, y, size, role, alpha, align }`. The roles are role
names. Use it when a mark cannot come from a state and a value: the orbits of a
cluster of LFOs.

**A frame.** `"frame": "body"` names a box part that is the visible extent of the
device: its `rect` may change with a state (a panel opens), and a host draws the
device as wide as that part. `size` is the widest case.

`category` (optional) is `"device"` for a whole Ableton device, or `"camera-node"` for a node of the camera app: the stage and the gallery list each kind apart from the other components. `"rack-member"` is a helper card that a rack nests: no list shows it.

**A history state** works in a widget as in any machine: `LEARN.OFF` goes to
`stable.last`, the state that `stable` had. See `chip-map` and `slot-row`.

**The checks.** The device's machine is explored alone. Twin states are
compared on the composed scene, so a difference that only a child shows counts.
A state that a bind reads counts as named. A story may set the states of
children (`"children": { "rate": ["interaction.drag"] }`), and the check tests
that each child combination is reachable. Each widget file passes the check on
its own (`npm run check`).

**A widget names its `hit` part** (`"hit": "hit"`, the default): the box that the
pointer touches. A host wires the pointer, the focus and the keys of a widget
from it and from its `keys`.

The LFO is the reference device: see `docs/ableton-reference.md`. Its maths is
`DSM.lfo` (`kits/audio-device/lfo.js`).

## Shared part styles

A part can name a `style` from `tokens/styles.json` (`patterns`). The component
look starts with that pattern. The component's look rules then apply in their
normal order. A state rule can thus override a shared value without changing
the pattern. An unknown style is a validation error.

A style uses role names for colour properties and scale token names for
radii. For example, `audio.display` uses `surface.display`, `line.display`
and the `display` radius. Scene generation resolves the radius from the scale.
The web and Max adapters receive the same resolved scene.

### Canvas composition categories

A component can use category `page`, `component` or `base` for canvas navigation.
`group` (optional) sets the folder of the component in the sidebar tree of the
canvas. Use `/` to nest folders, for example `"group": "Tint/Knob"`. Without
`group`, the tree uses the parts of the name: " · " separates them, and "-" also
separates them in the name of a base component.
A page uses normal `child` parts for shared definitions and normal drawing parts
for its own content. It does not merge the state machines of its children.
A page-owned group has `composition.owner` set to the page definition name. The
canvas excludes these private definitions from the reusable component library.

A child can set `fit: "contain"` to scale its complete drawing uniformly into
its `size`. This includes paths, arcs, type and marks. Canvas page instances
use this setting. Without it, the existing widget stretch behavior applies.

### Composition layout, content and scenarios

A component can declare `layout` with `mode` (`free`, `row` or `column`), `gap`
and `padding` (names from `scale.space`), `align`, `justify` and `wrap`.
`layout.responsive` is a list of `{below, set}` rules. `below` names a token in
`scale.breakpoints`. Rules apply from the largest threshold to the smallest.
The smallest matching rule wins each property it sets.

A part's `layout` declares `width` and `height` sizing (`fixed`, `fill`, `hug`),
`minWidth`, `maxWidth`, `minHeight`, `maxHeight`, and free-layout `horizontal` or
`vertical` pins (`start`, `end`, `center`, `stretch`). Layout derives rectangles
without changing the saved definition. A caller can supply `scene({size:{w,h}})`.

### Layout: nested containers and sizes

The component is the root container. A box part with `flow` is a nested
container. `flow` has the same fields as the component's `layout`. A part
with `in: "<box>"` sits in that box. A text part in a box uses the box as its
background for the contrast check, unless it names another box with `on`.

```json
"layout": { "mode": "row", "gap": "related", "padding": "inset", "align": "center" },
"parts": {
  "body":  { "kind": "box", "rect": [0, 0, 120, 32], "boundary": true },
  "chip":  { "kind": "box", "flow": { "mode": "row", "padding": "related" }, "layout": { "height": 20 } },
  "count": { "kind": "text", "in": "chip", "slot": "count", "type": "caption" },
  "label": { "kind": "text", "slot": "label", "type": "label" }
}
```

| Container mode | Where a part goes | `rect` |
|---|---|---|
| `free` | At its `rect`, relative to its container. Pins move it when the container changes size | Required |
| `row`, `column` | In order, after the padding, with the gap between parts | Optional. Without it, each size comes from `layout.width` and `layout.height` |

`layout.width` and `layout.height` take a number (a fixed size), `fill`
(share the free room of the container), `hug` (the size of the content) or
`fixed` (the size of the `rect`). Without a `rect`, the default is `hug`. A
text hugs its text. A box hugs the parts in it. A box with no parts in it
cannot hug: give it a number or `fill`.

`DSM.layout.measureText(text, size)` gives an estimate of the width of a
text. A host that has the real font (a browser) can give
`scene(component, actor, { measureText })`. A hidden part takes no room.

A component can declare `viewports`, the sizes at which the check tests the
layout: `[{ "name": "phone", "w": 320, "h": 64 }]` (`h` is optional). It can
declare `samples`, slot texts that the check tests:
`[{ "name": "German", "why": "The longest translation.", "slots": { "label": "..." } }]`.

An unbound child part can set `contentSlot: true`. An instance child part uses
`content: {slotPart: componentName}` to supply other definitions. The runtime
validates the slot and creates an independent machine for each supplied child.
The default component remains in the shared definition. An instance can store
`overrides: {partPath: lookProperties}`. These rules apply after design-system
rules; an outer instance override wins over one inside a shared definition.

A page's `scenarios` is a list of `{name, why, targets}`. Each target path maps
to optional `story`, `slots`, `values`, and `hidden` fixtures. A canvas board's
`scenario` selects one saved scenario. Its optional `viewport: {w,h}` controls
the preview coordinate size. Neither setting changes child machine definitions.

## 10. A component in an application (`adapters/web/dom.js`)

The SVG adapter draws a component. The DOM adapter binds a component to the
markup of an application, in any framework. The component file stays the
source of the look, the layout and the motion.

| Function | Result |
|---|---|
| `DSM.dom.stylesheet(component)` | `{ css, unsupported }`. The layout becomes flexbox (row, column) or absolute positions (free). Each look rule becomes a rule on `[data-state~="<path>"]`, in the same order, with the same weight, so a later rule wins. `unsupported` names what the CSS cannot show (a path, an arc, a look that moves a `rect`) |
| `DSM.dom.markup(component)` | An HTML start: 1 element for each part, with `data-part`, nested as `in` says |
| `DSM.dom.bind(root, component, options)` | Runs the machine on the elements. It sends the pointer, focus and key events, writes `data-state` and `data-tags`, gives each changed part its motion token as a CSS transition, and animates a part that moves in a reflow. `options.slots` lets it write the text parts. After each change it writes the attributes of `DSM.dom.aria` on the root |
| `DSM.dom.aria(component, actor, slots)` | The attributes of the root for assistive technology in the state of the actor: `aria-disabled` from the tag `inactive` and, from `a11y`, `role`, `aria-label` (the text of the label slot) and 1 `aria-<state>` for each entry of `states`. A value of `null` means that the attribute must not be there |
| `DSM.dom.verify(component, names)` | The parts that the markup lacks, and the names that the component does not know |
| `DSM.dom.transition(token, mode)` | A motion token as `{ duration, easing }`. A spring becomes a `linear()` easing, sampled from the spring of the core |

Rules for the markup:

- The root element is the boundary part. It has `data-dsm="<name>"`.
- `markup` writes the role, the name and the states of `a11y` for the first
  state, and `bind` keeps them correct. If the application gave the root an
  `aria-label` or an `aria-labelledby`, `bind` keeps that name, unless the
  application gives `options.slots`: then the name is the text of the label
  slot (a translation, for example).
- Every other element part (`box`, `text`, `ring`, `child`) has
  `data-part="<name>"`. A ring is an element inside the box that it goes
  around.
- `bind` writes `data-dsm-below` with the names of the breakpoints at or
  above the width of the root. The responsive rules of the CSS use it.

`node tools/dom.js export <component> --demo` writes the CSS (with the role
colours of the component's theme), the markup, a runtime bundle and a demo
page to `dist/dom/`. `node tools/dom.js verify <component> <file>...` reads
the `data-part` names in the source files of an application and exits 1 if
a part is missing or unknown. Run it in the CI of the application.


### Visible size in hosts

`size` is the authored maximum. A composed scene also has `viewport` when the
component names a visible `frame`. It has `x`, `y`, `w`, and `h` from that
frame's current rectangle, including state offsets. An explicit scene `size`
keeps the requested viewport. A component without a frame keeps its authored
size. `instance.measure()` uses the current frame for a framed child.

Use `DSM.web.viewport(scene)` to read the current extent. Use
`DSM.web.fit(svg, scene, {width, height})` to fit a preview, or pass `scale` to
keep a fixed zoom. The fitter updates both dimensions, the SVG view box, and
frame clipping. A host can pass an interpolated `viewport` during animation.
The canvas, stage, and static SVG export use this contract.

Panels must not use the largest sibling as their minimum size. Give each view
its own frame rectangle. Hide inactive content through state rules. In flow
layouts, hidden parts leave the flow. Keep spacing within a panel consistent;
align short forms to the top instead of stretching them across unused rows.
