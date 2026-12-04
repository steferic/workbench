// Tests that the machine generates for its adapters. `DSM.explore` lists every
// reachable state and every transition; these tests walk all of them through
// the web adapter (scene -> SVG) and compare what the adapter paints with what
// the design says. A new component gets these tests with no new test code.
const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');

const roles = DSM.tokens.roles.roles;
// The theme that a component is designed for; the fallback palette if it names none.
const themeOf = component => (component.theme ? DSM.tokens.themes[component.theme].roles : Object.fromEntries(Object.entries(roles).map(([r, v]) => [r, v.fallback])));

// The style of the SVG element for a part: { tag, style: {prop: value}, text }.
function element(svg, part) {
    const m = new RegExp(`<(rect|text|path|circle|g|image) data-part="${part}"[^>]*?style="([^"]*)"[^>]*?(?:/>|>([^<]*)(?:</text>)?)`).exec(svg);
    assert.ok(m, `the SVG has an element for part ${part}`);
    const style = {};
    for (const decl of m[2].split(';')) { const i = decl.indexOf(':'); style[decl.slice(0, i)] = decl.slice(i + 1); }
    return { tag: m[1], style, text: m[3] };
}

// `DSM_ONLY=a,b` (set by tools/test.js) limits this loop to those components.
const only = process.env.DSM_ONLY ? process.env.DSM_ONLY.split(',') : null;
// A component whose walks passed before with the same inputs (the component, its children, the tokens, the engine and
// this file: tools/cache.js) is not walked again.
const cache = require('../tools/cache.js'), SELF = require('fs').readFileSync(__filename, 'utf8');
// `DSM_SHARD=k/n` (set by tools/test.js) takes every n-th component from the k-th, so n processes share the loop.
const [shard, shards] = (process.env.DSM_SHARD || '0/1').split('/').map(Number);
for (const [name, component] of Object.entries(DSM.components).filter(([n], i) => (!only || only.includes(n)) && i % shards === shard)) {
    // A component that holds a component that is not a file (a node card built from a catalog) cannot be walked here.
    const absent = []; { const seen = new Set(), visit = x => { for (const p of Object.values((x && x.parts) || {})) { const n = p && p.kind === 'child' && p.component; if (!n || seen.has(n)) continue; seen.add(n); if (!DSM.components[n]) absent.push(n); else visit(DSM.components[n]); } }; visit(component); }
    if (absent.length) { test(`${name}: the walks of the model`, t => t.skip('it holds ' + absent.join(', ') + ': built from a catalog, not a file')); continue; }
    const KEY = cache.key(DSM, component, 'model', SELF);
    if (cache.passed(KEY)) { test(`${name}: the walks of the model (passed before with the same inputs)`, () => {}); continue; }
    const machine = DSM.createMachine(component.machine);
    const result = DSM.explore(machine);
    const cfgOf = new Map(result.reachable.map(c => [c.key, c]));
    const done = new Set(), ok = id => { done.add(id); if (done.size === 5) cache.pass(KEY); };
    const theme = themeOf(component);
    const hex = role => theme[role];
    const composed = actor => DSM.instance(component, { actor }).scene();
    const paint = actor => DSM.web.svg(composed(actor), { color: hex });

    test(`${name}: the look of a state does not depend on how the machine got there`, () => {
        const problems = [];
        // A big device has thousands of transitions: walk an even sample of them.
        const every = Math.max(1, Math.ceil(result.edges.length / 900));
        for (const edge of result.edges.filter((_, i) => i % every === 0)) {
            const walked = DSM.explore.actorAt(machine, cfgOf.get(edge.from));
            walked.send(edge.event);
            const direct = DSM.explore.actorAt(machine, cfgOf.get(edge.to));
            if (paint(walked) !== paint(direct)) { problems.push(`${edge.from} --${edge.event}--> ${edge.to}`); }
        }
        assert.deepEqual(problems, [], 'the same combination painted two ways');
        ok(0);
    });

    test(`${name}: the SVG of every reachable state shows what the scene says`, () => {
        // A big device has thousands of states: paint an even sample of them (all of them, up to 600).
        const stride = Math.max(1, Math.ceil(result.reachable.length / 600));
        for (const cfg of result.reachable.filter((_, i) => i % stride === 0)) {
            const actor = DSM.explore.actorAt(machine, cfg);
            const scene = composed(actor);
            const svg = paint(actor);
            assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'), cfg.key);
            assert.equal((svg.match(/<(rect|text|path|circle|g|image) data-part=/g) || []).length, scene.items.length, `one element per part: ${cfg.key}`);
            for (const item of scene.items) {
                const el = element(svg, item.part);
                const where = `${cfg.key} / ${item.part}`;
                const opacity = item.hidden ? 0 : (item.kind === 'box' ? item.alpha : (item.kind === 'path' && item.reveal <= 0.001 ? 0 : (item.kind === 'arc' && Math.abs(item.sweep) < 0.002 ? 0 : 1)));
                assert.equal(Number(el.style.opacity), opacity, `opacity: ${where}`);
                if (item.kind === 'text') {
                    assert.equal(el.style.fill, item.color ? hex(item.color) : 'currentColor', `text colour: ${where}`);
                    assert.equal(el.text, item.text.replace(/&/g, '&amp;'), `text: ${where}`);
                } else if (item.kind === 'image') {
                    assert.ok(svg.includes(`href="${item.src}"`), `embedded image: ${where}`);
                } else if (item.kind === 'cells' || item.kind === 'marks') {
                    // the colours of the cells and the marks are tested in cells.test.js and marks.test.js
                } else if (item.kind === 'path' || item.kind === 'arc' || item.kind === 'plot') {
                    assert.equal(el.style.stroke, item.stroke ? hex(item.stroke) : 'none', `stroke: ${where}`);
                } else {
                    assert.equal(el.style.fill, item.kind === 'box' && item.fill ? hex(item.fill) : 'none', `fill: ${where}`);
                    assert.equal(el.style.stroke, item.stroke ? hex(item.stroke) : 'none', `stroke: ${where}`);
                }
            }
        }
        ok(1);
    });

    test(`${name}: an event that the machine ignores leaves the painted state as it was`, () => {
        // A big device ignores tens of thousands of (state, event) pairs: walk an even sample of them.
        const every = Math.max(1, Math.ceil(result.ignored.length / 900));
        for (const { from, event } of result.ignored.filter((_, i) => i % every === 0)) {
            const actor = DSM.explore.actorAt(machine, cfgOf.get(from));
            const before = paint(actor);
            actor.send(event);
            assert.equal(paint(actor), before, `${event} in ${from}`);
        }
        ok(2);
    });

    test(`${name}: every key binding works in a state where its when holds`, () => {
        for (const k of component.keys || []) {
            const cfg = result.reachable.find(c => (k.when === undefined || [].concat(k.when).every(p => c.active.includes(p))) && DSM.explore.actorAt(machine, c).can(k.event));
            assert.ok(cfg, `${k.key} -> ${k.event}`);
        }
        ok(3);
    });

    test(`${name}: motion in Static mode is instant, and in every mode a rule names a real token`, () => {
        for (const rule of component.motion) {
            const token = DSM.tokens.motion.tokens[rule.token];
            assert.ok(token, rule.token);
            const still = DSM.motion.resolve(token, 'static');
            assert.ok(still.kind === 'spring' ? still.time === 0 : (still.duration || 0) === 0 || still.period, `Static: ${rule.token}`);
        }
        ok(4);
    });
}

test('the scene of the toggle changes with its value, and the SVG follows', () => {
    const c = DSM.components.toggle;
    const a = DSM.createMachine(c.machine).start();
    const off = DSM.web.svg(DSM.component.scene(c, a));
    a.send('VALUE_ON');
    const on = DSM.web.svg(DSM.component.scene(c, a));
    assert.equal(element(off, 'body').style.fill, roles['surface.device'].fallback);
    assert.equal(element(on, 'body').style.fill, roles['state.on'].fallback);
});

test('a consumer can override the sample text of a slot', () => {
    const c = DSM.components.action;
    const a = DSM.createMachine(c.machine).start();
    const svg = DSM.web.svg(DSM.component.scene(c, a, { slots: { label: 'Panic' } }));
    assert.equal(element(svg, 'text').text, 'Panic');
});
