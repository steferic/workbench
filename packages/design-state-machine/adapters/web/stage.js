#!/usr/bin/env node
// design-state-machine / web adapter: the state stage.
//
// Builds dist/stage.html, one file with no server: a plain page with the
// states of a component on the left and the live component on the right.
// Clicking a state plays the events that lead to it, and the component moves
// along its own motion rules. The component itself works: type, click, tab.
//
//   node adapters/web/stage.js [--out path]
const fs = require('node:fs');
const path = require('node:path');
const DSM = require('../../index.js');
const Cache = require('../../tools/cache.js');   // the explorations of the big devices are kept (tools/cache.js)

const shapeLab = require('../../tools/shapes/build.js');
const ROOT = path.join(__dirname, '..', '..');
const read = p => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), 'utf8');
// The kits of the DSM (the audio kits, the camera-node kit) and of the project (DSM_PROJECT: tools/sources.js).
const kitFiles = () => ['kits/audio-device/mapping.js', ...require('../../tools/sources.js').lists().kits];
const classic = p => read(p).replace(/\nif \(typeof module === 'object'[^\n]*\n?/, '\n')
    .replace(/\(typeof require === 'function' \? require\([^)]*\) : \{\}\)/g, '{}');

function build() {
    // Large device state spaces are fixed at build time. Keep selection responsive.
    const explorations={};
    for(const [name,c] of Object.entries(DSM.components)){
        if(c.category!=='device')continue;
        const m=DSM.instance(c).machine;
        if(DSM.explore.product(m).length>512){explorations[name]=Cache.memo(Cache.key(DSM,c,'stage-explore'),()=>{const r=DSM.explore(m);return {events:r.events,product:r.product,reachable:r.reachable,edges:r.edges};});}
    }
    const dial = read('vendor/dialkit.js');
    const pm = read('vendor/pmath.js').replace(/if \(typeof module === 'object'[^\n]*\n?/, '');
    const scripts = [pm, dial, 'var DSM = { pm: PMATH, stageHosts: {} };'].concat(
        ['core/machine.js', 'core/motion.js', 'core/contrast.js', 'core/layout.js','core/component.js', 'core/geometry.js', 'core/draw.js', 'core/instance.js', 'core/explore.js', 'adapters/web/svg.js', 'adapters/web/animator.js'].concat(kitFiles()).map(classic),
        [`DSM.stageExplorations = ${JSON.stringify(explorations)}; DSM.shapeCatalog = ${JSON.stringify(shapeLab.catalog())}; DSM.tokens = ${JSON.stringify(DSM.tokens)}; DSM.components = ${JSON.stringify(DSM.components)}; DSM.cameraEffects = ${JSON.stringify(Object.fromEntries((() => { const f = require('../../tools/sources.js').effectsFile(); return f ? JSON.parse(fs.readFileSync(f, 'utf8')).effects : []; })().map(e => [e.id, e])))};`],
        // The hosts of the devices: one file each, in adapters/web/stage/hosts/ and in the project's. They register themselves on DSM.stageHosts.
        require('../../tools/sources.js').lists().webHosts.map(f => read(f)),
        [read('adapters/web/preview-hosts.js'), read('adapters/web/stage/client.js')]
    );
    const js = scripts.join('\n;\n').replace(/<\/script/gi, '<\\/script');
    return read('adapters/web/stage/index.html').replace('/*SCRIPT*/', () => js).replace('</head>', () => `<style>${read('vendor/dialkit.css')}</style>\n</head>`);
}

if (require.main === module) {
    const i = process.argv.indexOf('--out');
    const out = i > 0 ? path.resolve(process.argv[i + 1]) : path.join(ROOT, 'dist/stage.html');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, build());
    shapeLab.build(path.join(path.dirname(out), 'shapes.html'));
    console.log(`wrote ${path.relative(process.cwd(), out)}`);
}
module.exports = { build };
