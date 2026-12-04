#!/usr/bin/env node
// Generates components/<id>.json for a node of the camera app, with the camera-node kit.
//
//   node tools/gen-camera-node.js datamosh risograph
//
// A node can be a variation of another: its options file sets `base` (the id of the effect in the app's definitions), and the node
// is named after the file (node tools/gen-camera-node.js datamosh-neu: the options of the app's nodes/datamosh-neu.js, the effect datamosh).
//
// The definition of the node is in the app's definitions (effects). The choices of a tuned node (its density, its display, its stories,
// the parts it adds) are in the app's nodes/<id>.js, which exports an object of options for DSM.nodekit.build (or a function of the
// effect that returns it). A node with no options file gets the plain card. The check must print `ok`: node tools/check.js <id>.
const fs = require('node:fs');
const path = require('node:path');
const DSM = require('../index.js');

// The project's node options, definitions and components (DSM_PROJECT: tools/sources.js), else the DSM's.
const Sources = require('./sources.js'), effectsFile = Sources.effectsFile();
if (!effectsFile) { console.error('no definitions of the nodes: set DSM_PROJECT to the camera app'); process.exit(1); }
const effects = JSON.parse(fs.readFileSync(effectsFile, 'utf8')).effects;
for (const id of process.argv.slice(2)) {
    const file = Sources.nodeFile(id);
    const m = file ? require(file) : null;
    const effect = effects.find(e => e.id === ((m && m.base) || id));
    if (!effect) { console.error(`no effect ${(m && m.base) || id} in ${effectsFile}`); process.exit(1); }
    let options = m ? (typeof m === 'function' ? m(effect, DSM) : m) : {};
    if (m && m.base) { options = Object.assign({}, options, { name: id }); }
    const component = DSM.nodekit.build(effect, options);
    delete component._kit;
    const out = Sources.componentOut(id);
    fs.writeFileSync(out, JSON.stringify(component, null, 2) + '\n');
    console.log(`wrote ${path.relative(process.cwd(), out)} (${component.size.w} x ${component.size.h}, ${Object.keys(component.parts).length} parts)`);
}
