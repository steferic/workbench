#!/usr/bin/env node
// Start a component from its axes. An axis is an independent region of the
// machine: availability, interaction, value, focus. Give each axis its states;
// the first state is the initial one.
//
//   node tools/new-component.js badge availability=enabled,disabled interaction=rest,hover
//
// The file is written to components/<name>.json with a base look and no
// transitions. `node tools/check.js <name>` then fails, and its list of errors
// is the work that is left: the events, the looks, the invariants, the
// ignored events, the motion, the intents and the keys. `--suggest` lists the
// ignore entries that would cover the undeclared ones. Repeat until the check
// passes.
const fs = require('node:fs');
const path = require('node:path');

function scaffold(name, axes) {
    const regions = {};
    for (const [axis, states] of Object.entries(axes)) {
        regions[axis] = { initial: states[0], states: Object.fromEntries(states.map(s => [s, {}])) };
    }
    return {
        schema: 'dsm-component-v1',
        name,
        description: 'TODO: one sentence. What is the component for, and who owns its value?',
        machine: { id: name, type: 'parallel', states: regions },
        size: { w: 120, h: 32 },
        slots: { label: 'Label' },
        parts: {
            body: { kind: 'box', rect: [0, 0, 120, 32], radius: 'control', boundary: true },
            text: { kind: 'text', slot: 'label', rect: [0, 0, 120, 32], align: 'center', type: 'label', on: 'body' }
        },
        look: [
            { part: 'body', set: { fill: 'surface.device', stroke: 'line.control' } },
            { part: 'text', set: { text: 'text.surface' } }
        ],
        motion: [],
        intents: [],
        keys: [],
        invariants: [],
        ignore: [],
        still: []
    };
}

function parseAxes(args) {
    const axes = {};
    for (const a of args) {
        const m = /^([a-z][a-zA-Z0-9]*)=([a-z][a-zA-Z0-9]*(,[a-z][a-zA-Z0-9]*)+)$/.exec(a);
        if (!m) { throw new Error(`bad axis "${a}". Use axis=first,second[,third] with lower-case names and at least 2 states.`); }
        if (axes[m[1]]) { throw new Error(`axis ${m[1]} is given twice.`); }
        axes[m[1]] = m[2].split(',');
    }
    if (!Object.keys(axes).length) { throw new Error('give at least one axis.'); }
    return axes;
}

if (require.main === module) {
    const [name, ...rest] = process.argv.slice(2);
    try {
        if (!name || !/^[a-z][a-z0-9-]*$/.test(name)) { throw new Error('usage: new-component.js <name> axis=state,state ...'); }
        const file = path.join(__dirname, '..', 'components', name + '.json');
        if (fs.existsSync(file)) { throw new Error(`components/${name}.json already exists.`); }
        fs.writeFileSync(file, JSON.stringify(scaffold(name, parseAxes(rest)), null, 2) + '\n');
        console.log(`wrote components/${name}.json\nNext: node tools/check.js ${name}`);
    } catch (e) { console.error(e.message); process.exit(2); }
}
module.exports = { scaffold, parseAxes };
