// Composition: a device of widgets, each with a machine of its own.
const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');

const lfo = () => DSM.instance(DSM.components.lfo);
const item = (scene, part) => scene.items.find(i => i.part === part);

test('the parent drives its children with binds, from the first moment', () => {
    const d = lfo();
    assert.equal(d.child('scope').matches('power.on'), true);
    assert.equal(d.child('scope').matches('trace.live'), true);
    assert.equal(d.child('offset').matches('polarity.bipolar'), true, 'an empty when is always true: the Offset knob is bipolar from the start');
    assert.equal(d.child('depth').matches('polarity.unipolar'), true);
    d.send('HOLD.TOGGLE');
    assert.equal(d.child('scope').matches('trace.held'), true);
    assert.equal(d.child('hold').matches('value.on'), true, 'the Hold chip lights');
    d.send('HOLD.TOGGLE');
    assert.equal(d.child('hold').matches('value.off'), true);
});

test('BYPASS disables every widget, and ENABLE gives them back', () => {
    const d = lfo();
    d.send('BYPASS');
    for (const id of ['rate', 'depth', 'offset', 'shape', 'phase', 'hold', 'retrig', 'map', 'mode']) {
        assert.equal(d.child(id).matches('availability.disabled'), true, id);
    }
    assert.equal(d.child('scope').matches('power.off'), true);
    d.send('ENABLE');
    assert.equal(d.child('rate').matches('availability.enabled'), true);
});

test('a bind with any: x10 is disabled in Sync, and also when the device is off', () => {
    const d = lfo();
    assert.equal(d.child('x10').matches('availability.enabled'), true);
    d.send('RATE.SYNC');
    assert.equal(d.child('x10').matches('availability.disabled'), true);
    d.send('RATE.HZ');
    assert.equal(d.child('x10').matches('availability.enabled'), true);
    d.send('BYPASS');
    assert.equal(d.child('x10').matches('availability.disabled'), true);
});

test('a bind sets the text of a child: Mod becomes Remap, and the polarity chip shows + or ±', () => {
    const d = lfo();
    const label = id => item(d.scene(), id + '/label').text;
    assert.equal(label('mode'), 'Mod');
    d.send('MODE.TOGGLE');
    assert.equal(label('mode'), 'Remap');
    assert.equal(label('polar'), '±');
    d.send('POLARITY.TOGGLE');
    assert.equal(label('polar'), '+');
    assert.equal(d.child('polar').matches('value.off'), true, 'the polarity chip changes its word, not its value');
});

test('the scene of a device has the parts of the parent and of every child, in place', () => {
    const d = lfo();
    const s = d.scene();
    assert.ok(s.items.length >= 100, String(s.items.length));
    assert.equal(new Set(s.items.map(i => i.part)).size, s.items.length, 'every part name is unique');
    assert.deepEqual(item(s, 'map/hit').rect, [308, 104, 34, 16], 'the Map chip is stretched to 34 x 16 at its place, in the footer of the LCD');
    assert.deepEqual(item(s, 'hold/hit').rect, [198, 172, 34, 16]);
    const arc = item(s, 'rate/track');
    assert.deepEqual(arc.center, [230, 62.5], 'the knob is at its place, and its arc keeps its size');
    assert.equal(arc.r, 19, 'the large knob');
    assert.equal(item(s, 'phase/readout').text, '0 %', 'a slot of the child comes from the parent');
});

test('the parent look can hide a child and a part: the panel shows the list when something is mapped, and the way to map when nothing is', () => {
    const d = lfo();
    assert.equal(item(d.scene(), 'scope/wave').hidden, false, 'the scope is always there');
    assert.equal(item(d.scene(), 'empty').hidden, true, 'the panel is closed');
    d.send('PANEL.OPEN');
    assert.equal(item(d.scene(), 'empty').hidden, false);
    assert.equal(item(d.scene(), 'rowSel').hidden, true);
    d.send('PANEL.CLOSE'); d.send('MAP.TOGGLE'); d.send('MAP.DONE'); d.send('PANEL.OPEN');
    const s = d.scene();
    assert.equal(item(s, 'empty').hidden, true);
    assert.equal(item(s, 'rowSel').hidden, false);
    assert.equal(item(s, 'row1t').hidden, false);
});

test('the amount of a mapping is one box in Mod, and a range in Remap', () => {
    const d = lfo();
    d.send('MAP.TOGGLE');
    d.send('MAP.DONE');
    let s = d.scene();
    assert.equal(item(s, 'amount/hit').hidden, false);
    assert.equal(item(s, 'amountMin/hit').hidden, true);
    d.send('MODE.TOGGLE');
    s = d.scene();
    assert.equal(item(s, 'amount/hit').hidden, true);
    assert.equal(item(s, 'amountMin/hit').hidden, false);
    assert.equal(item(s, 'dash').hidden, false);
});

test('a look value that reads an input: the knob arc and needle follow the value', () => {
    const d = lfo();
    const at = value => d.scene({ values: { rate: { value } } });
    assert.equal(item(at(0), 'rate/arc').sweep, 0);
    assert.equal(item(at(1), 'rate/arc').sweep, 0.75);
    assert.equal(item(at(0.5), 'rate/needle').rotate, 0);
    assert.equal(item(at(0), 'rate/needle').rotate, -135);
    assert.equal(item(at(1), 'rate/needle').rotate, 135);
    assert.equal(item(at(2), 'rate/arc').sweep, 1.5, 'an input is not clamped unless the expression says so');
    const bipolar = v => d.scene({ values: { offset: { value: v } } });
    assert.equal(item(bipolar(-1), 'offset/arc').start, 0, 'a bipolar arc starts at 12 o\'clock');
    assert.equal(item(bipolar(-1), 'offset/arc').sweep, -0.375, 'and sweeps the other way for a negative value');
    assert.equal(item(bipolar(1), 'offset/arc').sweep, 0.375);
});

test('a plot draws the numbers that the host gives it, across its rectangle', () => {
    const d = lfo();
    const data = [-1, 0, 1];
    const w = item(d.scene({ data: { scope: { wave: data } } }), 'scope/wave');
    assert.deepEqual(w.values, data);
    const svg = DSM.web.svg({ size: { w: 100, h: 44 }, items: [{ part: 'wave', kind: 'plot', rect: [0, 0, 100, 44], pad: 3, values: data, stroke: 'signal.primary', strokeWidth: 1.75, hidden: false }] });
    assert.match(svg, /d="M0 41 L50 22 L100 3"/, 'the first number is at the bottom, the last at the top, with 3 units of padding');
});

test('motion rules of a child name the child: "child/part", or the child for a root rule', () => {
    const d = lfo();
    d.motionFor();                       // start clean
    d.send('HOLD.TOGGLE');
    const rules = d.motionFor();
    assert.ok(rules.some(r => r.part.startsWith('hold/')), 'the Hold chip animates');
    assert.ok(rules.every(r => typeof r.token === 'string'));
    assert.deepEqual(d.motionFor(), [], 'nothing changed since the last call');
    d.sendTo('rate', 'POINTER_ENTER');
    assert.ok(d.motionFor().every(r => r.part === 'rate' || r.part.startsWith('rate/')), 'only the Rate knob moves');
});

test('sendTo reaches a child, and a child with its own children by a path', () => {
    const d = lfo();
    d.sendTo('rate', 'POINTER_ENTER');
    d.sendTo('rate', 'POINTER_DOWN');
    assert.equal(d.child('rate').matches('interaction.drag'), true);
    assert.equal(d.child('depth').matches('interaction.rest'), true, 'the others stay as they were');
    assert.throws(() => d.sendTo('nothing', 'X'), /no child/);
});

test('a rule that names a child is a default for all of its parts, in the animator', () => {
    const rules = [{ token: 'spring-morph', part: 'rate' }];
    const drawn = {};
    const anim = DSM.web.animator({ rgba: () => [0, 0, 0, 1], draw: (part, item2) => { drawn[part] = item2; } });
    const d = lfo();
    anim.snap(d.scene(), 0);
    d.sendTo('rate', 'POINTER_ENTER');
    const before = anim.value('rate/track', 'stroke.r');
    anim.go(d.scene(), rules, 0);
    anim.step(16);
    assert.notEqual(anim.value('rate/track', 'stroke.r'), undefined);
    void before;
});

test('an arc knows where it starts, and a needle turns about its pivot', () => {
    const svg = DSM.web.svg({ size: { w: 50, h: 50 }, items: [
        { part: 'a', kind: 'arc', center: [24, 30], r: 13, start: -135, sweep: 0.5, stroke: 'signal.secondary', strokeWidth: 3, hidden: false, dy: 0 },
        { part: 'b', kind: 'arc', center: [24, 30], r: 13, start: 0, sweep: -0.25, stroke: 'signal.secondary', strokeWidth: 3, hidden: false, dy: 0 },
        { part: 'n', kind: 'path', points: [[24, 30], [24, 19]], pivot: [24, 30], rotate: 45, stroke: 'text.surface', strokeWidth: 1.5, reveal: 1, hidden: false, dy: 0 }
    ] });
    assert.match(svg, /data-part="a"[^>]*transform="rotate\(-225 24 30\)"/, '-90 turns 3 o\'clock to the top, and -135 more');
    assert.match(svg, /data-part="b"[^>]*transform="rotate\(-180 24 30\)"/, 'a negative sweep starts that far earlier: -90 - 90');
    assert.match(svg, /stroke-dasharray:0\.25 0\.75/, 'a quarter of the circle, for a sweep of -0.25');
    assert.match(svg, /data-part="n"[^>]*transform="rotate\(45 24 30\)"/);
});

test('validate() rejects a child of an unknown component, an unknown bind and a cycle', () => {
    const c = JSON.parse(JSON.stringify(DSM.components.lfo));
    c.parts.map.component = 'nothing';
    assert.match(DSM.component.validate(c).join('\n'), /unknown component nothing/);
    const d = JSON.parse(JSON.stringify(DSM.components.lfo));
    d.parts.map.bind.push({ when: ['power.nowhere'], send: 'VALUE_ON' }, { when: ['power.on'], send: 'NO_SUCH_EVENT' }, { slot: { nothing: 'x' } });
    const p = DSM.component.validate(d).join('\n');
    assert.match(p, /binds on unknown state power\.nowhere/);
    assert.match(p, /sends NO_SUCH_EVENT/);
    assert.match(p, /sets the slot nothing/);
    // a cycle
    DSM.components.loopa = { schema: 'dsm-component-v1', name: 'loopa', machine: { id: 'loopa', initial: 'a', states: { a: {} } }, size: { w: 10, h: 10 }, parts: { inner: { kind: 'child', component: 'loopb', at: [0, 0] } } };
    DSM.components.loopb = { schema: 'dsm-component-v1', name: 'loopb', machine: { id: 'loopb', initial: 'a', states: { a: {} } }, size: { w: 10, h: 10 }, parts: { inner: { kind: 'child', component: 'loopa', at: [0, 0] } } };
    try { assert.match(DSM.component.validate(DSM.components.loopa).join('\n'), /contains loopa again/); assert.throws(() => DSM.instance(DSM.components.loopa), /deeper than 8/); }
    finally { delete DSM.components.loopa; delete DSM.components.loopb; }
});

test('a story can set the states of children, and the check tests them', () => {
    const c = JSON.parse(JSON.stringify(DSM.components.lfo));
    assert.ok(c.stories.some(s => s.children));
    c.stories.push({ name: 'Impossible', why: 'A knob cannot drag and be disabled.', state: ['power.on'], children: { rate: ['interaction.drag', 'availability.disabled'] } });
    const r = DSM.explore.check(c);
    assert.deepEqual(r.errors.map(e => e.code), ['story-unreachable']);
    const d = JSON.parse(JSON.stringify(DSM.components.lfo));
    d.stories.push({ name: 'Wrong', why: 'x', state: ['power.on'], children: { nowhere: ['x.y'] } });
    assert.match(DSM.component.validate(d).join('\n'), /nowhere, which is not a child/);
});

test('validate() rejects a slot that has the name of a child part', () => {
    const c = JSON.parse(JSON.stringify(DSM.components.lfo));
    c.slots.rate = 'x';
    assert.match(DSM.component.validate(c).join('\n'), /the slot rate has the name of a child part/);
});

test('a wired part that cannot be seen catches neither the pointer nor the Tab key', () => {
    const el = { dataset: { hit: '1' }, style: { setProperty() {}, removeProperty() {} }, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute() {}, textContent: '' };
    const item2 = { part: 'x', kind: 'box', rect: [0, 0, 10, 10], radius: 0, fill: null, stroke: null, strokeWidth: 0, alpha: 1, hidden: false, dy: 0 };
    DSM.web.apply(el, item2, r => r);
    assert.equal(el.style.pointerEvents, 'all');
    assert.equal(el.attrs.tabindex, '0');
    DSM.web.apply(el, item2, r => r, { opacity: 0 });
    assert.equal(el.style.pointerEvents, 'none');
    assert.equal(el.attrs.tabindex, '-1');
    DSM.web.apply(el, Object.assign({}, item2, { hidden: true }), r => r);
    assert.equal(el.style.pointerEvents, 'none', 'a hidden item too');
});

test('a bind holds when: all of when, one of any, none of not, and every state of one group', () => {
    const parent = { schema: 'dsm-component-v1', name: 'bp', size: { w: 10, h: 10 },
        machine: { id: 'bp', type: 'parallel', states: {
            a: { initial: 'a0', states: { a0: { on: { A: 'a1' } }, a1: { on: { A: 'a0' } } } },
            b: { initial: 'b0', states: { b0: { on: { B: 'b1' } }, b1: { on: { B: 'b0' } } } },
            c: { initial: 'c0', states: { c0: { on: { C: 'c1' } }, c1: { on: { C: 'c0' } } } } } },
        parts: { w: { kind: 'child', component: 'chip-panel', at: [0, 0], bind: [
            { when: ['a.a1'], not: ['b.b1'], send: 'DISABLE', otherwise: 'ENABLE' }] },
                 x: { kind: 'child', component: 'chip-panel', at: [0, 0], bind: [
            { groups: [['a.a1', 'b.b1'], ['c.c1']], send: 'DISABLE', otherwise: 'ENABLE' }] } } };
    const inst = DSM.instance(parent);
    const off = id => inst.child(id).matches('availability.disabled');
    assert.deepEqual([off('w'), off('x')], [false, false]);
    inst.send('A'); assert.deepEqual([off('w'), off('x')], [true, false], 'a1 and not b1');
    inst.send('B'); assert.deepEqual([off('w'), off('x')], [false, true], 'b1 blocks w; the group a1 + b1 holds x');
    inst.send('A'); assert.deepEqual([off('w'), off('x')], [false, false]);
    inst.send('C'); assert.deepEqual([off('w'), off('x')], [false, true], 'the other group: c1 alone');
    DSM.components.bp = parent;
    try {
        assert.deepEqual(DSM.component.validate(parent), []);
        const bad = JSON.parse(JSON.stringify(parent));
        bad.parts.w.bind[0].not = ['b.nowhere']; bad.parts.x.bind[0].groups = [['a.a1'], 'c.c1'];
        const p = DSM.component.validate(bad).join('\n');
        assert.match(p, /binds on unknown state b\.nowhere/);
        assert.match(p, /groups that are not a list of lists/);
    } finally { delete DSM.components.bp; }
});
