'use strict';
// Nested containers, sizes from the layout, text measurement and the layout checks.
const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index');

const scale = DSM.tokens.scale;

// A toolbar: a row of 2 buttons. Each button is a box that hugs its label.
function toolbar() {
    return {
        schema: 'dsm-component-v1',
        name: 'toolbar',
        machine: { id: 'toolbar', initial: 'idle', states: { idle: {} } },
        size: { w: 300, h: 40 },
        layout: { mode: 'row', gap: 'group', padding: 'inset', align: 'center' },
        slots: { save: 'Save', cancel: 'Cancel' },
        parts: {
            body: { kind: 'box', rect: [0, 0, 300, 40], boundary: true },
            save: { kind: 'box', flow: { mode: 'row', padding: 'related' }, layout: { height: 24 } },
            saveLabel: { kind: 'text', in: 'save', slot: 'save', type: 'label' },
            cancel: { kind: 'box', flow: { mode: 'row', padding: 'related' }, layout: { height: 24 } },
            cancelLabel: { kind: 'text', in: 'cancel', slot: 'cancel', type: 'label' }
        },
        look: [{ part: 'body', set: { fill: 'surface.device' } }]
    };
}

test('measureText gives a wider width for a longer text, and a height from the size', () => {
    const a = DSM.layout.measureText('Save', 11), b = DSM.layout.measureText('Save changes', 11);
    assert.ok(b.w > a.w);
    assert.equal(a.h, Math.ceil(11 * 1.25));
    assert.ok(DSM.layout.measureText('WWW', 11).w > DSM.layout.measureText('iii', 11).w);
});

test('a box with flow hugs its text, and a text in a box is placed in the box', () => {
    const c = toolbar();
    assert.deepEqual(DSM.component.validate(c).filter(p => /rect|sizing|flow|in /.test(p)), []);
    const actor = DSM.createMachine(c.machine).start();
    const sc = DSM.component.scene(c, actor, { measureText: (text, size) => ({ w: text.length * 10, h: 16 }) });
    const at = part => sc.items.find(i => i.part === part).rect;
    // Save: 4 letters = 40, plus 2 x 4 padding = 48 wide; placed after the 8 inset.
    assert.deepEqual(at('save'), [8, 8, 48, 24]);
    // The label sits in the button, inside its padding.
    assert.deepEqual(at('saveLabel'), [12, 12, 40, 16]);
    // Cancel follows after the 8 gap.
    assert.equal(at('cancel')[0], 8 + 48 + 8);
    assert.equal(at('cancel')[2], 60 + 8);
    assert.deepEqual(sc.overflow, []);
});

test('a free container places its parts relative to itself and follows their pins', () => {
    const c = {
        size: { w: 200, h: 100 },
        parts: {
            card: { kind: 'box', rect: [20, 20, 100, 50], layout: { width: 'fill' } },
            badge: { kind: 'box', in: 'card', rect: [80, 5, 15, 10], layout: { horizontal: 'end' } }
        }
    };
    const out = DSM.layout.solve(c, { size: { w: 260, h: 100 }, scale });
    assert.deepEqual(out.rects.card, [20, 20, 160, 50]);
    // The card grew by 60, so the badge pinned to its end moves by 60, from the card's own origin.
    assert.deepEqual(out.rects.badge, [20 + 80 + 60, 25, 15, 10]);
});

test('a hidden part leaves the flow, and the parts in it are not placed in the flow', () => {
    const c = toolbar();
    const out = DSM.layout.solve(c, { scale, hidden: { save: true }, texts: { saveLabel: 'Save', cancelLabel: 'Cancel' }, fontSizes: {}, measureText: t => ({ w: t.length * 10, h: 16 }) });
    assert.equal(out.rects.cancel[0], 8);
});

test('the layout reports a row that is too long and a text that does not fit', () => {
    const c = toolbar();
    const measureText = t => ({ w: t.length * 10, h: 16 });
    const long = DSM.layout.solve(c, { scale, texts: { saveLabel: 'Save all the changes now', cancelLabel: 'Cancel and discard everything' }, measureText });
    assert.ok(long.overflow.some(o => o.kind === 'container' && o.part === null && o.axis === 'width'));
    c.parts.fixed = { kind: 'text', rect: [0, 0, 20, 16], slot: 'save' };
    c.layout = { mode: 'free' };
    const free = DSM.layout.solve(c, { scale, texts: { fixed: 'A long label' }, measureText });
    assert.deepEqual(free.overflow.filter(o => o.kind === 'text').map(o => o.part), ['fixed']);
});

test('validate names a part that has no rect and no way to get a size', () => {
    const errors = c => DSM.layout.validate(c, scale);
    assert.match(errors({ parts: { a: { kind: 'box' } } }).join(), /a: needs a rect/);
    assert.match(errors({ layout: { mode: 'row' }, parts: { a: { kind: 'box' } } }).join(), /a: has no rect, so its width must be a number or fill/);
    assert.deepEqual(errors({ layout: { mode: 'row' }, parts: { a: { kind: 'box', layout: { width: 'fill', height: 20 } } } }), []);
    assert.match(errors({ parts: { a: { kind: 'text', in: 'b', rect: [0, 0, 1, 1] }, b: { kind: 'text', rect: [0, 0, 1, 1] } } }).join(), /not a box part/);
    assert.match(errors({ parts: { a: { kind: 'box', in: 'b', rect: [0, 0, 1, 1] }, b: { kind: 'box', in: 'a', rect: [0, 0, 1, 1] } } }).join(), /cycle/);
    assert.match(errors({ parts: { a: { kind: 'text', rect: [0, 0, 1, 1], flow: { mode: 'row' } } } }).join(), /only a box can have flow/);
    assert.match(errors({ slots: { a: 'x' }, samples: [{ name: 'long', slots: { b: 'y' } }], parts: {} }).join(), /unknown slot b/);
    assert.match(errors({ viewports: [{ w: 0 }], parts: {} }).join(), /viewport/);
});

// A button that shows a spinner while it sends: the label hides, and the spinner takes its place.
function sendButton() {
    return {
        schema: 'dsm-component-v1',
        name: 'send-button',
        machine: {
            id: 'send', initial: 'idle',
            states: { idle: { on: { SUBMIT: 'sending' } }, sending: { on: { DONE: 'idle' } } }
        },
        size: { w: 120, h: 32 },
        layout: { mode: 'row', gap: 'related', padding: 'inset', align: 'center', justify: 'center' },
        slots: { label: 'Send' },
        parts: {
            body: { kind: 'box', rect: [0, 0, 120, 32], boundary: true, radius: 4 },
            icon: { kind: 'box', layout: { width: 12, height: 12 } },
            label: { kind: 'text', slot: 'label', type: 'label' }
        },
        look: [
            { part: 'body', set: { fill: 'surface.raised', stroke: 'line.surface' } },
            { part: 'icon', set: { fill: 'text.surface' } },
            { part: 'label', set: { text: 'text.surface' } },
            { when: 'sending', part: 'label', set: { hidden: true } }
        ],
        motion: [{ to: 'sending', part: 'label', token: 'swap' }, { to: 'idle', part: 'label', token: 'swap' }],
        ignore: [{ event: 'DONE', when: 'idle', why: 'The host sends DONE only after a SUBMIT.' }, { event: 'SUBMIT', when: 'sending', why: 'A second press must not send twice.' }],
        stories: [{ name: 'Sending', why: 'The label gives way to the icon.', state: ['sending'] }]
    };
}

test('the check asks for motion on a part that moves because a sibling hides', () => {
    const c = sendButton();
    const codes = DSM.explore.check(c).errors.filter(e => e.code === 'motion-undeclared');
    assert.ok(codes.some(e => /the part icon/.test(e.message)), JSON.stringify(codes));
    c.motion.push({ to: 'sending', part: 'icon', token: 'settle' }, { to: 'idle', part: 'icon', token: 'settle' });
    assert.deepEqual(DSM.explore.check(c).errors.filter(e => e.code === 'motion-undeclared'), []);
});

test('the check warns when a sample text or a viewport makes the content overflow', () => {
    const c = sendButton();
    assert.deepEqual(DSM.explore.check(c).warnings.filter(w => /overflow/.test(w.code)), []);
    c.samples = [{ name: 'German', why: 'The longest translation.', slots: { label: 'Nachricht jetzt senden' } }];
    const w = DSM.explore.check(c).warnings.filter(x => x.code === 'layout-overflow');
    assert.ok(w.some(x => /with the sample German/.test(x.message)), JSON.stringify(w));
    c.samples = [];
    c.viewports = [{ name: 'tiny', w: 30 }];
    assert.ok(DSM.explore.check(c).warnings.some(x => x.code === 'layout-overflow' && /viewport tiny/.test(x.message)));
});

test('a text in a box is tested for contrast on that box', () => {
    const c = sendButton();
    c.parts.pill = { kind: 'box', rect: [0, 0, 10, 10], layout: { width: 40, height: 20 }, flow: { mode: 'row' } };
    c.parts.count = { kind: 'text', in: 'pill', slot: 'label', type: 'caption' };
    c.look.push({ part: 'pill', set: { fill: 'text.surface' } }, { part: 'count', set: { text: 'text.surface' } });
    const e = DSM.explore.check(c).errors.filter(x => x.code === 'contrast-text');
    assert.ok(e.some(x => /The text count/.test(x.message) && /on text.surface/.test(x.message)), JSON.stringify(e));
});
