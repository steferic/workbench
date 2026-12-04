const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');
const { css } = require('../adapters/web/tokens-css.js');

test('the CSS names every role and zeroes every duration in static mode', () => {
    const s = css();
    assert.match(s, /--dsm-color-signal-primary: #E8B86D;/);
    assert.match(s, /--dsm-duration-settle: 100ms;/);
    const statik = s.slice(s.indexOf('[data-dsm-motion="static"]'));
    assert.doesNotMatch(statik, /: [1-9]\d*ms;/);
});

test('an item moves by dx, and a text part turns about the centre of its rect by its angle', () => {
    const item = { part: 'a', kind: 'text', text: 'Map', rect: [10, 20, 100, 16], size: 10, align: 'left', color: 'text.surface', dx: -30, dy: 4, angle: -90 };
    const d = DSM.web.describe(item, () => '#fff');
    assert.match(d.attrs.transform, /translate\(-30 4\)/);
    assert.match(d.attrs.transform, /rotate\(-90 60 28\)/);
    const plain = DSM.web.describe(Object.assign({}, item, { dx: 0, dy: 0, angle: 0 }), () => '#fff');
    assert.equal(plain.attrs.transform, undefined);
});

test('a part that cannot be seen does not catch the pointer, also where a stylesheet makes the parts selectable', () => {
    const box = o => DSM.web.describe(Object.assign({ kind: 'box', part: 'infoBox', rect: [0, 0, 10, 10], radius: 0, fill: 'surface.display', alpha: 1 }, o), () => '#000', {});
    assert.equal(box({ hidden: true }).style['pointer-events'], 'none');
    assert.equal(box({ alpha: 0 }).style['pointer-events'], 'none', 'the animator draws a hidden part as a part with no opacity');
    assert.equal(box({}).style['pointer-events'], undefined);
});


test('path marks can use even-odd fill for a crossing polygon', () => {
    const mark={t:'path',paths:[[[0,0],[10,10],[0,10],[10,0]]],closed:true,fill:'signal.primary'};
    const item={kind:'marks',part:'shape',rect:[0,0,20,20],marks:[{...mark,fillRule:'evenodd'}]};
    assert.match(DSM.web.describe(item,()=> '#fff').inner, /fill-rule="evenodd"/);
    assert.match(DSM.web.describe({...item,marks:[mark]},()=> '#fff').inner, /fill-rule="nonzero"/);
});
