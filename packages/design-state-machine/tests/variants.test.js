const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');

const clone = x => JSON.parse(JSON.stringify(x));

function makeVariantButton() {
    const base = clone(DSM.components['send-button']);
    base.name = 'variant-button';
    base.defaultVariants = { tone: 'default', size: 'md' };
    base.variants = {
        tone: {
            default: {},
            danger: {
                roles: { 'surface.raised': 'state.alert', 'text.surface': 'surface.device' },
                slots: { label: 'Delete' }
            }
        },
        size: {
            md: {},
            wide: {
                size: { w: 180, h: 36 },
                parts: { label: { align: 'center' } }
            }
        }
    };
    return base;
}

test('variantCombinations and resolveVariant remap roles, size, slots and parts', () => {
    const comp = makeVariantButton();
    const combos = DSM.component.variantCombinations(comp);
    assert.equal(combos.length, 4);
    assert.deepEqual(combos.map(DSM.component.variantKey), [
        'tone=default, size=md',
        'tone=default, size=wide',
        'tone=danger, size=md',
        'tone=danger, size=wide'
    ]);

    const actor = DSM.createMachine(comp.machine).start();
    const defScene = DSM.component.scene(comp, actor);
    assert.equal(defScene.size.w, 120);
    assert.equal(defScene.items.find(i => i.part === 'body').fill, 'surface.raised');
    assert.equal(defScene.items.find(i => i.part === 'label').text, 'Send');

    const dangerWide = DSM.component.scene(comp, actor, { variant: { tone: 'danger', size: 'wide' } });
    assert.equal(dangerWide.size.w, 180);
    assert.equal(dangerWide.size.h, 36);
    assert.equal(dangerWide.items.find(i => i.part === 'body').fill, 'state.alert');
    assert.equal(dangerWide.items.find(i => i.part === 'label').color, 'surface.device');
    assert.equal(dangerWide.items.find(i => i.part === 'label').text, 'Delete');
});

test('validate catches invalid variant definitions', () => {
    const vocab = { roles: DSM.tokens.roles.roles, motion: DSM.tokens.motion.tokens };
    const good = makeVariantButton();
    assert.deepEqual(DSM.component.validate(good, vocab), []);

    const bad = makeVariantButton();
    bad.variants.tone.broken = {
        roles: { 'surface.raised': 'role.nope' },
        slots: { missingSlot: 'x' },
        parts: { missingPart: { align: 'left' } },
        extraField: true
    };
    bad.defaultVariants.tone = 'ghost';
    const problems = DSM.component.validate(bad, vocab);
    assert.ok(problems.some(p => p.includes('unknown field extraField')));
    assert.ok(problems.some(p => p.includes('unknown role role.nope')));
    assert.ok(problems.some(p => p.includes('unknown slot missingSlot')));
    assert.ok(problems.some(p => p.includes('unknown part missingPart')));
    assert.ok(problems.some(p => p.includes('unknown option ghost')));
});

test('explore.check verifies contrast and layout across every variant combination', () => {
    const badContrast = makeVariantButton();
    // Low-contrast variant: dark text on dark fill
    badContrast.variants.tone.muddy = {
        roles: { 'surface.raised': 'surface.device', 'text.surface': 'surface.section' }
    };
    const r = DSM.explore.check(badContrast);
    const err = r.errors.find(e => e.code === 'contrast-text' && e.variant && e.variant.includes('tone=muddy'));
    assert.ok(err, 'expected contrast-text error tagged with variant tone=muddy');
    assert.ok(Array.isArray(err.via));

    const tight = makeVariantButton();
    tight.variants.size.tiny = { size: { w: 20, h: 32 } };
    const r2 = DSM.explore.check(tight);
    const warn = r2.warnings.find(w => (w.code === 'text-overflow' || w.code === 'layout-overflow') && w.variant && w.variant.includes('size=tiny'));
    assert.ok(warn, 'expected overflow warning tagged with variant size=tiny');
});

test('instance supports variant on root and child parts', () => {
    const childComp = makeVariantButton();
    const parent = {
        schema: 'dsm-component-v1',
        name: 'parent-panel',
        size: { w: 220, h: 60 },
        machine: { id: 'p', initial: 'idle', states: { idle: {} } },
        parts: {
            bg: { kind: 'box', rect: [0, 0, 220, 60], boundary: true },
            btn: { kind: 'child', component: 'variant-button', at: [10, 10], size: [180, 36], variant: { tone: 'danger', size: 'wide' } }
        },
        look: [{ part: 'bg', set: { fill: 'surface.device' } }]
    };
    const inst = DSM.instance(parent, { resolve: n => (n === 'variant-button' ? childComp : DSM.components[n]) });
    const sc = inst.scene();
    const body = sc.items.find(i => i.part === 'btn/body');
    const label = sc.items.find(i => i.part === 'btn/label');
    assert.equal(body.fill, 'state.alert');
    assert.equal(label.text, 'Delete');
});

test('dom stylesheet, markup and bind support component variants', () => {
    const comp = makeVariantButton();
    const sheet = DSM.dom.stylesheet(comp);
    assert.match(sheet.css, /\[data-dsm="variant-button"\]\[data-variant-tone="danger"\]/);
    assert.match(sheet.css, /--dsm-color-state-alert/);
    assert.match(sheet.css, /\[data-dsm="variant-button"\]\[data-variant-size="wide"\][\s\S]*width:\s*180px/);

    const html = DSM.dom.markup(comp, { variant: { tone: 'danger', size: 'wide' } });
    assert.match(html, /data-variant-tone="danger"/);
    assert.match(html, /data-variant-size="wide"/);
    assert.match(html, />Delete</);

    // Minimal fake DOM element for bind + setVariant
    const attrs = {};
    const fakeChild = {
        textContent: '',
        style: { setProperty() {}, transition: '' },
        getAttribute: k => (k === 'data-part' ? 'label' : null),
        closest: () => fakeRoot
    };
    const fakeRoot = {
        style: { setProperty() {}, transition: '' },
        setAttribute: (k, v) => { attrs[k] = v; },
        getAttribute: k => (Object.hasOwn(attrs, k) ? attrs[k] : null),
        removeAttribute: k => { delete attrs[k]; },
        querySelectorAll: () => [fakeChild],
        addEventListener() {},
        removeEventListener() {}
    };
    const bound = DSM.dom.bind(fakeRoot, comp, { slots: {} });
    assert.equal(attrs['data-variant-tone'], 'default');
    assert.equal(fakeChild.textContent, 'Send');
    bound.setVariant({ tone: 'danger', size: 'wide' });
    assert.equal(attrs['data-variant-tone'], 'danger');
    assert.equal(attrs['data-variant-size'], 'wide');
    assert.equal(fakeChild.textContent, 'Delete');
    bound.destroy();
});
