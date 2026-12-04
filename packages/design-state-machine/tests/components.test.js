const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');

const vocab = { roles: DSM.tokens.roles.roles, motion: DSM.tokens.motion.tokens };
const noop = { actions: { fire: () => {} } };

test('every component is valid against the role and motion vocabulary', () => {
    for (const [name, c] of Object.entries(DSM.components)) {
        assert.deepEqual(DSM.component.validate(c, vocab), [], name);
    }
});

test('control: hover changes the body look, and disabled wins over hover', () => {
    const c = DSM.components.control;
    const a = DSM.createMachine(c.machine).start();
    assert.equal(DSM.component.look(c, a).body.stroke, 'line.control');
    a.send('POINTER_ENTER');
    assert.equal(DSM.component.look(c, a).body.stroke, 'text.surface-quiet');
    assert.deepEqual(DSM.component.motionFor(c, a).map(m => m.token), ['hover']);
    a.send('DISABLE');
    assert.equal(a.matches('interaction.rest'), true);
    assert.equal(DSM.component.look(c, a).value.text, 'state.inactive');
    a.send('POINTER_ENTER');
    assert.equal(a.matches('interaction.rest'), true, 'a disabled control ignores the pointer');
});

test('control: text entry needs focus first', () => {
    const a = DSM.createMachine(DSM.components.control.machine).start();
    a.send('TEXT_ENTRY');
    assert.equal(a.matches('entry.idle'), true);
    a.send('FOCUS');
    a.send('TEXT_ENTRY');
    assert.equal(a.matches('entry.editing'), true);
    a.send('BLUR');
    assert.equal(a.matches('entry.idle'), true);
});

test('toggle: the value comes from the parameter, and a look can need two states', () => {
    const c = DSM.components.toggle;
    const a = DSM.createMachine(c.machine).start();
    a.send('VALUE_ON');
    assert.equal(DSM.component.look(c, a).body.fill, 'state.on');
    a.send('DISABLE');
    assert.equal(DSM.component.look(c, a).body.fill, 'state.inactive');
});

test('action: release over the control fires once, with a flash', () => {
    const c = DSM.components.action;
    let fired = 0;
    const a = DSM.createMachine(c.machine, { actions: { fire: () => { fired++; } } }).start();
    a.send('POINTER_ENTER');
    a.send('POINTER_DOWN');
    a.send('POINTER_UP');
    assert.equal(fired, 1);
    assert.deepEqual(DSM.component.motionFor(c, a).map(m => m.token), ['flash']);
    a.send('POINTER_DOWN');
    a.send('POINTER_LEAVE');
    assert.equal(fired, 1, 'leaving before release does not fire');
});

test('validate() catches an unknown role, token or state', () => {
    const bad = JSON.parse(JSON.stringify(DSM.components.action));
    bad.look.push({ when: 'interaction.nowhere', part: 'body', set: { fill: 'no.such.role' } });
    bad.motion.push({ to: 'interaction.hover', token: 'wobble' });
    const p = DSM.component.validate(bad, vocab);
    assert.ok(p.some(x => /unknown state interaction.nowhere/.test(x)));
    assert.ok(p.some(x => /unknown role no.such.role/.test(x)));
    assert.ok(p.some(x => /unknown token wobble/.test(x)));
    void noop;
});
