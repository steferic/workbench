'use strict';
// The DOM adapter: a component as CSS, markup and a binding to real elements.
const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index');

// A button that shows an icon while it sends. It hugs its label, and the label hides while it sends.
function sendButton() {
    return {
        schema: 'dsm-component-v1',
        name: 'send-button',
        machine: {
            id: 'send', type: 'parallel',
            states: {
                interaction: { initial: 'rest', states: { rest: { on: { POINTER_ENTER: 'hover' } }, hover: { on: { POINTER_LEAVE: 'rest' } } } },
                job: { initial: 'idle', states: { idle: { on: { SUBMIT: 'sending', KEY_SUBMIT: { target: 'sending', guard: { type: 'in', params: { state: 'focus.focused' } } } } }, sending: { on: { DONE: 'idle' } } } },
                focus: { initial: 'blurred', states: { blurred: { on: { FOCUS: 'focused' } }, focused: { tags: ['focused'], on: { BLUR: 'blurred' } } } }
            }
        },
        size: { w: 120, h: 32 },
        layout: { mode: 'row', gap: 'related', padding: 'inset', align: 'center', justify: 'center' },
        slots: { label: 'Send' },
        parts: {
            body: { kind: 'box', rect: [0, 0, 120, 32], boundary: true, radius: 'control' },
            icon: { kind: 'box', layout: { width: 12, height: 12 } },
            label: { kind: 'text', slot: 'label', type: 'label' },
            ring: { kind: 'ring', around: 'body', outset: 2 },
            dial: { kind: 'arc', center: [0, 0], r: 4 }
        },
        look: [
            { part: 'body', set: { fill: 'surface.raised', stroke: 'line.surface' } },
            { part: 'label', set: { text: 'text.surface' } },
            { when: 'interaction.hover', part: 'body', set: { fill: 'surface.group' } },
            { when: 'job.sending', part: 'label', set: { hidden: true } },
            { when: 'focus.focused', part: 'ring', set: { stroke: 'line.focus', width: 'focus' } }
        ],
        motion: [{ to: 'interaction.hover', part: 'body', token: 'hover' }, { to: 'job.sending', part: 'icon', token: 'spring-settle' }],
        keys: [{ key: 'Enter', event: 'KEY_SUBMIT' }]
    };
}

test('transition turns a cubic token into a CSS easing and a spring into linear()', () => {
    const tokens = DSM.tokens.motion.tokens;
    assert.deepEqual(DSM.dom.transition(tokens.hover), { duration: 120, easing: 'cubic-bezier(0.5, 1, 0.89, 1)' });
    assert.deepEqual(DSM.dom.transition(tokens.hover, 'static'), { duration: 0, easing: 'cubic-bezier(0.5, 1, 0.89, 1)' });
    const spring = DSM.dom.transition(tokens['spring-pop']);
    assert.match(spring.easing, /^linear\(0, /);
    assert.match(spring.easing, /, 1\)$/);
    // A spring with bounce goes past its target on the way.
    assert.ok(spring.easing.slice(7, -1).split(', ').map(Number).some(v => v > 1));
    assert.ok(spring.duration > 100 && spring.duration < 1000, String(spring.duration));
    assert.deepEqual(DSM.dom.transition(tokens['spring-pop'], 'static'), { duration: 0, easing: 'linear' });
    assert.equal(DSM.dom.transition(tokens.flash), null);
    assert.equal(DSM.dom.transition(tokens['pulse-beat']), null);
});

test('stylesheet writes the layout as flexbox and each look rule in order', () => {
    const { css, unsupported } = DSM.dom.stylesheet(sendButton());
    const root = '[data-dsm="send-button"]';
    assert.ok(css.includes(`${root} {`));
    assert.match(css, /display: flex;\n  flex-direction: row/);
    assert.match(css, /gap: var\(--dsm-space-related, 4px\)/);
    assert.match(css, /justify-content: safe center/);
    // The fixed icon does not grow; the label hugs its text.
    assert.match(css, /\[data-part="icon"\] \{[^}]*width: 12px;\n  flex: none/);
    assert.match(css, /\[data-part="label"\] \{[^}]*width: auto[^}]*white-space: nowrap/);
    // The boundary part is the root.
    assert.ok(css.includes(`${root} {\n  background-color: var(--dsm-color-surface-raised`));
    assert.ok(css.includes(`${root}:where([data-state~="interaction.hover"]) {\n  background-color: var(--dsm-color-surface-group`));
    assert.ok(css.includes(`${root}:where([data-state~="job.sending"]) [data-part="label"] {\n  display: none`));
    // The ring is an element in the box, drawn with a border.
    assert.match(css, /\[data-part="ring"\] \{[^}]*inset: -2px/);
    assert.ok(css.includes('[data-part="ring"] {\n  border-color: var(--dsm-color-line-focus'));
    assert.ok(css.indexOf('interaction.hover') < css.indexOf('job.sending'), 'the rules keep their order');
    assert.deepEqual(unsupported, ['dial (a arc part: draw it with the SVG adapter)']);
});

test('stylesheet places a part in a free container with its pins', () => {
    const c = {
        name: 'card', size: { w: 200, h: 100 },
        parts: {
            card: { kind: 'box', rect: [20, 20, 100, 50], layout: { width: 'fill' } },
            badge: { kind: 'box', in: 'card', rect: [80, 5, 15, 10], layout: { horizontal: 'end' } },
            dot: { kind: 'box', rect: [90, 40, 20, 20], layout: { horizontal: 'center', vertical: 'center' } }
        },
        look: []
    };
    const { css } = DSM.dom.stylesheet(c);
    assert.match(css, /\[data-part="card"\] \{[^}]*left: 20px;\n  right: 80px/);
    assert.match(css, /\[data-part="badge"\] \{[^}]*right: 5px;\n  width: 15px;\n  top: 5px/);
    assert.match(css, /\[data-part="dot"\] \{[^}]*left: calc\(50% \+ 0px\)[^}]*transform: translate\(-50%, -50%\)/);
});

test('responsive rules apply on the breakpoint names that bind writes', () => {
    const c = sendButton();
    c.layout.responsive = [{ below: 'compact', set: { mode: 'column' } }];
    const { css } = DSM.dom.stylesheet(c);
    assert.match(css, /\[data-dsm="send-button"\]\[data-dsm-below~="compact"\] \{[^}]*flex-direction: column/);
});

test('markup nests the parts as in says, and verify finds the parts that markup lacks', () => {
    const c = sendButton();
    c.parts.pill = { kind: 'box', flow: { mode: 'row' }, layout: { width: 40, height: 16 } };
    c.parts.count = { kind: 'text', in: 'pill', slot: 'label' };
    const html = DSM.dom.markup(c, { slots: { label: '<3>' } });
    assert.equal(html, [
        '<div data-dsm="send-button" tabindex="0">',
        '  <div data-part="icon"></div>',
        '  <span data-part="label">&lt;3&gt;</span>',
        '  <div data-part="ring"></div>',
        '  <div data-part="pill">',
        '    <span data-part="count">&lt;3&gt;</span>',
        '  </div>',
        '</div>', ''].join('\n'));
    const names = [...html.matchAll(/data-part="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(DSM.dom.verify(c, names), { missing: [], unknown: [], ok: true });
    assert.deepEqual(DSM.dom.verify(c, ['icon', 'labl']), { missing: ['label', 'ring', 'pill', 'count'], unknown: ['labl'], ok: false });
});

// ---- a small fake DOM: enough for bind
function element(attrs, kids) {
    const el = {
        attrs: Object.assign({}, attrs), children: kids || [], parent: null, listeners: {}, textContent: '', animations: [],
        style: { props: {}, setProperty(k, v) { this.props[k] = v; } },
        getAttribute(k) { return this.attrs[k] === undefined ? null : this.attrs[k]; },
        setAttribute(k, v) { this.attrs[k] = String(v); },
        removeAttribute(k) { delete this.attrs[k]; },
        addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); },
        removeEventListener(t, fn) { this.listeners[t] = (this.listeners[t] || []).filter(f => f !== fn); },
        fire(t, e) { for (const fn of this.listeners[t] || []) { fn(Object.assign({ preventDefault() { e.prevented = true; } }, e)); } },
        querySelectorAll() { const out = []; const walk = n => { for (const c of n.children) { if (c.attrs['data-part']) { out.push(c); } walk(c); } }; walk(this); return out; },
        closest() { let n = this; while (n && !n.attrs['data-dsm']) { n = n.parent; } return n; },
        contains(x) { while (x) { if (x === this) { return true; } x = x.parent; } return false; },
        getBoundingClientRect() { return this.box || { left: 0, top: 0, width: 10, height: 10 }; },
        animate(frames, opts) { this.animations.push({ frames, opts }); }
    };
    for (const c of el.children) { c.parent = el; }
    return el;
}

test('bind sends the DOM events, writes the state and gives each changed part its motion', () => {
    const icon = element({ 'data-part': 'icon' }), label = element({ 'data-part': 'label' }), ring = element({ 'data-part': 'ring' });
    const nested = element({ 'data-part': 'label' });
    const inner = element({ 'data-dsm': 'other' }, [nested]);
    const root = element({}, [icon, label, ring, inner]);
    const changes = [];
    const b = DSM.dom.bind(root, sendButton(), { slots: { label: 'Go' }, mode: 'full', onChange: s => changes.push(s.active) });
    assert.equal(root.attrs['data-dsm'], 'send-button');
    assert.equal(root.attrs['data-state'], 'interaction interaction.rest job job.idle focus focus.blurred');
    assert.equal(label.textContent, 'Go');
    assert.equal(nested.textContent, '', 'a part of a nested component is not this component\'s part');
    assert.equal(root.attrs['data-dsm-below'], 'compact medium wide');

    root.fire('pointerenter', {});
    assert.match(root.attrs['data-state'], /interaction\.hover/);
    assert.match(root.style.transition, /^background-color 120ms cubic-bezier/);
    assert.equal(icon.style.transition, 'none');

    // Enter acts only while the component has focus.
    root.fire('keydown', { key: 'Enter' });
    assert.match(root.attrs['data-state'], /job\.idle/);
    root.fire('focusin', {});
    assert.equal(root.attrs['data-tags'], 'focused');
    const e = { key: 'Enter' };
    // The icon moves when the label hides: bind animates it from where it was.
    icon.box = { left: 30, top: 10, width: 12, height: 12 };
    const realWrite = root.setAttribute.bind(root);
    root.setAttribute = (k, v) => { realWrite(k, v); if (k === 'data-state' && /sending/.test(v)) { icon.box = { left: 54, top: 10, width: 12, height: 12 }; } };
    root.fire('keydown', e);
    assert.equal(e.prevented, true);
    assert.match(root.attrs['data-state'], /job\.sending/);
    assert.equal(icon.animations.length, 1);
    assert.deepEqual(icon.animations[0].frames, [{ transform: 'translate(-24px, 0px)' }, { transform: 'none' }]);
    assert.match(icon.animations[0].opts.easing, /^linear\(/);

    // An event that the machine does not take in this state does nothing.
    assert.equal(b.send('SUBMIT'), false);
    assert.equal(b.send('DONE'), true);
    b.setSlots({ label: 'Again' });
    assert.equal(label.textContent, 'Again');
    assert.deepEqual(b.verify(), { missing: [], unknown: [], ok: true });
    b.destroy();
    root.fire('pointerleave', {});
    assert.match(root.attrs['data-state'], /interaction\.hover/, 'no listener after destroy');
    assert.ok(changes.length >= 4);
});

test('the exported runtime runs as a classic script and as a CommonJS module', () => {
    const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
    const { execFileSync } = require('node:child_process');
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-dom-'));
    try {
        execFileSync(process.execPath, [path.join(__dirname, '..', 'tools', 'dom.js'), 'export', 'send-button', '--out', out]);
        const file = path.join(out, 'dsm-dom.js');
        const mod = require(file);
        assert.equal(typeof mod.dom.bind, 'function', 'a bundler gets DSM from module.exports');
        assert.ok(mod.components['send-button'], 'with the component');
        const page = {};
        vm.runInNewContext(fs.readFileSync(file, 'utf8'), page);
        assert.equal(typeof page.DSM.dom.bind, 'function', 'a <script> tag still gets the global DSM');
    } finally {
        fs.rmSync(out, { recursive: true, force: true });
    }
});

// ---- accessibility: the a11y field of a component as attributes of the root
test('markup and bind write the role, the name and the states of a11y, and keep them correct in each state', () => {
    const c = sendButton();
    c.a11y = { role: 'button', label: 'label', states: { busy: 'job.sending', pressed: ['job.sending', 'focus.focused'] } };
    assert.match(DSM.dom.markup(c).split('\n')[0], / role="button" aria-label="Send" aria-busy="false" aria-pressed="false">$/);
    assert.match(DSM.dom.markup(c, { slots: { label: 'Envoyer "tout"' } }).split('\n')[0], / aria-label="Envoyer &quot;tout&quot;"/, 'the text of the application, escaped');
    assert.doesNotMatch(DSM.dom.markup(sendButton()), /role=|aria-/, 'a component with no a11y gets no role');

    const root = element({}, [element({ 'data-part': 'label' })]);
    const b = DSM.dom.bind(root, c, { slots: { label: 'Go' }, mode: 'static' });
    assert.deepEqual([root.attrs.role, root.attrs['aria-label'], root.attrs['aria-busy'], root.attrs['aria-pressed']], ['button', 'Go', 'false', 'false']);
    b.send('SUBMIT');
    assert.deepEqual([root.attrs['aria-busy'], root.attrs['aria-pressed']], ['true', 'false'], 'a list of states needs every state');
    b.send('FOCUS');
    assert.equal(root.attrs['aria-pressed'], 'true');
    b.setSlots({ label: 'Again' });
    assert.equal(root.attrs['aria-label'], 'Again', 'the name follows the slot');
    b.send('DONE');
    assert.equal(root.attrs['aria-busy'], 'false');
});

test('bind keeps a name that the application gave, unless the application gives the slots', () => {
    const c = sendButton(); c.a11y = { role: 'button', label: 'label' };
    const named = element({ 'aria-label': 'Senden' }, []);
    DSM.dom.bind(named, c, { mode: 'static' });
    assert.equal(named.attrs['aria-label'], 'Senden');
    const referred = element({ 'aria-labelledby': 'title' }, []);
    DSM.dom.bind(referred, c, { mode: 'static' });
    assert.equal(referred.attrs['aria-label'], undefined);
    const plain = element({}, []);
    const b = DSM.dom.bind(plain, c, { mode: 'static' });
    assert.equal(plain.attrs['aria-label'], 'Send', 'the sample text of the slot, when the application gave no name');
    b.setSlots({ label: 'Go' });
    assert.equal(plain.attrs['aria-label'], 'Go');
});

test('the inactive tag gives aria-disabled, with or without a11y', () => {
    const toggle = DSM.components.toggle, root = element({}, []);
    const b = DSM.dom.bind(root, toggle, { mode: 'static' });
    assert.deepEqual([root.attrs.role, root.attrs['aria-pressed'], root.attrs['aria-disabled']], ['button', 'false', undefined]);
    b.send('VALUE_ON'); b.send('DISABLE');
    assert.deepEqual([root.attrs['aria-pressed'], root.attrs['aria-disabled']], ['true', 'true']);
    const plain = Object.assign({}, toggle); delete plain.a11y;
    const other = element({}, []);
    DSM.dom.bind(other, plain, { mode: 'static' }).send('DISABLE');
    assert.deepEqual([other.attrs.role, other.attrs['aria-disabled']], [undefined, 'true']);
});

const browsers = require('../adapters/canvas/screenshot.js').renderers().filter(r => r.kind === 'browser');
test('in a browser, the exported send-button is a button with a name in every state, busy while it sends', { skip: !browsers.length && 'no browser on this machine' }, async () => {
    const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
    const { execFileSync } = require('node:child_process'), { withPage } = require('../adapters/canvas/browser.js');
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-dom-ax-'));
    try {
        execFileSync(process.execPath, [path.join(__dirname, '..', 'tools', 'dom.js'), 'export', 'send-button', '--demo', '--out', out]);
        await withPage(browsers[0].bin, {}, async page => {
            await page.load('file://' + path.join(out, 'send-button.demo.html'));
            // The button as assistive technology gets it: the accessibility tree of the browser.
            const button = async () => {
                const n = (await page.send('Accessibility.getFullAXTree')).nodes.find(x => x.role && x.role.value === 'button');
                return n && { name: n.name.value, busy: !!(n.properties || []).find(p => p.name === 'busy' && p.value.value), disabled: !!(n.properties || []).find(p => p.name === 'disabled' && p.value.value) };
            };
            assert.deepEqual(await button(), { name: 'Send', busy: false, disabled: false });
            await page.evaluate("(() => { const r = document.querySelector('[data-dsm]'); r.focus(); r.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()");
            assert.equal(await page.evaluate("getComputedStyle(document.querySelector('[data-part=label]')).display"), 'none', 'the label hides while it sends');
            assert.deepEqual(await button(), { name: 'Send', busy: true, disabled: false }, 'the name stays when the label hides');
            await page.evaluate("(binding.send('DONE'), binding.send('DISABLE'), 1)");
            assert.deepEqual(await button(), { name: 'Send', busy: false, disabled: true });
        });
    } finally { fs.rmSync(out, { recursive: true, force: true }); }
});

