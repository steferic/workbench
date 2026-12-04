// The animator, on a fake clock. `draw` records what the page would paint.
const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');

const component = DSM.components['email-signup'];
const machine = DSM.createMachine(component.machine);
const rgba = DSM.web.rgbaFrom(DSM.tokens.themes.light.roles);

function rig(mode) {
    const drawn = {};
    const anim = DSM.web.animator({ rgba, mode: () => mode || 'full', draw: (part, item, extra) => { drawn[part] = { item, extra }; } });
    const actor = machine.start();
    const scene = () => DSM.component.scene(component, actor);
    let now = 0;
    anim.snap(scene(), now);
    const send = (...events) => { for (const e of events) { actor.send(e); } anim.go(scene(), DSM.component.motionFor(component, actor), now); };
    const run = (ms, each) => { const end = now + ms; while (now < end) { now += 16; anim.step(now); if (each) { each(now); } } };
    return { anim, actor, drawn, send, run, now: () => now };
}

test('the button becomes a circle on a spring: it moves, does not jump, and arrives', () => {
    const r = rig();
    r.send('INPUT_VALID');
    r.run(100);
    assert.equal(r.anim.value('button', 'w'), 324, 'nothing moves yet');
    r.send('SUBMIT');
    const widths = [];
    r.run(2000, () => widths.push(r.anim.value('button', 'w')));
    assert.ok(widths[0] < 324 && widths[0] > 46, `the first frame is in between: ${widths[0]}`);
    assert.equal(widths[widths.length - 1], 46, 'it arrives at the circle');
    assert.ok(Math.min(...widths) < 46 && Math.min(...widths) > 30, 'it overshoots a little, as a soft spring does');
    assert.ok(widths.every(Number.isFinite));
    assert.equal(Math.round(r.anim.value('button', 'radius')), 23);
    const steps = widths.slice(1).map((w, i) => Math.abs(w - widths[i]));
    assert.ok(Math.max(...steps) < 60, 'no frame jumps across the whole move');
});

test('a colour moves through the colours in between', () => {
    const r = rig();
    r.send('INPUT_VALID');
    r.run(50);
    r.send('POINTER_ENTER');
    const seen = [];
    r.run(2000, () => seen.push(r.anim.value('button', 'fill.r')));
    const from = rgba('state.on')[0], to = rgba('text.surface-quiet')[0];
    assert.ok(seen.some(v => v > from + 1 && v < to - 1), 'a value between the two colours is shown');
    assert.equal(seen[seen.length - 1], to, 'and it ends on the target');
});

test('text fades out, is replaced at the middle, and fades in', () => {
    const r = rig();
    r.send('INPUT_VALID');
    r.run(50);
    r.send('SUBMIT');
    r.run(600);
    r.send('SUBMIT_OK');
    assert.equal(r.anim.text('title'), 'Stay in the loop');
    const opacity = [];
    let swappedAt = null;
    r.run(700, t => {
        opacity.push(r.drawn.title.extra.opacity);
        if (swappedAt === null && r.anim.text('title') === "You're on the list") { swappedAt = opacity.length; }
    });
    assert.ok(Math.min(...opacity) < 0.15, 'it fades nearly out');
    assert.ok(swappedAt > 2 && swappedAt < opacity.length - 2, 'the text is replaced in the middle');
    assert.ok(opacity[opacity.length - 1] > 0.99, 'and it is back at full');
    const dip = opacity.indexOf(Math.min(...opacity));
    assert.ok(Math.abs(dip - swappedAt) <= 3, 'the swap happens at the lowest opacity');
});

test('text that nobody can see is replaced at once', () => {
    const r = rig();
    r.send('INPUT_INVALID', 'BLUR');
    r.run(20);
    assert.equal(r.anim.text('message'), DSM.components['email-signup'].slots.msgInvalid);
    assert.ok(!r.drawn.message.extra.opacity || r.drawn.message.extra.opacity <= 1);
});

test('a rejection shakes the card, then it rests', () => {
    const r = rig();
    r.send('INPUT_INVALID', 'SUBMIT');
    assert.ok(r.actor.matches('submission.rejected'));
    const xs = [];
    r.run(700, () => xs.push(r.drawn.card.extra.shakeX || 0));
    assert.ok(Math.max(...xs) > 3 && Math.min(...xs) < -3, 'it swings both ways');
    assert.equal(xs[xs.length - 1], 0, 'it rests');
    assert.ok(r.drawn.title.extra.shakeX === undefined || r.drawn.title.extra.shakeX === 0);
});

test('the arc turns while it shows, and holds still in Static mode', () => {
    const r = rig();
    r.send('INPUT_VALID', 'SUBMIT');
    r.run(400);
    const a = r.drawn.wait.extra.angle;
    r.run(100);
    assert.notEqual(r.drawn.wait.extra.angle, a, 'it turns');
    const s = rig('static');
    s.send('INPUT_VALID', 'SUBMIT');
    s.run(100);
    const b = s.drawn.wait.extra.angle;
    s.run(100);
    assert.equal(s.drawn.wait.extra.angle, b, 'it holds');
});

test('in Static mode every change arrives at once, and no trace plays', () => {
    const r = rig('static');
    r.send('INPUT_VALID', 'SUBMIT');
    r.run(16);
    assert.equal(r.anim.value('button', 'w'), 46);
    assert.equal(r.anim.value('button', 'fill.r'), rgba('state.on')[0]);
    r.send('SUBMIT_OK');
    r.run(16);
    assert.equal(r.anim.text('title'), "You're on the list");
    assert.equal(r.anim.value('check', 'reveal'), 1);
    const q = rig('static');
    q.send('INPUT_INVALID', 'SUBMIT');
    q.run(16);
    assert.ok(!q.drawn.card.extra.shakeX);
});

test('a move that changes course in the middle keeps its place and its speed', () => {
    const r = rig();
    r.send('INPUT_VALID');
    r.run(50);
    r.send('SUBMIT');
    r.run(160);
    const mid = r.anim.value('button', 'w');
    assert.ok(mid < 324 && mid > 46, 'it is in the middle of the move');
    r.send('SUBMIT_FAIL');
    const before = r.anim.value('button', 'w');
    r.run(16);
    const after = r.anim.value('button', 'w');
    assert.ok(Math.abs(after - before) < 30, 'no jump when the target changes');
    r.run(3000);
    assert.equal(r.anim.value('button', 'w'), 324, 'and it ends at the new target');
});

test('step() says when the animation is over, so a page can stop its frame loop', () => {
    const r = rig();
    r.send('INPUT_VALID');
    r.run(200);
    let busy = true;
    for (let i = 0; i < 100 && busy; i++) { busy = r.anim.step(r.now() + 16 * (i + 1)); }
    assert.equal(busy, false, 'nothing moves in a still form');
    r.send('SUBMIT');
    assert.equal(r.anim.step(r.now() + 16), true);
});
