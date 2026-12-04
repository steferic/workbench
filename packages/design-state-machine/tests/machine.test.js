const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');

const light = {
    id: 'light',
    initial: 'off',
    context: { count: 0 },
    states: {
        off: { on: { TOGGLE: { target: 'on', actions: 'count' } } },
        on: { on: { TOGGLE: 'off' } }
    }
};

test('a flat machine starts in its initial state and moves on events', () => {
    const a = DSM.createMachine(light, { actions: { count: c => ({ count: c.count + 1 }) } }).start();
    assert.equal(a.value, 'off');
    a.send('TOGGLE');
    assert.equal(a.value, 'on');
    assert.equal(a.context.count, 1);
    a.send('NOTHING');
    assert.equal(a.value, 'on');
});

test('parallel regions move independently', () => {
    const m = DSM.createMachine({
        id: 'p', type: 'parallel',
        states: {
            a: { initial: 'x', states: { x: { on: { GO: 'y' } }, y: {} } },
            b: { initial: 'x', states: { x: { on: { GO: 'y', ONLY_B: 'z' } }, y: {}, z: {} } }
        }
    });
    const a = m.start();
    assert.deepEqual(a.value, { a: 'x', b: 'x' });
    a.send('ONLY_B');
    assert.deepEqual(a.value, { a: 'x', b: 'z' });
    a.send('GO');
    assert.deepEqual(a.value, { a: 'y', b: 'z' });
});

test('a transition on a parent applies in every child', () => {
    const a = DSM.createMachine({
        id: 't', initial: 'running',
        states: {
            stopped: {},
            running: { initial: 'playing', on: { STOP: 'stopped' }, states: { playing: { on: { QUEUE: 'queued' } }, queued: {} } }
        }
    }).start();
    a.send('QUEUE');
    assert.deepEqual(a.value, { running: 'queued' });
    a.send('STOP');
    assert.equal(a.value, 'stopped');
});

test('entry and exit actions run in order: exit deepest first, then entry outermost first', () => {
    const log = [];
    const act = name => () => { log.push(name); };
    const a = DSM.createMachine({
        id: 'o', initial: 'a',
        states: {
            a: { initial: 'a1', exit: 'exit a', states: { a1: { exit: 'exit a1', on: { GO: { target: '#o.b.b1', actions: 'go' } } } } },
            b: { entry: 'enter b', states: { b1: { entry: 'enter b1' } } }
        }
    }, { actions: { 'exit a': act('exit a'), 'exit a1': act('exit a1'), go: act('go'), 'enter b': act('enter b'), 'enter b1': act('enter b1') } }).start();
    a.send('GO');
    assert.deepEqual(log, ['exit a1', 'exit a', 'go', 'enter b', 'enter b1']);
});

test('guards choose between transitions; the built-in "in" guard reads another region', () => {
    const m = DSM.createMachine({
        id: 'g', type: 'parallel',
        states: {
            power: { initial: 'on', states: { on: { on: { OFF: 'off' } }, off: {} } },
            ui: {
                initial: 'rest',
                states: {
                    rest: { on: { HOVER: { target: 'hover', guard: { type: 'in', params: { state: 'power.on' } } } } },
                    hover: {}
                }
            }
        }
    });
    const a = m.start();
    a.send('OFF');
    a.send('HOVER');
    assert.equal(a.matches('ui.rest'), true);
    const b = m.start();
    b.send('HOVER');
    assert.equal(b.matches('ui.hover'), true);
});

test('named guards receive the context and the event', () => {
    const a = DSM.createMachine({
        id: 'n', initial: 'a',
        states: { a: { on: { SET: [{ target: 'big', guard: 'isBig' }, { target: 'small' }] } }, big: {}, small: {} }
    }, { guards: { isBig: (c, e) => e.value > 10 } }).start();
    a.send({ type: 'SET', value: 3 });
    assert.equal(a.value, 'small');
});

test('shallow history returns to the last child', () => {
    const a = DSM.createMachine({
        id: 'h', initial: 'stable',
        states: {
            stable: {
                initial: 'unmapped', on: { MAP: 'learning' },
                states: { unmapped: { on: { SET: 'mapped' } }, mapped: {}, last: { type: 'history' } }
            },
            learning: { on: { CANCEL: 'stable.last' } }
        }
    }).start();
    a.send('SET');
    a.send('MAP');
    assert.equal(a.value, 'learning');
    a.send('CANCEL');
    assert.deepEqual(a.value, { stable: 'mapped' });
});

test('a history state with no record enters the parent initial state', () => {
    const a = DSM.createMachine({
        id: 'h2', initial: 'out',
        states: {
            out: { on: { BACK: 'in.last' } },
            in: { initial: 'first', states: { first: {}, second: {}, last: { type: 'history' } } }
        }
    }).start();
    a.send('BACK');
    assert.deepEqual(a.value, { in: 'first' });
});

test('an event sent from an action is queued and runs after the current step', () => {
    const order = [];
    const a = DSM.createMachine({
        id: 'q', initial: 'a',
        states: {
            a: { on: { GO: { target: 'b', actions: 'chain' } } },
            b: { entry: 'seeB', on: { NEXT: 'c' } },
            c: { entry: 'seeC' }
        }
    }, {
        actions: {
            chain: (c, e, p, actor) => { actor.send('NEXT'); order.push('chain'); },
            seeB: () => { order.push('b'); },
            seeC: () => { order.push('c'); }
        }
    }).start();
    a.send('GO');
    assert.equal(a.value, 'c');
    assert.deepEqual(order, ['chain', 'b', 'c']);
});

test('lastChange reports what was exited and entered', () => {
    const a = DSM.createMachine(light, { actions: { count: () => {} } }).start();
    let seen = null;
    a.subscribe(s => { seen = s; });
    a.send('TOGGLE');
    assert.deepEqual(seen.change.exited, ['light.off']);
    assert.deepEqual(seen.change.entered, ['light.on']);
    assert.equal(seen.change.event.type, 'TOGGLE');
});

test('a self-transition exits and enters again; a targetless one does not', () => {
    const log = [];
    const a = DSM.createMachine({
        id: 's', initial: 'a',
        states: { a: { entry: 'in', exit: 'out', on: { AGAIN: 'a', TICK: { actions: 'tick' } } } }
    }, { actions: { in: () => log.push('in'), out: () => log.push('out'), tick: () => log.push('tick') } }).start();
    a.send('AGAIN');
    a.send('TICK');
    assert.deepEqual(log, ['in', 'out', 'in', 'tick']);
});

test('can() checks an event without a change', () => {
    const a = DSM.createMachine(light, { actions: { count: () => {} } }).start();
    assert.equal(a.can('TOGGLE'), true);
    assert.equal(a.can('NOPE'), false);
    assert.equal(a.value, 'off');
});

test('validate() reports bad targets, missing implementations and event names', () => {
    assert.match(DSM.validate({ id: 'v', initial: 'a', states: { a: { on: { GO: 'nowhere' } } } })[0], /no state nowhere/);
    const p = DSM.validate({ id: 'v', initial: 'a', states: { a: { on: { go: { target: 'a', actions: 'missing' } } } } }, {});
    assert.ok(p.some(x => /UPPER_SNAKE/.test(x)));
    assert.ok(p.some(x => /no action named missing/.test(x)));
    assert.deepEqual(DSM.validate(light, { actions: { count: () => {} } }), []);
});

test('a missing implementation fails when it runs, not silently', () => {
    const a = DSM.createMachine(light).start();
    assert.throws(() => a.send('TOGGLE'), /no action named count/);
});

test('the built-in in guard takes a list of states, and a not list', () => {
    const spec = {
        id: 'g', type: 'parallel',
        states: {
            a: { initial: 'a1', states: { a1: { on: { A_NEXT: 'a2' } }, a2: {} } },
            b: { initial: 'b1', states: { b1: { on: { B_NEXT: 'b2' } }, b2: {} } },
            c: { initial: 'idle', states: {
                idle: { on: {
                    BOTH: { target: 'both', guard: { type: 'in', params: { state: ['a.a2', 'b.b2'] } } },
                    ONLY_A: { target: 'onlyA', guard: { type: 'in', params: { state: ['a.a2'], not: ['b.b2'] } } }
                } },
                both: {}, onlyA: {}
            } }
        }
    };
    const m = DSM.createMachine(spec);
    const x = m.start();
    x.send('BOTH');
    assert.equal(x.matches('c.idle'), true, 'a1 is not a2');
    x.send('A_NEXT');
    x.send('BOTH');
    assert.equal(x.matches('c.idle'), true, 'b is still b1');
    const y = m.start();
    y.send('A_NEXT');
    y.send('ONLY_A');
    assert.equal(y.matches('c.onlyA'), true, 'a2 and not b2');
    const z = m.start();
    z.send('A_NEXT');
    z.send('B_NEXT');
    assert.equal(z.matches('c.idle'), true);
    z.send('ONLY_A');
    assert.equal(z.matches('c.idle'), true, 'b2 blocks the not guard');
    z.send('BOTH');
    assert.equal(z.matches('c.both'), true);
});

// A transition from one region to a state of another region exits the parallel
// state and enters it again: every other region goes to its initial state. The
// expected values are what XState 5.18 gives for the same JSON.
test('a transition between regions of the root keeps every region active', () => {
    const log = [];
    const spec = {
        id: 'send', type: 'parallel',
        states: {
            interaction: { initial: 'rest', states: { rest: { on: { POINTER_ENTER: 'hover' } }, hover: { exit: 'leaveHover' } } },
            job: { initial: 'idle', states: { idle: {}, sending: { entry: 'startSend' } } },
            focus: { initial: 'blurred', states: { blurred: { entry: 'blur', on: { FOCUS: 'focused' } }, focused: { on: { KEY_SUBMIT: { target: '#send.job.sending' } } } } }
        }
    };
    const actions = { leaveHover: () => { log.push('leaveHover'); }, startSend: () => { log.push('startSend'); }, blur: () => { log.push('blur'); } };
    const a = DSM.createMachine(spec, { actions }).start();
    a.send('POINTER_ENTER');
    a.send('FOCUS');
    log.length = 0;
    a.send('KEY_SUBMIT');
    assert.deepEqual(a.value, { interaction: 'rest', job: 'sending', focus: 'blurred' });
    assert.deepEqual(log, ['leaveHover', 'startSend', 'blur']);
    assert.ok(a.lastChange.entered.includes('send.interaction.rest'));
    // The machine still takes the events of every region.
    a.send('POINTER_ENTER');
    assert.ok(a.matches('interaction.hover'));
});

test('a transition between regions of a nested parallel state resets the other regions, as at the root', () => {
    const spec = {
        id: 'm', initial: 'p',
        states: {
            p: {
                type: 'parallel',
                states: {
                    a: { initial: 'x', states: { x: { on: { GO: { target: '#m.p.b.y' } } }, x2: {} } },
                    b: { initial: 'y0', states: { y0: {}, y: {} } },
                    c: { initial: 'z', states: { z: { on: { MOVE: 'z2' } }, z2: {} } }
                }
            }
        }
    };
    const a = DSM.createMachine(spec).start();
    a.send('MOVE');
    a.send('GO');
    assert.deepEqual(a.value, { p: { a: 'x', b: 'y', c: 'z' } });
});
