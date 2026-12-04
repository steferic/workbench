// The completeness gate. Every component in components/ must pass
// DSM.explore.check with no error. A failure names the fix.
const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');

const vocab = { roles: DSM.tokens.roles.roles, motion: DSM.tokens.motion.tokens };
const clone = o => JSON.parse(JSON.stringify(o));
const codes = c => DSM.explore.check(c).errors.map(e => e.code);
// `DSM_ONLY=a,b` (set by tools/test.js) limits the loops over every component to those names.
const only = process.env.DSM_ONLY ? process.env.DSM_ONLY.split(',') : null;
// `DSM_SHARD=k/n` (set by tools/test.js) takes every n-th component from the k-th, so n processes share the loop.
const [shard, shards] = (process.env.DSM_SHARD || '0/1').split('/').map(Number);
const names = Object.keys(DSM.components).filter((n, i) => (!only || only.includes(n)) && i % shards === shard);

// The check of a component goes through the cache (tools/cache.js): it runs again only when the component, one of its
// children, the tokens or the engine changes.
const cache = require('../tools/cache.js');
// A general theme (`"general": true` in its file) is for every component: each component must pass the contrast checks
// in it too, not only in its own theme. A theme without the flag (neumorphic) is only for the components that name it.
const general = Object.fromEntries(Object.entries(DSM.tokens.themes).filter(([, t]) => t.general).map(([n, t]) => [n, t.roles]));
// A component that holds a component that is not a file (a node card that the canvas builds from the camera app's
// catalog) cannot be checked here: the loop skips it and says so.
const missing = c => { const out = [], seen = new Set(), visit = x => { for (const p of Object.values((x && x.parts) || {})) { const n = p && p.kind === 'child' && p.component; if (!n || seen.has(n)) continue; seen.add(n); if (!DSM.components[n]) out.push(n); else visit(DSM.components[n]); } }; visit(c); return out; };
for (const [name, component] of Object.entries(DSM.components).filter(([n]) => names.includes(n))) {
    if (missing(component).length) { test(`${name}: complete (no error from check)`, t => t.skip('it holds ' + missing(component).join(', ') + ': built from a catalog, not a file')); continue; }
    test(`${name}: complete (no error from check)`, () => {
        const r = cache.checked(DSM, component, { themes: general });
        const text = r.errors.map(e => `${e.code}: ${e.message}\n    fix: ${e.fix}`).join('\n  ');
        assert.equal(r.errors.length, 0, `\n  ${text}`);
        assert.deepEqual(DSM.component.validate(component, vocab), [], 'valid');
    });
}

test('every declaration has a why', () => {
    for (const [name, c] of Object.entries(DSM.components)) {
        for (const key of ['invariants', 'ignore', 'still']) {
            for (const entry of c[key] || []) { assert.ok(entry.why && entry.why.trim().length > 8, `${name}.${key}`); }
        }
    }
});

// ---- each rule fails when its declaration is missing or false

test('a missing invariant is an error', () => {
    const c = clone(DSM.components.toggle);
    c.invariants.pop();
    assert.deepEqual(codes(c), ['impossible-undeclared', 'impossible-undeclared'], 'one for value.on and one for value.off');
});

test('an invariant that a path reaches is an error', () => {
    const c = clone(DSM.components.toggle);
    c.invariants.push({ never: ['value.on', 'interaction.hover'], why: 'This is false on purpose, for the test.' });
    assert.ok(codes(c).includes('invariant-violated'));
});

test('an invariant that matches nothing is an error', () => {
    const c = clone(DSM.components.toggle);
    c.invariants.push({ never: ['value.on', 'value.off'], why: 'Two states of one region never occur together.' });
    assert.deepEqual(codes(c), ['invariant-stale']);
});

test('a missing ignore entry is an error', () => {
    const c = clone(DSM.components.action);
    c.ignore = c.ignore.filter(x => x.event !== 'POINTER_UP');
    assert.deepEqual(codes(c), ['ignore-undeclared']);
});

test('an ignore entry that the machine contradicts is an error', () => {
    const c = clone(DSM.components.action);
    c.ignore.push({ event: 'POINTER_UP', when: 'interaction.pressed', why: 'False: a release fires the action.' });
    assert.ok(codes(c).includes('ignore-contradicted'));
});

test('an ignore entry that matches nothing is an error', () => {
    const c = clone(DSM.components.action);
    c.ignore.push({ event: 'POINTER_UP', when: ['availability.disabled', 'interaction.pressed'], why: 'This state cannot occur.' });
    assert.ok(codes(c).includes('ignore-stale'));
});

test('a state that no look rule names is an error', () => {
    const c = clone(DSM.components.action);
    c.look = c.look.filter(r => r.when !== 'interaction.pressed');
    const found = DSM.explore.check(c).errors.filter(e => e.code === 'unstyled-state');
    assert.deepEqual(found.map(e => e.message.split(' ')[0]).sort(), ['interaction.pressed', 'interaction.rest'], 'two unnamed states in one region cannot be told apart');
});

test('a transition that changes the look needs a motion rule or a still entry', () => {
    const c = clone(DSM.components.action);
    c.still = [];
    assert.deepEqual(codes(c), ['motion-undeclared']);
    const d = clone(DSM.components.action);
    d.motion = d.motion.filter(r => r.from !== 'interaction.hover' || r.to !== 'interaction.rest');
    assert.ok(codes(d).includes('motion-undeclared'));
});

test('a still entry that matches nothing is an error', () => {
    const c = clone(DSM.components.action);
    c.still.push({ event: 'POINTER_UP', to: 'availability.disabled', why: 'This transition does not exist.' });
    assert.deepEqual(codes(c), ['still-stale']);
});

test('a dead motion rule is a warning, not an error', () => {
    const c = clone(DSM.components.action);
    c.motion.push({ event: 'POINTER_UP', from: 'interaction.rest', to: 'interaction.pressed', token: 'hover' });
    const r = DSM.explore.check(c);
    assert.equal(r.errors.length, 0);
    assert.deepEqual(r.warnings.map(w => w.code).filter(c => c !== 'twin-states'), ['motion-dead']);
});

test('validate() needs a why and known names in every declaration', () => {
    const c = clone(DSM.components.toggle);
    c.invariants.push({ never: ['value.nowhere'] });
    c.ignore.push({ event: 'NO_SUCH_EVENT', why: 'x' });
    c.still.push({ why: 'It names nothing.' });
    const p = DSM.component.validate(c, vocab).join('\n');
    assert.match(p, /needs a why/);
    assert.match(p, /unknown state value\.nowhere/);
    assert.match(p, /unknown event NO_SUCH_EVENT/);
    assert.match(p, /still entry needs event, from or to/);
});

test('a scaffold is a valid component that fails the check until it is finished', () => {
    const { scaffold, parseAxes } = require('../tools/new-component.js');
    const c = scaffold('badge', parseAxes(['availability=enabled,disabled', 'interaction=rest,hover']));
    assert.deepEqual(DSM.component.validate(c, vocab), []);
    const found = codes(c);
    assert.ok(found.includes('impossible-undeclared') && found.includes('unstyled-state'));
    assert.ok(!found.includes('no-parts'), 'the scaffold has parts');
    assert.throws(() => parseAxes(['availability=enabled']), /at least 2 states/);
});

test('the check command passes a complete component and names a missing one', () => {
    // The tests above check every component; this one tests the command on two small ones.
    const { checkFile } = require('../tools/check.js');
    for (const name of ['toggle', 'action']) { assert.equal(checkFile(name).errors.length, 0, name); }
    assert.equal(checkFile('no-such-component').errors[0].code, 'no-file');
});

// ---- motion is checked per part

const partsOf = errors => errors.filter(e => e.code === 'motion-undeclared').map(e => /the part (\w+)/.exec(e.message)[1]);

test('a motion rule for one part does not cover another part that the same transition changes', () => {
    const c = clone(DSM.components.control);
    c.motion = c.motion.filter(r => r.part !== 'label');
    const parts = partsOf(DSM.explore.check(c).errors);
    assert.ok(parts.length > 0 && parts.every(p => p === 'label'), `only the label is uncovered: ${parts}`);
});

test('a still entry with a part covers that part only', () => {
    const c = clone(DSM.components.field);
    const entry = c.still.find(s => s.part === 'message');
    assert.ok(entry, 'the field declares a still entry for the message');
    entry.part = 'body';
    const parts = partsOf(DSM.explore.check(c).errors);
    assert.ok(parts.includes('message'), 'the message is no longer covered');
    c.still = c.still.filter(s => s !== entry).concat({ to: 'validation.idle', why: 'A still entry with no part covers every part.' });
    assert.deepEqual(partsOf(DSM.explore.check(c).errors), []);
});

test('a motion rule with part root covers every part', () => {
    const c = clone(DSM.components.toggle);
    c.motion = c.motion.filter(r => !(r.part === 'text' && /VALUE_/.test(r.event || '')));
    assert.ok(partsOf(DSM.explore.check(c).errors).includes('text'));
    c.motion.push({ event: 'VALUE_ON', token: 'snap' }, { event: 'VALUE_OFF', token: 'snap' });
    assert.deepEqual(partsOf(DSM.explore.check(c).errors), []);
});

test('a motion rule for a part that never changes in its transitions is a warning', () => {
    const c = clone(DSM.components.action);
    c.motion.push({ from: 'interaction.rest', to: 'interaction.hover', part: 'text', token: 'hover' });
    const r = DSM.explore.check(c);
    assert.equal(r.errors.length, 0);
    assert.deepEqual(r.warnings.map(w => w.code).filter(c => c !== 'twin-states'), ['motion-idle']);
});

test('an event trace on a part that does not change is not idle', () => {
    const c = DSM.components.action;
    const flash = c.motion.find(r => r.event === 'KEY_ACTIVATE');
    assert.ok(flash, 'the action flashes on a key press, which changes no state');
    assert.equal(DSM.explore.check(c).warnings.filter(w => w.code === 'motion-idle').length, 0);
});

test('validate() rejects a still entry for an unknown part', () => {
    const c = clone(DSM.components.field);
    c.still.push({ to: 'validation.idle', part: 'nowhere', why: 'This part does not exist.' });
    assert.match(DSM.component.validate(c, vocab).join('\n'), /still names unknown part nowhere/);
});

test('a story that no reachable combination has is an error, and a component without stories gets a warning', () => {
    const c = clone(DSM.components.field);
    c.stories.push({ name: 'Impossible', why: 'Empty content cannot be valid.', state: ['content.empty', 'validation.valid'] });
    assert.deepEqual(codes(c), ['story-unreachable']);
    const d = clone(DSM.components.field);
    d.stories = [];
    assert.ok(DSM.explore.check(d).warnings.some(w => w.code === 'no-stories'));
    const e = clone(DSM.components.field);
    e.stories.push(clone(e.stories[0]));
    assert.deepEqual(codes(e), ['story-duplicate']);
});

test('the general themes are the themes that every component passes; the neumorphic theme is not one of them', () => {
    assert.deepEqual(Object.keys(general).sort(), ['daylight', 'ember', 'light', 'midnight']);
    const errors = DSM.explore.check(DSM.components.numbox, { themes: { neumorphic: DSM.tokens.themes.neumorphic.roles } }).errors;
    assert.ok(errors.length && errors.every(e => e.theme === 'neumorphic'), 'a widget of the dark audio theme does not pass in the neumorphic theme: its neu- variant is for that theme');
});

