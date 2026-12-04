#!/usr/bin/env node
// Export the layout of a DSM device component for Max for Live.
//
//   node adapters/max/tools/export-layout.js <name> [--out file]
//   node adapters/max/tools/export-layout.js --all --out-dir <dir>
//
// Input: components/<name>.json with "category": "device" (see docs/devgen.md).
// Output: one JSON document, schema "dsm-max-layout-v1".
//
// The stage draws a device of 190 units: a title bar of 22, then the sections
// (166 high). Live draws the title bar of a Max device, and the body of the
// real device is 169 high. So the export subtracts 22 from every y, and the
// sections keep their height of 166 (3 units of the body stay free at the
// bottom). Colours stay design roles: the Max adapter maps them to Live theme
// colours (adapters/max/roles.json).
//
// A panel at the LEFT of the stage cannot grow to the left in Live (a Max
// device grows to the right only). The export realises it on the right, as a
// right panel does: the main sections start at x 6, the strip follows them,
// and the panel opens between the last section and the strip, which moves to
// the right edge. The field `side` keeps the side of the stage; `realised`
// says where Max puts it.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const DSM = require('../../../index.js');

const ROOT = path.join(__dirname, '..', '..', '..');
const TITLE = 22;          // the title bar of the stage, drawn by Live in Max
const SECTION_H = 166;
const DEVICE_H = 169;
const EDGE = 6;            // where the main sections start when there is no left panel
const STRIP_W = 16;

// A component of the DSM or of the project (DSM_PROJECT: tools/sources.js).
const files = () => new Map(require('../../../tools/sources.js').lists().components.map(f => [path.basename(f, '.json'), f]));
const comp = n => JSON.parse(fs.readFileSync(files().get(n) || path.join(ROOT, 'components', n + '.json'), 'utf8'));

// What each widget is in Max. `native` is the rect (inside the widget, relative) of the live.* object;
// `label` is the part that the display draws as text over the section.
const WIDGETS = {
    'knob-lg': { kind: 'dial', rank: 'lg' },
    'knob': { kind: 'dial', rank: 'md' },
    'knob-sm': { kind: 'dial', rank: 'sm' },
    'menu': { kind: 'menu', native: (w) => [0, 13, w, 14], label: 'label', chip: 'hit' },
    'menu-wave': { kind: 'menu-wave', native: (w) => [0, 13, w, 14], label: 'label', chip: 'hit', icon: 'icon' },
    'numbox': { kind: 'numbox', native: (w) => [0, 13, w, 15], label: 'label' },
    'numbox-mod': { kind: 'numbox', native: (w, h) => [0, 0, w, h] },
    'numbox-boxed': { kind: 'numbox', native: (w, h) => [0, 0, w, h] },
    'chip-panel': { kind: 'chip', variant: 'panel' },
    'chip-lcd': { kind: 'chip', variant: 'lcd' },
    'chip-lcd-mod': { kind: 'chip', variant: 'lcd' },
    'chip-map': { kind: 'chip', variant: 'map' },
    'plate': { kind: 'plate' },
    'strip': { kind: 'strip' },
    'dot-button': { kind: 'power' },
    'step-grid': { kind: 'grid' },
    'scope': { kind: 'scope' },
    'slot-row': { kind: 'row', rowKind: 'slot' },
    'path-row': { kind: 'row', rowKind: 'path' },
    'device-dice': { kind: 'icon', glyph: 'dice', action: 'randomize' }    // the Random button of every device
};

const arr = v => (v === undefined ? [] : (Array.isArray(v) ? v : [v]));
const round = v => Math.round(v * 100) / 100;
const shift = (r, dx, dy) => [round(r[0] + dx), round(r[1] + dy), round(r[2]), round(r[3])];

function baseSet(c, part) {
    const out = DSM.component.partStyle(c.parts[part]);
    for (const r of c.look || []) { if (r.part === part && !r.when) { Object.assign(out, r.set); } }
    return out;
}
function whenOf(r) { return arr(r.when); }

function exportLayout(name) {
    const c = comp(name);
    if (c.category !== 'device') { throw new Error(`${name}: not a device (category ${c.category})`); }
    const parts = c.parts;
    // ---- panels: a strip child whose bind turns VALUE_ON when a path is on
    const panels = [];
    for (const [id, p] of Object.entries(parts)) {
        if (p.kind !== 'child' || p.component !== 'strip') { continue; }
        const bind = (p.bind || []).find(b => b.send === 'VALUE_ON' && whenOf(b).length === 1);
        if (!bind) { continue; }
        const openPath = whenOf(bind)[0];
        const moves = (c.look || []).filter(r => r.part === id && whenOf(r).includes(openPath) && r.set.dx !== undefined);
        const dx = moves.length ? moves[0].set.dx : 0;
        const members = Object.keys(parts).filter(k => (c.look || []).some(r => r.part === k && r.set.hidden === false && whenOf(r).length === 1 && whenOf(r)[0] === openPath));
        panels.push({ id, strip: p, openPath, side: dx < 0 ? 'left' : 'right', dx, members });
    }
    const left = panels.find(p => p.side === 'left'), right = panels.find(p => p.side === 'right');
    if (left && right) { throw new Error(`${name}: a panel on each side is not supported in the Max export`); }
    const body = parts.body.rect;
    const LEFT = left ? body[0] : 0;
    const panelOf = new Map();
    for (const p of panels) { for (const m of p.members) { panelOf.set(m, p); } }

    // ---- where the main sections end (for the strip of a panel realised on the right)
    const isPanelPart = k => panelOf.has(k) || panels.some(p => p.id === k);
    const shiftX = left ? LEFT + (24 - EDGE) : 0;      // the main sections start at 24 (after the strip), and go to EDGE
    const mainEnd = Math.max(...Object.entries(parts).filter(([k, p]) => p.kind === 'box' && p.rect && !isPanelPart(k) && k !== 'body' && p.rect[2] > 8 && p.rect[3] >= 100)
        .map(([, p]) => p.rect[0] + p.rect[2] - shiftX));
    const stripX = mainEnd + 4;
    const closedW = stripX + STRIP_W + 4;
    let panelW = 0, panelRect = null, stripClosed = null;
    for (const p of panels) {
        if (p.side === 'right') {
            const pr = parts[p.id.replace(/^strip/, 'secPanel')] || null;
            panelW = p.dx;                                          // the strip moves by this
            panelRect = pr ? pr.rect : [p.strip.at[0], TITLE, p.dx - 4, SECTION_H];
            stripClosed = [p.strip.at[0], p.strip.at[1], STRIP_W, SECTION_H];
        } else {
            const pr = parts.secPanel;
            panelW = pr.rect[2] + 4;
            panelRect = [stripX, TITLE, pr.rect[2], SECTION_H];
            stripClosed = [stripX, TITLE, STRIP_W, SECTION_H];
        }
    }
    // ---- a point of a part, into Max coordinates
    const mapX = (x, part) => {
        const pn = panelOf.get(part);
        if (pn && pn.side === 'left') { return x - 20 + stripX; }
        return x - shiftX;
    };
    const mapRect = (r, part) => [round(mapX(r[0], part)), round(r[1] - TITLE), round(r[2]), round(r[3])];

    const out = {
        schema: 'dsm-max-layout-v1', device: name, title: (parts.title && c.slots && c.slots.title) || name,
        description: c.description, height: DEVICE_H, titleBar: TITLE, sectionHeight: SECTION_H,
        width: { closed: round(closedW), open: round(closedW + panelW), panel: round(panelW) },
        panels: panels.map(p => ({
            id: p.id, side: p.side, realised: 'right', openPath: p.openPath, label: p.strip.slots && p.strip.slots.label,
            events: (c.motion || []).filter(m => m.part === p.id || (m.part === 'body' && m.token === 'panel-slide')).map(m => m.event).filter((e, i, a) => e && a.indexOf(e) === i),
            width: round(panelW),
            rect: [round(panelRect[0]), 0, round(panelRect[2]), SECTION_H],
            stripClosed: [round(stripClosed[0]), 0, STRIP_W, SECTION_H],
            stripOpen: [round(stripClosed[0] + panelW), 0, STRIP_W, SECTION_H]
        })),
        sections: [], rules: [], controls: [], marks: [], texts: [], roles: []
    };
    const roles = new Set();
    const container = (r, part) => {
        // the smallest LCD or section that holds the point (for the `inside` field)
        let best = null;
        for (const s of out.sections) {
            if (s.id === part || (s.panel || null) !== (panelOf.has(part) ? panelOf.get(part).id : null)) { continue; }
            if (r[0] >= s.rect[0] - 0.01 && r[1] >= s.rect[1] - 0.01 && r[0] + r[2] <= s.rect[0] + s.rect[2] + 0.01 && r[1] + r[3] <= s.rect[1] + s.rect[3] + 0.01) {
                if (!best || s.rect[2] * s.rect[3] < best.rect[2] * best.rect[3]) { best = s; }
            }
        }
        return best ? best.id : null;
    };

    const skip = new Set(['body', 'power', 'title', ...panels.map(p => p.id)]);
    // sections and rules first, so that `inside` can find them
    for (const [id, p] of Object.entries(parts)) {
        if (skip.has(id) || p.kind !== 'box') { continue; }
        const set = baseSet(c, id), pn = panelOf.get(id);
        const r = mapRect(p.rect, id);
        if (set.fill === 'surface.section' || set.fill === 'surface.group' || set.fill === 'surface.display') {
            const level = set.fill === 'surface.section' ? 1 : (set.fill === 'surface.group' ? 2 : 'lcd');
            out.sections.push({ id, level, role: set.fill, stroke: set.stroke || null, radius: (() => { const value = set.radius === undefined ? p.radius : set.radius; return typeof value === 'string' ? DSM.tokens.scale.radius[value] : (value === undefined ? DSM.tokens.scale.radius.section : value); })(), rect: r, panel: pn ? pn.id : null });
            roles.add(set.fill); if (set.stroke) { roles.add(set.stroke); }
        } else if (p.rect[2] <= 2 || p.rect[3] <= 2) {
            out.rules.push({ id, rect: r, role: set.fill || set.stroke || 'line.display', panel: pn ? pn.id : null });
            roles.add(set.fill || set.stroke || 'line.display');
        }
    }
    for (const [id, p] of Object.entries(parts)) {
        if (skip.has(id)) { continue; }
        const pn = panelOf.get(id), pid = pn ? pn.id : null;
        if (p.kind === 'marks') {
            const r = mapRect(p.rect, id);
            out.marks.push({ id, rect: r, panel: pid, inside: container(r, id) });
        } else if (p.kind === 'text') {
            const set = baseSet(c, id), r = mapRect(p.rect, id);
            const slot = (c.slots || {})[p.slot];
            out.texts.push({ id, slot: p.slot, text: slot === undefined ? '' : slot, rect: r, size: p.size, align: p.align, role: set.text || null,
                angle: p.angle || 0, hiddenByDefault: !!set.hidden && !pn, panel: pid, inside: container(r, id) });
            if (set.text) { roles.add(set.text); }
        } else if (p.kind === 'child') {
            const spec = WIDGETS[p.component];
            if (!spec) { throw new Error(`${name}: no Max mapping for widget ${p.component}`); }
            const wc = comp(p.component), size = p.size || [wc.size.w, wc.size.h];
            const rect = mapRect([p.at[0], p.at[1], size[0], size[1]], id);
            const ctl = { id, widget: p.component, kind: spec.kind, rect, panel: pid, inside: container(rect, id), slots: p.slots || {} };
            if (spec.rank) { ctl.rank = spec.rank; }
            if (spec.variant) { ctl.variant = spec.variant; }
            if (spec.native) { ctl.native = shift(spec.native(size[0], size[1]), rect[0], rect[1]); }
            if (spec.label && wc.parts[spec.label]) {
                const lp = wc.parts[spec.label];
                ctl.label = { text: (p.slots || {}).label || '', rect: shift(lp.rect, rect[0], rect[1]), size: lp.size, align: lp.align, role: baseSet(wc, spec.label).text || null };
                roles.add(ctl.label.role);
            }
            if (spec.chip) { const cp = wc.parts[spec.chip]; ctl.chip = { rect: shift(cp.rect, rect[0], rect[1]), role: baseSet(wc, spec.chip).fill || null }; roles.add(ctl.chip.role); }
            if (spec.icon) { ctl.icon = shift(wc.parts[spec.icon].rect, rect[0], rect[1]); }
            if (spec.kind === 'plate') { ctl.label = { text: (p.slots || {}).label || '', rect, size: 10, align: 'center', role: baseSet(wc, 'label').text }; ctl.fillRole = baseSet(wc, 'body').fill; roles.add(ctl.fillRole); roles.add(ctl.label.role); }
            if (spec.kind === 'row') {
                ctl.rowKind = spec.rowKind;
                ctl.sub = [];
                for (const [sid, sp] of Object.entries(wc.parts)) {
                    if (sp.kind === 'child') {
                        const sw = comp(sp.component), ss = sp.size || [sw.size.w, sw.size.h], sspec = WIDGETS[sp.component];
                        ctl.sub.push({ id: sid, widget: sp.component, kind: sspec.kind, variant: sspec.variant, rect: shift([sp.at[0], sp.at[1], ss[0], ss[1]], rect[0], rect[1]), slots: sp.slots || {} });
                    } else if (sp.kind === 'text') {
                        ctl.sub.push({ id: sid, kind: 'text', slot: sp.slot, rect: shift(sp.rect, rect[0], rect[1]), size: sp.size, align: sp.align, role: baseSet(wc, sid).text || 'text.surface-quiet' });
                    }
                }
                ctl.rowSize = size;
            }
            if (spec.kind === 'power') { continue; }
            out.controls.push(ctl);
        }
    }
    for (const s of out.sections) {
        const host = out.sections.filter(o => o !== s && (o.panel || null) === (s.panel || null) && s.rect[0] >= o.rect[0] - 0.01 && s.rect[1] >= o.rect[1] - 0.01
            && s.rect[0] + s.rect[2] <= o.rect[0] + o.rect[2] + 0.01 && s.rect[1] + s.rect[3] <= o.rect[1] + o.rect[3] + 0.01)
            .sort((a, b) => a.rect[2] * a.rect[3] - b.rect[2] * b.rect[3])[0];
        s.parent = host ? host.id : null;
    }
    out.roles = [...roles].filter(Boolean).sort();
    // every rect must sit inside the device
    const W = out.width.open;
    const all = [...out.sections, ...out.marks, ...out.controls, ...out.texts.filter(t => !t.angle), ...out.rules];
    for (const it of all) {
        const r = it.rect;
        if (r[0] < -0.01 || r[1] < -0.01 || r[0] + r[2] > W + 0.01 || r[1] + r[3] > DEVICE_H + 0.01) { throw new Error(`${name}: ${it.id} is outside the device: ${JSON.stringify(r)}`); }
    }
    return out;
}

module.exports = { exportLayout, TITLE, SECTION_H, DEVICE_H };

if (require.main === module) {
    const args = process.argv.slice(2);
    const io = args.indexOf('--out'), od = args.indexOf('--out-dir');
    const names = args.includes('--all') ? [...files().keys()].filter(n => comp(n).category === 'device') : args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--out' && args[i - 1] !== '--out-dir');
    if (!names.length) { console.error('usage: export-layout.js <name>... [--out file | --out-dir dir]'); process.exit(2); }
    for (const n of names) {
        const text = JSON.stringify(exportLayout(n), null, 1) + '\n';
        if (od > 0) { const d = path.resolve(args[od + 1]); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, n + '.json'), text); console.log(`wrote ${path.join(d, n + '.json')}`); }
        else if (io > 0) { fs.writeFileSync(path.resolve(args[io + 1]), text); }
        else { process.stdout.write(text); }
    }
}
