const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');

const { motion, contrast, tokens } = DSM;
const T = tokens.motion.tokens;

test('every motion token resolves in every mode, with a known curve', () => {
    for (const [name, token] of Object.entries(T)) {
        if (motion.isSpring(token)) { continue; }
        for (const mode of motion.MODES) {
            const t = motion.resolve(token, mode);
            assert.ok(motion.CURVES[t.curve], `${name}/${mode}: curve ${t.curve}`);
            assert.ok(t.unit === 'ms' || t.unit === 'beat', `${name}: unit`);
        }
    }
});

test('static mode removes every decorative transition', () => {
    for (const [name, token] of Object.entries(T)) {
        const t = motion.resolve(token, 'static');
        if (motion.isSpring(token)) { assert.equal(t.time, 0, `${name}: a static spring arrives at once`); continue; }
        if (t.period) {
            assert.equal(t.curve, 'hold', `${name}: a periodic token must hold in static mode`);
        } else {
            assert.equal(t.duration, 0, `${name}: static duration`);
        }
    }
});

test('a flash starts at full and decays to nothing; static shows no trace', () => {
    assert.equal(motion.progress(T.flash, 0), 1);
    assert.ok(motion.progress(T.flash, 90) < 0.2);
    assert.equal(motion.progress(T.flash, 180), 0);
    assert.equal(motion.progress(T.flash, 0, 'static'), 0);
});

test('settle eases to 1 and is done at its duration', () => {
    assert.equal(motion.progress(T.settle, 0), 0);
    assert.equal(motion.progress(T.settle, 100), 1);
    assert.equal(motion.done(T.settle, 100), true);
    assert.equal(motion.progress(T.settle, 0, 'reduced'), 1);
});

test('a beat pulse follows beat position, not time', () => {
    assert.equal(motion.phase(T['pulse-beat'], 0), 0);
    assert.equal(motion.phase(T['pulse-beat'], 0.5), 1);
    assert.ok(Math.abs(motion.phase(T['pulse-beat'], 3.0)) < 1e-9);
    assert.equal(motion.phase(T['pulse-beat'], 0.25, 'static'), 1);
});

test('the learn blink matches Live: 200 ms on, 200 ms off', () => {
    assert.equal(motion.phase(T['blink-learn'], 0), 1);
    assert.equal(motion.phase(T['blink-learn'], 199), 1);
    assert.equal(motion.phase(T['blink-learn'], 200), 0);
    assert.equal(motion.phase(T['blink-learn'], 400), 1);
});

test('a tween that is retargeted starts from where it is, not where it was going', () => {
    const tw = new motion.Tween(0);
    tw.set(1, T.settle, 0);
    const mid = tw.value(50);
    tw.set(0, T.settle, 50);
    assert.ok(Math.abs(tw.value(50) - mid) < 1e-9);
    assert.equal(tw.value(150), 0);
    assert.equal(tw.settled(150), true);
});

test('contrast: black on white is 21, a colour on itself is 1, alpha composites', () => {
    assert.equal(Math.round(contrast.ratio('#000', '#fff')), 21);
    assert.equal(contrast.ratio('#777777', '#777777'), 1);
    assert.ok(contrast.ratio('#ffffff80', '#000000') < contrast.ratio('#ffffff', '#000000'));
});

test('the fallback palette passes every contrast pair', () => {
    const theme = {};
    for (const [role, r] of Object.entries(tokens.roles.roles)) { theme[role] = r.fallback; }
    const fails = contrast.check(theme, tokens.roles.contrast).filter(r => !r.pass);
    assert.deepEqual(fails.map(f => `${f.fg} on ${f.bg}: ${f.ratio}`), []);
});

test('every contrast pair names known roles', () => {
    for (const p of tokens.roles.contrast) {
        assert.ok(tokens.roles.roles[p.fg], p.fg);
        assert.ok(tokens.roles.roles[p.bg], p.bg);
    }
});

test('a spring arrives in about its time, and a bouncy one overshoots then settles', () => {
    const run = (token, ms) => { const s = new motion.Spring(0); s.set(1, token); let peak = 0; for (let t = 0; t < ms; t += 1000 / 60) { peak = Math.max(peak, s.step(1000 / 60)); } return { s, peak }; };
    const settle = run(T['spring-settle'], 600);
    assert(settle.peak <= 1 + 1e-6, 'no overshoot');
    assert(settle.s.settled(), 'settled well within 600 ms');
    const pop = run(T['spring-pop'], 1500);
    assert(pop.peak > 1.02, `overshoots: ${pop.peak}`);
    assert(pop.s.settled(1e-2), 'then settles');
});

test('a spring is the same at 30 and 60 fps, and Static jumps', () => {
    const at = fps => { const s = new motion.Spring(0); s.set(1, T['spring-pop']); for (let i = 0; i < fps * 0.1; i++) { s.step(1000 / fps); } return s.value; };
    assert(Math.abs(at(30) - at(60)) < 1e-9, `${at(30)} vs ${at(60)}`);
    const s = new motion.Spring(0); s.set(1, T['spring-panel'], 'static');
    assert.equal(s.value, 1);
});

test('a retargeted spring keeps its momentum', () => {
    const s = new motion.Spring(0);
    s.set(1, T['spring-settle']);
    for (let i = 0; i < 3; i++) { s.step(1000 / 60); }
    const v = s.velocity;
    s.set(2, T['spring-settle']);
    assert(s.velocity === v && v > 0, 'the speed carries into the new move');
});

test('a theme gives a colour to every role, and passes the contrast pairs', () => {
    for (const [name, theme] of Object.entries(tokens.themes)) {
        assert.deepEqual(Object.keys(tokens.roles.roles).filter(r => !theme.roles[r]), [], `${name}: every role has a colour`);
        assert.deepEqual(Object.keys(theme.roles).filter(r => !tokens.roles.roles[r]), [], `${name}: no unknown role`);
        const fails = contrast.check(theme.roles, tokens.roles.contrast).filter(r => !r.pass);
        assert.deepEqual(fails.map(f => `${f.fg} on ${f.bg}: ${f.ratio}`), [], name);
    }
});

test('the shake curve swings both ways and ends at rest', () => {
    const f = motion.curve('shake');
    assert.equal(f(0), 0);
    assert.equal(f(1), 0);
    const samples = Array.from({ length: 40 }, (_, i) => f(i / 40));
    assert.ok(Math.max(...samples) > 0.5 && Math.min(...samples) < -0.5);
    assert.ok(Math.abs(f(0.95)) < 0.1, 'it dies away');
    assert.equal(motion.progress(T.shake, 0, 'static'), 0);
});
