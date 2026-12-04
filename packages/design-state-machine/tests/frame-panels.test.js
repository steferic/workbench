// A device with no left panel and a panel on the right (built by tools/devgen/common.py: Frame with right=...).
const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');
const c = require('./fixtures/right-panel-device.json');
const item = (s, p) => s.items.find(i => i.part === p);

test('a device with no left panel has no strip on the left, and starts its sections at 6', () => {
    assert.equal(c.parts.strip, undefined);
    assert.equal(c.parts.secPanel, undefined);
    assert.deepEqual(item(DSM.instance(c).scene(), 'body').rect, [0, 0, 300, 190]);
});

test('a right panel opens to the right: the body grows, the strip moves to the new edge, the main sections stay', () => {
    const d = DSM.instance(c);
    const before = d.scene();
    assert.equal(item(before, 'hp').hidden, true);
    assert.deepEqual(item(before, 'stripR/hit').rect, [280, 22, 16, 166]);
    d.send('HELP.OPEN');
    const s = d.scene();
    assert.deepEqual(item(s, 'body').rect, [0, 0, 420, 190]);
    const strip = item(s, 'stripR/hit');
    assert.equal(strip.rect[0] + (strip.dx || 0), 400, 'the strip is 16 from the right edge, inside the body');
    assert.equal(item(s, 'hp').hidden, false);
    assert.equal(item(s, 'hp').clip, true, 'a wipe');
    assert.equal(item(s, 'sec').rect[0], item(before, 'sec').rect[0], 'a main section stays');
    assert.equal(c.size.w, 420);
    const slide = d.motionFor().filter(r => r.token === 'panel-slide').map(r => r.part);
    assert.ok(slide.includes('body') && slide.includes('stripR'));
});
