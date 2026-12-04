'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const DSM = require('../index.js');
const domTool = require('../tools/dom.js');

const clone = x => JSON.parse(JSON.stringify(x));

test('reactWrapper emits typed React/TSX component with literal state, event, part and variant unions', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-react-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const comp = clone(DSM.components['send-button']);
    comp.variants = { tone: { default: {}, alert: { roles: { 'surface.raised': 'state.alert' } } } };
    const written = domTool.exportComponent(comp, dir, false, { target: 'react-ts' });
    assert.ok(written.includes('SendButton.tsx'));
    const tsx = fs.readFileSync(path.join(dir, 'SendButton.tsx'), 'utf8');
    assert.match(tsx, /export type SendButtonEvent = .*"KEY_SUBMIT"/);
    assert.match(tsx, /export type SendButtonState = .*"job\.sending"/);
    assert.match(tsx, /export type SendButtonPart = "spinner" \| "label" \| "ring"/);
    assert.match(tsx, /"tone"\?: "default" \| "alert"/);
    assert.match(tsx, /export const SendButton = forwardRef<SendButtonHandle, SendButtonProps>/);
    // verifyFiles accepts the generated TSX markup with zero missing/unknown parts!
    assert.equal(domTool.verifyFiles(comp, [path.join(dir, 'SendButton.tsx')]), true);
});

test('webComponentWrapper emits Custom Element + .d.ts with observed slot and variant attributes', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-wc-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const comp = clone(DSM.components['send-button']);
    comp.variants = { size: { md: {}, wide: { size: { w: 180, h: 36 } } } };
    const written = domTool.exportComponent(comp, dir, false, { target: 'web-component' });
    assert.ok(written.includes('send-button.wc.js'));
    assert.ok(written.includes('send-button.wc.d.ts'));
    const js = fs.readFileSync(path.join(dir, 'send-button.wc.js'), 'utf8');
    const dts = fs.readFileSync(path.join(dir, 'send-button.wc.d.ts'), 'utf8');
    assert.match(js, /class SendButtonElement extends HTMLElement/);
    assert.match(js, /customElements\.define\("dsm-send-button", SendButtonElement\)/);
    assert.match(js, /"variant-size"/);
    assert.match(js, /"slot-label"/);
    assert.match(dts, /export declare class SendButtonElement extends HTMLElement/);
});

test('playwrightSpec generates model-based E2E tests covering anatomy, stories, intents, ARIA and variants', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-pw-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const comp = clone(DSM.components['send-button']);
    comp.variants = { tone: { default: {}, alert: {} } };
    const file = domTool.exportTestSpec(comp, dir, { url: 'http://localhost:3000/send' });
    assert.equal(file, 'send-button.spec.ts');
    const spec = fs.readFileSync(path.join(dir, file), 'utf8');
    assert.match(spec, /import \{ test, expect \} from '@playwright\/test';/);
    assert.match(spec, /page\.goto\("http:\/\/localhost:3000\/send"\)/);
    assert.match(spec, /reaches story \\"Sending\\"/);
    assert.match(spec, /toHaveAttribute\("aria-busy", "true"\)/);
    assert.match(spec, /keyboard intent \\"send\\" \(KEY_SUBMIT\)/);
    assert.match(spec, /root\.press\("Enter"\)/);
    assert.match(spec, /data-variant-tone/);
});
