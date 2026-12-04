// design-state-machine / audio-device kit: build a device machine.
//
// A device machine is one parallel state with a region for each concern the
// device has. compose() takes the region names the device uses, plus its map
// slots, view pages and collapsible panels, and returns a plain statechart
// spec for DSM.createMachine(). A device adds its own states with `extend`
// (merged into a kit region) or `regions` entries that are specs, not names.
//
//   DSM.audioDevice.compose({
//     id: 'euclid',
//     regions: ['lifecycle', 'host', 'transport', 'signal', 'hold', 'display', 'visibility'],
//     labels: { hold: 'Freeze' },
//     slots: 0,
//     pages: [],
//     panels: [{ name: 'shape', width: 96 }],
//     primaryWidth: 272
//   })
var DSM = (function (DSM) {
    'use strict';

    const kit = DSM.audioDevice = DSM.audioDevice || {};

    // The data (kit.regionData, kit.sections) is written before this file: by
    // index.js in Node, and by the bundler in a platform bundle.

    function clone(v) { return JSON.parse(JSON.stringify(v)); }

    function merge(base, extra) {
        const out = clone(base);
        for (const k of Object.keys(extra || {})) {
            const a = out[k], b = extra[k];
            out[k] = (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b))
                ? merge(a, b) : clone(b);
        }
        return out;
    }

    function strip(spec) {
        const out = clone(spec);
        delete out.description;
        return out;
    }

    // Rename every event in a region: MAP becomes SLOT3.MAP.
    function prefixEvents(spec, prefix) {
        const out = clone(spec);
        (function walk(node) {
            if (node.on) {
                const on = {};
                for (const k of Object.keys(node.on)) { on[k === '*' ? k : `${prefix}.${k}`] = node.on[k]; }
                node.on = on;
            }
            for (const c of Object.keys(node.states || {})) { walk(node.states[c]); }
        })(out);
        return out;
    }

    function eventName(s) {
        return String(s).replace(/[^A-Za-z0-9]+/g, '_').toUpperCase();
    }

    function slotsRegion(n) {
        const states = {};
        for (let i = 1; i <= n; i++) {
            const s = prefixEvents(strip(kit.regionData.slot), `SLOT${i}`);
            // Only one slot learns at a time: arming another slot cancels this one.
            for (let j = 1; j <= n; j++) {
                if (j !== i) { s.states.learning.on[`SLOT${j}.MAP`] = 'stable.last'; }
            }
            states[`slot${i}`] = s;
        }
        return { type: 'parallel', states: states };
    }

    function viewRegion(pages) {
        const states = {}, on = {};
        for (const p of pages) {
            states[p] = { tags: [`page:${p}`] };
            on[`VIEW.${eventName(p)}`] = `.${p}`;
        }
        return { initial: pages[0], on: on, states: states };
    }

    function layoutRegion(panels) {
        const states = {};
        for (const p of panels) {
            const E = eventName(p.name);
            states[p.name] = {
                initial: p.open ? 'open' : 'closed',
                states: {
                    closed: { on: { [`PANEL.${E}.OPEN`]: 'open', [`PANEL.${E}.TOGGLE`]: 'open' } },
                    open: { on: { [`PANEL.${E}.CLOSE`]: 'closed', [`PANEL.${E}.TOGGLE`]: 'closed' }, tags: [`panel:${p.name}`] }
                }
            };
        }
        return { type: 'parallel', states: states };
    }

    function compose(options) {
        const o = options || {};
        if (!o.id) { throw new Error('compose: a device needs an id'); }
        const states = {};
        for (const r of o.regions || []) {
            if (typeof r === 'string') {
                if (r === 'slot') { throw new Error('compose: use `slots: n` for map slots'); }
                const data = kit.regionData[r];
                if (!data) { throw new Error(`compose: no region named ${r}`); }
                states[r] = strip(data);
            } else {
                if (!r.name || !r.spec) { throw new Error('compose: a custom region needs a name and a spec'); }
                states[r.name] = strip(r.spec);
            }
        }
        if (o.slots) { states.slots = slotsRegion(o.slots); }
        if (o.pages && o.pages.length) { states.view = viewRegion(o.pages); }
        if (o.panels && o.panels.length) { states.layout = layoutRegion(o.panels); }
        // A device word for a shared state ("Freeze" for hold) is a label only.
        for (const k of Object.keys(o.labels || {})) {
            if (!states[k]) { throw new Error(`compose: labels names region ${k}, which the device does not use`); }
            states[k].meta = Object.assign({}, states[k].meta, { label: o.labels[k] });
        }
        for (const k of Object.keys(o.extend || {})) {
            if (!states[k]) { throw new Error(`compose: extend names region ${k}, which the device does not use`); }
            states[k] = merge(states[k], o.extend[k]);
        }
        return { id: o.id, type: 'parallel', states: states };
    }

    // The device width for the current layout: the primary view plus every
    // open panel. The host applies it (setwidth in Max) and stores which
    // panels are open, because a host may not save the width itself.
    function width(options, actor) {
        let w = options.primaryWidth || 0;
        for (const p of options.panels || []) {
            if (actor.matches(`layout.${p.name}.open`)) { w += p.width; }
        }
        return w;
    }

    // Whether the device should draw at all, and how much it may move.
    function drawing(actor) {
        const seen = !actor.hasTag('unseen');
        let motion = 'full';
        if (actor.matches('display.reduced')) { motion = 'reduced'; }
        if (actor.hasTag('still')) { motion = 'static'; }
        return { draw: seen, motion: motion, inactive: actor.hasTag('inactive') };
    }

    kit.compose = compose;
    kit.width = width;
    kit.drawing = drawing;
    kit.eventName = eventName;
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('../../core/machine.js') : {}));

if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
