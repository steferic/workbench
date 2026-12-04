// Every Ableton device has the structure of Auto Filter: a title bar, a collapsible section on the left, sections in columns, a group.
const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');

const devices = Object.entries(DSM.components).filter(([, c]) => c.category === 'device');
const item = (scene, part) => scene.items.find(i => i.part === part);

// The loop below covers the DSM's device (lfo) and, in a project run (DSM_PROJECT, tools/test.js --project), the
// project's devices too.
test('lfo is a device, and a widget is not', () => {
    const names = devices.map(([n]) => n);
    assert.ok(names.includes('lfo'));
    for (const n of ['knob', 'menu', 'strip', 'plate', 'email-signup']) { assert.ok(!names.includes(n), n); }
});

for (const [name, c] of devices) {
    test(`${name} has a title bar, sections, an inset group or a large knob, and an LCD (and a panel only if it needs one)`, () => {
        for (const p of ['body', 'power', 'title', 'lcd']) { assert.ok(c.parts[p], p); }
        assert.equal(c.parts.power.component, 'dot-button');
        // A panel is optional: a strip and a panel, on the left or on the right, only when the device needs one.
        for (const [strip, panel] of [['strip', 'secPanel'], ['stripR', 'secPanelR']]) {
            if (c.parts[strip]) { assert.equal(c.parts[strip].component, 'strip'); assert.ok(c.parts[panel], `${strip} needs ${panel}`); }
        }
        assert.equal(c.frame, 'body');
        assert.equal(c.parts.body.rect[1], 0); assert.equal(c.parts.body.rect[3], 190);
        const boxes = Object.entries(c.parts).filter(([, p]) => p.kind === 'box');
        const base = DSM.component.look(c, DSM.createMachine(c.machine).start());
        const fills = p => [base[p]?.fill, ...c.look.filter(r => r.part === p && r.when && r.set.fill).map(r => r.set.fill)].filter(Boolean);
        const groups = boxes.map(([n]) => n).filter(n => fills(n).includes('surface.group'));
        // A colour device (after the kentaro plug-ins) is one dark ground: its screen and sections take the tint family.
        const tint = c.parts.lcd.style === 'tint.display', section = tint ? 'tint.ground' : 'surface.section';
        assert.ok(boxes.map(([n]) => n).some(n => fills(n).includes(section) && n !== 'secPanel' && n !== 'lcd'), 'a main section');
        if (!tint) { assert.deepEqual(fills('lcd'), ['surface.display']); }
        const large = Object.values(c.parts).filter(p => p.component === 'knob-lg' || /^tint-knob-/.test(p.component || ''));
        // A colour device draws its values on its screen: it needs no large knob (a device with no output level has none).
        if (!tint) { assert.ok(large.length >= 1 || groups.length >= 1, 'a large knob for the main control of a section, or a group inset in the sections (a device of menus and lists may have only one of them)'); }
    });

    test(`${name}: a panel opens to its side as a wipe that moves with the body, and the main sections do not move`, () => {
        const sides = [['strip', 'stripR']].flat().filter(k => c.parts[k]);
        if (!sides.length) { return; }
        const at = (s, p) => { const it = item(s, p); return it.rect[0] + (it.dx || 0); };
        for (const strip of sides) {
            const d = DSM.instance(c);
            const region = c.parts[strip].bind.find(b => b.send === 'VALUE_ON').when[0].split('.')[0];
            const ev = Object.keys(c.machine.states[region].states.closed.on).find(k => /TOGGLE$/.test(k));
            const before = d.scene();
            const main = Object.keys(c.parts).filter(p => /^sec(?!Panel)/.test(p) || /^grp/.test(p));
            d.send(ev);
            const after = d.scene();
            assert.ok(item(after, 'body').rect[2] > item(before, 'body').rect[2], 'the body grows');
            for (const p of main) { assert.equal(at(after, p), at(before, p), p + ' stays'); }
            const b = item(after, 'body').rect, sr = at(after, strip + '/hit');
            assert.ok(strip === 'strip' ? sr === b[0] : sr + 16 === b[0] + b[2] - 4, `${strip} is at the edge of the body`);
            assert.ok(after.items.filter(i => !i.hidden && i.clip).length >= 3, 'the parts of the panel are cut to the body');
            const slide = d.motionFor().filter(r => r.token === 'panel-slide').map(r => r.part);
            for (const p of ['body', strip]) { assert.ok(slide.includes(p), p + ' slides'); }
        }
    });
}
