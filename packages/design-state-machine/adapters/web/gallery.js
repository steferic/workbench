#!/usr/bin/env node
// design-state-machine / web adapter: the component gallery.
//
// Builds dist/gallery.html, one file with no server. For each component it
// shows a live copy, every reachable state as a tile, the transition table,
// and the gaps in the design (see DSM.explore.audit).
//
//   node adapters/web/gallery.js [--out path]
const fs = require('node:fs');
const path = require('node:path');
const DSM = require('../../index.js');
const { css } = require('./tokens-css.js');

const ROOT = path.join(__dirname, '..', '..');
const read = p => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), 'utf8');
// The core files are classic scripts. Strip the CommonJS tail and the require() fallback.
// The kits of the DSM (the audio kits, the camera-node kit) and of the project (DSM_PROJECT: tools/sources.js).
const kitFiles = () => ['kits/audio-device/mapping.js', ...require('../../tools/sources.js').lists().kits];
const classic = p => read(p).replace(/\nif \(typeof module === 'object'[^\n]*\n?/, '\n')
    .replace(/\(typeof require === 'function' \? require\([^)]*\) : \{\}\)/g, '{}');

function build() {
    const pm = read('vendor/pmath.js').replace(/if \(typeof module === 'object'[^\n]*\n?/, '');
    const data = {
        tokens: DSM.tokens,
        components: DSM.components
    };
    const scripts = [pm, 'var DSM = { pm: PMATH };'].concat(
        ['core/machine.js', 'core/motion.js', 'core/contrast.js', 'core/layout.js','core/component.js', 'core/geometry.js', 'core/draw.js', 'core/instance.js', 'core/explore.js', 'adapters/web/svg.js'].concat(kitFiles()).map(classic),
        [`DSM.tokens = ${JSON.stringify(data.tokens)}; DSM.components = ${JSON.stringify(data.components)};`],
        [read('adapters/web/gallery/client.js')]
    );
    // "</script" inside inline JSON or code would end the tag early.
    const js = scripts.join('\n;\n').replace(/<\/script/gi, '<\\/script');
    return read('adapters/web/gallery/index.html')
        .replace('/*TOKENS*/', () => css())
        .replace('/*SCRIPT*/', () => js);
}

if (require.main === module) {
    const i = process.argv.indexOf('--out');
    const out = i > 0 ? path.resolve(process.argv[i + 1]) : path.join(ROOT, 'dist/gallery.html');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, build());
    console.log(`wrote ${path.relative(process.cwd(), out)}`);
}
module.exports = { build };
