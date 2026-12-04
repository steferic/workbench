// design-state-machine / web adapter: a component on real DOM elements.
//
// The SVG adapter draws a component. This adapter binds a component to the
// markup of an application (React, Vue, Svelte or plain HTML), so that the
// component file stays the source of the look, the layout and the motion:
//
//   stylesheet(component)            CSS: the layout as flexbox or absolute
//                                    positions, and each look rule as a rule
//                                    on [data-state~="<path>"]. A later look
//                                    rule wins, as in the core.
//   markup(component, { slots })     an HTML start: one element per part, with
//                                    data-part, nested as `in` says
//   bind(root, component, options)   runs the machine on the elements: it sends
//                                    the DOM events, writes data-state, gives
//                                    each changed part its motion token, and
//                                    animates a reflow (FLIP)
//   verify(component, partNames)     the parts that the markup lacks or adds
//   transition(token, mode)          a motion token as { duration, easing }
//
// The application writes the elements; each element of a part carries
// data-part="<name>", and the root carries data-dsm="<component name>".
// The root is the boundary part. Colours are var(--dsm-color-<role>), as
// `npm run css` writes them. A classic script with no imports, like the core.
var DSM = (function (DSM) {
    'use strict';

    const CUBIC = {
        linear: 'linear', 'out-quad': 'cubic-bezier(0.5, 1, 0.89, 1)', 'out-cubic': 'cubic-bezier(0.33, 1, 0.68, 1)',
        'in-out-cubic': 'cubic-bezier(0.65, 0, 0.35, 1)', 'out-expo': 'cubic-bezier(0.16, 1, 0.3, 1)', step: 'steps(1, end)'
    };
    // The DOM events that become machine events. An event that the machine does not know is not sent.
    const POINTER = { pointerenter: 'POINTER_ENTER', pointerleave: 'POINTER_LEAVE', pointerdown: 'POINTER_DOWN', pointerup: 'POINTER_UP', pointercancel: 'CANCEL' };
    // The look properties that this adapter writes as CSS. Others are named in `unsupported`.
    const DRAWN = ['fill', 'stroke', 'text', 'alpha', 'hidden', 'radius', 'width', 'dx', 'dy', 'elevation', 'slot'];
    // The parts that are elements. A path, an arc and a plot are drawings: use the SVG adapter for them.
    const ELEMENTS = ['box', 'text', 'ring', 'child'];

    const scaleOf = o => (o && o.scale) || (DSM.tokens && DSM.tokens.scale) || { space: {}, type: {}, radius: {}, stroke: {}, breakpoints: {} };
    const roleVar = role => `var(--dsm-color-${String(role).replace(/\./g, '-')}${fallbackOf(role)})`;
    function fallbackOf(role) {
        const r = DSM.tokens && DSM.tokens.roles && DSM.tokens.roles.roles && DSM.tokens.roles.roles[role];
        return r ? ', ' + r.fallback : '';
    }
    const px = v => `${Math.round(v * 100) / 100}px`;
    const space = (scale, name, dflt) => `var(--dsm-space-${name === undefined ? dflt : name}, ${px(scale.space[name === undefined ? dflt : name] || 0)})`;
    const cssEsc = s => String(s).replace(/["\\]/g, '\\$&');

    // ---------------------------------------------------------------- motion

    // A motion token as a CSS transition: { duration (ms), easing }. A spring
    // becomes a linear() easing sampled from the same spring as the core. A
    // token that is not a move from one value to another (a decay, a pulse) is null.
    function transition(token, mode) {
        if (!token) { return null; }
        const m = mode || 'full';
        if (DSM.motion.isSpring(token)) {
            const s = new DSM.motion.Spring(0);
            s.set(1, token, m);
            const dt = 1000 / 120, values = [0];
            let t = 0;
            while (!s.settled(1e-3) && t < 3000) { s.step(dt); t += dt; values.push(Math.round(s.value * 1000) / 1000); }
            if (t === 0) { return { duration: 0, easing: 'linear' }; }
            values[values.length - 1] = 1;
            // Keep at most 60 points: enough for a smooth curve, short enough for a style.
            const step = Math.max(1, Math.ceil(values.length / 60));
            const kept = values.filter((v, i) => i % step === 0 || i === values.length - 1);
            return { duration: Math.round(t), easing: `linear(${kept.join(', ')})` };
        }
        const r = DSM.motion.resolve(token, m);
        if (r.unit !== 'ms' || r.period || !CUBIC[r.curve]) { return null; }
        return { duration: r.duration, easing: CUBIC[r.curve] };
    }

    // ---------------------------------------------------------------- CSS

    // The CSS of a look property set on a part.
    function declarations(component, name, set, scale, unsupported) {
        const def = name === 'root' ? { kind: 'box' } : (component.parts || {})[name] || {};
        const out = [];
        for (const [key, value] of Object.entries(set)) {
            if (value && typeof value === 'object' && !Array.isArray(value)) { unsupported.add(`${name}.${key} (a value from an input: bind sets it)`); continue; }
            if (key === 'fill') { out.push(`background-color: ${value === null ? 'transparent' : roleVar(value)}`); }
            else if (key === 'stroke') {
                if (def.kind === 'ring') { out.push(`border-color: ${value === null ? 'transparent' : roleVar(value)}`); }
                else { out.push(value === null ? 'outline-color: transparent' : `outline-color: ${roleVar(value)}`); }
            }
            else if (key === 'width') {
                const w = value === 'focus' ? scale.stroke.focus : value;
                if (typeof w === 'number') { out.push(def.kind === 'ring' ? `border-width: ${px(w)}` : `outline-width: ${px(w)}; outline-offset: ${px(-w)}`); }
            }
            else if (key === 'text') { out.push(`color: ${roleVar(value)}`); }
            else if (key === 'alpha') { out.push(`opacity: ${value}`); }
            else if (key === 'hidden') { out.push(value ? 'display: none' : `display: ${displayOf(component, name)}`); }
            else if (key === 'radius') { out.push(`border-radius: ${px(typeof value === 'number' ? value : (scale.radius[value] || 0))}`); }
            else if (key === 'dx' || key === 'dy') { /* written with its pair below */ }
            else if (key === 'elevation') { out.push(`box-shadow: ${shadow(value)}`); }
            else if (key === 'slot') { /* bind writes the text of the slot */ }
            else { unsupported.add(`${name}.${key}`); }
        }
        if (set.dx !== undefined || set.dy !== undefined) { out.push(`translate: ${px(Number(set.dx) || 0)} ${px(Number(set.dy) || 0)}`); }
        return out;
    }
    const ELEVATION = { 'raised-lg': 1.6, raised: 1, 'raised-sm': 0.55, flat: 0, 'inset-sm': -0.55, inset: -1 };
    function shadow(level) {
        const e = ELEVATION[level] || 0;
        if (!e) { return 'none'; }
        const o = px(Math.abs(e) * 3), b = px(Math.abs(e) * 6), n = px(-Math.abs(e) * 3), inset = e < 0 ? 'inset ' : '';
        return `${inset}${n} ${n} ${b} ${roleVar('shadow.highlight')}, ${inset}${o} ${o} ${b} ${roleVar('shadow.drop')}`;
    }
    // A stroke is an outline inside the edge, so that it does not change the size of the part.
    const outlineBase = scale => [`outline: ${px(scale.stroke.guide || 1)} solid transparent`, `outline-offset: ${px(-(scale.stroke.guide || 1))}`];
    function displayOf(component, name) {
        const p = name === 'root' ? { flow: component.layout } : (component.parts || {})[name] || {};
        const mode = p.flow && p.flow.mode;
        return mode === 'row' || mode === 'column' ? 'flex' : p.kind === 'text' ? 'block' : 'block';
    }

    // The CSS of a container: flexbox for a row or a column, a positioned box for free.
    function containerCss(cfg, scale) {
        const mode = (cfg && cfg.mode) || 'free';
        if (mode === 'free') { return ['position: relative']; }
        // `safe`: content that overflows starts at the padding, as in DSM.layout.solve, and is not cut on both sides.
        const align = { start: 'flex-start', end: 'safe flex-end', center: 'safe center', stretch: 'stretch' };
        const justify = { start: 'flex-start', end: 'safe flex-end', center: 'safe center', between: 'space-between' };
        return [
            'display: flex', `flex-direction: ${mode}`, 'position: relative',
            `gap: ${space(scale, cfg.gap, 'group')}`, `padding: ${space(scale, cfg.padding, 'inset')}`,
            `align-items: ${align[cfg.align || 'start']}`, `justify-content: ${justify[cfg.justify || 'start']}`,
            `flex-wrap: ${cfg.wrap ? 'wrap' : 'nowrap'}`
        ];
    }

    // The CSS that places one part in its container.
    function placementCss(component, name, scale) {
        const parts = component.parts || {}, p = parts[name], l = p.layout || {};
        const container = p.in === undefined ? component.layout : parts[p.in].flow;
        const mode = (container && container.mode) || 'free';
        const out = ['box-sizing: border-box', 'margin: 0'];
        const rect = Array.isArray(p.rect) ? p.rect : p.kind === 'child' && p.at ? [...p.at, ...(p.size || [0, 0])] : null;
        if (mode === 'free') {
            const base = p.in === undefined ? component.size : { w: parts[p.in].rect[2], h: parts[p.in].rect[3] };
            const [x, y, w, h] = rect || [0, 0, 0, 0];
            out.push('position: absolute');
            for (const [pin, sizing, start, end, size, pos, len, total] of [[l.horizontal, l.width, 'left', 'right', 'width', x, w, base.w], [l.vertical, l.height, 'top', 'bottom', 'height', y, h, base.h]]) {
                if (pin === 'stretch' || sizing === 'fill') { out.push(`${start}: ${px(pos)}`, `${end}: ${px(total - pos - len)}`); }
                else if (pin === 'end') { out.push(`${end}: ${px(total - pos - len)}`, `${size}: ${sizing === 'hug' ? 'auto' : px(len)}`); }
                else if (pin === 'center') { out.push(`${start}: calc(50% + ${px(pos + len / 2 - total / 2)})`, `${size}: ${sizing === 'hug' ? 'auto' : px(len)}`); }
                else { out.push(`${start}: ${px(pos)}`, `${size}: ${sizing === 'hug' ? 'auto' : px(len)}`); }
            }
            // A centred part is placed by its centre.
            if (l.horizontal === 'center' || l.vertical === 'center') { out.push(`transform: translate(${l.horizontal === 'center' ? '-50%' : '0'}, ${l.vertical === 'center' ? '-50%' : '0'})`); }
        } else {
            const row = container.mode === 'row';
            for (const [axis, sizing, i] of [['width', l.width, 2], ['height', l.height, 3]]) {
                const main = (axis === 'width') === row;
                if (typeof sizing === 'number') { out.push(`${axis}: ${px(sizing)}`); if (main) { out.push('flex: none'); } }
                else if (sizing === 'fill') { out.push(main ? 'flex: 1 1 0' : 'align-self: stretch', `min-${axis}: 0`); }
                else if (sizing === 'hug' || !rect) { out.push(`${axis}: auto`); if (main) { out.push('flex: none'); } }
                else { out.push(`${axis}: ${px(rect[i])}`); if (main) { out.push('flex: none'); } }
            }
        }
        for (const k of ['minWidth', 'maxWidth', 'minHeight', 'maxHeight']) {
            if (l[k] !== undefined) { out.push(`${k.replace(/[A-Z]/, c => '-' + c.toLowerCase())}: ${px(l[k])}`); }
        }
        return out;
    }

    function stylesheet(component, options) {
        const o = options || {};
        const scale = scaleOf(o);
        const name = component.name;
        const root = `[data-dsm="${cssEsc(name)}"]`;
        const sel = part => (part === 'root' ? root : `${root} [data-part="${cssEsc(part)}"]`);
        const parts = component.parts || {};
        const boundary = Object.keys(parts).find(k => parts[k].boundary);
        const partSel = k => (k === boundary ? sel('root') : sel(k));
        const unsupported = new Set();
        const rules = [];
        const rule = (selector, decls) => { if (decls.length) { rules.push(`${selector} {\n  ${decls.join(';\n  ')};\n}`); } };

        // The root: its size, its layout, and the boundary part's shape.
        const rootDecls = ['box-sizing: border-box', `width: ${px(component.size.w)}`, `min-height: ${px(component.size.h)}`, 'font-family: var(--dsm-font, Inter, ui-sans-serif, system-ui, sans-serif)'].concat(containerCss(component.layout, scale));
        if (boundary && parts[boundary].radius !== undefined) { rootDecls.push(`border-radius: ${px(typeof parts[boundary].radius === 'number' ? parts[boundary].radius : scale.radius[parts[boundary].radius] || 0)}`); }
        if (!component.layout || (component.layout.mode || 'free') === 'free') { rootDecls.push(`height: ${px(component.size.h)}`); }
        rootDecls.push(...outlineBase(scale));
        rule(root, rootDecls);

        for (const [k, p] of Object.entries(parts)) {
            if (k === boundary) { continue; }
            if (!ELEMENTS.includes(p.kind)) { unsupported.add(`${k} (a ${p.kind} part: draw it with the SVG adapter)`); continue; }
            let decls;
            if (p.kind === 'ring') {
                const out = p.outset === undefined ? 3 : p.outset;
                const around = parts[p.around] || {};
                const r = around.radius === undefined ? 0 : typeof around.radius === 'number' ? around.radius : scale.radius[around.radius] || 0;
                decls = ['position: absolute', `inset: ${px(-out)}`, `border: ${px(scale.stroke.guide || 1)} solid transparent`, `border-radius: ${px(r + out)}`, 'pointer-events: none', 'box-sizing: border-box'];
            } else {
                decls = placementCss(component, k, scale);
                if (p.flow) { decls = decls.concat(containerCss(p.flow, scale).filter(d => d !== 'position: relative')); }
                if (p.kind === 'box') {
                    if (!p.flow && !decls.includes('position: absolute')) { decls.push('position: relative'); }
                    decls.push(...outlineBase(scale));
                    if (p.radius !== undefined) { decls.push(`border-radius: ${px(typeof p.radius === 'number' ? p.radius : scale.radius[p.radius] || 0)}`); }
                }
                if (p.kind === 'text') {
                    const t = scale.type[p.type || 'label'] || scale.type.label || { size: 11 };
                    decls.push(p.size ? `font-size: ${px(p.size)}` : `font-size: var(--dsm-text-${p.type || 'label'}, ${px(t.size)})`,
                        'line-height: 1.25', 'white-space: nowrap', 'overflow: hidden', 'text-overflow: ellipsis', `text-align: ${p.align || 'left'}`);
                }
            }
            rule(partSel(k), decls);
        }
        // The ring is drawn by its box: the box must hold it.
        for (const p of Object.values(parts)) { if (p.kind === 'ring' && p.around && p.around !== boundary) { rule(partSel(p.around), ['position: relative']); } }

        // Responsive rules, on the attribute that bind() writes from the width of the root.
        const responsive = (cfg, selector) => {
            for (const r of (cfg && cfg.responsive) || []) {
                rule(`${root}[data-dsm-below~="${cssEsc(r.below)}"]${selector === root ? '' : ' ' + selector.slice(root.length + 1)}`, containerCss(Object.assign({}, cfg, r.set), scale).filter(d => d !== 'position: relative'));
            }
        };
        responsive(component.layout, root);
        for (const [k, p] of Object.entries(parts)) { if (p.flow) { responsive(p.flow, partSel(k)); } }

        // The look: the styles of the parts, then each rule in order. A later rule wins: the selectors
        // of the rules of one part grow only with `when`, so add the same weight to every rule of the
        // part (:where() keeps the conditions out of the weight) and let the order decide.
        for (const [k, p] of Object.entries(parts)) {
            if (p.style) { rule(partSel(k), declarations(component, k, DSM.component.look({ parts: { [k]: p } }, { matches: () => false })[k] || {}, scale, unsupported)); }
        }
        for (const r of component.look || []) {
            for (const key of Object.keys(r.set || {})) { if (!DRAWN.includes(key) && key !== 'rect') { unsupported.add(`${r.part || 'root'}.${key}`); } }
            if (r.set && r.set.rect) { unsupported.add(`${r.part || 'root'}.rect (a look that moves a part: give the part a layout instead)`); }
            const part = r.part || 'root';
            const when = [].concat(r.when === undefined ? [] : r.when);
            const cond = when.length ? `:where(${when.map(w => `[data-state~="${cssEsc(w)}"]`).join('')})` : '';
            const target = part === 'root' || part === boundary ? `${root}${cond}` : `${root}${cond} [data-part="${cssEsc(part)}"]`;
            rule(target, declarations(component, part === boundary ? 'root' : part, r.set || {}, scale, unsupported));
        }
        // Variant overrides: [data-dsm="name"][data-variant-<axis>="<option>"].
        for (const [axis, opts] of Object.entries(component.variants || {})) {
            for (const [optName, patch] of Object.entries(opts || {})) {
                if (!patch || typeof patch !== 'object') { continue; }
                const vRoot = `${root}[data-variant-${cssEsc(axis)}="${cssEsc(optName)}"]`;
                const vPartSel = k => (k === 'root' || k === boundary ? vRoot : `${vRoot} [data-part="${cssEsc(k)}"]`);
                const vRootDecls = [];
                if (patch.size) {
                    if (patch.size.w !== undefined) { vRootDecls.push(`width: ${px(patch.size.w)}`); }
                    if (patch.size.h !== undefined) {
                        vRootDecls.push(`min-height: ${px(patch.size.h)}`);
                        if (!component.layout || (component.layout.mode || 'free') === 'free') { vRootDecls.push(`height: ${px(patch.size.h)}`); }
                    }
                }
                if (patch.layout) {
                    const mergedLayout = Object.assign({}, component.layout || {}, patch.layout);
                    vRootDecls.push(...containerCss(mergedLayout, scale).filter(d => d !== 'position: relative'));
                }
                rule(vRoot, vRootDecls);
                for (const [k, pp] of Object.entries(patch.parts || {})) {
                    const base = parts[k];
                    if (!base || !ELEMENTS.includes(base.kind)) { continue; }
                    const pDecls = [];
                    if (pp.align && base.kind === 'text') { pDecls.push(`text-align: ${pp.align}`); }
                    if (pp.size && base.kind === 'text') { pDecls.push(`font-size: ${px(pp.size)}`); }
                    if (pp.radius !== undefined && base.kind === 'box') { pDecls.push(`border-radius: ${px(typeof pp.radius === 'number' ? pp.radius : scale.radius[pp.radius] || 0)}`); }
                    if (pp.flow) { pDecls.push(...containerCss(Object.assign({}, base.flow || {}, pp.flow), scale).filter(d => d !== 'position: relative')); }
                    rule(vPartSel(k), pDecls);
                }
                if (patch.roles && Object.keys(patch.roles).length) {
                    const remap = set => {
                        const out = {};
                        for (const [k, val] of Object.entries(set || {})) {
                            if (typeof val === 'string' && Object.hasOwn(patch.roles, val)) { out[k] = patch.roles[val]; }
                        }
                        return out;
                    };
                    for (const [k, p] of Object.entries(parts)) {
                        if (!p.style) { continue; }
                        const remapped = remap(DSM.component.look({ parts: { [k]: p } }, { matches: () => false }, { variant: false })[k] || {});
                        if (Object.keys(remapped).length) { rule(vPartSel(k), declarations(component, k === boundary ? 'root' : k, remapped, scale, unsupported)); }
                    }
                    for (const r of component.look || []) {
                        const remapped = remap(r.set || {});
                        if (!Object.keys(remapped).length) { continue; }
                        const part = r.part || 'root';
                        const when = [].concat(r.when === undefined ? [] : r.when);
                        const cond = when.length ? `:where(${when.map(w => `[data-state~="${cssEsc(w)}"]`).join('')})` : '';
                        const target = part === 'root' || part === boundary ? `${vRoot}${cond}` : `${vRoot}${cond} [data-part="${cssEsc(part)}"]`;
                        rule(target, declarations(component, part === boundary ? 'root' : part, remapped, scale, unsupported));
                    }
                }
                for (const r of patch.look || []) {
                    const part = r.part || 'root';
                    const when = [].concat(r.when === undefined ? [] : r.when);
                    const cond = when.length ? `:where(${when.map(w => `[data-state~="${cssEsc(w)}"]`).join('')})` : '';
                    const target = part === 'root' || part === boundary ? `${vRoot}${cond}` : `${vRoot}${cond} [data-part="${cssEsc(part)}"]`;
                    const set = patch.roles ? Object.fromEntries(Object.entries(r.set || {}).map(([k, val]) => [k, typeof val === 'string' && Object.hasOwn(patch.roles, val) ? patch.roles[val] : val])) : (r.set || {});
                    rule(target, declarations(component, part === boundary ? 'root' : part, set, scale, unsupported));
                }
            }
        }
        return { css: rules.join('\n') + '\n', unsupported: Array.from(unsupported) };
    }

    // ---------------------------------------------------------------- accessibility

    // The attributes of the root for assistive technology, in the state of the actor: { name: value }.
    // A value of null means that the attribute must not be there. The `inactive` tag gives aria-disabled. The
    // `a11y` field of the component (core/component.js) gives the role, the name (the text of its label slot)
    // and one aria-<state> for each entry of its `states`: "true" while every state path of the entry is active.
    function aria(component, actor, slots) {
        const out = { 'aria-disabled': actor.hasTag('inactive') ? 'true' : null };
        const ax = component.a11y;
        if (!ax) { return out; }
        out.role = ax.role;
        if (ax.label !== undefined) {
            const text = Object.assign({}, component.slots, slots)[ax.label];
            out['aria-label'] = text === undefined || text === null || String(text) === '' ? null : String(text);
        }
        for (const [state, when] of Object.entries(ax.states || {})) { out[`aria-${state}`] = [].concat(when).every(p => actor.matches(p)) ? 'true' : 'false'; }
        return out;
    }

    // ---------------------------------------------------------------- markup

    function markup(component, options) {
        const o = options || {};
        const resolved = (o.variant || component.defaultVariants) && DSM.component && DSM.component.resolveVariant
            ? DSM.component.resolveVariant(component, o.variant) : component;
        const parts = resolved.parts || {};
        const slots = Object.assign({}, resolved.slots, o.slots);
        const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        const boundary = Object.keys(parts).find(k => parts[k].boundary);
        const kids = {};
        for (const [k, p] of Object.entries(parts)) {
            if (k === boundary || !ELEMENTS.includes(p.kind)) { continue; }
            const parent = p.kind === 'ring' ? (p.around === boundary ? '' : p.around) : p.in === undefined ? '' : p.in;
            (kids[parent] = kids[parent] || []).push(k);
        }
        const lines = [];
        const emit = (k, depth) => {
            const p = parts[k], pad = '  '.repeat(depth);
            if (p.kind === 'text') { lines.push(`${pad}<span data-part="${esc(k)}">${esc(slots[p.slot] === undefined ? '' : slots[p.slot])}</span>`); return; }
            if (!kids[k]) { lines.push(`${pad}<div data-part="${esc(k)}"${p.kind === 'child' ? ` data-component="${esc(p.component)}"` : ''}></div>`); return; }
            lines.push(`${pad}<div data-part="${esc(k)}">`);
            for (const c of kids[k]) { emit(c, depth + 1); }
            lines.push(`${pad}</div>`);
        };
        const focusable = (component.intents || []).length || Object.values(parts).some(p => p.kind === 'ring');
        // The attributes of the first state. bind keeps them correct after that.
        let first = {};
        try { first = aria(resolved, DSM.createMachine(component.machine, { guards: o.guards, actions: o.actions }).start(), o.slots); } catch (e) { first = component.a11y ? { role: component.a11y.role } : {}; }
        const attrs = Object.entries(first).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
        const vAttrs = resolved._variant ? Object.entries(resolved._variant).map(([axis, opt]) => ` data-variant-${esc(axis)}="${esc(opt)}"`).join('') : '';
        lines.push(`<div data-dsm="${esc(component.name)}"${vAttrs}${focusable ? ' tabindex="0"' : ''}${attrs}>`);
        for (const k of kids[''] || []) { emit(k, 1); }
        lines.push('</div>');
        return lines.join('\n') + '\n';
    }

    // ---------------------------------------------------------------- verify

    // The parts that the markup must have (each element part except the boundary, which is the root),
    // and the data-part names in the markup that the component does not know.
    function verify(component, names) {
        const parts = component.parts || {};
        const need = Object.keys(parts).filter(k => ELEMENTS.includes(parts[k].kind) && !parts[k].boundary);
        const have = new Set(names);
        return {
            missing: need.filter(k => !have.has(k)),
            unknown: Array.from(have).filter(k => !parts[k] || parts[k].boundary),
            ok: need.every(k => have.has(k)) && Array.from(have).every(k => parts[k] && !parts[k].boundary)
        };
    }

    // ---------------------------------------------------------------- bind

    function eventsOf(spec) {
        const out = new Set();
        const walk = n => {
            for (const e of Object.keys(n.on || {})) { out.add(e); }
            for (const c of Object.values(n.states || {})) { walk(c); }
        };
        walk(spec);
        return out;
    }

    // options: guards, actions (for the machine); slots (the text of each slot:
    // bind writes the text parts only when this is given); values; mode (full,
    // reduced, static; the default follows prefers-reduced-motion); onChange.
    function bind(root, component, options) {
        const o = options || {};
        const doc = root.ownerDocument || (typeof document === 'object' ? document : null);
        const win = (doc && doc.defaultView) || (typeof window === 'object' ? window : null);
        const actor = DSM.createMachine(component.machine, { guards: o.guards, actions: o.actions }).start();
        const known = eventsOf(component.machine);
        const parts = component.parts || {};
        const boundary = Object.keys(parts).find(k => parts[k].boundary);
        let variant = o.variant || (component.defaultVariants ? Object.assign({}, component.defaultVariants) : null);
        let activeComponent = variant && DSM.component && DSM.component.resolveVariant ? DSM.component.resolveVariant(component, variant) : component;
        let slots = o.slots ? Object.assign({}, activeComponent.slots, o.slots) : null;
        let ownLabel = false;   // bind wrote the aria-label of the root
        const mode = () => o.mode || (win && win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'full');
        const tokens = (DSM.tokens && DSM.tokens.motion && DSM.tokens.motion.tokens) || {};
        root.setAttribute('data-dsm', component.name);
        const writeVariants = () => {
            for (const axis of Object.keys(component.variants || {})) {
                const val = activeComponent._variant && activeComponent._variant[axis];
                if (val !== undefined) { root.setAttribute(`data-variant-${axis}`, String(val)); }
                else { root.removeAttribute(`data-variant-${axis}`); }
            }
        };
        writeVariants();

        const elements = () => {
            const out = {};
            if (boundary) { out[boundary] = root; }
            out.root = root;
            for (const el of root.querySelectorAll('[data-part]')) {
                // A part of a nested component belongs to that component.
                const owner = el.closest ? el.closest('[data-dsm]') : root;
                if (owner === root) { out[el.getAttribute('data-part')] = el; }
            }
            return out;
        };
        const writeState = () => {
            const snap = actor.snapshot();
            root.setAttribute('data-state', snap.active.join(' '));
            const tags = new Set();
            for (const n of actor.config) { for (const t of n.tags) { tags.add(t); } }
            root.setAttribute('data-tags', Array.from(tags).join(' '));
            for (const [k, v] of Object.entries(aria(activeComponent, actor, slots))) {
                // Without options.slots, a name that the application gave (aria-label, aria-labelledby) stays.
                if (k === 'aria-label' && !slots && !ownLabel && (root.getAttribute('aria-label') !== null || root.getAttribute('aria-labelledby') !== null)) { continue; }
                if (k === 'aria-label') { ownLabel = v !== null; }
                if (v === null) { root.removeAttribute(k); } else { root.setAttribute(k, v); }
            }
            const els = elements(), looks = DSM.component.look(activeComponent, actor, { variant: false });
            if (slots) {
                for (const [k, p] of Object.entries(parts)) {
                    if (p.kind !== 'text' || !els[k]) { continue; }
                    const slot = (looks[k] && looks[k].slot) || p.slot;
                    els[k].textContent = slots[slot] === undefined ? '' : String(slots[slot]);
                }
            }
            // A look value from an input (a knob's position) goes into a custom property: --dsm-<prop>.
            for (const [k, l] of Object.entries(looks)) {
                if (!els[k]) { continue; }
                for (const [prop, v] of Object.entries(l)) {
                    if (v && typeof v === 'object' && !Array.isArray(v)) {
                        const n = DSM.component.resolveValue ? DSM.component.resolveValue(v, o.values || {}, component) : null;
                        if (typeof n === 'number') { els[k].style.setProperty(`--dsm-${prop}`, String(n)); }
                    }
                }
            }
        };
        const rectsOf = els => {
            const out = {};
            for (const [k, el] of Object.entries(els)) { if (k !== 'root' && el !== root && el.getBoundingClientRect) { out[k] = el.getBoundingClientRect(); } }
            return out;
        };

        // A change: give each part its transition, write the state, then move the parts that reflowed.
        const PROPS = 'background-color, color, outline-color, outline-width, border-color, opacity, translate, border-radius, box-shadow';
        function change() {
            const els = elements();
            const rules = DSM.component.motionFor(component, actor);
            const timing = {};
            for (const r of rules) {
                const t = transition(tokens[r.token], mode());
                if (!t) { continue; }
                const targets = r.part === 'root' ? Object.keys(els) : [r.part === boundary ? 'root' : r.part];
                for (const k of targets) { timing[k] = t; }
            }
            for (const [k, el] of Object.entries(els)) {
                const t = timing[k];
                el.style.transition = t && t.duration > 0 ? PROPS.split(', ').map(p => `${p} ${t.duration}ms ${t.easing}`).join(', ') : 'none';
            }
            const before = rectsOf(els);
            writeState();
            const after = rectsOf(els);
            for (const [k, b] of Object.entries(before)) {
                const a = after[k], t = timing[k], el = els[k];
                if (!a || !t || !t.duration || !el.animate || (a.width === 0 && a.height === 0)) { continue; }
                const dx = b.left - a.left, dy = b.top - a.top;
                if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) { continue; }
                el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: t.duration, easing: t.easing });
            }
            if (o.onChange) { o.onChange(actor.snapshot()); }
        }
        const send = event => {
            if (!actor.can(event)) { return false; }
            actor.send(event);
            change();
            return true;
        };

        // The DOM events. The `hit` part (or the root) takes the pointer.
        const hit = (component.hit && elements()[component.hit]) || root;
        const listeners = [];
        const on = (el, type, fn) => { el.addEventListener(type, fn); listeners.push([el, type, fn]); };
        for (const [type, event] of Object.entries(POINTER)) { if (known.has(event)) { on(hit, type, () => send(event)); } }
        if (known.has('FOCUS')) { on(root, 'focusin', () => send('FOCUS')); }
        if (known.has('BLUR')) { on(root, 'focusout', e => { if (!e.relatedTarget || !root.contains || !root.contains(e.relatedTarget)) { send('BLUR'); } }); }
        if ((component.keys || []).length) {
            on(root, 'keydown', e => {
                for (const k of component.keys) {
                    if (k.key !== e.key) { continue; }
                    if (k.when !== undefined && ![].concat(k.when).every(p => actor.matches(p))) { continue; }
                    if (send({ type: k.event, key: e.key, shiftKey: e.shiftKey })) { if (e.preventDefault) { e.preventDefault(); } return; }
                }
            });
        }

        // The width of the root sets data-dsm-below: the names of the breakpoints that it is at or under.
        const scale = scaleOf(o);
        const measure = width => {
            const below = Object.entries(scale.breakpoints || {}).filter(([, w]) => width <= w).map(([n]) => n);
            root.setAttribute('data-dsm-below', below.join(' '));
        };
        let observer = null;
        if (win && win.ResizeObserver) {
            observer = new win.ResizeObserver(entries => { for (const e of entries) { measure(e.contentRect.width); } });
            observer.observe(root);
        } else { measure(component.size.w); }

        writeState();
        return {
            actor,
            send,
            setSlots(next) { slots = Object.assign({}, slots || activeComponent.slots, next); writeState(); },
            setValues(next) { o.values = Object.assign({}, o.values, next); writeState(); },
            setVariant(next) {
                variant = next ? Object.assign({}, variant || {}, next) : null;
                activeComponent = variant && DSM.component && DSM.component.resolveVariant ? DSM.component.resolveVariant(component, variant) : component;
                if (slots) { slots = Object.assign({}, activeComponent.slots, o.slots || {}); }
                writeVariants();
                writeState();
            },
            state: () => actor.snapshot(),
            verify: () => verify(component, Object.keys(elements()).filter(k => k !== 'root' && k !== boundary)),
            destroy() {
                for (const [el, type, fn] of listeners) { el.removeEventListener(type, fn); }
                if (observer) { observer.disconnect(); }
            }
        };
    }

    DSM.dom = { stylesheet, markup, bind, verify, transition, aria };
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('../../core/machine.js') : {}));

if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
