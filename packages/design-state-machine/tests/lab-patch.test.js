// The lab's cord tracer: a message from a control or live.thisdevice must
// reach the display script the way it does in Max.
const test = require('node:test');
const assert = require('node:assert/strict');
require('../adapters/max/lab/patch.js');
const { Patch, parseMessage } = globalThis.DSMPatch;

let n = 0;
function box(maxclass, extra) { n++; return Object.assign({ id: `obj-${n}`, maxclass, patching_rect: [n * 10, 0, 50, 20] }, extra); }
function line(a, ao, b, bi, order) { const l = { source: [a.id, ao], destination: [b.id, bi] }; if (order !== undefined) { l.order = order; } return { patchline: l }; }

function build(boxes, lines) {
    const got = [], timers = [];
    const host = {
        toScript: (b, msg) => got.push([b.varname, ...msg]),
        trace() {}, changed() {}, unknown() {}, log() {},
        after: (ms, fn) => timers.push({ ms, fn }),
        thisdevice: (b, msg) => got.push(['thisdevice', ...msg]),
        thispatcher: (msg) => got.push(['thispatcher', ...msg])
    };
    const patch = new Patch({ boxes: boxes.map(b => ({ box: b })), lines }, host);
    return { patch, got, timers };
}

const param = (cls, name, extra) => box(cls, Object.assign({ varname: name, parameter_enable: 1,
    saved_attribute_attributes: { valueof: { parameter_initial: [0], parameter_mmin: 0, parameter_mmax: 1, parameter_type: 2, parameter_enum: ['off', 'on'] } } }, extra));

test('parseMessage splits commas and fills $1', () => {
    assert.deepEqual(parseMessage('set $1, bang', [7]), [['set', 7], ['bang']]);
    assert.deepEqual(parseMessage('setwidth 432', []), [['setwidth', 432]]);
});

test('a toggle live.text reaches the display through prepend, and a bang toggles it', () => {
    const ui = box('v8ui', { varname: 'View' });
    const panel = param('live.text', 'Panel', { mode: 1 });
    const pre = box('newobj', { text: 'prepend panel' });
    const { patch, got } = build([ui, panel, pre], [line(panel, 0, pre, 0), line(pre, 0, ui, 0)]);
    patch.gesture(panel, 'click');
    assert.deepEqual(got, [['View', 'panel', 1]]);
    patch.deliver(panel, 0, ['bang']);
    assert.deepEqual(got[1], ['View', 'panel', 0], 'a bang TOGGLES a live.text in toggle mode');
    patch.deliver(panel, 0, ['outputvalue']);
    assert.deepEqual(got[2], ['View', 'panel', 0], 'outputvalue reports without a change');
});

test('a button live.text sends a bang, and trigger turns it into a constant', () => {
    const ui = box('v8ui', { varname: 'View' });
    const dump = param('live.text', 'Dump', { mode: 0 });
    const t = box('newobj', { text: 't dump' });
    const { patch, got } = build([ui, dump, t], [line(dump, 0, t, 0), line(t, 0, ui, 0)]);
    patch.gesture(dump, 'click');
    assert.deepEqual(got, [['View', 'dump']]);
});

test('trigger fires right to left; cord order fires the lowest last', () => {
    const a = box('v8ui', { varname: 'A' }), b = box('v8ui', { varname: 'B' });
    const t = box('newobj', { text: 't b 5' });
    const { patch, got } = build([a, b, t], [line(t, 0, a, 0), line(t, 1, b, 0)]);
    patch.deliver(t, 0, ['bang']);
    assert.deepEqual(got, [['B', 5], ['A', 'bang']]);
    const src = box('newobj', { text: 't b' });
    const two = build([a, b, src], [line(src, 0, a, 0, 0), line(src, 0, b, 0, 1)]);
    two.patch.deliver(src, 0, ['bang']);
    assert.deepEqual(two.got.map(g => g[0]), ['B', 'A']);
});

test('select and route pass the match and the rest', () => {
    const ui = box('v8ui', { varname: 'View' });
    const sel = box('newobj', { text: 'sel 1' });
    const route = box('newobj', { text: 'route go' });
    const m = box('message', { text: 'picked' });
    const { patch, got } = build([ui, sel, route, m], [line(sel, 0, m, 0), line(m, 0, ui, 0), line(route, 0, ui, 0), line(route, 1, ui, 0)]);
    patch.deliver(sel, 0, [1]);
    patch.deliver(sel, 0, [0]);
    patch.deliver(route, 0, ['go', 3]);
    patch.deliver(route, 0, ['stay', 4]);
    assert.deepEqual(got, [['View', 'picked'], ['View', 3], ['View', 'stay', 4]]);
});

test('delay waits on the host clock; live.thisdevice gets setwidth', () => {
    const td = box('newobj', { text: 'live.thisdevice' });
    const d = box('newobj', { text: 'delay 120' });
    const m = box('message', { text: 'setwidth 432' });
    const { patch, got, timers } = build([td, d, m], [line(d, 0, m, 0), line(m, 0, td, 0)]);
    patch.deliver(d, 0, ['bang']);
    assert.equal(got.length, 0);
    assert.equal(timers[0].ms, 120);
    timers[0].fn();
    assert.deepEqual(got, [['thisdevice', 'setwidth', 432]]);
});

test('a numbox drag stays in range and rounds an int parameter', () => {
    const nb = box('live.numbox', { varname: 'Steps', parameter_enable: 1,
        saved_attribute_attributes: { valueof: { parameter_initial: [16], parameter_mmin: 1, parameter_mmax: 32, parameter_type: 1 } } });
    const { patch } = build([nb], []);
    patch.gesture(nb, 'drag', 50);
    assert.equal(patch.values[nb.id], 32);
    patch.gesture(nb, 'drag', -3);
    assert.equal(patch.values[nb.id], 29);
});
