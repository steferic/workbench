// design-state-machine: motion tokens.
//
// A motion token states the intent of a movement: how long it takes, which
// curve it follows, and what it becomes in the Reduced and Static display
// modes. The core does the arithmetic only. It never reads a clock: the host
// passes elapsed milliseconds, or a beat phase for a token whose unit is "beat".
//
// A token is a curve (duration + curve) or a spring ({ kind: "spring", time,
// bounce }). A spring has momentum: retargeted mid-move it carries its speed
// into the new move instead of restarting a curve, and it can overshoot and
// settle. time is about how long it takes to arrive (s); bounce is 0 (no
// overshoot) to 0.9 (very springy). Springs are pmndrs/math's exact
// integrator (DSM.pm.spring), so they are correct at any frame rate.
var DSM = (function (DSM) {
    'use strict';

    const MODES = ['full', 'reduced', 'static'];

    // Every curve maps progress 0..1 to output 0..1, except where noted.
    const CURVES = {
        linear: t => t,
        'out-quad': t => 1 - (1 - t) * (1 - t),
        'out-cubic': t => 1 - Math.pow(1 - t, 3),
        'in-out-cubic': t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
        'out-expo': t => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
        // An event trace: full at onset, falling to about 1% at the end.
        decay: t => (t >= 1 ? 0 : Math.exp(-4.6 * t)),
        // A periodic swell for a waiting state: 0 at the boundary, 1 halfway.
        pulse: t => 0.5 - 0.5 * Math.cos(2 * Math.PI * t),
        // On for the first half of each period, off for the second: a blink.
        square: t => (t < 0.5 ? 1 : 0),
        // A shake: swings both ways and dies away. Output is -1..1, so it is a
        // trace (an offset that a host scales), not a progress.
        shake: t => (t >= 1 ? 0 : (1 - t) * Math.sin(6 * Math.PI * t)),
        // Holds the end value; what a periodic token becomes when motion is off.
        hold: () => 1,
        step: t => (t >= 1 ? 1 : 0)
    };

    // The token as it applies in one display mode. A mode override replaces
    // only the fields it names.
    function resolve(token, mode) {
        if (!token) { throw new Error('motion: no token'); }
        const m = mode || 'full';
        if (MODES.indexOf(m) < 0) { throw new Error(`motion: unknown mode ${m}`); }
        const base = Object.assign({ duration: 0, curve: 'linear', unit: 'ms' }, token);
        delete base.reduced;
        delete base.static;
        return m === 'full' ? base : Object.assign(base, token[m] || {});
    }

    function curve(name) {
        const fn = CURVES[name];
        if (!fn) { throw new Error(`motion: unknown curve ${name}`); }
        return fn;
    }

    // Progress of a one-shot token, `elapsed` ms after it started. A zero
    // duration is an immediate change: the end value at once.
    function progress(token, elapsed, mode) {
        const t = resolve(token, mode);
        if (t.unit !== 'ms') { throw new Error('motion: progress() needs a token in ms; use phase()'); }
        const onset = t.onset || 0;
        if (elapsed < onset) { return curve(t.curve)(0); }
        if (!t.duration) { return curve(t.curve)(1); }
        return curve(t.curve)(Math.max(0, Math.min(1, (elapsed - onset) / t.duration)));
    }

    function done(token, elapsed, mode) {
        const t = resolve(token, mode);
        return t.unit !== 'ms' ? false : elapsed >= (t.onset || 0) + (t.duration || 0);
    }

    // Output of a periodic token at a position in beats (or ms), so a pulse
    // can follow the tempo instead of the wall clock.
    function phase(token, position, mode) {
        const t = resolve(token, mode);
        const period = t.period || 1;
        const p = ((position % period) + period) % period / period;
        return curve(t.curve)(p);
    }

    // A value that moves toward a target along a token. The host calls
    // value(now) when it draws; nothing here schedules a frame.
    class Tween {
        constructor(value) {
            this.from = value;
            this.to = value;
            this.start = 0;
            this.token = null;
            this.mode = 'full';
        }
        set(to, token, now, mode) {
            this.from = this.token ? this.value(now) : this.to;
            this.to = to;
            this.token = token;
            this.start = now;
            this.mode = mode || 'full';
        }
        value(now) {
            if (!this.token) { return this.to; }
            const k = progress(this.token, now - this.start, this.mode);
            return this.from + (this.to - this.from) * k;
        }
        settled(now) {
            return !this.token || done(this.token, now - this.start, this.mode);
        }
    }

    function isSpring(token) { return !!token && token.kind === 'spring'; }

    // A value that follows its target on a spring token. step(dt) once per
    // frame with the elapsed ms; value is the current value. In a mode whose
    // time is 0 (Static), it arrives at once.
    class Spring {
        constructor(value) {
            this.state = DSM.pm.spring.create(value === undefined ? 0 : value);
            this.target = this.state.value;
            this.token = null;
            this.mode = 'full';
        }
        get value() { return this.state.value; }
        get velocity() { return this.state.velocity; }
        set(target, token, mode) {
            this.target = target;
            this.token = token;
            this.mode = mode || 'full';
            if (this.params().time <= 0) { this.jump(target); }
        }
        jump(value) { this.state.value = value; this.state.velocity = 0; this.target = value; }
        params() {
            const t = this.token ? resolve(this.token, this.mode) : { time: 0, bounce: 0 };
            return { time: Number(t.time) || 0, bounce: Math.max(0, Math.min(0.95, Number(t.bounce) || 0)) };
        }
        step(dtMs) {
            const p = this.params();
            if (p.time <= 0) { this.jump(this.target); return this.state.value; }
            DSM.pm.spring.update(this.state, this.target, p.time, 1 - p.bounce, Math.max(0, dtMs) / 1000);
            return this.state.value;
        }
        settled(eps) {
            const e = eps === undefined ? 1e-3 : eps;
            return Math.abs(this.state.value - this.target) < e && Math.abs(this.state.velocity) < e;
        }
    }

    DSM.motion = { MODES, CURVES, resolve, curve, progress, done, phase, Tween, Spring, isSpring };
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('./machine.js') : {}));

if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
