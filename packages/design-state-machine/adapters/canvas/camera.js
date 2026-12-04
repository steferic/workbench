'use strict';
// The camera app as a canvas project (adapter "camera-app"). The app's own exporter prints its node
// catalog (every node of the registry, with its params), and the camera-node kit builds a card for
// each node. A node with options in the project's nodes folder (<id>.js: datamosh, risograph; tools/sources.js) keeps its tuned card.
//
//   .dsm/project.json  { "schema": "dsm-project-v1", "adapter": "camera-app", "catalog": "scripts/dsm-node-catalog.mjs", ... }
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '../..');

// Run the exporter of the project. It writes nothing; its stdout is the catalog.
function read(root, script) {
    const out = execFileSync(process.execPath, [script], { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'] });
    const catalog = JSON.parse(out);
    if (catalog.schema !== 'camera-node-catalog-v1' || !Array.isArray(catalog.nodes)) { throw new Error('The camera catalog must have the schema camera-node-catalog-v1'); }
    return catalog;
}

// The name of the component of a node: its id, or <id>-node when a component of the toolkit that is not a camera node has that name (lfo, field).
function componentName(id, toolkit) {
    const c = toolkit[id];
    return c && c.category !== 'camera-node' ? id + '-node' : id;
}

// Every card of a node has one height: 3 rows of controls (HEIGHT, the height of the datamosh and risograph cards). A card with
// small knobs (density 'compact') grows to that height; a card is never higher, so the boards line up.
const HEIGHT = 228;
function standard(o) {
    const out = Object.assign({}, o, { rows: 3, minHeight: HEIGHT });
    if (out.density === 'spacious') { out.density = 'cozy'; }
    if (out.display && out.display.h) { out.display = Object.assign({}, out.display); delete out.display.h; }
    return out;
}

// The options of a node: its tuned options file, or the plain card (the display at the side, or in the middle for more than 12 params).
function options(node, DSM) {
    // The project's options file (its nodes folder, tools/sources.js), else the DSM's.
    const file = require('../../tools/sources.js').nodeFile(node.id);
    const plain = { display: { mode: node.params.length > 12 ? 'center' : 'side', w: 168 } };
    if (!file) { return { options: standard(plain), tuned: false }; }
    const m = require(file);
    if (m.base) { return { options: standard(plain), tuned: false }; }
    return { options: standard(typeof m === 'function' ? m(node, DSM) : m), tuned: true };
}

// The catalog entries (one board each) and the components, from the nodes of the app.
function fromCatalog(catalog, DSM, toolkit) {
    const labels = new Map((catalog.categories || []).map((c, i) => [c.key, { label: c.label, rank: i }]));
    const rank = n => (labels.has(n.category) ? labels.get(n.category).rank : labels.size);
    const nodes = catalog.nodes.slice().sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label));
    const components = {}, entries = [], problems = [];
    for (const node of nodes) {
        const name = componentName(node.id, toolkit);
        let c, tuned = false;
        try {
            const o = options(node, DSM);
            tuned = o.tuned;
            c = DSM.nodekit.build(node, Object.assign({}, o.options, { name }));
        } catch (e) {
            // A tuned card that does not fit the current params of the node: the plain card, and a note.
            problems.push(`${node.id}: ${e.message}`);
            c = DSM.nodekit.build(node, standard({ name, display: { mode: node.params.length > 12 ? 'center' : 'side', w: 168 } }));
            tuned = false;
        }
        delete c._kit;
        c.description = node.description || c.description;
        components[name] = c;
        const group = labels.has(node.category) ? labels.get(node.category).label : (node.category || 'Other');
        entries.push({ id: node.id, name: node.label, component: name, group, tuned, node, events: [], slots: {}, values: {} });
    }
    return { entries, components, problems };
}

// The size of the board of a card: the canvas scales a card to fit its board, so every board is sized from its card: as high for all, and wide enough that the height sets the scale (every card shows at one scale)
const boardSize = c => ({ width: Math.max(420, c.size.w + 110), height: Math.max(310, c.size.h + 140) });

// The boards of the nodes that are not on the canvas: one row for each category, cards side by side, a new row past `rowWidth`.
// relayout: size and place the boards of all the nodes again, in the order of the entries (a card changed its size); the other boards stay.
function layout(document, components, systemId, entries, rowWidth = 3200, relayout = false) {
    const mine = new Set(entries.map(e => e.id));
    const own = relayout ? new Map(document.boards.filter(b => b.deviceId && mine.has(b.deviceId)).map(b => [b.deviceId, b])) : new Map();
    const others = document.boards.filter(b => !(b.deviceId && own.has(b.deviceId)));
    const existing = relayout ? new Set() : new Set(document.boards.map(b => b.deviceId).filter(Boolean));
    let y = others.length ? Math.max(...others.map(b => b.y + b.height)) + 100 : 60;
    const ids = new Set(document.boards.map(b => b.id)), out = [];
    let x = 60, rowHeight = 0, group = '';
    for (const d of entries.filter(e => !existing.has(e.id))) {
        const c = components[d.component];
        if (!c) { throw new Error('Missing camera node component: ' + d.component); }
        const { width, height } = boardSize(c);
        if ((group && group !== d.group) || (x > 60 && x + width > rowWidth)) { y += rowHeight + 60; x = 60; rowHeight = 0; }
        if (own.has(d.id)) { Object.assign(own.get(d.id), { x, y, width, height }); x += width + 50; rowHeight = Math.max(rowHeight, height); group = d.group; continue; }
        let id = 'cam-' + d.id.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        for (let n = 2; ids.has(id); n++) { id = 'cam-' + d.id.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + n; }
        ids.add(id);
        out.push({ id, kind: 'component', name: d.name, deviceId: d.id, component: d.component, systemId, x, y, width, height, story: null });
        x += width + 50; rowHeight = Math.max(rowHeight, height); group = d.group;
    }
    return out;
}

module.exports = { read, fromCatalog, layout, componentName, options, standard, HEIGHT };
