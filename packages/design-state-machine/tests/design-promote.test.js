'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const H = require('../adapters/design/html.js');
const M = require('../adapters/design/model.js');
const { promote } = require('../adapters/design/promote.js');

test('promote converts a single flex artboard with DSM color tokens into a passing dsm-component-v1', () => {
    const f = M.emptyFile('F1', 'buttons');
    const root = f.pages[0].rootId;
    f.tokens.push(
        { type: 'color', name: '--color-surface-raised', value: '#222629' },
        { type: 'color', name: '--color-line-control', value: '#768186' },
        { type: 'color', name: '--color-text-surface', value: '#E0E0E0' }
    );
    const ids = M.build(f, H.parse(`
        <div layer-name="Save Button" style="display:flex;flex-direction:row;align-items:center;justify-content:center;gap:4px;padding:8px;width:120px;height:36px;border-radius:3px;background-color:var(--color-surface-raised);border:1px solid var(--color-line-control)">
            <span layer-name="Label" style="color:var(--color-text-surface);font-size:11px">Save</span>
        </div>
    `), root);
    const r = promote(f, ids);
    assert.equal(r.name, 'save-button');
    assert.equal(r.validation.length, 0, JSON.stringify(r.validation));
    assert.equal(r.check.ok, true, JSON.stringify(r.check.errors));
    assert.equal(r.component.layout.mode, 'row');
    assert.ok(['unit', 'related'].includes(r.component.layout.gap), r.component.layout.gap);
    assert.equal(r.component.layout.padding, 'inset');
    assert.equal(r.component.parts.body.radius, 'control');
    assert.equal(r.component.slots.label, 'Save');
    assert.equal(r.component.a11y.role, 'button');
    assert.equal(r.mappingNotes.length, 0, 'token colors map directly without approximation');
});

test('promote diffs multiple state artboards into look rules, custom modes, slots and stories', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-promote-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const f = M.emptyFile('F2', 'variants');
    const root = f.pages[0].rootId;
    const ids = M.build(f, H.parse(`
        <div layer-name="Publish / Rest" style="display:flex;flex-direction:row;align-items:center;justify-content:center;gap:4px;padding:8px;width:130px;height:36px;border-radius:3px;background-color:#222629;border:1px solid #768186">
            <span layer-name="Label" style="color:#E0E0E0;font-size:11px">Publish</span>
        </div>
        <div layer-name="Publish / Hover" style="display:flex;flex-direction:row;align-items:center;justify-content:center;gap:4px;padding:8px;width:130px;height:36px;border-radius:3px;background-color:#14171A;border:1px solid #E8B86D">
            <span layer-name="Label" style="color:#E0E0E0;font-size:11px">Publish</span>
        </div>
        <div layer-name="Publish / Sending" style="display:flex;flex-direction:row;align-items:center;justify-content:center;gap:4px;padding:8px;width:130px;height:36px;border-radius:3px;background-color:#1E2225;border:1px solid #E8B86D">
            <span layer-name="Label" style="color:#E0E0E0;font-size:11px">Sending...</span>
        </div>
    `), root);
    const r = promote(f, ids, { save: true, projectRoot: dir });
    assert.equal(r.name, 'publish');
    assert.equal(r.validation.length, 0, JSON.stringify(r.validation));
    assert.equal(r.check.ok, true, JSON.stringify(r.check.errors));
    assert.ok(r.component.machine.states.mode.states.sending, 'custom Sending artboard creates mode.sending state');
    assert.equal(r.component.slots.label_sending, 'Sending...', 'changed text creates a state slot');
    const sendingLabelRule = r.component.look.find(l => l.when === 'mode.sending' && l.part === 'label');
    assert.equal(sendingLabelRule.set.slot, 'label_sending');
    const hoverBodyRule = r.component.look.find(l => l.when === 'interaction.hover' && l.part === 'body');
    assert.equal(hoverBodyRule.set.stroke, 'state.on');
    assert.ok(r.component.stories.some(s => s.name === 'Sending'));
    assert.ok(r.mappingNotes.length > 0, 'literal hex colors report role mapping notes');
    assert.ok(fs.existsSync(path.join(dir, 'components/publish.json')));
});
