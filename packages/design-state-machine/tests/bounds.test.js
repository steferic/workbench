// What a display draws never leaves its part: the web adapter cuts the marks and the cells to the rect of the part, and so does the Max runtime.
const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');
const { build } = require('../adapters/max/tools/bundle.js');
const vm = require('node:vm');

const scene = marks => ({ size: { w: 100, h: 60 }, items: [{ part: 'display', kind: 'marks', rect: [10, 8, 60, 30], hidden: false, dy: 0, dx: 0, marks }] });
const color = () => '#fff';

test('the marks of a display are in a nested svg whose viewport is the rect of the part', () => {
    const big = [{ t: 'dot', x: 30, y: 15, r: 400, fill: 'signal.primary', alpha: 1 }, { t: 'line', points: [[-50, -50], [500, 500]], role: 'signal.primary', alpha: 1, width: 1 }];
    const svg = DSM.web.svg(scene(big), { color });
    const at = svg.indexOf('<svg x="10" y="8" width="60" height="30" viewBox="10 8 60 30" overflow="hidden"');
    assert.ok(at > 0, 'a clip of 10, 8, 60 x 30 around the marks');
    assert.ok(svg.indexOf('<circle') > at && svg.indexOf('<polyline') > at, 'the marks are inside it');
});

test('the same state paints the same way twice (no ids that count up)', () => {
    const m = [{ t: 'dot', x: 1, y: 1, r: 1, fill: 'signal.primary', alpha: 1 }];
    assert.equal(DSM.web.svg(scene(m), { color }), DSM.web.svg(scene(m), { color }));
});

test('the Max runtime clips the marks to the rect of the part', () => {
    const calls = [];
    const g = new Proxy({}, { get: (t, name) => (...args) => { calls.push([name, ...args]); return [10, 10]; } });
    const ctx = vm.createContext({});
    new vm.Script(build()).runInContext(ctx);
    ctx.DSM.max.drawScene(g, JSON.parse(JSON.stringify(scene([{ t: 'line', points: [[0, 0], [900, 900]], role: 'signal.primary', alpha: 1, width: 1 }]))), { palette: ctx.DSM.max.palette() });
    const names = calls.map(c => c[0]);
    const save = names.indexOf('save'), clip = names.indexOf('clip'), stroke = names.indexOf('stroke'), restore = names.lastIndexOf('restore');
    assert.ok(save >= 0 && clip > save && stroke > clip && restore > stroke, names.join(' '));
    assert.deepEqual(calls[names.indexOf('rectangle')].slice(1), [10, 8, 60, 30]);
});

test('a mark with its own clip is cut to that rect, in the coordinates of the part', () => {
    const svg = DSM.web.svg(scene([
        { t: 'dot', x: 20, y: 10, r: 50, fill: 'signal.primary', alpha: 1, clip: [5, 5, 20, 10] },
        { t: 'text', text: 'free', x: 2, y: 28, size: 8, role: 'text.display', alpha: 1 }
    ]), { color });
    // the part is at (10, 8): the clip rect is at (15, 13), 20 x 10
    assert.ok(svg.includes('<svg x="15" y="13" width="20" height="10" viewBox="15 13 20 10" overflow="hidden"'), 'the dot is in its own viewport');
    assert.ok(svg.indexOf('<circle') > svg.indexOf('viewBox="15 13 20 10"'));
    assert.ok(svg.indexOf('<text') > svg.indexOf('</svg>', svg.indexOf('viewBox="15 13 20 10"')), 'a mark with no clip is not in it');
});

test('the Max runtime clips a mark with its own clip rect, and only that mark', () => {
    const calls = [];
    const g = new Proxy({}, { get: (t, name) => (...args) => { calls.push([name, ...args]); return [10, 10]; } });
    const ctx = vm.createContext({});
    new vm.Script(build()).runInContext(ctx);
    ctx.DSM.max.drawScene(g, JSON.parse(JSON.stringify(scene([{ t: 'dot', x: 20, y: 10, r: 50, fill: 'signal.primary', alpha: 1, clip: [5, 5, 20, 10] }]))), { palette: ctx.DSM.max.palette() });
    const rects = calls.filter(c => c[0] === 'rectangle').map(c => c.slice(1));
    assert.deepEqual(rects, [[10, 8, 60, 30], [15, 13, 20, 10]], 'the part, then the mark');
});
