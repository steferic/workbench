#!/usr/bin/env node
// A component in the code of an application (adapters/web/dom.js).
//
//   node tools/dom.js export <component> [--out dir] [--demo] [--target react-ts|web-component]
//       Writes <name>.css (the layout, the look and the role variables),
//       <name>.html (a start for the markup) and dsm-dom.js (the runtime:
//       the machine and bind, with the tokens and the component). --demo also
//       writes <name>.demo.html, a page that binds the markup.
//       --target react-ts writes a typed React + TypeScript wrapper (<PascalName>.tsx).
//       --target web-component writes a Custom Element (<name>.wc.js + <name>.wc.d.ts).
//   node tools/dom.js test-spec <component> [--out dir] [--url <url>]
//       Writes <name>.spec.ts: a model-based Playwright E2E contract test that
//       walks stories, pointer/keyboard intents and ARIA states from the statechart.
//   node tools/dom.js verify <component> <file>...
//   Add --project <dir> to either command for a component of another project
//   (its .dsm/project.json names its components and its vocabulary).
//       Reads the data-part names in the files (HTML, JSX, Vue, Svelte) and
//       exits 1 if a part is missing or a name is unknown. Run it in the CI
//       of the application, so that the markup cannot drift from the component.
//
// <component> is a name in components/ or the path of a component file.
const fs = require('node:fs');
const path = require('node:path');
const DSM = require('../index.js');
const { css: tokenCss } = require('../adapters/web/tokens-css.js');

const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const classic = p => read(p).replace(/\nif \(typeof module === 'object'[^\n]*\n?/, '\n')
    .replace(/\(typeof require === 'function' \? require\([^)]*\) : \{\}\)/g, '{}');

function load(arg) {
    if (DSM.components[arg]) { return DSM.components[arg]; }
    if (fs.existsSync(arg)) { return JSON.parse(fs.readFileSync(arg, 'utf8')); }
    throw new Error(`No component ${arg}: give a name in components/ or the path of a file.`);
}

// The runtime for a page: the core files that bind needs, the tokens, and the components. It is a classic
// script that also runs as a CommonJS module.
function runtime(components) {
    const pm = read('vendor/pmath.js').replace(/if \(typeof module === 'object'[^\n]*\n?/, '');
    const tokens = { roles: DSM.tokens.roles, motion: DSM.tokens.motion, scale: DSM.tokens.scale, styles: DSM.tokens.styles };
    return [pm, 'var DSM = { pm: PMATH };']
        .concat(['core/machine.js', 'core/motion.js', 'core/contrast.js', 'core/layout.js', 'core/component.js', 'adapters/web/dom.js'].map(classic))
        .concat([`DSM.tokens = ${JSON.stringify(tokens)};`, `DSM.components = ${JSON.stringify(Object.fromEntries(components.map(c => [c.name, c])))};`,
            // A bundler (esbuild, Vite) imports the file as a CommonJS module; a <script> tag gets the global DSM.
            "if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }"])
        .join('\n;\n');
}

// The data-part names in a source file. A name in an expression ({...}) cannot be read, so it is reported.
function partNames(text) {
    const names = [], dynamic = [];
    for (const m of text.matchAll(/data-part\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*["'`]([^"'`$]*)["'`]\s*\}|(\{[^}]*\}))/g)) {
        const name = m[1] ?? m[2] ?? m[3];
        if (name !== undefined) { names.push(name); } else { dynamic.push(m[4]); }
    }
    return { names, dynamic };
}

const pascal = s => String(s || '').split(/[^a-zA-Z0-9]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join('') || 'Component';
const unionOf = items => (items.length ? items.map(s => JSON.stringify(s)).join(' | ') : 'never');

function typeDefs(c) {
    const P = pascal(c.name);
    const m = DSM.createMachine(c.machine);
    const parts = Object.entries(c.parts || {}).filter(([, p]) => ['box', 'text', 'ring', 'child'].includes(p.kind) && !p.boundary).map(([k]) => k);
    const slotKeys = Object.keys(c.slots || {});
    const valueKeys = Object.keys(c.values || {});
    const variantEntries = Object.entries(c.variants || {});
    const lines = [
        `export type ${P}Event = ${unionOf(m.events)};`,
        `export type ${P}State = ${unionOf(m.paths())};`,
        `export type ${P}Part = ${unionOf(parts)};`,
        `export interface ${P}Slots {`,
        ...slotKeys.map(k => `  ${JSON.stringify(k)}?: string;`),
        `}`,
        `export interface ${P}Values {`,
        ...valueKeys.map(k => `  ${JSON.stringify(k)}?: number;`),
        `}`,
        `export interface ${P}Variants {`,
        ...variantEntries.map(([axis, opts]) => `  ${JSON.stringify(axis)}?: ${unionOf(Object.keys(opts || {}))};`),
        `}`,
        `export interface ${P}Snapshot {`,
        `  value: Record<string, unknown> | string;`,
        `  active: ${P}State[];`,
        `}`,
        `export interface ${P}Handle {`,
        `  send(event: ${P}Event | { type: ${P}Event; [key: string]: unknown }): boolean;`,
        `  state(): ${P}Snapshot;`,
        `  setSlots(next: Partial<${P}Slots>): void;`,
        `  setValues(next: Partial<${P}Values>): void;`,
        `  setVariant(next: Partial<${P}Variants> | null): void;`,
        `}`
    ];
    return { P, code: lines.join('\n') };
}

function jsxParts(c) {
    const parts = c.parts || {};
    const boundary = Object.keys(parts).find(k => parts[k].boundary);
    const kids = {};
    for (const [k, p] of Object.entries(parts)) {
        if (k === boundary || !['box', 'text', 'ring', 'child'].includes(p.kind)) { continue; }
        const parent = p.kind === 'ring' ? (p.around === boundary ? '' : p.around) : p.in === undefined ? '' : p.in;
        (kids[parent] = kids[parent] || []).push(k);
    }
    const lines = [];
    const emit = (k, depth) => {
        const p = parts[k], pad = '  '.repeat(depth);
        if (p.kind === 'text') {
            const fallback = JSON.stringify((c.slots || {})[p.slot] ?? '');
            lines.push(`${pad}<span data-part=${JSON.stringify(k)}>{slots?.[${JSON.stringify(p.slot)}] ?? ${fallback}}</span>`);
            return;
        }
        if (!kids[k]) {
            lines.push(`${pad}<div data-part=${JSON.stringify(k)}${p.kind === 'child' ? ` data-component=${JSON.stringify(p.component)}` : ''} />`);
            return;
        }
        lines.push(`${pad}<div data-part=${JSON.stringify(k)}>`);
        for (const ch of kids[k]) { emit(ch, depth + 1); }
        lines.push(`${pad}</div>`);
    };
    for (const k of kids[''] || []) { emit(k, 3); }
    return lines.join('\n');
}

function reactWrapper(c) {
    const { P, code: types } = typeDefs(c);
    const focusable = (c.intents || []).length || Object.values(c.parts || {}).some(p => p.kind === 'ring');
    return `// Generated by tools/dom.js (--target react-ts) from component "${c.name}".
import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import DSM from './dsm-dom.js';
import './${c.name}.css';

${types}

export interface ${P}Props {
  slots?: ${P}Slots;
  values?: ${P}Values;
  variant?: ${P}Variants;
  mode?: 'full' | 'reduced' | 'static';
  className?: string;
  onChange?: (snapshot: ${P}Snapshot) => void;
}

export const ${P} = forwardRef<${P}Handle, ${P}Props>(function ${P}(
  { slots, values, variant, mode, className, onChange },
  ref
) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const bindingRef = useRef<${P}Handle | null>(null);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const binding = DSM.dom.bind(el, DSM.components[${JSON.stringify(c.name)}], {
      slots: slots || {},
      values: values || {},
      variant,
      mode,
      onChange,
    });
    bindingRef.current = binding as unknown as ${P}Handle;
    return () => {
      binding.destroy();
      bindingRef.current = null;
    };
  }, [mode]);

  useEffect(() => {
    if (slots) bindingRef.current?.setSlots(slots);
  }, [slots]);

  useEffect(() => {
    if (values) bindingRef.current?.setValues(values);
  }, [values]);

  useEffect(() => {
    if (variant !== undefined) bindingRef.current?.setVariant(variant);
  }, [variant]);

  useImperativeHandle(ref, () => ({
    send: event => bindingRef.current?.send(event) ?? false,
    state: () => bindingRef.current?.state() ?? { value: {}, active: [] },
    setSlots: next => bindingRef.current?.setSlots(next),
    setValues: next => bindingRef.current?.setValues(next),
    setVariant: next => bindingRef.current?.setVariant(next),
  }));

  return (
    <div ref={rootRef} data-dsm=${JSON.stringify(c.name)}${focusable ? ' tabIndex={0}' : ''} className={className}>
${jsxParts(c)}
    </div>
  );
});

export default ${P};
`;
}

function webComponentWrapper(c, fullCss) {
    const { P, code: types } = typeDefs(c);
    const tag = `dsm-${c.name.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}`;
    const slotAttrs = Object.keys(c.slots || {}).map(k => `slot-${k}`);
    const variantAttrs = Object.keys(c.variants || {}).map(k => `variant-${k}`);
    const observed = ['mode', ...slotAttrs, ...variantAttrs];
    const html = DSM.dom.markup(c);
    const js = `// Generated by tools/dom.js (--target web-component) from component "${c.name}".
// Registers <${tag}> with Shadow DOM, scoped styles, and DSM.dom.bind.
(function (root) {
  'use strict';
  const DSM = root.DSM || (typeof require === 'function' ? require('./dsm-dom.js') : null);
  const CSS = ${JSON.stringify(fullCss)};
  const MARKUP = ${JSON.stringify(html)};
  const COMP = ${JSON.stringify(c.name)};
  const SLOT_KEYS = ${JSON.stringify(Object.keys(c.slots || {}))};
  const VARIANT_KEYS = ${JSON.stringify(Object.keys(c.variants || {}))};

  class ${P}Element extends HTMLElement {
    static get observedAttributes() { return ${JSON.stringify(observed)}; }
    constructor() {
      super();
      this.attachShadow({ mode: 'open' });
      this._binding = null;
    }
    connectedCallback() {
      const style = document.createElement('style');
      style.textContent = CSS;
      const tpl = document.createElement('template');
      tpl.innerHTML = MARKUP;
      this.shadowRoot.replaceChildren(style, tpl.content.cloneNode(true));
      const host = this.shadowRoot.querySelector('[data-dsm]');
      const slots = {};
      for (const k of SLOT_KEYS) { const v = this.getAttribute('slot-' + k); if (v !== null) slots[k] = v; }
      const variant = {};
      for (const k of VARIANT_KEYS) { const v = this.getAttribute('variant-' + k); if (v !== null) variant[k] = v; }
      this._binding = DSM.dom.bind(host, DSM.components[COMP], {
        slots,
        variant: Object.keys(variant).length ? variant : undefined,
        mode: this.getAttribute('mode') || undefined,
        onChange: snap => this.dispatchEvent(new CustomEvent('dsm-change', { detail: snap, bubbles: true, composed: true }))
      });
    }
    disconnectedCallback() {
      if (this._binding) { this._binding.destroy(); this._binding = null; }
    }
    attributeChangedCallback(name, _old, val) {
      if (!this._binding) return;
      if (name.startsWith('slot-')) { this._binding.setSlots({ [name.slice(5)]: val ?? '' }); }
      else if (name.startsWith('variant-')) { this._binding.setVariant({ [name.slice(8)]: val }); }
    }
    send(event) { return this._binding ? this._binding.send(event) : false; }
    get state() { return this._binding ? this._binding.state() : null; }
    setSlots(next) { if (this._binding) this._binding.setSlots(next); }
    setValues(next) { if (this._binding) this._binding.setValues(next); }
    setVariant(next) { if (this._binding) this._binding.setVariant(next); }
  }
  if (typeof customElements !== 'undefined' && !customElements.get(${JSON.stringify(tag)})) {
    customElements.define(${JSON.stringify(tag)}, ${P}Element);
  }
  if (typeof module === 'object' && module.exports) { module.exports = { ${P}Element, tag: ${JSON.stringify(tag)} }; }
})(typeof globalThis !== 'undefined' ? globalThis : window);
`;
    const dts = `// Type declarations for <${tag}>.
${types}

export declare class ${P}Element extends HTMLElement implements ${P}Handle {
  readonly state: ${P}Snapshot | null;
  send(event: ${P}Event | { type: ${P}Event; [key: string]: unknown }): boolean;
  setSlots(next: Partial<${P}Slots>): void;
  setValues(next: Partial<${P}Values>): void;
  setVariant(next: Partial<${P}Variants> | null): void;
}
export declare const tag: ${JSON.stringify(tag)};
`;
    return { tag, js, dts };
}

// Generate a Playwright E2E contract test directly from the statechart, intents, keys, a11y and stories.
function playwrightSpec(c, options = {}) {
    const url = options.url || `./${c.name}.demo.html`;
    const m = DSM.createMachine(c.machine);
    const exp = DSM.explore(m);
    const parts = Object.entries(c.parts || {}).filter(([, p]) => ['box', 'text', 'ring', 'child'].includes(p.kind) && !p.boundary).map(([k]) => k);
    const keyByEvent = {};
    for (const k of c.keys || []) { if (!keyByEvent[k.event]) keyByEvent[k.event] = k.key; }
    const stepCode = ev => {
        if (ev === 'POINTER_ENTER') return `  await root.hover();`;
        if (ev === 'POINTER_LEAVE') return `  await root.dispatchEvent('pointerleave');`;
        if (ev === 'POINTER_DOWN') return `  await root.dispatchEvent('pointerdown');`;
        if (ev === 'POINTER_UP') return `  await root.dispatchEvent('pointerup');`;
        if (ev === 'CANCEL') return `  await root.dispatchEvent('pointercancel');`;
        if (ev === 'FOCUS') return `  await root.focus();`;
        if (ev === 'BLUR') return `  await root.blur();`;
        if (keyByEvent[ev]) return `  await root.press(${JSON.stringify(keyByEvent[ev])});`;
        return `  await page.evaluate((e) => (window as any).binding?.send(e), ${JSON.stringify(ev)});`;
    };
    const initActor = m.start();
    const initAria = DSM.dom.aria(c, initActor);
    const storyTests = (c.stories || []).map(st => {
        const cfg = DSM.explore.resolveStory(exp, st);
        if (!cfg) return null;
        const actor = DSM.explore.actorAt(m, cfg);
        const expectedAria = DSM.dom.aria(c, actor);
        const ariaAsserts = Object.entries(expectedAria).map(([k, v]) =>
            v === null
                ? `  await expect(root).not.toHaveAttribute(${JSON.stringify(k)});`
                : `  await expect(root).toHaveAttribute(${JSON.stringify(k)}, ${JSON.stringify(v)});`
        );
        const stateAsserts = cfg.atomics.map(p => `  await expect(root).toHaveAttribute('data-state', /\\b${p.replace(/\./g, '\\.')}\\b/);`);
        return `test(${JSON.stringify(`${c.name} reaches story "${st.name}"`)}, async ({ page }) => {\n` +
            `  await page.goto(${JSON.stringify(url)});\n` +
            `  const root = page.locator('[data-dsm=${JSON.stringify(c.name)}]').first();\n` +
            cfg.via.map(stepCode).join('\n') + (cfg.via.length ? '\n' : '') +
            stateAsserts.join('\n') + '\n' +
            ariaAsserts.join('\n') + '\n});';
    }).filter(Boolean);

    const intentTests = (c.intents || []).map(it => {
        const kb = (it.keyboard || [])[0];
        const edge = kb && exp.edges.find(e => e.event === kb);
        if (!edge) return null;
        const fromCfg = exp.reachable.find(r => r.key === edge.from);
        const toAtomics = edge.to.split('|');
        return `test(${JSON.stringify(`${c.name} keyboard intent "${it.name}" (${kb})`)}, async ({ page }) => {\n` +
            `  await page.goto(${JSON.stringify(url)});\n` +
            `  const root = page.locator('[data-dsm=${JSON.stringify(c.name)}]').first();\n` +
            fromCfg.via.map(stepCode).join('\n') + (fromCfg.via.length ? '\n' : '') +
            stepCode(kb) + '\n' +
            toAtomics.map(p => `  await expect(root).toHaveAttribute('data-state', /\\b${p.replace(/\./g, '\\.')}\\b/);`).join('\n') + '\n});';
    }).filter(Boolean);

    const variantCombos = DSM.component.variantCombinations(c).filter(Boolean);
    const variantTest = variantCombos.length ? [
        `test(${JSON.stringify(`${c.name} renders every declared variant combination`)}, async ({ page }) => {\n` +
        `  await page.goto(${JSON.stringify(url)});\n` +
        `  const root = page.locator('[data-dsm=${JSON.stringify(c.name)}]').first();\n` +
        variantCombos.map(sel =>
            `  await page.evaluate((v) => (window as any).binding?.setVariant(v), ${JSON.stringify(sel)});\n` +
            Object.entries(sel).map(([axis, opt]) => `  await expect(root).toHaveAttribute(${JSON.stringify('data-variant-' + axis)}, ${JSON.stringify(opt)});`).join('\n')
        ).join('\n') + '\n});'
    ] : [];

    return `// Model-based Playwright contract tests generated from DSM component "${c.name}".
// Covers anatomy (${parts.length} parts), ${storyTests.length} stories, ${intentTests.length} keyboard intents and ARIA state parity.
import { test, expect } from '@playwright/test';

test(${JSON.stringify(`${c.name} mounts required DOM anatomy and initial ARIA`)}, async ({ page }) => {
  await page.goto(${JSON.stringify(url)});
  const root = page.locator('[data-dsm=${JSON.stringify(c.name)}]').first();
  await expect(root).toBeVisible();
${parts.map(p => `  await expect(root.locator('[data-part=${JSON.stringify(p)}]')).toHaveCount(1);`).join('\n')}
${Object.entries(initAria).filter(([, v]) => v !== null).map(([k, v]) => `  await expect(root).toHaveAttribute(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n')}
});

${[...storyTests, ...intentTests, ...variantTest].join('\n\n')}
`;
}

function exportComponent(c, out, demo, options = {}) {
    fs.mkdirSync(out, { recursive: true });
    const sheet = DSM.dom.stylesheet(c);
    // The theme that the component is designed for gives the roles their colours. An application can override them.
    const theme = c.theme && DSM.tokens.themes[c.theme];
    const themeCss = theme ? `/* theme: ${c.theme} */\n:root {\n${Object.entries(theme.roles).map(([r, v]) => `  --dsm-color-${r.replace(/\./g, '-')}: ${v};`).join('\n')}\n}\n` : '';
    const fullCss = tokenCss() + themeCss + '\n' + sheet.css;
    fs.writeFileSync(path.join(out, `${c.name}.css`), fullCss);
    fs.writeFileSync(path.join(out, `${c.name}.html`), DSM.dom.markup(c, options.variant ? { variant: options.variant } : undefined));
    fs.writeFileSync(path.join(out, 'dsm-dom.js'), runtime([c]));
    const written = [`${c.name}.css`, `${c.name}.html`, 'dsm-dom.js'];
    if (options.target === 'react-ts') {
        const file = `${pascal(c.name)}.tsx`;
        fs.writeFileSync(path.join(out, file), reactWrapper(c));
        written.push(file);
    } else if (options.target === 'web-component') {
        const wc = webComponentWrapper(c, fullCss);
        fs.writeFileSync(path.join(out, `${c.name}.wc.js`), wc.js);
        fs.writeFileSync(path.join(out, `${c.name}.wc.d.ts`), wc.dts);
        written.push(`${c.name}.wc.js`, `${c.name}.wc.d.ts`);
    }
    if (demo) {
        const page = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${c.name}</title>
<link rel="stylesheet" href="${c.name}.css">
<style>body { margin: 0; padding: 24px; background: var(--dsm-color-${(c.surround || 'surface.device').replace(/\./g, '-')}); font-family: Inter, ui-sans-serif, system-ui, sans-serif; }</style>
</head><body>
${DSM.dom.markup(c, options.variant ? { variant: options.variant } : undefined)}<script src="dsm-dom.js"></script>
<script>
  window.binding = DSM.dom.bind(document.querySelector('[data-dsm="${c.name}"]'), DSM.components[${JSON.stringify(c.name)}], { slots: {} });
</script>
</body></html>
`;
        fs.writeFileSync(path.join(out, `${c.name}.demo.html`), page);
        written.push(`${c.name}.demo.html`);
    }
    for (const f of written) { console.log(`wrote ${path.relative(process.cwd(), path.join(out, f))}`); }
    if (sheet.unsupported.length) { console.log(`not written as CSS: ${sheet.unsupported.join('; ')}`); }
    if ((c.intents || []).length && !c.a11y) { console.log('no a11y: the markup has no role and no name for assistive technology. Add a11y to the component (docs/spec.md, section 2).'); }
    return written;
}

function exportTestSpec(c, out, options = {}) {
    fs.mkdirSync(out, { recursive: true });
    const file = `${c.name}.spec.ts`;
    fs.writeFileSync(path.join(out, file), playwrightSpec(c, options));
    console.log(`wrote ${path.relative(process.cwd(), path.join(out, file))}`);
    return file;
}

function verifyFiles(c, files) {
    const names = new Set(), dynamic = [];
    for (const f of files) {
        const r = partNames(fs.readFileSync(f, 'utf8'));
        r.names.forEach(n => names.add(n));
        r.dynamic.forEach(d => dynamic.push(`${f}: data-part=${d}`));
    }
    const v = DSM.dom.verify(c, Array.from(names));
    for (const m of v.missing) { console.log(`error  missing-part  The markup has no element with data-part="${m}".`); }
    for (const u of v.unknown) { console.log(`error  unknown-part  The markup has data-part="${u}", which ${c.name} does not have${c.parts && c.parts[u] && c.parts[u].boundary ? ' as an element: the boundary part is the root (data-dsm)' : ''}.`); }
    for (const d of dynamic) { console.log(`warn   dynamic-part  ${d} is an expression; verify cannot read it.`); }
    console.log(v.ok ? `ok   ${c.name}  ${names.size} part(s) found in ${files.length} file(s)` : `fail ${c.name}`);
    return v.ok;
}

if (require.main === module) {
    try {
        const { project, rest: args } = require('./project.js').projectArg(process.argv.slice(2));
        if (project) { require('./project.js').useProject(DSM, project); }
        const [cmd, name, ...rest] = args;
        if (cmd === 'export' && name) {
            const i = rest.indexOf('--out');
            const ti = rest.indexOf('--target');
            const target = ti >= 0 ? rest[ti + 1] : undefined;
            if (target && !['react-ts', 'web-component'].includes(target)) { throw new Error(`Unknown target ${target}. Use react-ts or web-component.`); }
            exportComponent(load(name), i >= 0 ? path.resolve(rest[i + 1]) : path.join(ROOT, 'dist', 'dom'), rest.includes('--demo'), { target });
        } else if (cmd === 'test-spec' && name) {
            const i = rest.indexOf('--out');
            const ui = rest.indexOf('--url');
            exportTestSpec(load(name), i >= 0 ? path.resolve(rest[i + 1]) : path.join(ROOT, 'dist', 'dom'), { url: ui >= 0 ? rest[ui + 1] : undefined });
        } else if (cmd === 'verify' && name && rest.length) {
            process.exitCode = verifyFiles(load(name), rest) ? 0 : 1;
        } else {
            console.log('usage: node tools/dom.js export <component> [--out dir] [--demo] [--target react-ts|web-component]\n       node tools/dom.js test-spec <component> [--out dir] [--url url]\n       node tools/dom.js verify <component> <file>...');
            process.exitCode = 2;
        }
    } catch (e) { console.error(e.message); process.exitCode = 2; }
}
module.exports = { runtime, partNames, exportComponent, exportTestSpec, verifyFiles, reactWrapper, webComponentWrapper, playwrightSpec, typeDefs };
