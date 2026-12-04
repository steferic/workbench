const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');

const explore = name => DSM.explore(DSM.createMachine(DSM.components[name].machine));

test('explore: the toggle has 24 combinations and 14 of them are reachable', () => {
    const r = explore('toggle');
    assert.equal(r.product.length, 24);
    assert.equal(r.reachable.length, 14);
    assert.equal(r.reachable.length + r.unreachable.length, r.product.length);
});

test('explore: a disabled toggle never reaches hover, pressed or focus', () => {
    const r = explore('toggle');
    assert.ok(r.unreachable.length > 0);
    for (const k of r.unreachable) {
        assert.match(k, /availability\.disabled/);
        assert.match(k, /interaction\.(hover|pressed)|focus\.focused/);
    }
});

test('explore: every edge and every ignored pair is a reachable combination and a known event', () => {
    // A component that passed before with the same inputs is not explored again (tools/cache.js).
    const cache = require('../tools/cache.js'), SELF = require('fs').readFileSync(__filename, 'utf8');
    for (const name of Object.keys(DSM.components)) {
        const KEY = cache.key(DSM, DSM.components[name], 'explore-edges', SELF);
        if (cache.passed(KEY)) continue;
        const r = explore(name);
        const keys = new Set(r.reachable.map(c => c.key));
        for (const e of r.edges) { assert.ok(keys.has(e.from) && keys.has(e.to), name); }
        for (const e of r.ignored) { assert.ok(keys.has(e.from) && r.events.includes(e.event), name); }
        assert.equal(r.edges.length + r.ignored.length, r.reachable.length * r.events.length, name);
        cache.pass(KEY);
    }
});

test('explore: actorAt puts an actor in the named configuration', () => {
    const m = DSM.createMachine(DSM.components.control.machine);
    const r = DSM.explore(m);
    for (const cfg of r.reachable) {
        const a = DSM.explore.actorAt(m, cfg);
        for (const p of cfg.atomics) { assert.equal(a.matches(p), true, cfg.key); }
    }
});

test('explore: a guard from the caller is honoured', () => {
    const spec = { id: 'g', initial: 'a', states: { a: { on: { GO: { target: 'b', guard: 'open' } } }, b: {} } };
    const shut = DSM.explore(DSM.createMachine(spec), { impl: { guards: { open: () => false } } });
    assert.deepEqual(shut.unreachable, ['b']);
    const open = DSM.explore(DSM.createMachine(spec), { impl: { guards: { open: () => true } } });
    assert.deepEqual(open.unreachable, []);
});

test('audit: the toggle has twins, silent transitions and no unstyled non-base state', () => {
    const a = DSM.explore.audit(DSM.components.toggle);
    assert.equal(a.unstyled.filter(u => !u.base).length, 0);
    assert.ok(a.unstyled.every(u => u.base), 'one unnamed state in a region is its base look');
    assert.ok(a.silent.length > 0, 'ENABLE and POINTER_LEAVE declare no motion');
    for (const g of a.twins) { assert.ok(g.length > 1); }
});

test('audit: two unnamed states in one region are both reported', () => {
    const c = JSON.parse(JSON.stringify(DSM.components.action));
    c.look = c.look.filter(r => r.when !== 'interaction.pressed');
    const a = DSM.explore.audit(c);
    assert.deepEqual(a.unstyled.filter(u => !u.base).map(u => u.state).sort(), ['interaction.pressed', 'interaction.rest']);
});

// The explorer must work on nested states, history and parallel regions together.
const NESTED = {
    id: 'nested', type: 'parallel',
    states: {
        panel: {
            initial: 'closed',
            states: {
                closed: { on: { OPEN: 'open' } },
                open: { initial: 'a', on: { CLOSE: 'closed' }, states: { a: { on: { NEXT: 'b' } }, b: { on: { NEXT: 'a' } }, hist: { type: 'history' } } }
            }
        },
        mode: { initial: 'x', states: { x: { on: { SWAP: 'y' } }, y: { on: { SWAP: 'x' } } } }
    }
};

test('explore: nested states and parallel regions multiply; history states are not states', () => {
    const r = DSM.explore(DSM.createMachine(NESTED));
    assert.equal(r.product.length, 3 * 2, 'closed, open.a and open.b times x and y');
    assert.equal(r.reachable.length, 6);
    assert.deepEqual(r.unreachable, []);
});

test('explore: a history target is reached, and the combination is the same as any other path to it', () => {
    const spec = JSON.parse(JSON.stringify(NESTED));
    spec.states.panel.states.closed.on.REOPEN = 'open.hist';
    const m = DSM.createMachine(spec);
    const r = DSM.explore(m);
    assert.equal(r.reachable.length, 6);
    const b = r.reachable.find(c => c.key.includes('panel.open.b') && c.key.includes('mode.x'));
    const viaHistory = m.start();
    ['OPEN', 'NEXT', 'CLOSE', 'REOPEN'].forEach(e => viaHistory.send(e));
    assert.equal(viaHistory.matches('panel.open.b'), true);
    assert.ok(b);
});

test('route: the shortest events between two combinations, through host events too', () => {
    const c = DSM.components.field;
    const m = DSM.createMachine(c.machine);
    const r = DSM.explore(m);
    const start = r.reachable[0].key;
    const goal = r.reachable.find(x => x.active.includes('validation.error') && x.active.includes('focus.blurred') && x.active.includes('availability.enabled'));
    const events = DSM.explore.route(r, start, goal.key);
    assert.ok(events.length >= 3 && events.length <= 4, events.join(','));
    const a = m.start();
    events.forEach(e => a.send(e));
    assert.equal(a.matches('validation.error'), true);
    assert.deepEqual(DSM.explore.route(r, start, start), []);
    assert.equal(DSM.explore.route(r, goal.key, r.reachable.find(x => x.via.length === 0).key) !== null, true);
});

test('route: null when no path exists', () => {
    const spec = { id: 'one-way', initial: 'a', states: { a: { on: { GO: 'b' } }, b: {} } };
    const r = DSM.explore(DSM.createMachine(spec));
    assert.equal(DSM.explore.route(r, 'b', 'a'), null);
    assert.deepEqual(DSM.explore.route(r, 'a', 'b'), ['GO']);
});

test('resolveStory: names some states and finds the nearest combination that has all of them', () => {
    const r = DSM.explore(DSM.createMachine(DSM.components.field.machine));
    const cfg = DSM.explore.resolveStory(r, { name: 'x', state: ['validation.valid'] });
    assert.ok(cfg.active.includes('validation.valid'));
    assert.equal(DSM.explore.resolveStory(r, { name: 'y', state: ['validation.valid', 'content.empty'] }), null);
});

// ---- ignored events whose reason the machine shows
const derivedSpec = () => ({
    id: 'btn', type: 'parallel',
    states: {
        availability: { initial: 'enabled', states: { enabled: { on: { DISABLE: 'disabled' } }, disabled: { on: { ENABLE: 'enabled' } } } },
        interaction: {
            initial: 'rest',
            states: {
                rest: { on: { POINTER_ENTER: { target: 'hover', guard: { type: 'in', params: { state: 'availability.enabled' } } } } },
                hover: { on: { POINTER_LEAVE: 'rest', DISABLE: 'rest' } }
            }
        },
        job: { initial: 'idle', states: { idle: { on: { SEND: 'busy' } }, busy: { on: { DONE: 'idle', PING: { target: 'busy', actions: 'log' } } } } }
    }
});

test('derivedReason explains an event that leads only to active states, or that a built-in guard blocks', () => {
    const m = DSM.createMachine(derivedSpec());
    const at = (...paths) => new Set(paths.flatMap(p => [p.split('.')[0], p]));
    const r = (active, event) => DSM.explore.derivedReason(m, active, event);
    assert.deepEqual(r(at('availability.disabled', 'interaction.rest', 'job.idle'), 'DISABLE'),
        { kind: 'already', why: 'DISABLE leads only to availability.disabled, interaction.rest, which are active already.' });
    assert.equal(r(at('availability.enabled', 'interaction.hover', 'job.idle'), 'POINTER_ENTER').kind, 'already');
    assert.deepEqual(r(at('availability.disabled', 'interaction.rest', 'job.idle'), 'POINTER_ENTER'),
        { kind: 'guarded', why: 'The guard of POINTER_ENTER needs availability.enabled.' });
    // DONE leads only to idle and runs no action: to take it in idle would change nothing.
    assert.equal(r(at('availability.enabled', 'interaction.rest', 'job.idle'), 'DONE').kind, 'already');
    // PING runs an action, so to ignore it is a decision that a person must explain.
    assert.equal(r(at('availability.enabled', 'interaction.rest', 'job.idle'), 'PING'), null);
});

test('a host guard, an action or an entry action needs a written reason', () => {
    const spec = derivedSpec();
    spec.states.interaction.states.rest.on.POINTER_ENTER.guard = { type: 'canHover' };
    spec.states.availability.states.disabled.entry = 'dim';
    const m = DSM.createMachine(spec);
    const active = new Set(['availability', 'availability.disabled', 'interaction', 'interaction.rest', 'job', 'job.idle']);
    assert.equal(DSM.explore.derivedReason(m, active, 'POINTER_ENTER'), null);
    assert.equal(DSM.explore.derivedReason(m, active, 'DISABLE'), null);
});

test('the check derives the trivial ignored pairs, and asks only for the others', () => {
    const c = { name: 'btn', machine: derivedSpec(), look: [] };
    const r = DSM.explore.check(c);
    const undeclared = r.errors.filter(e => e.code === 'ignore-undeclared').map(e => e.message.split(' ')[0]).sort();
    // Only PING outside busy needs a written reason: it runs an action in busy.
    assert.deepEqual(undeclared, ['PING']);
    assert.ok(r.derived.some(d => d.event === 'DONE' && d.kind === 'already'));
    assert.deepEqual(DSM.explore.suggestIgnores(c).map(i => i.event), ['PING']);
    // A written entry for a derived pair is allowed, and the check names it as derivable.
    c.ignore = [{ event: 'DONE', when: 'job.idle', why: 'The host answers only a send.' }, { event: 'PING', when: 'job.idle', why: 'The host pings only a running job.' }];
    const again = DSM.explore.check(c);
    assert.deepEqual(again.derivable.map(i => i.event), ['DONE']);
    assert.ok(!again.errors.some(e => e.code === 'ignore-stale'));
});

test('prune removes derivable entries and leaves a file that a rewrite would reformat', () => {
    const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
    const { pruneFile } = require('../tools/check.js');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-prune-'));
    try {
        const a = path.join(dir, 'a.json'), b = path.join(dir, 'b.json');
        const data = { name: 'a', ignore: [{ event: 'DONE', when: 'job.idle', why: 'x' }, { event: 'SEND', when: 'job.busy', why: 'y' }] };
        fs.writeFileSync(a, JSON.stringify(data, null, 1) + '\n');
        assert.equal(pruneFile(a, [{ event: 'DONE', when: 'job.idle' }]), '1 removed');
        assert.deepEqual(JSON.parse(fs.readFileSync(a, 'utf8')).ignore.map(i => i.event), ['SEND']);
        assert.equal(fs.readFileSync(a, 'utf8'), JSON.stringify({ name: 'a', ignore: [data.ignore[1]] }, null, 1) + '\n');
        fs.writeFileSync(b, '{"name": "b", "ignore": [{"event": "DONE", "when": "job.idle", "why": "x"}]}\n');
        assert.match(pruneFile(b, [{ event: 'DONE', when: 'job.idle' }]), /skipped/);
        assert.equal(pruneFile(b, [{ event: 'DONE', when: 'job.idle' }], true), '1 removed, reformatted');
        assert.deepEqual(JSON.parse(fs.readFileSync(b, 'utf8')).ignore, []);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// A theme in which every role has the same grey: no text and no boundary has contrast.
const flat = () => Object.fromEntries(Object.keys(DSM.tokens.roles.roles).map(r => [r, '#777777']));

test('check: a component passes the contrast checks in each theme that its themes field names', t => {
    const numbox = DSM.components.numbox;
    assert.deepEqual(DSM.explore.check(numbox).errors, [], 'the numbox passes in its own theme');
    DSM.tokens.themes['test-flat'] = { roles: flat() };
    t.after(() => { delete DSM.tokens.themes['test-flat']; });
    const errors = DSM.explore.check(Object.assign({}, numbox, { themes: ['midnight', 'test-flat', 'test-flat'] })).errors;
    assert.ok(errors.some(e => e.code === 'contrast-text'), 'a text has no contrast in the flat theme');
    for (const e of errors) {
        assert.equal(e.theme, 'test-flat', 'each error has the name of the theme; midnight gives no error');
        assert.match(e.message, /^In the theme test-flat, the /);
        assert.match(e.fix, /or change the colour of the role in the theme test-flat\.$/);
    }
    assert.equal(new Set(errors.map(e => e.message)).size, errors.length, 'a theme that is named 2 times is tested 1 time');
});

test('check: a theme that the component does not know is an error, and its own theme is not tested again', () => {
    const c = Object.assign({}, DSM.components['email-signup'], { themes: ['light', 'no-such-theme'] });
    assert.equal(c.theme, 'light');
    const errors = DSM.explore.check(c).errors;
    assert.deepEqual(errors.map(e => e.code), ['unknown-theme']);
    assert.match(errors[0].message, /no-such-theme in themes/);
});

test('check: the themes option tests more themes, and the errors of the own theme stay as they are', () => {
    const toggle = DSM.components.toggle;
    const own = DSM.explore.check(toggle, { theme: flat() }).errors.filter(e => /^contrast/.test(e.code));
    assert.ok(own.length && own.every(e => e.theme === undefined && /^The /.test(e.message)), 'the theme option replaces the own theme');
    const more = DSM.explore.check(toggle, { themes: { midnight: DSM.tokens.themes.midnight.roles, grey: flat() } }).errors;
    assert.ok(more.length && more.every(e => e.theme === 'grey'), JSON.stringify(more.map(e => [e.code, e.theme])));
    assert.deepEqual(more.map(e => e.message.replace('In the theme grey, the', 'The')), own.map(e => e.message), 'the same findings as with grey as the own theme');
});

// ---- a11y: the role, the name and the states of a control for assistive technology
const vocab = { roles: DSM.tokens.roles.roles, motion: DSM.tokens.motion.tokens };
const withA11y = (name, a11y) => Object.assign({}, DSM.components[name], { a11y });
const a11yCodes = c => DSM.explore.check(c).errors.filter(e => /^a11y/.test(e.code)).map(e => e.code);

test('validate: a11y needs a known role, a label slot that exists and states that the machine has', () => {
    assert.deepEqual(DSM.component.validate(withA11y('toggle', { role: 'button', label: 'label', states: { pressed: 'value.on', busy: ['value.on', 'focus.focused'] } }), vocab), []);
    const problems = DSM.component.validate(withA11y('toggle', { role: 'buton', label: 'title', states: { pressed: 'value.up', odd: 'value.on', busy: [] }, name: 'x' }), vocab).join('\n');
    for (const re of [/a11y needs a role from this list: button, switch/, /a11y\.label names unknown slot title/, /a11y\.states\.pressed names unknown state value\.up/,
        /a11y\.states has unknown state odd/, /a11y\.states\.busy needs a state path/, /a11y has unknown field name/]) { assert.match(problems, re); }
    assert.match(DSM.component.validate(withA11y('toggle', 'button'), vocab).join('\n'), /a11y must be an object/);
});

test('check: a role needs its states, a state must suit the role, and a state must change', () => {
    assert.deepEqual(a11yCodes(DSM.components.toggle), [], 'the toggle is a button with the state pressed');
    assert.deepEqual(a11yCodes(withA11y('toggle', { role: 'switch' })), ['a11y-state-missing']);
    assert.deepEqual(a11yCodes(withA11y('toggle', { role: 'switch', states: { checked: 'value.on' } })), []);
    assert.deepEqual(a11yCodes(withA11y('toggle', { role: 'switch', states: { checked: 'value.on', pressed: 'value.on' } })), ['a11y-state-unsupported']);
    assert.deepEqual(a11yCodes(withA11y('toggle', { role: 'tab', states: { selected: 'value.on', expanded: 'value.on' } })), [], 'expanded can go on every role');
    // disabled + hover is an invariant of the toggle, so the entry is never true; a region is always active.
    const constant = DSM.explore.check(withA11y('toggle', { role: 'button', states: { busy: ['availability.disabled', 'interaction.hover'], pressed: 'value' } })).errors.filter(e => e.code === 'a11y-state-constant');
    assert.deepEqual(constant.map(e => /is (never|always) true/.exec(e.message)[1]), ['never', 'always']);
    const select = withA11y('select', { role: 'combobox', label: 'value', states: { expanded: 'popup.open' } });
    assert.deepEqual(a11yCodes(select), [], 'a state with child states is active when one of its children is');
});

test('check: a control has a name in every state, from the text that it shows or from its label slot', () => {
    const plain = Object.assign({}, DSM.components['send-button']); delete plain.a11y;
    const none = DSM.explore.check(Object.assign({}, plain, { a11y: { role: 'button' } })).errors.filter(e => e.code === 'a11y-no-name');
    assert.equal(none.length, 1, 'one error, for the first state with no text');
    assert.match(none[0].message, /The button shows no text in .*job\.sending/);
    assert.deepEqual(a11yCodes(DSM.components['send-button']), [], 'the label slot gives the name while the label hides');
    assert.deepEqual(a11yCodes(withA11y('action', { role: 'button' })), [], 'the action shows its label in every state');
    assert.deepEqual(a11yCodes(withA11y('field', { role: 'textbox' })), ['a11y-no-name'], 'a textbox does not take its name from its content');
    assert.deepEqual(a11yCodes(withA11y('field', { role: 'textbox', label: 'label' })), []);
    const empty = Object.assign({}, withA11y('action', { role: 'button', label: 'label' }), { slots: { label: ' ' } });
    assert.deepEqual(a11yCodes(empty), ['a11y-no-name']);
    assert.deepEqual(a11yCodes(plain), [], 'a component with no a11y field gets none of these checks');
});

