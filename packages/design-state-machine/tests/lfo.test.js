// The LFO math, after the tests of the LFO node of a camera app
// (src/camera/__tests__/lfo-device.test.ts), which follows Ableton's LFO.
const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');

const L = DSM.lfo;
const S = (p = {}) => L.settings(Object.assign({ rate: 1 }, p));
const at = (p, ms) => L.outputAt(S(p), ms, null).value;
const close = (a, b, d = 6) => assert.ok(Math.abs(a - b) < Math.pow(10, -d), `${a} is not close to ${b}`);

test('settings read a saved chain from before the Ableton layout', () => {
    assert.equal(L.settings({ sync: 'free' }).rateMode, 'hz');
    const sync = L.settings({ sync: '1/4' });
    assert.equal(sync.rateMode, 'sync');
    assert.equal(sync.division, '1/4');
    assert.equal(L.settings({ sync: '1/4', rateMode: 'hz' }).rateMode, 'hz');
});

test("settings default to Ableton's: bipolar, Mod, 100 % depth, nothing reshaping the wave", () => {
    assert.deepEqual(
        (({ bipolar, mode, depth, shape, steps, jitter, smooth, offset, hold }) => ({ bipolar, mode, depth, shape, steps, jitter, smooth, offset, hold }))(L.settings({})),
        { bipolar: true, mode: 'mod', depth: 1, shape: 0, steps: 0, jitter: 0, smooth: 0, offset: 0, hold: false });
});

test('a plain sine at the defaults', () => {
    close(at({}, 250), 1);
    close(at({}, 750), -1);
});

test('Saw Down falls where Saw Up rises; Binary Noise is only ±1', () => {
    close(at({ waveform: 'sawtooth' }, 100), -0.8);
    close(at({ waveform: 'sawdown' }, 100), 0.8);
    for (let t = 0; t < 10000; t += 997) { assert.equal(Math.abs(at({ waveform: 'binary' }, t)), 1); }
});

test('Shape pushes the wave toward its extremes without passing them', () => {
    const plain = at({}, 50), shaped = at({ shape: 1 }, 50);
    assert.ok(shaped > plain && shaped <= 1);
});

test('Steps holds the wave for equal parts of the cycle', () => {
    assert.equal(at({ steps: 4 }, 10), at({ steps: 4 }, 240));
    close(at({ steps: 4 }, 260), 1);
});

test('Jitter is repeatable, so the display and the engine agree', () => {
    assert.equal(at({ jitter: 0.5 }, 123), at({ jitter: 0.5 }, 123));
    assert.notEqual(at({ jitter: 0.5 }, 123), at({}, 123));
});

test("Smooth rounds off a square wave's jump", () => {
    const v = at({ waveform: 'square', smooth: 0.5 }, 520);
    assert.ok(v > -1 && v < 1);
    assert.equal(at({ waveform: 'square' }, 520), -1);
});

test('Depth scales and Offset shifts, clamped to the output range', () => {
    close(at({ depth: 0.5 }, 250), 0.5);
    close(at({ depth: 0.5, offset: 0.25 }, 250), 0.75);
    assert.equal(at({ offset: 0.5 }, 250), 1);
});

test('unipolar output runs 0..1', () => {
    close(at({ bipolar: false }, 250), 1);
    close(at({ bipolar: false }, 750), 0);
    close(at({ bipolar: false }, 0), 0.5);
});

test('×10 runs ten times faster', () => {
    close(L.cycleAt(S({ x10: true }), 100, null), 10 * L.cycleAt(S(), 100, null), 9);
});

test('Retrigger restarts the cycle from its origin, in time or in beats', () => {
    close(L.cycleAt(S({ origin: 5000 }), 5000, null), 0, 9);
    const clock = { running: true, beat: 9, beatsPerBar: 4 };
    close(L.cycleAt(S({ rateMode: 'sync', sync: '1/4', originBeat: 9 }), 0, clock), 0, 9);
});

test('Sync follows the clock, and falls back to Hz while no clock runs', () => {
    const s = S({ rateMode: 'sync', sync: '1/4', rate: 2 });
    close(L.cycleAt(s, 500, { running: true, beat: 3, beatsPerBar: 4 }), 3, 9);
    close(L.cycleAt(s, 500, { running: false, beat: 3, beatsPerBar: 4 }), 1, 9);
    close(L.cyclesPerBeat('1bar', 3), 1 / 3, 9);
});

test('the Rate knob sweeps 0.01 to 30 Hz on a log scale, and round-trips', () => {
    close(L.hzToKnob(0.01), 0, 9);
    close(L.hzToKnob(30), 1, 9);
    for (const hz of [0.05, 0.5, 1, 4.2, 20]) { close(L.knobToHz(L.hzToKnob(hz)), hz, 2); }
});

test('the scope samples end on the current value, and are all in range', () => {
    const s = S({ waveform: 'triangle', rate: 2 });
    const v = L.scopeSamples(s, 1234, null, 130);
    assert.equal(v.length, 130);
    close(v[v.length - 1], L.outputAt(s, 1234, null).value, 9);
    assert.ok(v.every(x => x >= -1 && x <= 1));
    const uni = L.scopeSamples(S({ bipolar: false }), 400, null, 50);
    assert.ok(uni.every(x => x >= -1 && x <= 1), 'a unipolar wave is drawn on the full height');
});
