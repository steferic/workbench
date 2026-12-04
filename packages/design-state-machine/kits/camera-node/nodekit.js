// design-state-machine / camera-node kit: the primitives that describe a node of the camera app.
//
// A node of the camera app is a definition: a label, a description and a list of params. Each param has a
// type (range, select, toggle, color, button, file, text), a section (source, shape, color, motion, response,
// output), and, sometimes, `visibleWhen`: it shows only while another param has a value. This kit turns such a
// definition into a component of this repo (a statechart, a look for each state, a motion), by rules that are the
// same for every node:
//
//   the card        a title bar (bypass dot, name, cost badge, info / dice), an optional display well, a grid of
//                   controls, and the output section inset at the right, with Mix in its bottom-right corner (Mix alone
//                   is the last control of the grid, with no output section)
//   a control       range -> a knob, select -> a menu, toggle -> a chip, color -> a swatch, button -> a chip, file -> a
//                   chip. A density (compact, cozy, spacious) sets the size of the cell: small, medium or large knobs
//   the order       by section, actions last, Mix last (the same order as the camera app's ParamGrid)
//   the machine     power (bypass), load (cheap, moderate, heavy), info (closed, open: only with a description), and one region for each param that
//                   another param's visibleWhen reads (its states are the values that matter, and `other`)
//   the reflow      when a controller changes, the visible controls move to the first cells (one look rule for each
//                   control and each combination), so the card keeps its width; with too many combinations, they stay in
//                   place and hide
//
// A theme may give a card other widgets and other chrome (options.widgets, options.chrome, options.theme; see `build`): the neumorphic
// card uses neu-knob, neu-chip, a group of neu-key for a select, and boxes that stand out of the page or sink into it (elevation).
//
// Everything here is a pure function of the definition: no DOM, no clock. `build(effect, options)` returns a component;
// `check` runs in the camera app's tests (camera-nodes.test.js) on every node of its definitions (docs/camera-nodes.md).
var DSM = (function (DSM) {
    'use strict';

    const SECTIONS = ['source', 'shape', 'color', 'motion', 'response', 'output'];
    const SECTION_LABELS = { source: 'Source', shape: 'Shape', color: 'Color', motion: 'Motion', response: 'Response', output: 'Output' };
    const RANK = new Map(SECTIONS.map((s, i) => [s, i]));

    // The cell of the grid at each density: the knob that fits, its width and height, and the widgets of the other kinds.
    const DENSITIES = {
        compact: { knob: 'knob-sm', cw: 44, rh: 52, kw: 40, kh: 50 },
        cozy: { knob: 'knob', cw: 56, rh: 62, kw: 48, kh: 60 },
        spacious: { knob: 'knob-lg', cw: 68, rh: 78, kw: 64, kh: 78 }
    };
    const HEADER = 24, PAD = 6, GAP = 4;

    const MIX_PARAM = { key: '_mix', label: 'Mix', type: 'range', min: 0, max: 1, step: 0.01, defaultValue: 1, group: 'output', tip: 'Dry/wet blend: 0 shows the input, 1 the full effect.' };

    const slug = s => String(s).replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase() || 'x';
    const upper = s => slug(s).toUpperCase();
    const RESERVED = new Set(['body', 'power', 'title', 'time', 'info', 'reset', 'dice', 'display', 'lcd', 'secParams', 'grpOutput', 'infoBox', 'root', 'about']);
    const idOf = key => {
        const k = String(key).replace(/^_+/, '') || 'x';
        const id = k.replace(/[^A-Za-z0-9_]/g, '_');
        return RESERVED.has(id) || /^about\d/.test(id) ? id + 'Param' : id;
    };

    // ---- the params, ordered as the camera app orders them

    const isAction = p => p.type === 'button' || p.type === 'button-hold';
    const isMix = p => p.key === '_mix' || p.key === 'mix' || p.label === 'Mix';

    function withMix(params) {
        return params.some(p => p.key === '_mix' || p.label === 'Mix') ? params.slice() : params.concat([MIX_PARAM]);
    }

    function sortParams(params) {
        return params.map((p, i) => ({ p, i })).sort((a, b) => {
            const aAct = isAction(a.p), bAct = isAction(b.p);
            if (aAct !== bAct) { return aAct ? 1 : -1; }
            if (!aAct) {
                const d = (RANK.has(a.p.group) ? RANK.get(a.p.group) : 4.5) - (RANK.has(b.p.group) ? RANK.get(b.p.group) : 4.5);
                if (d !== 0) { return d; }
                if (isMix(a.p) !== isMix(b.p)) { return isMix(a.p) ? 1 : -1; }
            }
            return a.i - b.i;
        }).map(x => x.p);
    }

    // ---- the controllers: the params that another param's visibleWhen reads

    const conds = p => (p.visibleWhen === undefined ? [] : [].concat(p.visibleWhen));
    // The catalog may give the value of a toggle as a string ('true', 'false'): it is the same as the boolean
    const onOff = v => (v === 'false' || v === '0' ? false : !!v);
    const valueState = (v, ctrl) => (ctrl.type === 'toggle' ? (onOff(v) ? 'on' : 'off') : slug(v));

    // extra: [{ key, values }]: params that are controllers although no visibleWhen reads them (the machine has their states, so a story can set them)
    function controllersOf(params, extra) {
        const byKey = new Map(params.map(p => [p.key, p]));
        const seen = new Map();
        for (const e of extra || []) {
            const ctrl = byKey.get(e.key);
            if (!ctrl) { continue; }
            if (!seen.has(e.key)) { seen.set(e.key, new Set()); }
            for (const v of e.values || []) { seen.get(e.key).add(valueState(v, ctrl)); }
        }
        for (const p of params) {
            for (const c of conds(p)) {
                const ctrl = byKey.get(c.key);
                if (!ctrl) { continue; }
                if (!seen.has(c.key)) { seen.set(c.key, new Set()); }
                for (const v of [].concat(c.value)) { seen.get(c.key).add(valueState(v, ctrl)); }   // a list of values means any of them
            }
        }
        const out = [];
        for (const [key, used] of seen) {
            const ctrl = byKey.get(key);
            let states;
            if (ctrl.type === 'toggle') { states = ['off', 'on']; }
            else {
                states = Array.from(used);
                const all = new Set((ctrl.options || []).map(o => slug(o.value)));
                if (all.size > used.size || !all.size) { states.push('other'); }
            }
            if (states.length < 2) { states.push(states[0] === 'other' ? 'x' : 'other'); }
            out.push({ key, region: slug(key), states, param: ctrl });
        }
        return out;
    }

    // Is a param visible when each controller has the given state ({ key: state })?
    function visible(p, assign) {
        return conds(p).every(c => {
            if (!(c.key in assign)) { return true; }
            const s = assign[c.key];
            return [].concat(c.value).some(v => s === (typeof v === 'boolean' ? (v ? 'on' : 'off') : slug(v)) || ((s === 'on' || s === 'off') && (v === 'true' || v === 'false') && s === (onOff(v) ? 'on' : 'off')));
        });
    }

    function combos(ctrls) {
        let out = [{}];
        for (const c of ctrls) { out = out.flatMap(a => c.states.map(s => Object.assign({}, a, { [c.key]: s }))); }
        return out;
    }

    // ---- the grid: blocks of cells, filled down and then across, as the camera app's ParamGrid does

    // The kind of cell of a param: k (a knob), w (a wide one, half a knob high: select, color, file, text) or t (a third
    // of a knob high: a toggle or a button).
    // With `keys` (the geometry of a group of keys), a select of up to 8 options is a group (g): a block of keys, 2 wide.
    const KEYS_MAX = 8;
    const keyed = (p, keys) => !!keys && p.type === 'select' && (p.options || []).length >= 1 && p.options.length <= KEYS_MAX;
    const keyId = (id, value) => `${id}_k_${slug(value)}`;
    const groupHeight = (p, keys) => { const n = Math.ceil(p.options.length / keys.cols); return n * keys.h + (n - 1) * keys.gap; };
    function cellKind(p, keys) {
        if (keyed(p, keys)) { return 'g'; }
        if (p.type === 'range') { return 'k'; }
        if (p.type === 'toggle' || isAction(p)) { return 't'; }
        return 'w';
    }

    function pack(items, rows, d, keys) {
        const pos = {};
        let x = 0, cur = null;
        for (const it of items) {
            const kind = cellKind(it, keys);
            // Mix, the last control, is always in the bottom-right cell: the bottom of the last column if it is free, or of a new column
            if (kind === 'k' && isMix(it) && it === items[items.length - 1]) {
                // the cells under wide cells fill the left column first, so the bottom of the right one is free until the last cell
                if (cur && cur.under && cur.used < cur.cap) { pos[it.key] = [cur.x + (cur.cols - 1) * d.cw, (rows - 1) * d.rh, kind]; continue; }
                if (cur && (cur.kind === 'w' || cur.kind === 't') && Math.ceil(cur.used / (cur.kind === 'w' ? 2 : 3)) < rows) { pos[it.key] = [cur.x + (cur.kind === 'w' ? d.cw : 0), (rows - 1) * d.rh, kind]; continue; }
                if (cur && cur.kind === 'k' && !cur.under && cur.used < rows) { pos[it.key] = [cur.x, (rows - 1) * d.rh, kind]; continue; }
                pos[it.key] = [x, (rows - 1) * d.rh, kind];
                x += d.cw;
                continue;
            }
            if (kind === 'g') {
                // A group of keys is as high as its rows of keys; a column of groups is as high as the grid
                const h = groupHeight(it, keys);
                if (!cur || cur.kind !== 'g' || cur.y + h > rows * d.rh + 0.01) { cur = { kind: 'g', x, y: 0 }; x += 2 * d.cw; }
                pos[it.key] = [cur.x, cur.y, 'g'];
                cur.y += h + keys.gap + 2;
                continue;
            }
            // Knobs after a column of wide cells fill the rows that the wide cells leave free, two knobs to a row (the column is two cells wide)
            // (a column of toggles is one cell wide, three to a row)
            if (kind === 'k' && cur && (cur.kind === 'w' || cur.kind === 't') && Math.ceil(cur.used / (cur.kind === 'w' ? 2 : 3)) < rows) {
                const top = Math.ceil(cur.used / (cur.kind === 'w' ? 2 : 3)), cols = cur.kind === 'w' ? 2 : 1;
                cur = { kind: 'k', x: cur.x, used: 0, top, cap: cols * (rows - top), cols, under: true };
            }
            if (kind === 'k' && cur && cur.under && cur.used < cur.cap) {
                const free = rows - cur.top, i = cur.used++;
                pos[it.key] = [cur.x + Math.floor(i / free) * d.cw, (cur.top + i % free) * d.rh, kind];
                continue;
            }
            const cap = kind === 'k' ? rows : (kind === 'w' ? 2 * rows : 3 * rows);
            if (!cur || cur.kind !== kind || cur.under || cur.used >= cap) {
                cur = { kind, x, used: 0 };
                x += kind === 'w' ? 2 * d.cw : d.cw;
            }
            const i = cur.used++;
            const h = kind === 'k' ? d.rh : (kind === 'w' ? d.rh / 2 : d.rh / 3);
            pos[it.key] = [cur.x, i * h, kind];
        }
        return { pos, width: x };
    }

    // ---- what a control looks like

    const clip = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s));

    // `widgets` maps the name of a standard widget to the name of the widget that replaces it (options.widgets of `build`).
    function widgetOf(p, d, widgets) {
        const kind = cellKind(p);
        const W = n => (widgets && widgets[n] && widgets[n] !== 'keys' ? widgets[n] : n);
        if (kind === 'k') { return { component: W(d.knob), at: [Math.round((d.cw - d.kw) / 2), 0], slots: { label: clip(p.label, Math.floor(d.cw / 5.5)), value: '' } }; }
        if (p.type === 'select') { return { component: W('menu'), at: [0, 1], size: [2 * d.cw - 6, Math.min(27, d.rh / 2 - 2)], slots: { label: clip(p.label, 18), value: '' } }; }
        if (p.type === 'color') { return { component: W('swatch'), at: [0, 1], size: [2 * d.cw - 6, Math.min(27, d.rh / 2 - 2)], slots: { label: clip(p.label, 18) } }; }
        if (p.type === 'file' || p.type === 'text') { return { component: W('chip-lcd'), at: [0, 6], size: [2 * d.cw - 6, 16], slots: { label: clip(p.label, 18) } }; }
        return { component: W('chip-panel'), at: [0, 1], size: [d.cw - 6, Math.min(16, d.rh / 3 - 2)], slots: { label: clip(p.label, Math.floor((d.cw - 10) / 5.2)) } };
    }

    // ---- the card

    // options: { name, title, density, rows, display: { mode: 'side' | 'center' | 'none', w, h }, order: [keys first], controllers: [{ key, values }], extraParts, extraLook, extraSlots,
    //            stories, description, category,
    //            theme: the name of a theme (tokens/themes/) that the card is designed for,
    //            widgets: { knob, knob-sm, knob-lg, chip-panel, chip-lcd, swatch, menu, dot-button, icon-info, icon-reset, icon-dice, key }: the widget that replaces
    //                     each standard one. The value of `menu` may be 'keys': a select of up to 8 options is then a group of `key` widgets (one for each
    //                     option, 2 wide), bound to the states of the select, which becomes a controller (a region of the machine, events KEY.VALUE);
    //            aboutHead: the role of the heading of the info text (default signal.primary, which a light display may not carry: use text.display-label),
    //            keyLabels: { paramKey: { optionValue: 'label' } }: a shorter label for a key of a group (a key has about 8 characters),
    //            keys: { cols, w, h, gap }: the geometry of a key of a group (default: 2 wide, the size of the `key` widget, a gap of 4),
    //            chrome: { body, lcd, secParams, secParams2, grpOutput, infoBox }: look properties (fill, stroke, elevation, ...) that replace those of a box of the card,
    //            labels: { key: 'label' }: a shorter label for a control whose label does not fit its cell,
    //            inDisplay: [keys]: selects that sit inside the display well, at its bottom left (a select that a visibleWhen hides stays in the grid),
    //            inGrid: [keys]: output knobs that stay in the main grid (with no other output knob, the card has no output section and Mix ends the grid),
    //            valueLabels: { key: { value: 'short label' } }: a shorter text for a value of a menu that does not fit (the host shows it) }
    function build(effect, options) {
        const o = Object.assign({ density: 'cozy', display: { mode: 'none' } }, options || {});
        let d = DENSITIES[o.density] || DENSITIES.cozy;
        // options.labels: { key: 'short label' } for a label that does not fit its cell
        const relabel = p => (o.labels && o.labels[p.key] ? Object.assign({}, p, { label: o.labels[p.key] }) : p);
        // options.valueLabels: { key: { value: 'short label' } } for the value of a menu that does not fit it (the host shows it)
        const valueLabel = (p, x) => ((o.valueLabels || {})[p.key] || {})[x.value] || x.label || String(x.value);
        const measureMenu = t => (DSM.layout && DSM.layout.measureText ? DSM.layout.measureText(t, 11).w : String(t).length * 6.5);
        let params = sortParams(withMix((effect.params || []).filter(p => !(p.key.charAt(0) === '_' && isAction(p))))).map(relabel);
        // options.order: keys that come first, in this order (the others keep the order of the sections)
        if (o.order) {
            const first = o.order.map(k => params.find(p => p.key === k)).filter(Boolean);
            params = first.concat(params.filter(p => !first.includes(p)));
        }
        const byKey = new Map(params.map(p => [p.key, p]));
        const widgets = o.widgets || {};
        const Wg = n => (widgets[n] && widgets[n] !== 'keys' ? widgets[n] : n);
        // A group of keys: the geometry, and the selects that it replaces (each one is a controller, so that its keys follow the machine)
        let keys = null;
        if (widgets.menu === 'keys') {
            const comp = DSM.components && DSM.components[Wg('key')];
            const size = comp && comp.size ? { w: comp.size.w, h: comp.size.h } : { w: 50, h: 22 };
            keys = Object.assign({ cols: 2, gap: 4 }, size, o.keys || {});
        }
        const ctrls = controllersOf(params, (o.controllers || []).concat(params.filter(p => keyed(p, keys)).map(p => ({ key: p.key, values: p.options.map(x => x.value) }))));
        const list = combos(ctrls);
        // The output section holds the output knobs. When Mix is the only one, it is the last control of the grid, and the card has no output section.
        // options.inGrid: the keys of output knobs that stay in the main grid. When an output section remains, Mix is its last knob
        // (the bottom-right control of the card). A card whose knobs are all output knobs has no output section: they are its grid.
        const inGrid = new Set(o.inGrid || []);
        const outOthers = params.filter(p => p.group === 'output' && p.type === 'range' && !isMix(p) && !inGrid.has(p.key));
        const mixParam = params.find(p => isMix(p) && p.type === 'range');
        const rest = params.filter(p => !outOthers.includes(p) && !isMix(p) && !(o.inDisplay || []).includes(p.key));
        const outputs = outOthers.length && rest.length ? outOthers.concat(mixParam ? [mixParam] : []) : [];
        // options.inDisplay: the keys of selects that sit inside the display well, at its bottom left, and not in the grid
        const inDisplay = (o.display && o.display.mode && o.display.mode !== 'none' ? (o.inDisplay || []) : []).map(k => byKey.get(k)).filter(p => p && p.type === 'select' && !conds(p).length);
        // Mix is the last control of the grid, after the actions, so that it takes the bottom-right cell
        const main = params.filter(p => !outputs.includes(p) && !inDisplay.includes(p) && !isMix(p)).concat(params.filter(p => !outputs.includes(p) && isMix(p)));
        // The display is never a long strip over the controls: it is a well at the left (mode 'side'), or in the middle with a grid of
        // controls on each side of it (mode 'center'). The old 'top' is 'side'.
        const disp = Object.assign({}, o.display);
        if (disp.mode === 'top') { disp.mode = 'side'; }
        const centered = disp.mode === 'center';
        // The rows of the grid: three beside a display (it is as high as the grid), one or two without
        const most = Math.max(...list.map(a => main.filter(p => visible(p, a)).length), 1);
        // A node with very many controls has small knobs and four rows, unless its options say otherwise
        const dense = !(options && (options.density || options.rows)) && most > 20;
        if (dense) { d = DENSITIES.compact; }
        const rows = o.rows || (dense ? 4 : (disp.mode === 'side' || centered ? 3 : (most > 6 ? 2 : 1)));
        // The controls of a centred card are in two halves, split where the first half has half of the width
        const weight = p => (cellKind(p, keys) === 't' ? 0.34 : 1);
        const total = main.reduce((n, p) => n + weight(p), 0);
        let acc = 0;
        const sideOf = {};
        for (const p of main) { sideOf[p.key] = centered && acc >= total / 2 ? 1 : 0; acc += weight(p); }
        const groups = centered ? [main.filter(p => sideOf[p.key] === 0), main.filter(p => sideOf[p.key] === 1)] : [main];

        // The layout of each combination: the visible controls move to the first cells of their half
        const reflow = list.length <= 32;
        const layouts = list.map(a => groups.map(g => pack(reflow ? g.filter(p => visible(p, a)) : g, rows, d, keys)));
        // Mix stays at the bottom right of the grid in every combination: a combination that shows fewer controls (a narrower grid) moves Mix to
        // the right column of the widest one (that column is free in it)
        const mixKey = main.find(isMix) ? main.find(isMix).key : null;
        if (mixKey && reflow) {
            groups.forEach((g, side) => {
                if (!g.some(p => p.key === mixKey)) { return; }
                const widest = Math.max(...layouts.map(l => l[side].width));
                for (const l of layouts) { if (l[side].pos[mixKey] && l[side].width < widest) { l[side].pos[mixKey] = [widest - d.cw, (rows - 1) * d.rh, 'k']; } }
            });
        }
        // Where a control sits when it is placed: its first cell in any combination that shows it
        const home = {};
        for (const l of layouts) { l.forEach((half, side) => { for (const k of Object.keys(half.pos)) { if (!home[k]) { home[k] = half.pos[k]; } } }); }
        const ref = { pos: home };
        const halfW = groups.map((g, side) => Math.max(...layouts.map(l => l[side].width), d.cw));
        const outPack = pack(outputs, rows, d, keys);
        const outW = outputs.length ? outPack.width + 2 * GAP : 0;
        const gridH = rows * d.rh;

        // The card: from left to right, [display] [controls] [display] [controls] [output], all as high as the grid
        const parts = {};
        const look = [];
        const slots = { title: o.title || effect.label, time: '' };
        const motion = [];
        const dispW = disp.mode === 'none' || !disp.mode ? 0 : (disp.w || (centered ? 170 : 168));
        const bodyTop = HEADER + GAP;
        const gy = bodyTop;
        const sec = [];        // the x of each section of controls
        // The title bar: the title, then the icons and the cost badge at the right. The card is at least as wide as it (and at least 200),
        // so that a long title never runs under the icons.
        const nIcons = ((effect.params || []).some(p => !(p.key.charAt(0) === '_' && isAction(p)) && p.type === 'range') ? 1 : 0) + (effect.description ? 1 : 0);
        const iconsW = 48 + 4 + 20 * nIcons;
        const measure = DSM.layout && DSM.layout.measureText ? t => DSM.layout.measureText(t, 10).w : t => t.length * 6;
        const titleW = Math.ceil(measure(String(slots.title)));
        const minW = Math.max(200, PAD + 20 + titleW + 8 + iconsW + PAD);
        // cx is the left edge of the next box. Every box has PAD to the edge of the card and GAP to the next box, so the margins are
        // the same on the left and on the right. A card narrower than minW: the last section of controls grows, and its grid stays in its middle.
        const natural = PAD + (disp.mode === 'side' || centered ? dispW + GAP : 0) + halfW.reduce((n, w) => n + w + 3 * GAP, 0) + (outputs.length ? outW + GAP : 0) - GAP + PAD;
        const grow = Math.max(0, minW - natural), shift = halfW.map((w, i) => (i === halfW.length - 1 ? Math.round(grow / 2) : 0));
        halfW[halfW.length - 1] += grow;
        let cx = PAD, dispX = PAD;
        if (disp.mode === 'side') { dispX = cx; cx += dispW + GAP; }
        sec[0] = cx + GAP + shift[0]; cx += halfW[0] + 2 * GAP + GAP;
        if (centered) { dispX = cx; cx += dispW + GAP; sec[1] = cx + GAP + shift[1]; cx += halfW[1] + 2 * GAP + GAP; }
        const outX = cx;
        if (outputs.length) { cx += outW + GAP; }
        const W = Math.max(cx - GAP + PAD, minW);
        const gridTop = gy + GAP;
        const Hcard = gy + gridH + 2 * GAP + PAD;
        const H0 = disp.mode === 'none' || !disp.mode ? Hcard : Math.max(Hcard, bodyTop + (disp.h || 0) + PAD);
        // options.minHeight: the card is at least this high (in a rack, every member is as high as the tallest): the sections grow down to fill it
        const extra = Math.max(0, (o.minHeight || 0) - H0);
        const H = H0 + extra;
        const secH = H - gy - PAD;      // the height of a section and of the display: down to the padding

        parts.body = { kind: 'box', rect: [0, 0, W, H], radius: 'panel' };
        look.push({ part: 'body', set: { fill: 'surface.device', stroke: 'line.surface' } });
        // the title bar
        parts.power = { kind: 'child', component: Wg('dot-button'), at: [PAD, 5], size: [14, 14], slots: { label: '' }, bind: [{ when: ['power.on'], send: 'VALUE_ON', otherwise: 'VALUE_OFF' }] };
        parts.title = { kind: 'text', slot: 'title', rect: [PAD + 20, 5, Math.max(30, W - PAD - 20 - iconsW - PAD - 4), 14], align: 'left', type: 'label', size: 10, on: 'body' };
        parts.time = { kind: 'text', slot: 'time', rect: [W - PAD - 48, 5, 48, 14], align: 'right', type: 'caption', size: 9, on: 'body' };
        // the icons are bare shapes of one size (icon-info, icon-dice: a 14 x 14 box, one stroke), right of the title and left of the cost badge.
        // There is no reset icon: a double-click on a control sets its default.
        const icons = [['dice', 'icon-dice'], ['info', 'icon-info']];
        icons.forEach(([id, component], i) => {
            parts[id] = { kind: 'child', component: widgets[component] || component, at: [W - PAD - 48 - 4 - 20 * (i + 1), 3], size: [20, 18], bind: [{ when: ['power.bypassed'], send: 'DISABLE', otherwise: 'ENABLE' }] };
        });
        if (!(effect.params || []).some(p => !(p.key.charAt(0) === '_' && isAction(p)) && p.type === 'range')) { delete parts.dice; }
        if (!effect.description) { delete parts.info; }
        look.push({ part: 'title', set: { text: 'text.surface' } });
        look.push({ part: 'time', set: { text: 'text.surface-quiet' } });
        look.push({ part: 'title', set: { text: 'state.inactive' }, when: 'power.bypassed' });
        look.push({ part: 'time', set: { text: 'signal.primary' }, when: 'load.moderate' });
        look.push({ part: 'time', set: { text: 'state.alert' }, when: 'load.heavy' });
        // the display well
        if (dispW) {
            parts.lcd = { kind: 'box', rect: [dispX, bodyTop, dispW, secH], radius: 4 };
            parts.display = { kind: 'marks', rect: [dispX + 1, bodyTop + 1, dispW - 2, secH - 2] };
            look.push({ part: 'lcd', set: { fill: 'surface.display', stroke: 'line.display' } });
        }
        // the sections of the controls, and the output section as a group
        parts.secParams = { kind: 'box', rect: [sec[0] - GAP - shift[0], gy, halfW[0] + 2 * GAP, secH], radius: 4 };
        look.push({ part: 'secParams', set: { fill: 'surface.section' } });
        if (centered) {
            parts.secParams2 = { kind: 'box', rect: [sec[1] - GAP - shift[1], gy, halfW[1] + 2 * GAP, secH], radius: 4 };
            look.push({ part: 'secParams2', set: { fill: 'surface.section' } });
        }
        if (outputs.length) {
            parts.grpOutput = { kind: 'box', rect: [outX, gy, outW, secH], radius: 4 };
            look.push({ part: 'grpOutput', set: { fill: 'surface.group' } });
        }

        // the controls
        const POWER_BIND = { when: ['power.bypassed'], send: 'DISABLE', otherwise: 'ENABLE' };
        const members = {};      // the parts of a control: one, or a key for each option of a select that is a group of keys
        const place = (p, at, group) => {
            const id = idOf(p.key);
            if (keyed(p, keys)) {
                // A group of keys: each option is a key, bound to the state of the select (a region of the machine). The group is centred in its cell.
                const x0 = group.x + at[0] + Math.max(0, Math.floor((2 * d.cw - 6 - (keys.cols * keys.w + (keys.cols - 1) * keys.gap)) / 2));
                members[p.key] = p.options.map((opt, i) => {
                    const kid = keyId(id, opt.value);
                    parts[kid] = { kind: 'child', component: Wg('key'), at: [x0 + (i % keys.cols) * (keys.w + keys.gap), group.y + at[1] + Math.floor(i / keys.cols) * (keys.h + keys.gap)],
                        slots: { label: clip(((o.keyLabels || {})[p.key] || {})[opt.value] || opt.label, Math.floor((keys.w - 8) / 4.8)) }, bind: [{ when: [`${slug(p.key)}.${slug(opt.value)}`], send: 'VALUE_ON', otherwise: 'VALUE_OFF' }, POWER_BIND] };
                    return kid;
                });
                return members[p.key][0];
            }
            const w = widgetOf(p, d, widgets);
            const child = { kind: 'child', component: w.component, at: [group.x + at[0] + w.at[0], group.y + at[1] + w.at[1]], slots: w.slots, bind: [POWER_BIND] };
            if (w.size) { child.size = w.size; }
            if (p.type === 'range' && p.min < 0 && p.max > 0) { child.bind.unshift({ when: [], send: 'POLARITY.BIPOLAR' }); }
            parts[id] = child;
            members[p.key] = [id];
            return id;
        };
        const ids = {};
        for (const p of main) {
            const at = ref.pos[p.key] || [0, 0];
            ids[p.key] = place(p, at, { x: sec[sideOf[p.key]], y: gridTop });
        }
        for (const p of outputs) { ids[p.key] = place(p, outPack.pos[p.key], { x: outX + GAP, y: gridTop }); }
        // a select in the display, at its bottom left; a second one above the first
        inDisplay.forEach((p, i) => {
            const w = widgetOf(p, d, widgets), mh = w.size ? w.size[1] : 27;
            ids[p.key] = place(p, [0, 0], { x: dispX + 6 - w.at[0], y: bodyTop + secH - 6 - mh - i * (mh + 4) - w.at[1] });
            // A menu in the display is as wide as its longest value needs (up to the width of the well), so that no value is cut
            const part = parts[ids[p.key]];
            if (part && part.size) {
                const longest = Math.max(...(p.options || []).map(x => measureMenu(valueLabel(p, x))));
                part.size = [Math.max(part.size[0], Math.min(dispW - 12, longest + 18)), part.size[1]];
            }
        });
        const hideable = outputs.filter(p => conds(p).length);
        // hide and move the controls that come and go with the controllers (an output control keeps its cell and only hides)
        if (ctrls.length && hideable.length) {
            list.forEach(a => {
                const when = ctrls.map(c => `${c.region}.${a[c.key]}`);
                for (const p of hideable) { for (const part of members[p.key]) { look.push({ part, set: { hidden: !visible(p, a) }, when }); } }
            });
        }
        if (ctrls.length) {
            if (reflow) {
                list.forEach((a, li) => {
                    const when = ctrls.map(c => `${c.region}.${a[c.key]}`);
                    for (const p of main) {
                        const at = layouts[li][sideOf[p.key]].pos[p.key];
                        const hide = !visible(p, a) || !at;
                        const set = hide ? { hidden: true } : { hidden: false, dx: at[0] - ref.pos[p.key][0], dy: at[1] - ref.pos[p.key][1] };
                        // A control that is never hidden and never moves needs no rule
                        for (const part of members[p.key]) { look.push({ part, set, when }); }
                    }
                });
            } else {
                for (const p of main) {
                    if (!conds(p).length) { continue; }
                    for (const part of members[p.key]) { look.push({ part, set: { hidden: true } }); }
                    // shown when its controllers have the states that it needs: one rule for each state that satisfies it
                    // (with several conditions and several values, the rules are the combinations)
                    let needs = [[]];
                    for (const c of conds(p)) { needs = needs.flatMap(n => [].concat(c.value).map(v => n.concat([`${slug(c.key)}.${valueState(v, byKey.get(c.key))}`]))); }
                    for (const when of needs) { for (const part of members[p.key]) { look.push({ part, set: { hidden: false }, when }); } }
                }
            }
            motion.push(...[].concat(...ctrls.map(c => c.states.map(s => ({ event: `${upper(c.key)}.${upper(s)}`, part: 'root', token: 'spring-morph' })))));
        }

        // the machine
        const states = {
            power: { initial: 'on', states: { on: { on: { BYPASS: 'bypassed' } }, bypassed: { tags: ['inactive'], on: { ENABLE: 'on' } } } },
            load: { initial: effect.perfCost === 'heavy' ? 'heavy' : (effect.perfCost === 'moderate' ? 'moderate' : 'cheap'), states: {
                cheap: { on: { 'LOAD.MODERATE': 'moderate', 'LOAD.HEAVY': 'heavy' } },
                moderate: { on: { 'LOAD.CHEAP': 'cheap', 'LOAD.HEAVY': 'heavy' } },
                heavy: { on: { 'LOAD.CHEAP': 'cheap', 'LOAD.MODERATE': 'moderate' } } } }
        };
        // A node with no description has no info button and no info text, so it has no info region either.
        if (effect.description) {
            states.info = { initial: 'closed', states: { closed: { on: { 'INFO.OPEN': 'open', 'INFO.TOGGLE': 'open' } }, open: { on: { 'INFO.CLOSE': 'closed', 'INFO.TOGGLE': 'closed' } } } };
        }
        // No ignore entries: every event that a state ignores here (BYPASS while bypassed, a repeat
        // of the host's report of a control or of the load) leads only to a state that is active
        // already, so the check derives its reason (DSM.explore.derivedReason).
        for (const c of ctrls) {
            states[c.region] = { initial: initialState(c, effect), states: {} };
            for (const s of c.states) {
                const on = {};
                for (const t of c.states) { if (t !== s) { on[`${upper(c.key)}.${upper(t)}`] = t; } }
                states[c.region].states[s] = { on };
            }
        }
        const machine = { id: o.name || effect.id, type: 'parallel', states };

        // the description (the info button): the text and the tips of the params, cut to lines
        if (effect.description) {
            parts.infoBox = { kind: 'box', rect: [PAD, bodyTop, W - 2 * PAD, H - bodyTop - PAD], radius: 4 };
            look.push({ part: 'infoBox', set: { fill: 'surface.display', stroke: 'line.control', hidden: true } });
            const lines = aboutLines(effect, params, Math.floor((W - 2 * PAD - 16) / 4.3), Math.floor((H - bodyTop - PAD - 12) / 10));
            lines.forEach((ln, i) => {
                const id = `about${i + 1}`;
                parts[id] = { kind: 'text', slot: id, rect: [PAD + 8, bodyTop + 6 + i * 10, W - 2 * PAD - 16, 10], align: 'left', type: 'caption', size: 8, on: 'infoBox' };
                slots[id] = ln.text;
                look.push({ part: id, set: { text: ln.head ? (o.aboutHead || 'signal.primary') : 'text.display', hidden: true } });
            });
            const infoIds = ['infoBox'].concat(lines.map((_, i) => `about${i + 1}`));
            for (const id of infoIds) { look.push({ part: id, set: { hidden: false }, when: 'info.open' }); }
            for (const id of infoIds) { motion.push({ part: id, token: 'panel-reveal' }); }
        }

        // the header: the load badge, and the state of the controls when the node is off
        motion.push({ event: 'BYPASS', part: 'title', token: 'hover' }, { event: 'ENABLE', part: 'title', token: 'hover' });
        for (const ev of ['LOAD.CHEAP', 'LOAD.MODERATE', 'LOAD.HEAVY']) { motion.push({ event: ev, part: 'time', token: 'hover' }); }

        // the chrome of a theme: look properties that replace those of a box of the card (they come after the base look of the box)
        for (const id of Object.keys(o.chrome || {})) { if (parts[id]) { look.push({ part: id, set: o.chrome[id] }); } }

        // extra parts (a node's own: a swatch row, a note)
        Object.assign(parts, o.extraParts || {});
        Object.assign(slots, o.extraSlots || {});
        look.push(...(o.extraLook || []));
        motion.push(...(o.extraMotion || []));

        const stories = (o.stories || defaultStories(effect, ctrls, byKey));
        return {
            schema: 'dsm-component-v1', name: o.name || effect.id, category: 'camera-node',
            description: `${effect.label}, a node of the camera app, built with the camera-node kit (kits/camera-node/nodekit.js).${o.theme ? ` Drawn for the theme ${o.theme}.` : ''} ${effect.description || ''}`.trim(),
            ...(o.theme ? { theme: o.theme } : {}),
            machine, size: { w: W, h: H }, slots, parts, look, motion, stories,
            invariants: [], ignore: [], still: [],
            ...(o.valueLabels ? { valueLabels: o.valueLabels } : {}),
            _kit: { density: o.density, rows, gridW: halfW.reduce((n, w) => n + w, 0), outputs: outputs.map(p => p.key), controllers: ctrls.map(c => ({ key: c.key, states: c.states })), ids, reflow }
        };
    }

    function initialState(c, effect) {
        const dv = (effect.defaultParams || {})[c.key];
        const s = dv === undefined ? c.states[0] : valueState(dv, c.param);
        return c.states.includes(s) ? s : (c.states.includes('other') ? 'other' : c.states[0]);
    }

    function wrap(text, n) {
        const out = [];
        let cur = '';
        for (const w of String(text).split(/\s+/)) {
            if ((cur + ' ' + w).trim().length > n) { out.push(cur); cur = w; } else { cur = (cur + ' ' + w).trim(); }
        }
        if (cur) { out.push(cur); }
        return out;
    }

    function aboutLines(effect, params, width, rows) {
        const out = [];
        for (const t of wrap(effect.description, width).slice(0, 4)) { out.push({ text: t }); }
        out.push({ text: 'PARAMETERS', head: true });
        for (const p of params) {
            if (out.length >= rows) { break; }
            if (!p.tip || p.key.charAt(0) === '_') { continue; }
            out.push({ text: clip(`${p.label}: ${p.tip}`, width) });
        }
        return out.slice(0, rows);
    }

    function defaultStories(effect, ctrls, byKey) {
        const first = { name: 'Default', why: `${effect.label} as it starts.`, state: effect.description ? ['power.on', 'info.closed'] : ['power.on'] };
        const out = [first];
        for (const c of ctrls.slice(0, 3)) {
            for (const s of c.states) {
                if (out.length >= 9) { break; }
                if (c.states.length > 8 && s === 'other') { continue; }
                const opt = (c.param.options || []).find(x => slug(x.value) === s);
                out.push({ name: `${c.param.label}: ${opt ? opt.label : s}`, why: c.param.tip || `${c.param.label} is ${s}.`, state: [`${c.region}.${s}`, 'power.on'] });
            }
        }
        if (effect.description) out.push({ name: 'About', why: 'The info button shows what the node does and what each control is for.', state: ['info.open', 'power.on'] });
        out.push({ name: 'Off', why: 'The node is bypassed: every control takes the inactive colour.', state: ['power.bypassed'] });
        return out.slice(0, 12);
    }

    DSM.nodekit = { SECTIONS, SECTION_LABELS, DENSITIES, HEADER, PAD, GAP, slug, upper, idOf, keyId, keyed, sortParams, withMix, controllersOf, visible, combos, pack, cellKind, widgetOf, build, wrap };
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('../../core/machine.js') : {}));

if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
