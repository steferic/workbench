'use strict';
// Bridge from DSM Design (HTML/CSS artboards) to verified DSM components (dsm-component-v1).
//
// Select 1 artboard/frame (base) or several state variant artboards (e.g. "Button / Rest",
// "Button / Hover", "Button / Disabled", "Button / Sending"). promote() extracts the layout,
// parts, slots and semantic role tokens, diffs the variant frames into `look` rules, builds a
// complete statechart with real invariants/ignores/motion/stories, and runs DSM.explore.check().
const fs = require('node:fs');
const path = require('node:path');
const DSM = require('../../index.js');
const M = require('./model.js');

const STATE_ALIASES = {
    rest: { kind: 'base' }, default: { kind: 'base' }, base: { kind: 'base' }, normal: { kind: 'base' }, idle: { kind: 'base' },
    hover: { axis: 'interaction', state: 'hover' }, hovered: { axis: 'interaction', state: 'hover' },
    pressed: { axis: 'interaction', state: 'pressed' }, active: { axis: 'interaction', state: 'pressed' }, down: { axis: 'interaction', state: 'pressed' },
    focus: { axis: 'focus', state: 'focused' }, focused: { axis: 'focus', state: 'focused' },
    disabled: { axis: 'availability', state: 'disabled' }, inactive: { axis: 'availability', state: 'disabled' },
    on: { axis: 'value', state: 'on' }, checked: { axis: 'value', state: 'on' }, selected: { axis: 'value', state: 'on' }, open: { axis: 'value', state: 'on' }
};

function slug(s, fallback = 'part') {
    const out = String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return out || fallback;
}
function partKey(s, used, fallback = 'part') {
    const base = slug(s, fallback).replace(/-/g, '_');
    let k = base, i = 2;
    while (used.has(k) || k === 'root') { k = `${base}_${i++}`; }
    used.add(k);
    return k;
}

// Parse a CSS color string to [r, g, b] (0..255), or null.
function parseRgb(val) {
    if (!val || typeof val !== 'string') return null;
    const s = val.trim().toLowerCase();
    if (s === 'transparent' || s === 'none') return null;
    if (s === 'white') return [255, 255, 255];
    if (s === 'black') return [0, 0, 0];
    let m = s.match(/^#([0-9a-f]{3,8})$/);
    if (m) {
        let h = m[1];
        if (h.length <= 4) h = [...h].map(c => c + c).join('');
        const n = parseInt(h.slice(0, 6), 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    m = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/);
    if (m) return [+m[1], +m[2], +m[3]];
    return null;
}

// Map a CSS color value (var(--color-*) or literal hex/rgb) to a DSM semantic role.
function mapColorToRole(raw, file, kind, palette, notes) {
    if (!raw || typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed === 'transparent' || trimmed === 'none') return null;
    const roleNames = Object.keys(palette);
    // 1. Direct token match: var(--color-surface-raised) or var(--dsm-color-surface-raised)
    const varMatch = trimmed.match(/var\(\s*--(dsm-)?color-([a-z0-9-]+)\s*(?:,|\))/i);
    if (varMatch) {
        const key = varMatch[2].toLowerCase();
        const exact = roleNames.find(r => r.replace(/[^a-z0-9]+/gi, '-').toLowerCase() === key);
        if (exact) return exact;
    }
    // 2. Resolve file CSS variables and find nearest role color in palette
    const resolved = M.resolveVars(file, trimmed);
    const rgb = parseRgb(resolved);
    if (!rgb) return null;
    const prefix = kind === 'text' ? 'text.' : kind === 'stroke' ? 'line.' : 'surface.';
    let best = null, bestDist = Infinity;
    for (const r of roleNames) {
        const prgb = parseRgb(palette[r]);
        if (!prgb) continue;
        const d = Math.hypot(rgb[0] - prgb[0], rgb[1] - prgb[1], rgb[2] - prgb[2]);
        // Slight preference (-8) for roles matching the semantic family (surface/text/line)
        const score = d - (r.startsWith(prefix) ? 8 : 0);
        if (score < bestDist) { bestDist = score; best = r; }
    }
    if (best && notes) {
        notes.push({ from: trimmed, resolved, to: best, kind, distance: Math.round(bestDist + (best.startsWith(prefix) ? 8 : 0)) });
    }
    return best;
}

function nearestToken(pxVal, table, fallback) {
    const n = parseFloat(pxVal);
    if (!Number.isFinite(n)) return fallback;
    let best = fallback, bestDiff = Infinity;
    for (const [k, v] of Object.entries(table || {})) {
        const d = Math.abs(n - v);
        if (d < bestDiff) { bestDiff = d; best = k; }
    }
    return best;
}

function nearestTypeToken(pxVal, typeScale) {
    const n = parseFloat(pxVal);
    if (!Number.isFinite(n)) return 'label';
    let best = 'label', bestDiff = Infinity;
    for (const [k, spec] of Object.entries(typeScale || {})) {
        const d = Math.abs(n - spec.size);
        if (d < bestDiff) { bestDiff = d; best = k; }
    }
    return best;
}

function nearestRadius(val, radiusScale) {
    if (val === undefined || val === null) return undefined;
    const n = parseFloat(val);
    if (!Number.isFinite(n) || n <= 0) return 0;
    for (const [k, v] of Object.entries(radiusScale || {})) {
        if (Math.abs(n - v) <= 1) return k;
    }
    return Math.round(n);
}

function mapFlexAlign(val) {
    if (!val) return 'start';
    if (val === 'center') return 'center';
    if (val === 'flex-end' || val === 'end') return 'end';
    if (val === 'stretch') return 'stretch';
    return 'start';
}

function mapFlexJustify(val) {
    if (!val) return 'start';
    if (val === 'center') return 'center';
    if (val === 'flex-end' || val === 'end') return 'end';
    if (val === 'space-between') return 'between';
    return 'start';
}

function extractContainerLayout(node, isRoot, scale) {
    const s = node.styles || {};
    const display = s.display || (isRoot ? 'flex' : '');
    if (!display.includes('flex')) return { mode: 'free' };
    const dir = (s.flexDirection || (isRoot ? 'column' : 'row')).startsWith('row') ? 'row' : 'column';
    const out = {
        mode: dir,
        gap: nearestToken(s.gap ?? 0, scale.space, 'none'),
        padding: nearestToken(s.padding ?? s.paddingLeft ?? s.paddingTop ?? 0, scale.space, 'none'),
        align: mapFlexAlign(s.alignItems),
        justify: mapFlexJustify(s.justifyContent)
    };
    if (s.flexWrap === 'wrap') out.wrap = true;
    return out;
}

function extractNodeLook(node, file, palette, scale, notes) {
    const s = node.styles || {};
    const set = {};
    if (node.hidden || s.display === 'none') { set.hidden = true; }
    if (node.type === 'Text') {
        const c = mapColorToRole(s.color, file, 'text', palette, notes);
        if (c) set.text = c;
    } else {
        const bg = mapColorToRole(s.backgroundColor || s.background, file, 'fill', palette, notes);
        if (bg) set.fill = bg;
        const borderMatch = s.border ? String(s.border).match(/^(\S+)\s+\S+\s+(.+)$/) : null;
        const bc = s.borderColor || (borderMatch && borderMatch[2]);
        const bw = parseFloat(s.borderWidth || (borderMatch && borderMatch[1]));
        const stroke = mapColorToRole(bc, file, 'stroke', palette, notes);
        if (stroke) {
            set.stroke = stroke;
            if (Number.isFinite(bw) && bw > 0 && bw !== 1) set.width = Math.round(bw);
        }
        const rad = nearestRadius(s.borderRadius, scale.radius);
        if (rad !== undefined && rad > 0) set.radius = rad;
    }
    if (s.opacity !== undefined) {
        const op = parseFloat(s.opacity);
        if (Number.isFinite(op) && op < 1) set.alpha = Math.round(op * 100) / 100;
    }
    return set;
}

// Parse state intent from an artboard name like "Button / Hover", "Card - Disabled", or "Hover".
function inferStateFromName(name) {
    const raw = String(name || '').trim();
    const parts = raw.split(/\s*(?:\/|—|–|\||:|-)\s*/).filter(Boolean);
    const tail = (parts.length > 1 ? parts[parts.length - 1] : raw).toLowerCase().trim();
    const baseName = parts.length > 1 ? parts.slice(0, -1).join(' ') : raw;
    if (STATE_ALIASES[tail]) {
        return { ...STATE_ALIASES[tail], label: parts[parts.length - 1] || raw, baseName };
    }
    const clean = slug(tail, 'active').replace(/-/g, '_');
    return { axis: 'mode', state: clean, label: parts[parts.length - 1] || raw, baseName };
}

function paletteOf(themeName) {
    const roles = (DSM.tokens && DSM.tokens.roles && DSM.tokens.roles.roles) || {};
    const out = {};
    for (const [k, v] of Object.entries(roles)) out[k] = v.fallback;
    if (themeName && DSM.tokens && DSM.tokens.themes && DSM.tokens.themes[themeName]) {
        Object.assign(out, DSM.tokens.themes[themeName].roles);
    }
    return out;
}

// Build a part tree and base looks from the base artboard/frame.
function extractParts(file, rootNode, palette, scale, notes) {
    const s = rootNode.styles || {};
    const w = Math.max(24, Math.round(parseFloat(s.width) || 140));
    const h = Math.max(24, Math.round(parseFloat(s.height) || 36));
    const rootLayout = extractContainerLayout(rootNode, true, scale);
    const isFreeRoot = rootLayout.mode === 'free';
    const usedNames = new Set(['body', 'ring']);
    const usedSlots = new Set();
    const parts = {};
    const slots = {};
    const baseLook = {};
    const nodeToPart = new Map();
    const pathToPart = new Map();

    const bodyRad = nearestRadius(s.borderRadius, scale.radius);
    parts.body = { kind: 'box', boundary: true };
    if (isFreeRoot) parts.body.rect = [0, 0, w, h];
    if (bodyRad !== undefined) parts.body.radius = bodyRad;

    const bodySet = extractNodeLook({ ...rootNode, type: 'Frame' }, file, palette, scale, notes);
    if (!bodySet.fill) bodySet.fill = 'surface.raised';
    if (!bodySet.stroke) bodySet.stroke = 'line.control';
    baseLook.body = bodySet;
    nodeToPart.set(rootNode.id, 'body');
    pathToPart.set('', 'body');

    // A DSM Design node with only inline text children collapses into a Text node carrying both box and text styles.
    if (rootNode.type === 'Text') {
        const pid = partKey('label', usedNames, 'label');
        const slotId = partKey('label', usedSlots, 'label');
        slots[slotId] = rootNode.text || 'Label';
        const p = { kind: 'text', slot: slotId, on: 'body', align: s.textAlign || 'center', type: nearestTypeToken(s.fontSize, scale.type) };
        if (isFreeRoot) p.rect = [0, 0, w, h];
        else p.layout = { width: 'hug', height: 'hug' };
        parts[pid] = p;
        const l = extractNodeLook(rootNode, file, palette, scale, notes);
        if (!l.text) l.text = 'text.surface';
        baseLook[pid] = l;
        pathToPart.set('/self:Text', pid);
        return { size: { w, h }, layout: isFreeRoot ? undefined : rootLayout, parts, slots, baseLook, nodeToPart, pathToPart };
    }

    function walk(nodeId, parentPart, parentBox, parentFree, pathPrefix) {
        const parent = file.nodes[nodeId];
        (parent.children || []).forEach((cid, idx) => {
            const n = file.nodes[cid];
            if (!n) return;
            const childPath = `${pathPrefix}/${idx}:${n.type}`;
            if (n.type === 'Text') {
                const pid = partKey(n.name === n.text.trim().slice(0, 50) ? 'label' : n.name, usedNames, 'label');
                const slotId = partKey(pid, usedSlots, 'label');
                slots[slotId] = n.text || 'Label';
                const p = { kind: 'text', slot: slotId, on: parentBox, align: (n.styles && n.styles.textAlign) || 'left', type: nearestTypeToken(n.styles && n.styles.fontSize, scale.type) };
                if (parentPart) p.in = parentPart;
                if (parentFree) {
                    const x = Math.round(parseFloat(n.styles.left) || 8), y = Math.round(parseFloat(n.styles.top) || 8);
                    const nw = Math.round(parseFloat(n.styles.width) || Math.max(40, w - 16));
                    const nh = Math.round(parseFloat(n.styles.height) || 18);
                    p.rect = [x, y, nw, nh];
                } else {
                    p.layout = { width: 'hug', height: 'hug' };
                }
                parts[pid] = p;
                const l = extractNodeLook(n, file, palette, scale, notes);
                if (!l.text) l.text = 'text.surface';
                baseLook[pid] = l;
                nodeToPart.set(n.id, pid);
                pathToPart.set(childPath, pid);
                return;
            }
            if (n.type === 'Frame') {
                const pid = partKey(n.name, usedNames, 'box');
                const flow = extractContainerLayout(n, false, scale);
                const hasKids = (n.children || []).length > 0;
                const p = { kind: 'box' };
                if (parentPart) p.in = parentPart;
                const rad = nearestRadius(n.styles && n.styles.borderRadius, scale.radius);
                if (rad !== undefined) p.radius = rad;
                if (hasKids && flow.mode !== 'free') p.flow = flow;
                const nw = parseFloat(n.styles && n.styles.width), nh = parseFloat(n.styles && n.styles.height);
                if (parentFree) {
                    p.rect = [
                        Math.round(parseFloat(n.styles.left) || 0),
                        Math.round(parseFloat(n.styles.top) || 0),
                        Math.round(Number.isFinite(nw) ? nw : 24),
                        Math.round(Number.isFinite(nh) ? nh : 24)
                    ];
                } else {
                    const lw = n.styles && (n.styles.flexGrow === '1' || n.styles.width === '100%') ? 'fill'
                        : Number.isFinite(nw) ? Math.round(nw) : (hasKids ? 'hug' : 16);
                    const lh = n.styles && n.styles.height === '100%' ? 'fill'
                        : Number.isFinite(nh) ? Math.round(nh) : (hasKids ? 'hug' : 16);
                    p.layout = { width: lw, height: lh };
                }
                parts[pid] = p;
                const l = extractNodeLook(n, file, palette, scale, notes);
                if (!l.fill && !l.stroke) l.fill = 'surface.section';
                baseLook[pid] = l;
                nodeToPart.set(n.id, pid);
                pathToPart.set(childPath, pid);
                if (hasKids) walk(n.id, pid, pid, flow.mode === 'free', childPath);
            }
        });
    }
    walk(rootNode.id, undefined, 'body', isFreeRoot, '');
    return { size: { w, h }, layout: isFreeRoot ? undefined : rootLayout, parts, slots, baseLook, nodeToPart, pathToPart };
}

// Match nodes in a variant artboard to parts from the base artboard and extract look diffs.
function diffVariantArtboard(file, variantRoot, extracted, palette, scale, notes, stateSlug) {
    const diffs = [];
    const matched = new Set();
    const byName = new Map();
    for (const [nid, pid] of extracted.nodeToPart.entries()) {
        const n = file.nodes[nid];
        if (n && pid !== 'body') byName.set(`${n.type}:${n.name}`, pid);
    }

    function compareNode(vNode, partId) {
        if (!partId || matched.has(partId)) return;
        matched.add(partId);
        const vSet = extractNodeLook(vNode, file, palette, scale, notes);
        const base = extracted.baseLook[partId] || {};
        const delta = {};
        for (const [k, v] of Object.entries(vSet)) {
            if (JSON.stringify(base[k]) !== JSON.stringify(v)) delta[k] = v;
        }
        // Visibility restored when base was hidden and variant is visible
        if (base.hidden && !vSet.hidden) delta.hidden = false;
        // Text content change -> add a state slot
        if (vNode.type === 'Text' && extracted.parts[partId] && extracted.parts[partId].kind === 'text') {
            const baseSlot = extracted.parts[partId].slot;
            if (vNode.text !== extracted.slots[baseSlot]) {
                const newSlot = `${baseSlot}_${stateSlug}`;
                extracted.slots[newSlot] = vNode.text;
                delta.slot = newSlot;
            }
        }
        if (Object.keys(delta).length) diffs.push({ part: partId, set: delta });
    }

    compareNode(variantRoot.type === 'Text' ? { ...variantRoot, type: 'Frame' } : variantRoot, 'body');
    if (variantRoot.type === 'Text' && extracted.pathToPart.has('/self:Text')) {
        compareNode(variantRoot, extracted.pathToPart.get('/self:Text'));
    }
    function walkVariant(nodeId, pathPrefix) {
        const parent = file.nodes[nodeId];
        (parent.children || []).forEach((cid, idx) => {
            const n = file.nodes[cid];
            if (!n) return;
            const childPath = `${pathPrefix}/${idx}:${n.type}`;
            const pid = byName.get(`${n.type}:${n.name}`) || extracted.pathToPart.get(childPath);
            if (pid) compareNode(n, pid);
            if (n.type === 'Frame') walkVariant(n.id, childPath);
        });
    }
    walkVariant(variantRoot.id, '');
    return diffs;
}

function promote(file, nodeIds, options = {}) {
    if (!Array.isArray(nodeIds) || !nodeIds.length) throw new Error('Select at least one artboard or frame to promote.');
    const nodes = nodeIds.map(id => M.node(file, id));
    for (const n of nodes) {
        if (n.type !== 'Frame' && n.type !== 'Text') throw new Error(`Node ${n.id} (${n.name}) is a ${n.type}. Select Frame, Artboard or styled Text nodes to promote.`);
    }

    const themeName = options.theme;
    const palette = paletteOf(themeName);
    const scale = (DSM.tokens && DSM.tokens.scale) || { space: { none: 0, tight: 2, related: 4, group: 6, inset: 8, section: 12 }, radius: { control: 3, panel: 6 }, type: { caption: { size: 10 }, label: { size: 11 }, value: { size: 12 }, title: { size: 13 } } };
    const notes = [];

    // Identify base frame and variant frames
    const classified = nodes.map(n => ({ node: n, info: inferStateFromName(n.name) }));
    let baseEntry = classified.find(c => c.info.kind === 'base') || classified[0];
    const variantEntries = classified.filter(c => c !== baseEntry);
    const name = slug(options.name || baseEntry.info.baseName || baseEntry.node.name, 'promoted-component');

    const extracted = extractParts(file, baseEntry.node, palette, scale, notes);
    extracted.parts.ring = { kind: 'ring', around: 'body', outset: 2 };

    // Collect custom mode states & value toggle if variant artboards introduced them
    const customModes = [];
    let hasValueAxis = false;
    const stateDiffs = new Map();
    const stateStories = [{ name: 'Rest', why: `Base state promoted from "${baseEntry.node.name}".`, state: ['availability.enabled', 'interaction.rest', 'focus.blurred'] }];

    for (const ve of variantEntries) {
        const info = ve.info;
        let statePath;
        if (info.kind === 'base') continue;
        if (info.axis === 'mode') {
            if (!customModes.includes(info.state)) customModes.push(info.state);
            statePath = `mode.${info.state}`;
        } else if (info.axis === 'value') {
            hasValueAxis = true;
            statePath = 'value.on';
        } else {
            statePath = `${info.axis}.${info.state}`;
        }
        const diffs = diffVariantArtboard(file, ve.node, extracted, palette, scale, notes, slug(info.state, 'state').replace(/-/g, '_'));
        stateDiffs.set(statePath, diffs);
        const storyState = statePath.startsWith('availability.')
            ? ['availability.disabled', 'interaction.rest', 'focus.blurred']
            : ['availability.enabled', statePath];
        stateStories.push({ name: info.label || info.state, why: `Promoted from "${ve.node.name}".`, state: storyState });
    }

    // Build parallel statechart
    const states = {
        availability: {
            initial: 'enabled',
            states: {
                enabled: { on: { DISABLE: 'disabled' } },
                disabled: { tags: ['inactive'], on: { ENABLE: 'enabled' } }
            }
        },
        interaction: {
            initial: 'rest',
            states: {
                rest: { on: { POINTER_ENTER: { target: 'hover', guard: { type: 'in', params: { state: 'availability.enabled' } } } } },
                hover: {
                    on: {
                        POINTER_LEAVE: 'rest',
                        POINTER_DOWN: 'pressed',
                        DISABLE: 'rest'
                    }
                },
                pressed: {
                    on: {
                        POINTER_UP: 'hover',
                        POINTER_LEAVE: 'rest',
                        CANCEL: 'rest',
                        DISABLE: 'rest'
                    }
                }
            }
        },
        focus: {
            initial: 'blurred',
            states: {
                blurred: { on: { FOCUS: { target: 'focused', guard: { type: 'in', params: { state: 'availability.enabled' } } } } },
                focused: { on: { BLUR: 'blurred', DISABLE: 'blurred' }, tags: ['focused'] }
            }
        }
    };

    const invariants = [
        { never: ['availability.disabled', 'interaction.hover'], why: 'A disabled control cannot be hovered.' },
        { never: ['availability.disabled', 'interaction.pressed'], why: 'A disabled control cannot be pressed.' },
        { never: ['availability.disabled', 'focus.focused'], why: 'A disabled control cannot hold keyboard focus.' }
    ];
    const ignore = [
        { event: 'POINTER_ENTER', when: 'interaction.pressed', why: 'The pointer is already inside the control while pressed.' },
        { event: 'POINTER_DOWN', when: 'interaction.rest', why: 'The adapter sends POINTER_ENTER before POINTER_DOWN.' },
        { event: 'POINTER_UP', when: ['interaction.rest'], why: 'A pointer release without a prior press does nothing.' },
        { event: 'POINTER_UP', when: ['interaction.hover'], why: 'A pointer release without a prior press does nothing.' },
        { event: 'CANCEL', when: ['interaction.rest'], why: 'Only an active press can be cancelled.' },
        { event: 'CANCEL', when: ['interaction.hover'], why: 'Only an active press can be cancelled.' }
    ];
    const intents = [];
    const keys = [];

    if (hasValueAxis) {
        states.value = {
            initial: 'off',
            states: {
                off: {
                    on: {
                        POINTER_UP: { target: 'on', guard: { type: 'in', params: { state: ['availability.enabled', 'interaction.pressed'] } } },
                        KEY_TOGGLE: { target: 'on', guard: { type: 'in', params: { state: ['availability.enabled', 'focus.focused'] } } }
                    }
                },
                on: {
                    on: {
                        POINTER_UP: { target: 'off', guard: { type: 'in', params: { state: ['availability.enabled', 'interaction.pressed'] } } },
                        KEY_TOGGLE: { target: 'off', guard: { type: 'in', params: { state: ['availability.enabled', 'focus.focused'] } } }
                    }
                }
            }
        };
        intents.push({ name: 'toggle', pointer: ['POINTER_UP'], keyboard: ['KEY_TOGGLE'] });
        keys.push({ key: ' ', event: 'KEY_TOGGLE' }, { key: 'Enter', event: 'KEY_TOGGLE' });
    } else {
        // Standard activation via keyboard + pointer press/release
        states.interaction.states.rest.on.KEY_ACTIVATE = { target: 'rest', guard: { type: 'in', params: { state: ['availability.enabled', 'focus.focused'] } } };
        states.interaction.states.hover.on.KEY_ACTIVATE = { target: 'hover', guard: { type: 'in', params: { state: ['availability.enabled', 'focus.focused'] } } };
        states.interaction.states.pressed.on.KEY_ACTIVATE = { target: 'pressed', guard: { type: 'in', params: { state: ['availability.enabled', 'focus.focused'] } } };
        intents.push({ name: 'activate', pointer: ['POINTER_UP'], keyboard: ['KEY_ACTIVATE'] });
        keys.push({ key: 'Enter', event: 'KEY_ACTIVATE' }, { key: ' ', event: 'KEY_ACTIVATE' });
    }

    if (customModes.length) {
        const modeStates = { idle: { on: {} } };
        for (const cm of customModes) {
            const ev = `SET_${cm.toUpperCase()}`;
            modeStates.idle.on[ev] = { target: cm, guard: { type: 'in', params: { state: 'availability.enabled' } } };
            modeStates[cm] = { on: { RESET: 'idle', DISABLE: 'idle' } };
            invariants.push({ never: ['availability.disabled', `mode.${cm}`], why: `A disabled control returns to idle from ${cm}.` });
            ignore.push({ event: ev, when: `mode.${cm}`, why: `The component is already in ${cm}.` });
            for (const other of customModes) {
                if (other !== cm) ignore.push({ event: ev, when: `mode.${other}`, why: `Return to idle before switching from ${other} to ${cm}.` });
            }
        }
        states.mode = { initial: 'idle', states: modeStates };
    }

    // Build look rules: base look first, then variant diffs (or clean defaults for standard states)
    const look = [];
    for (const [partId, set] of Object.entries(extracted.baseLook)) {
        if (Object.keys(set).length) look.push({ part: partId, set });
    }

    const addStateLook = (statePath, fallbackRules) => {
        const diffs = stateDiffs.get(statePath);
        if (diffs && diffs.length) {
            for (const d of diffs) look.push({ when: statePath, part: d.part, set: d.set });
        } else {
            for (const r of fallbackRules) look.push(r);
        }
    };

    addStateLook('interaction.hover', [{ when: 'interaction.hover', part: 'body', set: { fill: 'surface.group' } }]);
    addStateLook('interaction.pressed', [{ when: 'interaction.pressed', part: 'body', set: { fill: 'surface.section' } }]);
    if (hasValueAxis) {
        addStateLook('value.on', [{ when: 'value.on', part: 'body', set: { stroke: 'state.on' } }]);
    }
    for (const cm of customModes) {
        const diffs = stateDiffs.get(`mode.${cm}`);
        if (diffs && diffs.length) {
            for (const d of diffs) look.push({ when: `mode.${cm}`, part: d.part, set: d.set });
        } else {
            look.push({ when: `mode.${cm}`, part: 'body', set: { stroke: 'state.alert' } });
        }
    }
    // Focus ring
    const focusDiffs = stateDiffs.get('focus.focused');
    if (focusDiffs && focusDiffs.length) {
        for (const d of focusDiffs) look.push({ when: 'focus.focused', part: d.part, set: d.set });
    }
    look.push({ when: 'focus.focused', part: 'ring', set: { stroke: 'line.focus', width: 'focus' } });

    // Disabled last so it wins over hover/mode
    const disabledFallback = [{ when: 'availability.disabled', part: 'body', set: { fill: 'surface.device', stroke: 'state.inactive' } }];
    for (const [pid, p] of Object.entries(extracted.parts)) {
        if (p.kind === 'text') disabledFallback.push({ when: 'availability.disabled', part: pid, set: { text: 'state.inactive' } });
    }
    addStateLook('availability.disabled', disabledFallback);

    // Motion rules covering all transitions cleanly
    const motion = [
        { to: 'interaction.hover', token: 'hover' },
        { from: 'interaction.hover', to: 'interaction.rest', token: 'hover' },
        { to: 'interaction.pressed', token: 'press' },
        { from: 'interaction.pressed', token: 'press' },
        { to: 'focus.focused', part: 'ring', token: 'settle' },
        { from: 'focus.focused', part: 'ring', token: 'settle' },
        { to: 'availability.disabled', token: 'fade-inactive' },
        { from: 'availability.disabled', token: 'fade-inactive' }
    ];
    if (hasValueAxis) {
        motion.push({ to: 'value.on', token: 'settle' }, { from: 'value.on', token: 'settle' });
    }
    for (const cm of customModes) {
        motion.push({ to: `mode.${cm}`, token: 'settle' }, { from: `mode.${cm}`, token: 'settle' });
    }

    // Ensure stories cover standard states if not already added
    const ensureStory = (sName, sWhy, sState) => {
        if (!stateStories.some(s => s.name.toLowerCase() === sName.toLowerCase())) {
            stateStories.push({ name: sName, why: sWhy, state: sState });
        }
    };
    ensureStory('Hover', 'Pointer over the control.', ['availability.enabled', 'interaction.hover']);
    ensureStory('Focused', 'Keyboard focus ring visible.', ['availability.enabled', 'focus.focused']);
    ensureStory('Disabled', 'Control unavailable.', ['availability.disabled']);

    const firstSlot = Object.keys(extracted.slots)[0];
    const component = {
        schema: 'dsm-component-v1',
        name,
        category: 'component',
        description: `Promoted from DSM Design (${nodes.map(n => n.name).join(', ')}).`,
        size: extracted.size,
        ...(extracted.layout ? { layout: extracted.layout } : {}),
        ...(themeName ? { theme: themeName } : {}),
        slots: extracted.slots,
        parts: extracted.parts,
        machine: { id: name, type: 'parallel', states },
        look,
        motion,
        invariants,
        ignore,
        intents,
        keys,
        ...(firstSlot ? { a11y: hasValueAxis ? { role: 'switch', label: firstSlot, states: { checked: 'value.on' } } : { role: 'button', label: firstSlot } } : {}),
        stories: stateStories
    };

    // Prune any derivable ignore entries so the promoted component is crisp
    const vocab = { roles: DSM.tokens.roles.roles, motion: DSM.tokens.motion.tokens };
    const validation = DSM.component.validate(component, vocab);
    let check = validation.length ? { errors: validation.map(m => ({ code: 'invalid', message: m })), warnings: [] } : DSM.explore.check(component);
    if (!validation.length && check.derivable && check.derivable.length) {
        const same = (a, b) => JSON.stringify(a.event) === JSON.stringify(b.event) && JSON.stringify(a.when) === JSON.stringify(b.when);
        component.ignore = component.ignore.filter(ig => !check.derivable.some(d => same(ig, d)));
        check = DSM.explore.check(component);
    }

    let savedPath = null;
    if (options.save && options.projectRoot) {
        const dir = path.join(options.projectRoot, 'components');
        fs.mkdirSync(dir, { recursive: true });
        savedPath = path.join(dir, `${name}.json`);
        fs.writeFileSync(savedPath, JSON.stringify(component, null, 2) + '\n');
    }

    return {
        name,
        component,
        validation,
        check: {
            ok: validation.length === 0 && check.errors.length === 0,
            errors: check.errors,
            warnings: check.warnings,
            reachable: check.audit ? check.audit.reachable.length : 0,
            combinations: check.audit ? check.audit.product.length : 0
        },
        mappingNotes: notes,
        promotedFrom: nodes.map(n => ({ id: n.id, name: n.name })),
        savedPath
    };
}

module.exports = { promote, extractParts, mapColorToRole, nearestToken, inferStateFromName };
