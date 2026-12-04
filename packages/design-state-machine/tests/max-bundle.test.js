// The Max bundle must run as one classic script with no module system, the
// way Max's v8 loads a file, and give the same answers as the Node package.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { build } = require('../adapters/max/tools/bundle.js');

function load(extra) {
    const src = build();
    const ctx = vm.createContext(Object.assign({}, extra || {}));
    new vm.Script(src, { filename: 'dsm.max.js' }).runInContext(ctx);
    return ctx;
}

test('the bundle has no import, export or require call', () => {
    const src = build();
    assert.doesNotMatch(src, /^\s*(import|export)\s/m);
    assert.doesNotMatch(src, /\brequire\s*\(/);
});

test('the bundle defines DSM as a global var and a device machine works', () => {
    const ctx = load();
    assert.equal(typeof ctx.DSM, 'object');
    const spec = ctx.DSM.audioDevice.compose({ id: 'b', regions: ['host', 'transport'], slots: 2 });
    const a = ctx.DSM.createMachine(spec).start();
    a.send('ARM');
    a.send('SLOT2.MAP');
    assert.equal(a.matches('transport.armed'), true);
    assert.equal(a.matches('slots.slot2.learning'), true);
});

test('max.color() reads the Live theme, and falls back without one', () => {
    const asked = [];
    const withMax = load({ max: { getcolor: r => { asked.push(r); return [0.1, 0.2, 0.3, 1]; } } });
    assert.deepEqual(Array.from(withMax.DSM.max.color('signal.primary')), [0.1, 0.2, 0.3, 1]);
    assert.deepEqual(asked, ['live_lcd_control_fg']);
    const without = load();
    const c = Array.from(without.DSM.max.color('signal.primary')).map(v => Math.round(v * 255));
    assert.deepEqual(c, [0xE8, 0xB8, 0x6D, 255]);
    assert.equal(without.DSM.max.expression('state.alert'), 'themecolor.live_alert');
});

test('every design role has a Live binding', () => {
    const ctx = load();
    const roles = Object.keys(ctx.DSM.tokens.roles.roles);
    const bound = Object.keys(ctx.DSM.max.roles.roles);
    assert.deepEqual(roles.filter(r => bound.indexOf(r) < 0), []);
    assert.deepEqual(bound.filter(r => roles.indexOf(r) < 0), []);
});

test('drawScene paints the scene of a component with mgraphics, in theme colours', () => {
    const ctx = load();
    const c = ctx.DSM.components.toggle;
    const a = ctx.DSM.createMachine(c.machine).start();
    a.send('VALUE_ON');
    const calls = [];
    const g = new Proxy({}, { get: (t, name) => (...args) => { calls.push([name, ...args]); return name === 'text_measure' ? [40, 10] : undefined; } });
    const pal = ctx.DSM.max.palette();
    ctx.DSM.max.drawScene(g, ctx.DSM.component.scene(c, a), { x: 10, y: 20, palette: pal });
    const names = calls.map(x => x[0]);
    assert.ok(names.includes('rectangle_rounded') && names.includes('fill') && names.includes('show_text'));
    const first = calls.find(x => x[0] === 'rectangle_rounded');
    assert.deepEqual(first.slice(1, 3), [10, 20], 'the origin moves');
    const fill = calls.find(x => x[0] === 'set_source_rgba');
    assert.deepEqual(fill.slice(1, 4).map(v => Math.round(v * 255)), Array.from(pal['state.on']).slice(0, 3).map(v => Math.round(v * 255)), 'an on toggle fills with state.on');
    assert.equal(calls.filter(x => x[0] === 'show_text')[0][1], 'Freeze');
});

test('drawScene draws a path and an arc, and does not throw for a form that sends and succeeds', () => {
    const ctx = load();
    const c = ctx.DSM.components['email-signup'];
    const m = ctx.DSM.createMachine(c.machine);
    const g = new Proxy({}, { get: (t, name) => (...args) => (name === 'text_measure' ? [40, 10] : undefined) });
    const pal = ctx.DSM.max.palette();
    let arcs = 0;
    const counted = new Proxy({}, { get: (t, name) => (...args) => { if (name === 'arc') { arcs++; } return g[name](...args); } });
    const a = m.start();
    for (const e of ['INPUT_VALID', 'SUBMIT']) { a.send(e); }
    ctx.DSM.max.drawScene(counted, ctx.DSM.component.scene(c, a), { palette: pal });
    assert.equal(arcs, 1, 'the waiting arc is drawn while the form sends');
    a.send('SUBMIT_OK');
    ctx.DSM.max.drawScene(counted, ctx.DSM.component.scene(c, a), { palette: pal });
});

test('the bundle has the LFO maths and can compose a device of widgets, with the same answers as Node', () => {
    const ctx = load();
    const node = require('../index.js');
    const s = { rate: 2, waveform: 'triangle', shape: 0.3, steps: 5 };
    assert.equal(ctx.DSM.lfo.outputAt(ctx.DSM.lfo.settings(s), 1234, null).value, node.lfo.outputAt(node.lfo.settings(s), 1234, null).value);
    const inst = ctx.DSM.instance(ctx.DSM.components.lfo);
    inst.send('HOLD.TOGGLE');
    assert.equal(inst.child('scope').matches('trace.held'), true);
    assert.equal(inst.scene().items.length, node.instance(node.components.lfo).scene().items.length);
});

test('surface.frame, which Live has no Max role for, is the device background of the theme made lighter', () => {
    const ctx = load({ max: { getcolor: r => (r === 'live_surface_bg' ? [0.2, 0.2, 0.2, 1] : [0, 0, 0, 1]) } });
    const c = ctx.DSM.max.color('surface.frame'), section = ctx.DSM.max.color('surface.section');
    assert.ok(Math.abs(c[0] - (0.2 + 16 / 255)) < 1e-9 && c[3] === 1, String(c));
    assert.ok(c[0] > section[0], 'lighter than a section, as SurfaceHighlight is in every Live theme');
    assert.equal(ctx.DSM.max.expression('surface.frame'), 'themecolor.live_surface_bg', 'a native object takes the nearest Live role');
});
