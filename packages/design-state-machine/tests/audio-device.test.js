const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');

const kit = DSM.audioDevice;
const ALL = ['lifecycle', 'host', 'preview', 'transport', 'signal', 'hold', 'display', 'visibility'];

test('every kit region is a valid machine on its own', () => {
    for (const name of Object.keys(kit.regionData)) {
        const spec = Object.assign({ id: name }, kit.regionData[name]);
        delete spec.description;
        assert.deepEqual(DSM.validate(spec), [], name);
    }
});

test('a device with every region, 8 slots, pages and panels composes and validates', () => {
    const spec = kit.compose({
        id: 'everything', regions: ALL, slots: 8, pages: ['play', 'browse'],
        panels: [{ name: 'modulate', width: 160 }, { name: 'shape', width: 96 }]
    });
    assert.deepEqual(DSM.validate(spec), []);
    const a = DSM.createMachine(spec).start();
    assert.equal(a.matches('lifecycle.loading'), true);
    assert.equal(a.matches('view.play'), true);
    assert.equal(a.matches('slots.slot8.stable.unmapped'), true);
});

test('the host region greys the device and stops motion', () => {
    const a = DSM.createMachine(kit.compose({ id: 'd', regions: ['host', 'display', 'visibility'] })).start();
    assert.deepEqual(kit.drawing(a), { draw: true, motion: 'full', inactive: false });
    a.send('HOST_DISABLE');
    assert.deepEqual(kit.drawing(a), { draw: true, motion: 'static', inactive: true });
    a.send('HOST_ENABLE');
    a.send('MOTION_REDUCED');
    assert.equal(kit.drawing(a).motion, 'reduced');
});

test('a hidden or folded device does not draw', () => {
    const a = DSM.createMachine(kit.compose({ id: 'd', regions: ['visibility'] })).start();
    a.send('FOLD');
    assert.equal(kit.drawing(a).draw, false);
    a.send('UNFOLD');
    a.send('VIEW_HIDDEN');
    assert.equal(kit.drawing(a).draw, false);
    a.send('VIEW_SHOWN');
    assert.equal(kit.drawing(a).draw, true);
});

test('transport: armed waits for a boundary; a queued change waits too', () => {
    const a = DSM.createMachine(kit.compose({ id: 't', regions: ['transport'] })).start();
    a.send('ARM');
    assert.equal(a.hasTag('waiting'), true);
    a.send('BOUNDARY');
    assert.equal(a.matches('transport.running.playing'), true);
    a.send('QUEUE');
    assert.equal(a.matches('transport.running.queued'), true);
    a.send('BOUNDARY');
    assert.equal(a.matches('transport.running.playing'), true);
    a.send('STOP');
    assert.equal(a.matches('transport.stopped'), true);
});

test('signal level and clip are independent', () => {
    const a = DSM.createMachine(kit.compose({ id: 's', regions: ['signal'] })).start();
    a.send('SIGNAL_ON');
    a.send('CLIP');
    a.send('SIGNAL_RELEASE');
    assert.deepEqual(a.value, { signal: { level: 'releasing', clip: 'clipping' } });
});

test('slots: learn, select, cancel back to the previous state', () => {
    const a = DSM.createMachine(kit.compose({ id: 'm', slots: 2 })).start();
    a.send('SLOT1.MAP');
    assert.equal(a.matches('slots.slot1.learning'), true);
    a.send('SLOT1.SELECT');
    assert.equal(a.matches('slots.slot1.stable.mapped'), true);
    a.send('SLOT1.MAP');
    a.send('SLOT1.CANCEL');
    assert.equal(a.matches('slots.slot1.stable.mapped'), true, 'cancel keeps the old target');
    a.send('SLOT1.TARGET_REMOVED');
    assert.equal(a.matches('slots.slot1.stable.unavailable'), true);
    a.send('SLOT1.CLEAR');
    assert.equal(a.matches('slots.slot1.stable.unmapped'), true);
});

test('slots: a saved map comes back without a learn, or as unavailable', () => {
    const a = DSM.createMachine(kit.compose({ id: 'm', slots: 2 })).start();
    a.send('SLOT1.RESTORE');
    a.send('SLOT2.RESTORE_MISSING');
    assert.equal(a.matches('slots.slot1.stable.mapped'), true);
    assert.equal(a.matches('slots.slot2.stable.unavailable'), true);
    a.send('SLOT2.MAP');
    a.send('SLOT2.CANCEL');
    assert.equal(a.matches('slots.slot2.stable.unavailable'), true, 'cancel returns to unavailable, with its name');
});

test('slots: only one slot learns at a time', () => {
    const a = DSM.createMachine(kit.compose({ id: 'm', slots: 3 })).start();
    a.send('SLOT1.MAP');
    a.send('SLOT2.MAP');
    assert.equal(a.matches('slots.slot1.stable.unmapped'), true);
    assert.equal(a.matches('slots.slot2.learning'), true);
    assert.equal(a.matches('slots.slot3.stable.unmapped'), true);
});

test('slots: pressing Map again while learning cancels the learn', () => {
    const a = DSM.createMachine(kit.compose({ id: 'm', slots: 1 })).start();
    a.send('SLOT1.MAP');
    a.send('SLOT1.MAP');
    assert.equal(a.matches('slots.slot1.stable.unmapped'), true);
});

test('panels: toggling a panel changes the device width', () => {
    const opts = { id: 'w', primaryWidth: 272, panels: [{ name: 'modulate', width: 160 }, { name: 'shape', width: 96, open: true }] };
    const a = DSM.createMachine(kit.compose(opts)).start();
    assert.equal(kit.width(opts, a), 368);
    a.send('PANEL.MODULATE.TOGGLE');
    assert.equal(kit.width(opts, a), 528);
    a.send('PANEL.SHAPE.CLOSE');
    assert.equal(kit.width(opts, a), 432);
});

test('pages: one event per page', () => {
    const a = DSM.createMachine(kit.compose({ id: 'v', pages: ['play', 'browse'] })).start();
    a.send('VIEW.BROWSE');
    assert.equal(a.matches('view.browse'), true);
    assert.equal(a.hasTag('page:browse'), true);
});

test('extend adds device states to a kit region; labels name the device word', () => {
    const spec = kit.compose({
        id: 'x', regions: ['hold'], labels: { hold: 'Mosh' },
        extend: { hold: { states: { held: { initial: 'steady', states: { steady: { on: { KEYFRAME: 'keyframe' } }, keyframe: {} } } } } }
    });
    assert.equal(spec.states.hold.meta.label, 'Mosh');
    const a = DSM.createMachine(spec).start();
    a.send('HOLD_ON');
    a.send('KEYFRAME');
    assert.equal(a.matches('hold.held.keyframe'), true);
    assert.equal(a.hasTag('held'), true);
    a.send('HOLD_OFF');
    assert.equal(a.matches('hold.live'), true);
});

test('transport: the host stops while the device still runs, so it waits again', () => {
    const a = DSM.createMachine(kit.compose({ id: 't', regions: ['transport'] })).start();
    a.send('START');
    a.send('ARM');
    assert.equal(a.matches('transport.armed'), true);
});

test('transport: a one-shot run ends in done, and START plays it again', () => {
    const a = DSM.createMachine(kit.compose({ id: 't', regions: ['transport'] })).start();
    a.send('START');
    a.send('FINISH');
    assert.equal(a.matches('transport.done'), true);
    a.send('START');
    assert.equal(a.matches('transport.running.playing'), true);
});

test('compose refuses unknown regions and a stray extend', () => {
    assert.throws(() => kit.compose({ id: 'x', regions: ['nope'] }), /no region named nope/);
    assert.throws(() => kit.compose({ id: 'x', regions: ['host'], extend: { hold: {} } }), /does not use/);
});

test('section roles are complete and in order', () => {
    const s = kit.sections;
    assert.deepEqual(Object.keys(s.roles).sort(), s.order.slice().sort());
    const regions = new Set(Object.keys(kit.regionData).concat(['slots']));
    for (const [role, r] of Object.entries(s.roles)) {
        for (const l of r.listens) { assert.ok(regions.has(l), `${role} listens to unknown region ${l}`); }
    }
});
