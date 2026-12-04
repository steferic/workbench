'use strict';
// Small replies for agents. A device definition is 90 KB or more and its state space is 1.5 MB: an agent reads the outline
// first, then one part, and asks for the full definition only when it must.
const DSM = require('../../index.js');
const System = require('./system.js');

// The states of each region, as 'region: a, b, c'. A nested state shows as 'a.b'.
function axes(machine) {
    const out = {};
    const leaves = (node, prefix) => {
        const s = node.states || {};
        if (!Object.keys(s).length) return [prefix];
        if (node.type === 'parallel') return Object.entries(s).flatMap(([k, v]) => leaves(v, prefix + '.' + k));
        return Object.entries(s).flatMap(([k, v]) => leaves(v, prefix ? prefix + '.' + k : k));
    };
    const walk = (node, path) => {
        for (const [k, v] of Object.entries(node.states || {})) {
            const p = path ? path + '.' + k : k;
            if (v.type === 'parallel') walk(v, p); else out[p] = Object.entries(v.states || {}).flatMap(([s, n]) => leaves(n, s));
        }
    };
    if (machine.type === 'parallel') walk(machine, ''); else out[machine.id || 'root'] = Object.entries(machine.states || {}).flatMap(([s, n]) => leaves(n, s));
    return out;
}

const events = machine => {
    const set = new Set();
    const walk = n => { for (const e of Object.keys(n.on || {})) set.add(e); for (const c of Object.values(n.states || {})) walk(c); };
    walk(machine);
    return [...set].sort();
};

// One line for a part: its id, its kind, where it sits, and the child component it holds
const partLine = (id, p) => [id, p.kind === 'child' ? (p.component || 'child') : (p.kind || p.type || ''), p.in ? 'in=' + p.in : '', p.on ? 'on=' + p.on : '', p.slot ? 'slot=' + p.slot : '', p.slots && p.slots.label ? JSON.stringify(p.slots.label) : ''].filter(Boolean).join(' ');

const names = when => [].concat(when || []);
const mentions = (rule, part) => rule.part === part || (Array.isArray(rule.parts) && rule.parts.includes(part));

// The names that a typing error can give: one contains the other, or 2 edits or fewer
function distance(a, b) {
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const cur = [i];
        for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = cur;
    }
    return prev[b.length];
}
const closeNames = (q, all) => { q = q.toLowerCase(); return all.filter(n => { const l = n.toLowerCase(); return l.includes(q) || q.includes(l) || distance(q, l) <= 2; }).slice(0, 8); };

function source(store, name, systemId) {
    const c = store.sources(systemId)[name];
    if (!c) {
        const near = closeNames(String(name), Object.keys(store.sources(systemId)));
        throw new Error(`Unknown component "${name}".` + (near.length ? ' Close names: ' + near.join(', ') : ''));
    }
    return c;
}

// The outline of a component: what an agent needs to choose the part that it changes
function component(store, name, systemId) {
    const c = source(store, name, systemId);
    let reachable = null;
    try { reachable = store.model(name, systemId).exploration.reachable.length; } catch { /* a machine too large for the canvas */ }
    const parts = c.parts || {};
    return {
        name: c.name, category: c.category || null, description: c.description || null, file: store.componentFile ? store.componentFile(name) : 'components/' + name + '.json',
        size: c.size || null, layout: c.layout ? Object.fromEntries(Object.entries(c.layout).filter(([, v]) => typeof v !== 'object')) : null,
        axes: axes(c.machine), events: events(c.machine),
        parts: Object.entries(parts).map(([id, p]) => partLine(id, p)),
        stories: (c.stories || []).map(s => s.name),
        counts: { parts: Object.keys(parts).length, look: (c.look || []).length, motion: (c.motion || []).length, still: (c.still || []).length, ignore: (c.ignore || []).length, invariants: (c.invariants || []).length, reachable },
        next: 'Read one part with get_component {component, part}. Pass full: true only if you need the whole definition and its state space.'
    };
}

// The routes to a story, as the export of a board takes them
function storyInstance(model, inst, story) {
    const cfg = story && DSM.explore.resolveStory(model.exploration, story);
    if (!cfg) return false;
    const key = inst.actor.atomics().map(n => n.path.join('.')).sort().join('|');
    const route = DSM.explore.route(model.exploration, key, cfg.key);
    if (route) for (const e of route) inst.send(e);
    return !!route;
}

const KEEP = ['kind', 'hidden', 'rect', 'radius', 'fill', 'stroke', 'strokeWidth', 'alpha', 'text', 'color', 'size', 'type', 'value', 'dx', 'dy'];
const round = v => Array.isArray(v) ? v.map(round) : typeof v === 'number' ? Math.round(v * 100) / 100 : v;
const resolved = item => item && Object.fromEntries(KEEP.filter(k => item[k] !== undefined && item[k] !== null && !((k === 'dx' || k === 'dy') && item[k] === 0)).map(k => [k, round(item[k])]));
// The part in a scene: one item, or for a child component each of its items by name ('hit', 'label')
const inScene = (scene, id) => {
    const items = scene.items || [], own = items.find(i => i.part === id);
    if (own) return resolved(own);
    const sub = items.filter(i => i.part && i.part.startsWith(id + '/'));
    return sub.length ? Object.fromEntries(sub.map(i => [i.part.slice(id.length + 1), resolved(i)])) : null;
};

// The look rules of a part, with the rules that set the same values joined: a generated device repeats one rule for each
// combination of states. A group gives 'when' as a list of alternatives, each one 'a.b+c.d'.
function groupLooks(rules) {
    const groups = new Map();
    for (const r of rules) {
        const key = JSON.stringify(r.set);
        if (!groups.has(key)) groups.set(key, { set: r.set, when: [] });
        groups.get(key).when.push(r.when ? names(r.when).join('+') : '(base)');
    }
    return [...groups.values()].map(g => g.when.length === 1 ? { when: g.when[0], set: g.set } : { whenAny: g.when.length > 12 ? g.when.slice(0, 12).concat(`… ${g.when.length - 12} more`) : g.when, set: g.set });
}

// One part: its definition, the rules that name it, and the part as each story draws it
function part(store, name, partId, systemId) {
    const c = source(store, name, systemId), p = (c.parts || {})[partId];
    if (!p) {
        const ids = Object.keys(c.parts || {}), q = String(partId).toLowerCase();
        throw new Error(`No part "${partId}" in ${name}. Parts: ` + (ids.filter(i => i.toLowerCase().includes(q)).slice(0, 12).join(', ') || ids.slice(0, 30).join(', ')));
    }
    const s = store.state.systems[systemId], sources = store.sources(systemId);
    const out = {
        component: name, part: partId, definition: p,
        look: groupLooks((c.look || []).filter(r => mentions(r, partId))),
        motion: (c.motion || []).filter(r => mentions(r, partId) || !r.part || r.part === 'root'),
        still: (c.still || []).filter(r => mentions(r, partId)),
        layout: c.layout && JSON.stringify(c.layout).includes('"' + partId + '"') ? 'This part is named in the layout of the component: read it with full: true.' : undefined,
        stories: {}
    };
    let model = null;
    try { model = store.model(name, systemId); } catch (e) { out.storiesNote = e.message; }
    System.withSystem(DSM, DSM.tokens, s, sources, () => {
        const find = scene => inScene(scene, partId);
        const base = DSM.instance(sources[name]);
        out.stories['(initial)'] = find(base.scene());
        if (!model) return;
        for (const story of c.stories || []) {
            const inst = DSM.instance(sources[name]);
            if (!storyInstance(model, inst, story)) { out.stories[story.name] = 'no route'; continue; }
            out.stories[story.name] = find(inst.scene());
        }
    });
    // A story that draws the part as the initial state does says so in one word
    const first = JSON.stringify(out.stories['(initial)']);
    for (const [k, v] of Object.entries(out.stories)) if (k !== '(initial)' && JSON.stringify(v) === first) out.stories[k] = 'as (initial)';
    for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
    return out;
}

// A board as one line: 'id | name | component | story'
const boardLine = b => [b.id, b.name, b.kind === 'component' ? b.component : b.kind, b.story || ''].join(' | ').replace(/ \| $/, '');

function tree(d, a = {}) {
    const q = a.filter ? String(a.filter).toLowerCase() : null;
    const all = q ? d.boards.filter(b => [b.id, b.name, b.component, b.deviceId].some(v => v && String(v).toLowerCase().includes(q))) : d.boards;
    const offset = Math.max(0, a.offset | 0), limit = a.limit > 0 ? a.limit | 0 : 80;
    const shown = all.slice(offset, offset + limit);
    const out = { total: d.boards.length, matched: all.length, shown: shown.length, format: 'id | name | component | story', boards: shown.map(boardLine).join('\n') };
    if (offset + limit < all.length) out.more = `${all.length - offset - limit} more: pass offset ${offset + limit}, or a filter.`;
    return out;
}

function basic(store) {
    const d = store.state.document, kinds = {};
    for (const b of d.boards) kinds[b.kind] = (kinds[b.kind] || 0) + 1;
    return {
        fileId: 'project', name: d.name, revision: d.revision, activeSystem: d.activeSystem, boards: kinds, selection: d.selection || [],
        designSystems: Object.values(store.state.systems).map(s => ({ id: s.id, name: s.name, file: store.systemFile(s.id) })),
        ...(d.missing ? { missing: d.missing.map(b => `${b.id} | ${b.name} | ${b.kind === 'visual' ? 'visual pattern ' + b.patternId : 'component ' + b.component} is missing. delete_nodes {nodeIds} removes the board.`) } : {}),
        next: 'List boards with get_tree_summary {filter}. Read one board with get_node_info. Pass the revision as expectedRevision on edits.'
    };
}

module.exports = { axes, events, component, part, tree, basic, boardLine, storyInstance, groupLooks, closeNames };
