// design-state-machine / audio-device kit: the LFO, after Ableton's LFO device.
//
// The math of the LFO, as one pure function of settings and time. It is a port of
// the LFO node of a camera app (its processor, chain/processors/lfo.ts),
// which follows Ableton's LFO. A display and an engine that both call outputAt()
// show and apply the same value: nothing here has state or reads a clock.
// Hold is the one control with memory; the host applies it.
//
//   const s = DSM.lfo.settings({ waveform: 'triangle', rate: 2 });
//   DSM.lfo.outputAt(s, timeMs, clock).value     -1..1 (bipolar) or 0..1
//
// A classic script with no imports, like the core files.
var DSM = (function (DSM) {
    'use strict';

    // Cycles per beat for each sync division. Bars assume 4 beats a bar; T is a triplet.
    const DIVISIONS = [
        { value: '8bar', label: '8 bars', cyclesPerBeat: 1 / 32 },
        { value: '4bar', label: '4 bars', cyclesPerBeat: 1 / 16 },
        { value: '2bar', label: '2 bars', cyclesPerBeat: 1 / 8 },
        { value: '1bar', label: '1 bar', cyclesPerBeat: 1 / 4 },
        { value: '1/2', label: '1/2', cyclesPerBeat: 1 / 2 },
        { value: '1/4', label: '1/4', cyclesPerBeat: 1 },
        { value: '1/4T', label: '1/4 T', cyclesPerBeat: 1.5 },
        { value: '1/8', label: '1/8', cyclesPerBeat: 2 },
        { value: '1/8T', label: '1/8 T', cyclesPerBeat: 3 },
        { value: '1/16', label: '1/16', cyclesPerBeat: 4 }
    ];

    const WAVEFORMS = [
        { value: 'sine', label: 'Sine' },
        { value: 'triangle', label: 'Triangle' },
        { value: 'sawtooth', label: 'Saw Up' },
        { value: 'sawdown', label: 'Saw Down' },
        { value: 'square', label: 'Square' },
        { value: 'random', label: 'Random' },
        { value: 'binary', label: 'Binary Noise' }
    ];

    const HZ_MIN = 0.01, HZ_MAX = 30;
    /** The Rate knob sweeps Hz on a log scale, 0.01 to 30 Hz. */
    const hzToKnob = hz => Math.log(Math.max(HZ_MIN, hz) / HZ_MIN) / Math.log(HZ_MAX / HZ_MIN);
    const knobToHz = k => Math.round(HZ_MIN * Math.pow(HZ_MAX / HZ_MIN, k) * 100) / 100;

    function cyclesPerBeat(division, beatsPerBar) {
        const d = DIVISIONS.find(x => x.value === division);
        if (!d) { return 0; }
        // Bar divisions are stored for 4/4; rescale for another meter.
        return /bar$/.test(d.value) ? d.cyclesPerBeat * (4 / (beatsPerBar || 4)) : d.cyclesPerBeat;
    }

    const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);

    // The settings of an LFO, with Ableton's defaults. A saved chain from before Rate and
    // Sync were two controls kept the choice in `sync` alone ('free' or a division).
    function settings(params) {
        const p = params || {};
        const sync = typeof p.sync === 'string' ? p.sync : 'free';
        const rateMode = p.rateMode === 'hz' || p.rateMode === 'sync' ? p.rateMode : (sync !== 'free' ? 'sync' : 'hz');
        return {
            waveform: typeof p.waveform === 'string' ? p.waveform : 'sine',
            rate: num(p.rate, 1),
            x10: p.x10 === true,
            rateMode,
            division: sync !== 'free' ? sync : '1bar',
            depth: num(p.depth, 1),
            offset: num(p.offset, 0),
            phase: num(p.phase, 0),
            shape: num(p.shape, 0),
            steps: Math.round(num(p.steps, 0)),
            jitter: num(p.jitter, 0),
            smooth: num(p.smooth, 0),
            bipolar: p.bipolar !== false,
            hold: p.hold === true,
            mode: p.mode === 'remap' ? 'remap' : 'mod',
            origin: num(p.origin, 0),
            originBeat: num(p.originBeat, 0)
        };
    }

    // Cycle position; a whole number is the start of a cycle. `clock` is { running, beat, beatsPerBar } or null.
    function cycleAt(s, timeMs, clock) {
        if (s.rateMode === 'sync' && clock && clock.running) {
            return (clock.beat - s.originBeat) * cyclesPerBeat(s.division, clock.beatsPerBar) + s.phase / 360;
        }
        return (timeMs - s.origin) * 0.001 * s.rate * (s.x10 ? 10 : 1) + s.phase / 360;
    }

    // Deterministic noise in -1..1 for an integer index.
    function hashSigned(i) {
        const h = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
        return (h - Math.floor(h)) * 2 - 1;
    }

    const JITTER_STEPS = 16;   // jitter segments a cycle
    const SMOOTH_SPAN = 0.5;   // at 100 % Smooth the average spans half a cycle
    const SMOOTH_TAPS = 12;

    // The waveform at cycle position t, in -1..1.
    function waveAt(waveform, t) {
        const frac = t - Math.floor(t);
        switch (waveform) {
            case 'triangle': return frac < 0.5 ? frac * 4 - 1 : 3 - frac * 4;
            case 'square': return frac < 0.5 ? 1 : -1;
            case 'sawtooth': return frac * 2 - 1;
            case 'sawdown': return 1 - frac * 2;
            case 'binary': return hashSigned(Math.floor(t) + 104729) >= 0 ? 1 : -1;
            case 'random': return hashSigned(Math.floor(t));
            default: return Math.sin(frac * Math.PI * 2);
        }
    }

    // Waveform, Steps, Shape and Jitter at a cycle position, in -1..1.
    function shapedAt(s, c) {
        let at = c;
        if (s.steps >= 2) {
            const whole = Math.floor(c);
            at = whole + Math.floor((c - whole) * s.steps) / s.steps;
        }
        let v = waveAt(s.waveform, at);
        if (s.shape > 0) { v = Math.sign(v) * Math.pow(Math.abs(v), 1 / (1 + 4 * s.shape)); }
        if (s.jitter > 0) { v += s.jitter * hashSigned(Math.floor(c * JITTER_STEPS) + 7919); }
        return Math.max(-1, Math.min(1, v));
    }

    // The output at a moment: { value, cycle }. `value` is -1..1 when bipolar, 0..1 when not.
    // Smooth is an average over the stretch before the moment, not a filter with memory,
    // so a display can evaluate any moment and get the engine's value.
    function outputAt(s, timeMs, clock) {
        const cycle = cycleAt(s, timeMs, clock);
        let v;
        if (s.smooth > 0) {
            const span = s.smooth * SMOOTH_SPAN;
            let sum = 0;
            for (let k = 0; k < SMOOTH_TAPS; k++) { sum += shapedAt(s, cycle - (span * k) / (SMOOTH_TAPS - 1)); }
            v = sum / SMOOTH_TAPS;
        } else {
            v = shapedAt(s, cycle);
        }
        const value = s.bipolar
            ? Math.max(-1, Math.min(1, v * s.depth + s.offset))
            : Math.max(0, Math.min(1, ((v + 1) / 2) * s.depth + s.offset));
        return { value, cycle };
    }

    // What the scope draws: `n` samples across a window that ends now, oldest first, in -1..1
    // (an unipolar output is drawn on the same full height). Holds are drawn flat by the host.
    function scopeSamples(s, nowMs, clock, n) {
        const synced = s.rateMode === 'sync' && clock && clock.running && clock.bpm > 0;
        const msPerBeat = synced ? 60000 / clock.bpm : 0;
        const cyclesPerMs = synced ? cyclesPerBeat(s.division, clock.beatsPerBar) / msPerBeat : (s.rate * (s.x10 ? 10 : 1)) / 1000;
        const win = cyclesPerMs > 0 ? Math.min(8000, Math.max(400, 2 / cyclesPerMs)) : 2000;
        const out = [];
        for (let i = 0; i < n; i++) {
            const t = nowMs - ((n - 1 - i) / (n - 1)) * win;
            const c = synced ? { running: true, beat: clock.beat - (nowMs - t) / msPerBeat, beatsPerBar: clock.beatsPerBar } : null;
            const v = outputAt(s, t, c).value;
            out.push(s.bipolar ? v : v * 2 - 1);
        }
        return out;
    }

    DSM.lfo = { DIVISIONS, WAVEFORMS, hzToKnob, knobToHz, cyclesPerBeat, settings, cycleAt, waveAt, outputAt, scopeSamples };
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('../../core/machine.js') : {}));

if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
