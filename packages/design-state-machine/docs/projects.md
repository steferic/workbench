# Projects

A project is a repository that uses this repo (DSM) for the UI of its devices or nodes. The DSM holds the engine
(`core/`), the tokens, the adapters (Max, web, the canvas), the tools and the shared widgets. **A project holds its
own devices**: their components, the code of their screens, their hosts, their generators and their tests. So a
change of a device changes the project only. Change the DSM only for an engine change or a new shared widget, and
then run the tests of the DSM and of each project.

`examples/project` is a sample project with one device (`sample-meter`). Copy its layout to start a project.

## The manifest

`.dsm/project.json` (version 2) names the folders. Every path is relative to the project and stays inside it.

```json
{
  "schema": "dsm-project-v2",
  "adapter": "m4l-devices",
  "components": "dsm/components",
  "kits": "dsm/kits",
  "hosts": { "max": "dsm/hosts/max", "web": "dsm/hosts/web" },
  "generators": "dsm/devgen",
  "decl": "dsm/devgen/decl",
  "tests": "dsm/tests",
  "catalog": "dsm/catalog.json",
  "systems": "design/canvas/systems",
  "buildSystem": "ableton"
}
```

| Key | What the folder holds |
|---|---|
| `adapter` | The kind of project: `m4l-devices` (Max for Live devices), `camera-app` (the nodes of a camera app), or `web` |
| `components` | The component JSON files. A component of the project with the name of a DSM component replaces it |
| `kits` | The code of the screens: one classic script each, which adds `DSM.<name>` and ends with `require('design-state-machine')` (`docs/devgen.md`, "Engines") |
| `hosts.max`, `hosts.web` | The hosts in Max (`DSM.max.hosts.<name>`) and on the stage and the canvas (`DSM.stageHosts.<name>`) |
| `generators`, `decl` | The generators (`python3 <file>`; they start with `import _dsm` and `from common import *`) and their declarations. A helper starts with `_` |
| `tests` | The tests (`*.test.js`, `node:test`); `tests/_dsm.js` loads the DSM with the project |
| `catalog` | `m4l-devices`: the groups of the canvas and the FX presets (`{ "groups": {...}, "effects": {...} }`). `camera-app`: the script that prints the nodes |
| `nodes`, `effects` | `camera-app`: the options of the tuned node cards (`<id>.js`, for `DSM.nodekit.build`) and the definitions of the nodes (`docs/camera-nodes.md`) |
| `systems`, `buildSystem`, `vocabulary` | The design systems of the canvas, the one that a build uses, and the roles that the project adds (`docs/spec.md`) |

A version 1 manifest names only `components` and `systems`; it still loads.

## How the DSM loads a project

`DSM_PROJECT=<folder>` (or `--project <folder>`) names the project. `tools/sources.js` gives every tool the lists:
the DSM's files, then the project's.

- `require('./index.js')` adds the project's kits (after the DSM's audio kits and `DSM.nodekit`), its components and
  its vocabulary. `DSM.project` names the folders.
- The Max bundle (`adapters/max/tools/bundle.js`) holds the project's kits and Max hosts. The canvas sync of a Max for
  Live project (`adapters/canvas/project-cli.js sync <folder>`) writes it into the project.
- The stage, the gallery and the canvas load the project's kits and web hosts. The canvas reloads them after an edit.
- `tools/check.js`, the layout export and the camera exports read the project's components and nodes.
- A generator of the project writes into its components folder: `python3 tools/devgen/verify.py --project <folder>`
  checks every generator against its output.

## Tests

```sh
node tools/test.js --project <folder>          # the project's tests, and the DSM's checks over its components
node tools/test.js --project <folder> --all    # every file, also the ones whose inputs did not change
```

The run covers the project's `tests` folder and the DSM's tests that check every component (completeness, model,
devices, styles), limited to the project's components. A component that holds a component that is not a file (a node
card that the canvas builds from a catalog) is skipped, with that reason. The runner keeps a record of the inputs of
each test file in the project (`.cache/dsm-tests/`) and runs only the files whose inputs changed. A project can call
it from its own `npm test` (`npm run test:dsm`).

## Assets for a web preview host

Set `assets` in `.dsm/project.json` to a directory inside the project, such as
`priv/static`. A host can load `/api/project-assets/media/radio.glb` from that
directory on the running canvas server. The server accepts GLB, PNG, JPEG,
WebP and WOFF2 files. Paths and symlinks cannot leave the configured directory.
A static stage file must use its own asset server or an embedded fallback.
