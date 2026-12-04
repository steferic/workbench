#!/usr/bin/env node
'use strict';
// A picture of a node of the camera app as the canvas shows it, with no server and no browser page: the card that the canvas
// builds (the options of the project's nodes/<id>.js, or the plain card), the values of the params on the controls, and the
// display that the node's host draws (the project's web host <id>.js). It also runs the check of the card. DSM_PROJECT is the app.
//
//   node tools/camera-node-shot.js <id> [--out file.png] [--params '{"key": value}'] [--t seconds] [--off] [--scale n]
//   node tools/camera-node-shot.js --refresh      write the catalog of the app again (dist/camera-catalog.json)
//
// The catalog comes from the app's exporter (scripts/dsm-node-catalog.mjs of DSM_PROJECT, or of DSM_CAMERA_APP). It prints the size
// of the card, the errors of the check, and the path of the PNG.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const CATALOG = path.join(ROOT, 'dist/camera-catalog.json');
// The camera app: the project (DSM_PROJECT), or DSM_CAMERA_APP.
const APP = process.env.DSM_PROJECT || process.env.DSM_CAMERA_APP;

function refresh() {
    if (!APP) { throw new Error('Set DSM_PROJECT to the camera app'); }
    const out = execFileSync('node', ['scripts/dsm-node-catalog.mjs'], { cwd: APP, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' });
    const json = JSON.parse(out);
    if (json.schema !== 'camera-node-catalog-v1') { throw new Error('The exporter did not print camera-node-catalog-v1'); }
    fs.mkdirSync(path.dirname(CATALOG), { recursive: true });
    fs.writeFileSync(CATALOG, JSON.stringify(json));
    return json;
}

function args(argv) {
    const a = { id: null, out: null, params: {}, t: 1.2, off: false, scale: 2 };
    for (let i = 0; i < argv.length; i++) {
        const v = argv[i];
        if (v === '--out') { a.out = argv[++i]; } else if (v === '--params') { a.params = JSON.parse(argv[++i]); } else if (v === '--t') { a.t = Number(argv[++i]); } else if (v === '--off') { a.off = true; } else if (v === '--scale') { a.scale = Number(argv[++i]); } else if (v === '--refresh') { a.refresh = true; } else { a.id = v; }
    }
    return a;
}

// The options of the canvas for a node (adapters/canvas/camera.js): the options file, or the plain card, at the one height of a card
const optionsOf = node => require('../adapters/canvas/camera.js').options(node, global.DSM).options;

async function main() {
    const a = args(process.argv.slice(2));
    if (a.refresh) { const c = refresh(); console.log(`${c.nodes.length} nodes -> ${path.relative(ROOT, CATALOG)}`); if (!a.id) { return; } }
    if (!a.id) { throw new Error('Usage: node tools/camera-node-shot.js <id> [--out file.png] [--params json] [--t s] [--off]'); }
    const catalog = fs.existsSync(CATALOG) ? JSON.parse(fs.readFileSync(CATALOG, 'utf8')) : refresh();
    const node = catalog.nodes.find(n => n.id === a.id);
    if (!node) { throw new Error(`No node "${a.id}" in the catalog. Run with --refresh if the app changed.`); }

    const DSM = global.DSM = require('../index.js');
    const opts = optionsOf(node);
    const component = DSM.nodekit.build(node, Object.assign({}, opts, { name: node.id }));
    const check = DSM.explore.check(component);

    // The host of the node, with the kit's maker caught: its options give the display
    require('../adapters/web/stage/hosts/_camera-node.js');
    // The host has the name of the node's component on the canvas (lfo-node, field-node: see componentName).
    const own = require('./sources.js').componentFile(node.id);
    const hostName = require('../adapters/canvas/camera.js').componentName(node.id, fs.existsSync(own) ? { [node.id]: JSON.parse(fs.readFileSync(own, 'utf8')) } : {});
    const hostFile = require('./sources.js').webHostFile(hostName) || '';
    let host = {};
    DSM.cameraEffects = Object.assign({}, DSM.cameraEffects, { [node.id]: node });
    if (fs.existsSync(hostFile)) {
        require(hostFile);
        const real = DSM.stageCameraNode.make;
        DSM.stageCameraNode.make = (c, api, K, effect, o) => { host = o || {}; return {}; };
        DSM.stageHosts[hostName]({ component, inst: null, actor: null }, {}, {});
        DSM.stageCameraNode.make = real;
    }

    // The values: the defaults of the node, then --params (the same rules as the host)
    const N = DSM.nodekit, F = DSM.stageCameraNode.formatValue;
    const params = N.sortParams(N.withMix(node.params || []));
    const P = Object.assign({}, node.defaultParams || {});
    for (const p of params) { if (P[p.key] === undefined) { P[p.key] = p.defaultValue; } }
    if (P._mix === undefined) { P._mix = 1; }
    Object.assign(P, a.params);
    if (host.onChange) { host.onChange(null, null, P); }

    const inst = DSM.instance(component);
    if (a.off) { inst.send('BYPASS'); }
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const slots = { time: a.off ? '' : '2.4 ms' }, values = {}, data = {};
    for (const p of params) {
        const id = N.idOf(p.key);
        if (!component.parts[id] && !Object.keys(component.parts).some(k => k.indexOf(id + '__') === 0)) { continue; }
        if (p.type === 'range') {
            slots[id] = { value: F(p, P[p.key]) };
            const bip = p.min < 0 && p.max > 0, n = p.max === p.min ? 0 : (P[p.key] - p.min) / (p.max - p.min);
            values[id] = { value: bip ? clamp(P[p.key] / Math.max(Math.abs(p.min), Math.abs(p.max)), -1, 1) : clamp(n, 0, 1) };
        } else if (p.type === 'select') {
            const opt = (p.options || []).find(x => x.value === P[p.key]);
            const s = ((component.valueLabels || {})[p.key] || {})[P[p.key]] || (opt ? opt.label : String(P[p.key]));
            const mw = component.parts[id] && component.parts[id].size ? component.parts[id].size[0] : 106, n = Math.max(8, Math.floor((mw - 14) / 6.2));
            slots[id] = { value: s.length > n ? s.slice(0, n - 1) + '…' : s };
        } else if (p.type === 'toggle') {
            if (P[p.key] && inst.child(id)) { inst.sendTo(id, 'VALUE_ON'); }
        } else if (p.type === 'color') {
            const w = component.parts[id] && component.parts[id].size ? component.parts[id].size[0] : 106;
            data[id] = { color: { marks: [{ t: 'rect', rect: [0, 0, w - 8, 11], radius: 2, fill: String(P[p.key]), stroke: 'line.control', width: 0.5 }] } };
        } else if (p.type === 'file' || p.type === 'text') {
            slots[id] = { label: P[p.key] ? String(P[p.key]) : p.label };
        }
    }
    // The machine follows the params that other params read, as in the host (_camera-node.js): a value that is not a state is 'other'
    for (const ctrl of N.controllersOf(params, (opts.controllers || []).concat(host.controllers || []))) {
        const v = P[ctrl.key], st = ctrl.param.type === 'toggle' ? (v && v !== 'false' ? 'on' : 'off') : N.slug(v);
        const state = ctrl.states.includes(st) ? st : (ctrl.states.includes('other') ? 'other' : ctrl.states[0]);
        if (!inst.actor.matches(`${ctrl.region}.${state}`)) { inst.send(`${N.upper(ctrl.key)}.${N.upper(state)}`); }
    }
    if (host.display && component.parts.display) {
        const r = component.parts.display.rect;
        data.display = { marks: host.display({ w: r[2], h: r[3], t: a.t, params: P, off: a.off, ctx: host }) };
    }
    if (host.extraSlots) { Object.assign(slots, host.extraSlots(P, a.t * 1000)); }
    if (host.extraData) { Object.assign(data, host.extraData(a.t, P)); }

    const svg = DSM.web.svg(inst.scene({ slots, values, data }), { idPrefix: 'shot' });
    const out = a.out || path.join(os.tmpdir(), `${node.id}.png`);
    const shot = await require('../adapters/canvas/screenshot.js').png(svg, { scale: a.scale });
    fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
    console.log(JSON.stringify({ id: node.id, size: component.size, host: fs.existsSync(hostFile), display: !!data.display, errors: check.errors.map(e => `${e.code}: ${e.message}`).slice(0, 10), errorCount: check.errors.length, warnings: (check.warnings || []).length, png: out }));
}

main().catch(e => { console.error(e.message); process.exit(1); });
