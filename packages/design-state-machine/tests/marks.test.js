// The `marks` part: a drawing area that the host fills with lines, dots and texts.
const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');

const comp = { schema: 'dsm-component-v1', name: 'm', machine: { id: 'm', initial: 'a', states: { a: {} } }, size: { w: 100, h: 60 },
    parts: { art: { kind: 'marks', rect: [10, 20, 80, 30] } }, look: [] };
const marks = [
    { t: 'line', points: [[0, 0], [10, 5]], role: 'signal.secondary', alpha: 0.5, width: 1.5 },
    { t: 'dot', x: 4, y: 6, r: 3, fill: 'signal.primary', stroke: null, alpha: 1 },
    { t: 'dot', x: 8, y: 6, r: 3, fill: null, stroke: 'state.alert', width: 1.2 },
    { t: 'text', text: 'a < b', x: 2, y: 9, size: 7.5, role: 'text.display', align: 'right' }
];
const scene = () => DSM.component.scene(comp, DSM.createMachine(comp.machine).start(), { data: { art: { marks } } });

test('a marks part takes the host\'s marks, and validate() accepts it', () => {
    assert.deepEqual(DSM.component.validate(comp, { roles: DSM.tokens.roles.roles }), []);
    assert.equal(scene().items[0].marks.length, 4);
    assert.equal(DSM.component.scene(comp, DSM.createMachine(comp.machine).start()).items[0].marks.length, 0, 'no data: nothing drawn');
});

test('the SVG draws every mark inside one group, in the coordinates of the part, and escapes text', () => {
    const svg = DSM.web.svg(scene());
    assert.match(svg, /<g data-part="art"/);
    assert.match(svg, /<polyline points="10,20 20,25"/, 'the part is at (10, 20)');
    assert.match(svg, /<circle cx="14" cy="26" r="3" fill="#E8B86D"/);
    assert.match(svg, /fill="none" stroke="#EE8F83"/, 'a dot with only a stroke');
    assert.match(svg, /text-anchor="end"[^>]*>a &lt; b<\/text>/);
});

test('the animator gives the marks their colours, and Max draws them', () => {
    const drawn = {};
    const anim = DSM.web.animator({ rgba: DSM.web.rgbaFrom(Object.fromEntries(Object.entries(DSM.tokens.roles.roles).map(([r, v]) => [r, v.fallback]))), draw: (part, it) => { drawn[part] = it; } });
    anim.snap(scene(), 0);
    anim.step(16);
    assert.match(drawn.art.colors['signal.primary'], /^rgba\(232,184,109,1\)$/);
    assert.ok(drawn.art.colors['state.alert'] && drawn.art.colors['text.display'] && drawn.art.colors['signal.secondary']);
    const calls = [];
    const g = new Proxy({}, { get: (t, name) => (...args) => { calls.push(name); return name === 'text_measure' ? [20, 8] : undefined; } });
    // the Max runtime is in the bundle, so build it as a Max device does
    const { build } = require('../adapters/max/tools/bundle.js');
    const ctx = require('node:vm').createContext({});
    new (require('node:vm').Script)(build()).runInContext(ctx);
    ctx.DSM.max.drawScene(g, JSON.parse(JSON.stringify(scene())), { palette: ctx.DSM.max.palette() });
    for (const n of ['move_to', 'line_to', 'ellipse', 'fill', 'stroke', 'show_text']) { assert.ok(calls.includes(n), n); }
});
