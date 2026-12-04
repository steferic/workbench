// Elevation: a look property of a box or an arc. The scene holds a number, the web adapter draws it as an SVG filter, and the animator moves it.
const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');

const vocab = { roles: DSM.tokens.roles.roles, motion: DSM.tokens.motion.tokens };
const key = DSM.components['neu-key'];
const sceneOf = (c, events) => { const a = DSM.createMachine(c.machine).start(); for (const e of events || []) { a.send(e); } return { a, scene: DSM.component.scene(c, a) }; };
const item = (s, p) => s.items.find(i => i.part === p);

test('the scene holds the elevation as a number: raised is above flat, inset is below', () => {
    const E = DSM.component.ELEVATIONS;
    assert.ok(E['raised-lg'] > E.raised && E.raised > E['raised-sm'] && E['raised-sm'] > E.flat && E.flat > E['inset-sm'] && E['inset-sm'] > E.inset);
    assert.equal(item(sceneOf(key).scene, 'hit').elevation, E.raised);
    assert.equal(item(sceneOf(key, ['POINTER_ENTER']).scene, 'hit').elevation, E['raised-lg'], 'hover lifts the key');
    assert.equal(item(sceneOf(key, ['POINTER_ENTER', 'POINTER_DOWN']).scene, 'hit').elevation, E['inset-sm'], 'a press sinks it');
    assert.equal(item(DSM.component.scene(DSM.components['neu-knob'], DSM.createMachine(DSM.components['neu-knob'].machine).start()), 'track').elevation, E.inset, 'the groove of a knob is carved');
    assert.equal(item(sceneOf(DSM.components.knob).scene, 'bg').elevation, undefined, 'a component with no elevation is unchanged');
});

test('validation: an unknown level, and a part that cannot have elevation, are errors', () => {
    const bad = JSON.parse(JSON.stringify(key));
    bad.look.push({ part: 'hit', set: { elevation: 'floating' } }, { part: 'label', set: { elevation: 'raised' } });
    const problems = DSM.component.validate(bad, vocab);
    assert.ok(problems.some(p => /elevation to "floating"/.test(p)), problems.join('\n'));
    assert.ok(problems.some(p => /elevation on label/.test(p)), problems.join('\n'));
    assert.deepEqual(DSM.component.validate(key, vocab), []);
});

test('the SVG gives a raised part two shadows and a sunken part two inner shadows, with the colours of the theme', () => {
    const theme = DSM.tokens.themes.neumorphic.roles;
    // A raised body, as on a neumorphic card
    const node = { schema: 'dsm-component-v1', name: 'raised-card', machine: { id: 'raised-card', initial: 'idle', states: { idle: {} } }, size: { w: 120, h: 60 },
        parts: { body: { kind: 'box', rect: [0, 0, 120, 60], radius: 'panel' } }, look: [{ part: 'body', set: { fill: 'surface.device', elevation: 'raised-lg', radius: 10 } }], motion: [] };
    const svg = DSM.web.svg(sceneOf(node).scene, { color: r => theme[r], idPrefix: 't1' });
    assert.match(svg, /<filter id="t1-body"/);
    assert.match(svg, /style="[^"]*filter:url\(#t1-body\)/);
    const raised = /<filter id="t1-body".*?<\/filter>/.exec(svg)[0];
    assert.ok(raised.includes('dx="-') && raised.includes(theme['shadow.highlight']) && raised.includes(theme['shadow.drop']));
    assert.ok(!raised.includes('feComponentTransfer'), 'a raised part casts its shadows outside');
    const well = DSM.components['neu-well'];
    const svg2 = DSM.web.svg(sceneOf(well).scene, { color: r => theme[r], idPrefix: 't2' });
    assert.ok(/<filter id="t2-hit".*feComponentTransfer.*<\/filter>/.test(svg2), 'a sunken part is cut from the inverse of its shape');
    assert.match(svg, /overflow:visible/);
    assert.ok(!/<filter/.test(DSM.web.svg(sceneOf(DSM.components.knob).scene)), 'no elevation, no filter');
});

test('two SVGs on a page can have filters that do not meet: the id follows idPrefix', () => {
    const a = DSM.web.svg(sceneOf(key).scene, { idPrefix: 'a' }), b = DSM.web.svg(sceneOf(key).scene, { idPrefix: 'b' });
    assert.ok(a.includes('id="a-hit"') && b.includes('id="b-hit"') && !a.includes('id="b-hit"'));
    assert.equal(DSM.web.svg(sceneOf(key).scene, { idPrefix: 'a' }), a, 'the same scene is the same string');
});

test('the animator moves the elevation: a press sinks the key on a spring, and it arrives', () => {
    const theme = DSM.tokens.themes.neumorphic.roles;
    const a = DSM.createMachine(key.machine).start();
    const scene = () => DSM.component.scene(key, a);
    const drawn = {};
    const anim = DSM.web.animator({ rgba: DSM.web.rgbaFrom(theme), draw: (part, it) => { drawn[part] = it; } });
    a.send('POINTER_ENTER');
    anim.snap(scene(), 0);
    const lifted = anim.value('hit', 'elevation');
    a.send('POINTER_DOWN');
    anim.go(scene(), DSM.component.motionFor(key, a), 0);
    const seen = [];
    for (let t = 16; t < 600; t += 16) { anim.step(t); seen.push(anim.value('hit', 'elevation')); }
    const sunk = DSM.component.ELEVATIONS['inset-sm'];
    assert.ok(seen[0] < lifted && seen[0] > sunk, `the first frame is between: ${seen[0]}`);
    assert.ok(Math.abs(seen[seen.length - 1] - sunk) < 1e-6, 'it arrives');
    assert.ok(drawn.hit.shadow.hi && drawn.hit.shadow.dr, 'the drawn item holds the shadow colours');
});

test('the font of a theme reaches the text, and the theme gives the two shadow roles', () => {
    const theme = DSM.tokens.themes.neumorphic;
    assert.match(theme.font, /JetBrains Mono.*ui-monospace.*Menlo.*monospace/);
    const svg = DSM.web.svg(sceneOf(key).scene, { font: theme.font });
    assert.ok(svg.includes(theme.font.replace(/'/g, '&#39;')) || svg.includes(theme.font), 'text uses the theme font');
    for (const t of Object.values(DSM.tokens.themes)) { assert.ok(t.roles['shadow.highlight'] && t.roles['shadow.drop']); }
    assert.ok(DSM.tokens.roles.roles['shadow.highlight'] && DSM.tokens.roles.roles['shadow.drop']);
    const maxRoles = require('../adapters/max/roles.json').roles;
    assert.ok(maxRoles['shadow.highlight'] && maxRoles['shadow.drop'], 'Max binds the roles (and draws no elevation)');
});

test('a part with surface "button" gets the layered key shadows; raised and sunken differ', () => {
    const raised = DSM.web.svg(sceneOf(key).scene, { idPrefix: 'k' });
    assert.match(raised, /<feMorphology[^>]*operator="erode"/, 'the tight shadows use a negative spread');
    assert.equal((raised.match(/<feOffset in="o?g?[0-9a-zA-Z]*" dx="[0-9.]+" dy="[0-9.]+" result="o\d"/g) || []).length >= 5, true, '5 drop shadows and a hairline');
    const down = DSM.web.svg(sceneOf(key, ['POINTER_ENTER', 'POINTER_DOWN']).scene, { idPrefix: 'k' });
    assert.doesNotMatch(down.split('</defs>')[0], /feMorphology/, 'a pressed key holds soft shadows inside, no drops');
});

test('the knob has the surface of the keys: the same shadows and the same fill', () => {
    const knob = DSM.components['neu-knob'];
    const scene = DSM.component.scene(knob, DSM.createMachine(knob.machine).start());
    assert.equal(scene.items.find(i => i.part === 'bg').surface, 'button');
    assert.equal(scene.items.find(i => i.part === 'bg').fill, 'surface.raised', 'the cap is the colour of a key');
    assert.match(DSM.web.svg(scene, { idPrefix: 'n' }), /feMorphology/);
});

test('the tune numbers change the key shadows, and 1 is the built-in look', () => {
    const T = DSM.web.tune, draw = () => DSM.web.svg(sceneOf(key).scene, { idPrefix: 'u' });
    const base = draw();
    try {
        T.button.depth = 2;
        assert.notEqual(draw(), base, 'a deeper key has other shadows');
    } finally { T.button.depth = 1; }
    assert.equal(draw(), base, 'back at 1 it is the same string');
});

test('the stage embeds DialKit and the Tune panel', () => {
    const html = require('../adapters/web/stage.js').build();
    assert.match(html, /createDialRoot/);
    assert.match(html, /tunePanel/);
});
