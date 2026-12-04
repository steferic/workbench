'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');

const clone = x => JSON.parse(JSON.stringify(x));

test('APCA perceptual contrast computes signed Lc and detects low-contrast dark-mode text', () => {
    const blackOnWhite = DSM.contrast.apca('#000000', '#ffffff');
    const whiteOnBlack = DSM.contrast.apca('#ffffff', '#000000');
    assert.ok(blackOnWhite > 100, `expected > 100, got ${blackOnWhite}`);
    assert.ok(whiteOnBlack < -100, `expected < -100, got ${whiteOnBlack}`);
    assert.equal(DSM.contrast.apca('#333333', '#333333'), 0);
    assert.equal(DSM.contrast.apcaMin(11), 60);
    assert.equal(DSM.contrast.apcaMin(20), 45);

    // send-button passes APCA in default dark theme
    const ok = DSM.explore.check(DSM.components['send-button'], { contrastMode: 'apca' });
    assert.equal(ok.errors.filter(e => e.code === 'contrast-apca').length, 0);

    // Low-contrast text fails APCA mode
    const dim = clone(DSM.components['send-button']);
    dim.look = dim.look.map(r => r.part === 'label' && !r.when ? { ...r, set: { text: 'line.surface' } } : r);
    const fail = DSM.explore.check(dim, { contrastMode: 'apca' });
    const err = fail.errors.find(e => e.code === 'contrast-apca');
    assert.ok(err, 'expected contrast-apca error');
    assert.equal(err.part, 'label');
    assert.ok(typeof err.apca === 'number');
});

test('hit-target audit flags small interactive controls under wcag-aa and touch profiles', () => {
    const tiny = clone(DSM.components['send-button']);
    tiny.size = { w: 18, h: 18 };
    const warnRes = DSM.explore.check(tiny, { targetProfile: 'wcag-aa' });
    const warn = warnRes.warnings.find(w => w.code === 'hit-target-small');
    assert.ok(warn, 'expected hit-target-small warning for 18x18 under wcag-aa');
    assert.equal(warn.part, 'body');

    const strictRes = DSM.explore.check(tiny, { targetProfile: 'touch', strictTargets: true });
    assert.ok(strictRes.errors.some(e => e.code === 'hit-target-small'), 'strictTargets promotes to error');

    // A 48x48 button (across its viewports) passes touch target profile cleanly
    const big = clone(DSM.components['send-button']);
    big.size = { w: 120, h: 48 };
    big.viewports = [{ name: 'mobile', w: 120, h: 48 }];
    const passRes = DSM.explore.check(big, { targetProfile: 'touch', strictTargets: true });
    assert.equal(passRes.errors.filter(e => e.code === 'hit-target-small').length, 0);
});

test('composite child audits detect dead binds, constant binds and focus reading-order mismatches', () => {
    const composite = {
        schema: 'dsm-component-v1',
        name: 'composite-test',
        size: { w: 260, h: 100 },
        machine: {
            id: 'comp',
            type: 'parallel',
            states: {
                power: { initial: 'on', states: { on: { on: { OFF: 'off' } }, off: { tags: ['inactive'], on: { ON: 'on' } } } },
                mode: { initial: 'a', states: { a: { on: { B: { target: 'b', guard: { type: 'in', params: { state: 'power.on' } } } } }, b: { on: { A: 'a', OFF: 'a' } } } }
            }
        },
        invariants: [{ never: ['power.off', 'mode.b'], why: 'Off resets mode to a.' }],
        parts: {
            bg: { kind: 'box', rect: [0, 0, 260, 100], boundary: true },
            // Declared right-to-left on purpose to trigger focus-order-mismatch
            rightBtn: {
                kind: 'child', component: 'send-button', at: [130, 20], size: [110, 32],
                bind: [
                    // Impossible combination -> dead bind
                    { when: ['power.off', 'mode.b'], send: 'DISABLE' },
                    // Always holds because power is either on or off -> constant bind with otherwise
                    { any: ['power.on', 'power.off'], send: 'ENABLE', otherwise: 'DISABLE' }
                ]
            },
            leftBtn: { kind: 'child', component: 'send-button', at: [10, 20], size: [110, 32] }
        },
        look: [
            { part: 'bg', set: { fill: 'surface.device' } },
            { when: 'power.off', part: 'bg', set: { fill: 'surface.group' } },
            { when: 'mode.b', part: 'bg', set: { stroke: 'state.on' } }
        ],
        motion: [
            { to: 'power.off', token: 'fade-inactive' },
            { to: 'power.on', token: 'fade-inactive' },
            { to: 'mode.b', token: 'settle' },
            { to: 'mode.a', token: 'settle' }
        ],
        stories: [{ name: 'On', why: 'Default', state: ['power.on', 'mode.a'] }]
    };

    const r = DSM.explore.check(composite, { checkFocusOrder: true });
    assert.ok(r.warnings.some(w => w.code === 'bind-dead' && w.part === 'rightBtn'), 'expected bind-dead warning');
    assert.ok(r.warnings.some(w => w.code === 'bind-constant' && w.part === 'rightBtn'), 'expected bind-constant warning');
    assert.ok(r.warnings.some(w => w.code === 'focus-order-mismatch'), 'expected focus-order-mismatch warning');
});
