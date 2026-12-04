#!/usr/bin/env node
'use strict';
// design-state-machine / export for the camera app: the layout of the card of each node.
//
//   node tools/export-camera-cards.js                    print the JSON
//   node tools/export-camera-cards.js --out file.json    write it to a file
//   node tools/export-camera-cards.js --refresh          read the catalog from the app again first (tools/camera-node-shot.js --refresh)
//
// The canvas builds a card for each node of the app (adapters/canvas/camera.js: the options of the app's nodes/<id>.js at the one
// height). This tool gives the app the same card as data, so that the app draws its cards as the canvas shows them:
//
//   w, h           the size of the card. The title bar is HEADER high; the boxes start under it
//   display        the rect of the display well, or null
//   sections       the boxes of the controls: 'params' (one, or two for a card with the display in the middle) and 'output'
//   controls       for each param key: the id of its part (a display host reads the parts), the widget (knob, knob-sm, knob-lg, menu, swatch, chip-panel, chip-lcd), its rect at its first
//                  place, and the label that fits its cell
//   controllers    the params that other params' visibleWhen read, with their states (the values that matter, and 'other')
//   moves          for a combination of the controllers' states ('a.on+b.dots', in the order of `controllers`): the controls that move
//                  [dx, dy] or hide (null) in it. A control that is not in the list stays at its place and shows
//   reflow         false when the card has too many combinations to move its controls: then a control only hides (the app's own
//                  visibleWhen) and keeps its place
//   valueLabels    a shorter text for a value of a menu
//   params         the keys of the params that the card was built from: a card whose keys differ from the app's node is stale
//
// The app holds a copy (src/camera/daw/dsm/camera-cards.json). the app's dsm/tests/camera-app-cards.test.js fails when the copy differs from this
// output. Do not edit the copy by hand: run this tool again.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const CATALOG = path.join(ROOT, 'dist/camera-catalog.json');
const SCHEMA = 'dsm-camera-cards-v1';

const round = v => Math.round(v * 100) / 100;
const rect = r => r.map(round);

// The default size of a widget: its component's size
function sizeOf(DSM, part) {
    if (part.size) { return part.size; }
    const c = DSM.components[part.component];
    return c && c.size ? [c.size.w, c.size.h] : [0, 0];
}

// The card of one node, as data
function card(DSM, node, component) {
    const kit = component._kit, parts = component.parts;
    const keyOf = new Map(Object.entries(kit.ids).map(([key, id]) => [id, key]));
    const controls = {};
    for (const [key, id] of Object.entries(kit.ids)) {
        const p = parts[id];
        if (!p) { continue; }
        const [w, h] = sizeOf(DSM, p);
        controls[key] = { id, widget: p.component, rect: rect([p.at[0], p.at[1], w, h]), label: (p.slots && p.slots.label) || '' };
    }
    const sections = [];
    for (const [id, kind] of [['secParams', 'params'], ['secParams2', 'params'], ['grpOutput', 'output']]) {
        if (parts[id]) { sections.push({ kind, rect: rect(parts[id].rect) }); }
    }
    // The moves: the look rules that set dx, dy or hidden on a control for a combination of all the controllers' states
    const regions = kit.controllers.map(c => DSM.nodekit.slug(c.key));
    const moves = {};
    if (kit.controllers.length && kit.reflow) {
        for (const r of component.look) {
            if (!r.when || !Array.isArray(r.when) || r.when.length !== regions.length || !keyOf.has(r.part)) { continue; }
            const ordered = regions.map(reg => r.when.find(w => w.startsWith(reg + '.')));
            if (ordered.some(w => !w)) { continue; }
            const combo = ordered.join('+'), key = keyOf.get(r.part), s = r.set;
            const move = s.hidden ? null : [round(s.dx || 0), round(s.dy || 0)];
            if (move && !move[0] && !move[1]) { continue; }
            (moves[combo] = moves[combo] || {})[key] = move;
        }
    }
    return {
        w: component.size.w, h: component.size.h, density: kit.density, rows: kit.rows,
        display: parts.lcd ? rect(parts.lcd.rect) : null,
        sections, controls,
        controllers: kit.controllers.map((c, i) => ({ key: c.key, region: regions[i], states: c.states })),
        reflow: !!kit.reflow, moves,
        ...(component.valueLabels ? { valueLabels: component.valueLabels } : {}),
        params: (node.params || []).map(p => p.key)
    };
}

function exportCards(catalog) {
    const DSM = global.DSM = require('../index.js');
    const camera = require('../adapters/canvas/camera.js');
    const cards = {}, problems = [];
    for (const node of catalog.nodes.slice().sort((a, b) => a.id.localeCompare(b.id))) {
        try {
            const c = DSM.nodekit.build(node, Object.assign({}, camera.options(node, DSM).options, { name: node.id }));
            cards[node.id] = card(DSM, node, c);
        } catch (e) { problems.push(`${node.id}: ${e.message}`); }
    }
    const K = DSM.nodekit;
    return { schema: SCHEMA, header: K.HEADER, pad: K.PAD, gap: K.GAP, height: camera.HEIGHT, cards, ...(problems.length ? { problems } : {}) };
}

function catalogOf(refresh) {
    if (refresh || !fs.existsSync(CATALOG)) { require('node:child_process').execFileSync(process.execPath, [path.join(__dirname, 'camera-node-shot.js'), '--refresh'], { stdio: 'ignore' }); }
    return JSON.parse(fs.readFileSync(CATALOG, 'utf8'));
}

if (require.main === module) {
    const argv = process.argv.slice(2), i = argv.indexOf('--out');
    const text = JSON.stringify(exportCards(catalogOf(argv.includes('--refresh')))) + '\n';
    if (i >= 0) { fs.writeFileSync(argv[i + 1], text); console.log(`${Object.keys(JSON.parse(text).cards).length} cards -> ${argv[i + 1]} (${text.length} bytes)`); } else { process.stdout.write(text); }
}

module.exports = { exportCards, card, catalogOf, SCHEMA };
