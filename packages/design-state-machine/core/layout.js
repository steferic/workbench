// Clock-free layout for DSM components. Rectangles are derived, never saved back.
//
// A container lays out the parts in it. The component is the root container
// (its `layout`). A box part with `flow` is a nested container, and a part
// with `in: "<box>"` sits in that box. In `free` mode a part keeps its `rect`
// (relative to its container) and follows its pins when the container
// changes size. In `row` and `column` mode the container places its parts in
// order; a part there may leave out its `rect`, and then it takes its size
// from `layout.width` / `layout.height` (a number, `fill` or `hug`).
var DSM = (function (DSM) {
    'use strict';
    const clone = value => JSON.parse(JSON.stringify(value));
    const MODES = ['free', 'row', 'column'];
    const CONTAINER_KEYS = ['mode', 'align', 'justify', 'gap', 'padding', 'wrap', 'responsive'];
    const SIZING = ['fixed', 'fill', 'hug'];
    // The parts that can sit in a container: each has a rectangle.
    const PLACED = ['image', 'box', 'text', 'plot', 'cells', 'marks', 'child'];

    // The configuration of a container at a width: the responsive rules apply
    // from the largest breakpoint to the smallest.
    function config(source, width, scale) {
        const base = source || { mode: 'free' };
        const result = Object.assign({}, base);
        const rules = (base.responsive || []).slice().sort((a, b) => scale.breakpoints[b.below] - scale.breakpoints[a.below]);
        for (const rule of rules) { if (width <= scale.breakpoints[rule.below]) { Object.assign(result, rule.set); } }
        return result;
    }

    // An approximate width of a line of text in a sans-serif face. A host that
    // can measure the real font (a browser) replaces DSM.layout.measureText.
    const NARROW = "iljtfrI.,:;'|!()[] ", WIDE = 'mwMW@%';
    function measureText(text, size) {
        let em = 0;
        for (const ch of String(text)) {
            if (NARROW.includes(ch)) { em += 0.3; }
            else if (WIDE.includes(ch)) { em += 0.86; }
            else if (ch >= 'A' && ch <= 'Z') { em += 0.66; }
            else { em += 0.55; }
        }
        return { w: Math.ceil(em * size), h: Math.ceil(size * 1.25) };
    }

    function validate(component, scale) {
        const errors = [];
        const choices = { mode: MODES, align: ['start', 'center', 'end', 'stretch'], justify: ['start', 'center', 'end', 'between'] };
        const parts = component.parts || {};
        function container(l, where) {
            if (!l || typeof l !== 'object' || Array.isArray(l)) { errors.push(where + ' must be an object'); return; }
            for (const [key, value] of Object.entries(l)) {
                if (!CONTAINER_KEYS.includes(key)) { errors.push('Unknown ' + where + ' property: ' + key); }
                else if (choices[key] && !choices[key].includes(value)) { errors.push('Unknown ' + where + ' ' + key); }
                else if ((key === 'gap' || key === 'padding') && !Object.hasOwn(scale.space, value)) { errors.push('Unknown spacing token: ' + value); }
                else if (key === 'wrap' && typeof value !== 'boolean') { errors.push(where + ' wrap must be boolean'); }
            }
            if (l.responsive !== undefined && !Array.isArray(l.responsive)) { errors.push('Responsive rules must be a list'); }
            else {
                for (const r of l.responsive || []) {
                    if (!Object.hasOwn(scale.breakpoints || {}, r.below)) { errors.push('Unknown breakpoint: ' + r.below); }
                    if (r.set && r.set.responsive) { errors.push('Responsive rules cannot nest'); }
                    else { container(r.set, where); }
                }
            }
        }
        if (component.layout) { container(component.layout, 'layout'); }
        if (component.viewports !== undefined) {
            if (!Array.isArray(component.viewports)) { errors.push('viewports must be a list'); }
            else {
                for (const v of component.viewports) {
                    if (!v || !(v.w > 0) || (v.h !== undefined && !(v.h > 0))) { errors.push('A viewport needs w (and an optional h) greater than 0'); }
                }
            }
        }
        if (component.samples !== undefined) {
            if (!Array.isArray(component.samples)) { errors.push('samples must be a list'); }
            else {
                for (const s of component.samples) {
                    if (!s || typeof s.name !== 'string' || !s.slots || typeof s.slots !== 'object') { errors.push('A sample needs a name and slots'); continue; }
                    for (const k of Object.keys(s.slots)) { if (!Object.hasOwn(component.slots || {}, k)) { errors.push('The sample ' + s.name + ' sets the unknown slot ' + k); } }
                }
            }
        }
        const flowOf = id => (id === undefined ? (component.layout || {}).mode : (parts[id].flow || {}).mode) || 'free';
        // A container may change mode at a breakpoint, so a part needs a rect if any mode of its container is free.
        const everFree = id => {
            const src = id === undefined ? component.layout : parts[id].flow;
            return flowOf(id) === 'free' || ((src && src.responsive) || []).some(r => r.set && r.set.mode === 'free');
        };
        for (const [id, p] of Object.entries(parts)) {
            if (p.flow !== undefined) {
                if (p.kind !== 'box') { errors.push(id + ': only a box can have flow'); }
                else { container(p.flow, id + ' flow'); }
            }
            if (p.in !== undefined) {
                const parent = parts[p.in];
                if (!parent || parent.kind !== 'box') { errors.push(id + ': in names ' + p.in + ', which is not a box part'); continue; }
                if (!PLACED.includes(p.kind)) { errors.push(id + ': a ' + p.kind + ' part cannot sit in a container'); }
                if (p.boundary) { errors.push(id + ': a boundary part fills the component, so it cannot sit in ' + p.in); }
                for (let at = p.in, seen = [id]; at !== undefined; at = parts[at] && parts[at].in) {
                    if (seen.includes(at)) { errors.push(id + ': in makes a cycle through ' + at); break; }
                    seen.push(at);
                }
            }
            const l = p.layout || {};
            for (const [key, value] of Object.entries(l)) {
                if (key === 'width' || key === 'height') {
                    if (!(SIZING.includes(value) || (Number.isFinite(value) && value >= 0))) { errors.push(id + ': invalid sizing'); }
                } else if (['minWidth', 'maxWidth', 'minHeight', 'maxHeight'].includes(key)) {
                    if (!Number.isFinite(value) || value < 0) { errors.push(id + ': invalid size limit'); }
                } else if (key === 'horizontal' || key === 'vertical') {
                    if (!['start', 'end', 'center', 'stretch'].includes(value)) { errors.push(id + ': invalid pin'); }
                } else { errors.push(id + ': unknown constraint ' + key); }
            }
            if ((l.minWidth || 0) > (l.maxWidth ?? Infinity) || (l.minHeight || 0) > (l.maxHeight ?? Infinity)) { errors.push(id + ': minimum exceeds maximum'); }
            // A part without a rect needs a container that places it, and a way to know each size.
            const hasGeometry = p.kind === 'child' ? Array.isArray(p.at) || everFree(p.in) === false : Array.isArray(p.rect);
            if (!hasGeometry && PLACED.includes(p.kind) && !p.boundary) {
                if (everFree(p.in)) { errors.push(id + ': needs a rect, because its container (' + (p.in || 'the component') + ') places parts freely'); }
                else {
                    const hasKids = Object.values(parts).some(q => q.in === id);
                    for (const axis of ['width', 'height']) {
                        const v = l[axis];
                        const measurable = p.kind === 'text' || p.kind === 'child' || (p.kind === 'box' && hasKids);
                        if (v === 'fixed' || ((v === undefined || v === 'hug') && !measurable)) {
                            errors.push(id + ': has no rect, so its ' + axis + ' must be a number or fill' + (p.kind === 'box' ? ', or hug with parts in it' : ''));
                        }
                    }
                }
            }
        }
        return errors;
    }

    // True when a component needs the solver: it declares a layout, or a part uses one.
    function uses(component) {
        if (component.layout) { return true; }
        return Object.values(component.parts || {}).some(p => p.layout || p.flow || p.in !== undefined || (PLACED.includes(p.kind) && !p.boundary && (p.kind === 'child' ? !p.at : !p.rect)));
    }

    // options: size {w, h}; scale; intrinsic {part: {w, h}} (measured children);
    // texts {part: string} and fontSizes {part: px} for text parts that hug;
    // measureText(text, size); visibility {part: false}; hidden {part: true}.
    function solve(component, options) {
        const o = options || {};
        const scale = o.scale || DSM.tokens.scale;
        const size = o.size || component.size;
        const parts = clone(component.parts || {});
        const measure = o.measureText || DSM.layout.measureText;
        const intrinsic = o.intrinsic || {};
        const rects = {};
        const overflow = [];
        const shown = id => o.visibility?.[id] !== false && !o.hidden?.[id];
        const kids = {};
        for (const [id, p] of Object.entries(parts)) {
            if (p.boundary) { continue; }
            const key = p.in === undefined ? '' : p.in;
            (kids[key] = kids[key] || []).push(id);
        }
        const space = (name, dflt) => scale.space[name === undefined ? dflt : name];
        // The rect of a part as declared, or null when the container sizes it.
        const declared = (id) => {
            const p = parts[id];
            if (p.kind === 'child') { return p.at || p.size ? [...(p.at || [0, 0]), ...(p.size || [intrinsic[id]?.w || 100, intrinsic[id]?.h || 40])] : null; }
            return Array.isArray(p.rect) ? p.rect.slice() : null;
        };
        const clamp = (p, g) => {
            const l = p.layout || {};
            return [g[0], g[1],
                Math.max(l.minWidth || 1, Math.min(l.maxWidth ?? Infinity, g[2])),
                Math.max(l.minHeight || 1, Math.min(l.maxHeight ?? Infinity, g[3]))];
        };

        // The size that a part wants, before its container places it.
        const natural = {};
        function want(id, cfgWidth) {
            if (natural[id]) { return natural[id]; }
            const p = parts[id], l = p.layout || {}, g = declared(id) || [0, 0, 0, 0];
            let content = null;
            if (p.kind === 'text') {
                const text = o.texts && o.texts[id] !== undefined ? o.texts[id] : '';
                content = text === '' ? { w: 0, h: measure('x', (o.fontSizes || {})[id] || 11).h } : measure(text, (o.fontSizes || {})[id] || 11);
            } else if (p.kind === 'child') {
                content = intrinsic[id] || null;
            } else if (p.kind === 'box' && kids[id]) {
                content = extent(id, config(p.flow, cfgWidth === undefined ? g[2] : cfgWidth, scale));
            }
            const pick = (axis, dim, fallback) => {
                const v = l[axis];
                if (typeof v === 'number') { return v; }
                if ((v === 'hug' || (v === undefined && !declared(id))) && content) { return content[dim]; }
                return fallback;
            };
            natural[id] = { w: pick('width', 'w', g[2]), h: pick('height', 'h', g[3]), content };
            return natural[id];
        }
        // The size of the content of a container, laid out with no limit.
        function extent(id, cfg) {
            const list = (kids[id] || []).filter(shown);
            const pad = space(cfg.padding, 'inset'), gap = space(cfg.gap, 'group');
            if (!list.length) { return { w: 2 * pad, h: 2 * pad }; }
            if ((cfg.mode || 'free') === 'free') {
                let w = 0, h = 0;
                for (const k of list) { const g = declared(k) || [0, 0, want(k).w, want(k).h]; w = Math.max(w, g[0] + g[2]); h = Math.max(h, g[1] + g[3]); }
                return { w, h };
            }
            const row = cfg.mode === 'row';
            let main = 0, cross = 0;
            for (const k of list) { const n = want(k); main += row ? n.w : n.h; cross = Math.max(cross, row ? n.h : n.w); }
            main += gap * (list.length - 1);
            return row ? { w: main + 2 * pad, h: cross + 2 * pad } : { w: cross + 2 * pad, h: main + 2 * pad };
        }

        // Place the parts of a container. `box` is its rect; `base` is the size
        // that its parts' rects were drawn for (free pins move by the difference).
        function arrange(id, cfg, box, base) {
            const list = (kids[id] || []).filter(k => shown(k) && (declared(k) || PLACED.includes(parts[k].kind)));
            const pad = space(cfg.padding, 'inset'), gap = space(cfg.gap, 'group');
            const origin = id === '' ? [0, 0] : [box[0], box[1]];
            if ((cfg.mode || 'free') === 'free') {
                for (const k of list) {
                    const p = parts[k], l = p.layout || {};
                    const g = declared(k) || [0, 0, want(k).w, want(k).h];
                    for (const [axis, dim, pin, sizing] of [[0, 2, l.horizontal, l.width], [1, 3, l.vertical, l.height]]) {
                        const delta = box[dim] - base[dim === 2 ? 'w' : 'h'];
                        if (sizing === 'hug' && want(k).content) { g[dim] = want(k)[dim === 2 ? 'w' : 'h']; }
                        if (pin === 'end') { g[axis] += delta; }
                        else if (pin === 'center') { g[axis] += delta / 2; }
                        else if (pin === 'stretch' || sizing === 'fill') { g[dim] += delta; }
                    }
                    const r = clamp(p, g);
                    rects[k] = [r[0] + origin[0], r[1] + origin[1], r[2], r[3]];
                }
            } else {
                const row = cfg.mode === 'row';
                const M = row ? 2 : 3, X = row ? 3 : 2, P = row ? 0 : 1, Q = row ? 1 : 0;
                const mainSizing = row ? 'width' : 'height', crossSizing = row ? 'height' : 'width';
                const available = Math.max(0, box[M] - 2 * pad), crossAvailable = Math.max(0, box[X] - 2 * pad);
                const geo = {};
                for (const k of list) { const n = want(k, row ? undefined : crossAvailable); geo[k] = clamp(parts[k], [0, 0, n.w, n.h]); }
                const lines = [[]];
                let used = 0;
                for (const k of list) {
                    const cost = geo[k][M];
                    if (cfg.wrap && lines.at(-1).length && used + gap + cost > available) { lines.push([]); used = 0; }
                    used += cost + (lines.at(-1).length ? gap : 0);
                    lines.at(-1).push(k);
                }
                let crossOffset = pad;
                for (const line of lines) {
                    const fills = line.filter(k => parts[k].layout?.[mainSizing] === 'fill');
                    const fixed = line.reduce((sum, k) => sum + (fills.includes(k) ? 0 : geo[k][M]), 0);
                    const share = Math.max(1, (available - fixed - gap * Math.max(0, line.length - 1)) / Math.max(1, fills.length));
                    for (const k of fills) { geo[k][M] = share; geo[k] = clamp(parts[k], geo[k]); }
                    const occupied = line.reduce((sum, k) => sum + geo[k][M], 0) + gap * Math.max(0, line.length - 1);
                    if (occupied > available + 0.5) { overflow.push({ part: id || null, kind: 'container', axis: row ? 'width' : 'height', need: occupied + 2 * pad, have: box[M] }); }
                    const remaining = Math.max(0, available - occupied);
                    const spacing = cfg.justify === 'between' && line.length > 1 ? gap + remaining / (line.length - 1) : gap;
                    const lineCross = cfg.wrap ? Math.max(0, ...line.map(k => geo[k][X])) : crossAvailable;
                    let cursor = pad + (cfg.justify === 'end' ? remaining : cfg.justify === 'center' ? remaining / 2 : 0);
                    for (const k of line) {
                        let g = geo[k];
                        if (cfg.align === 'stretch' || parts[k].layout?.[crossSizing] === 'fill') { g[X] = lineCross; }
                        g = clamp(parts[k], g);
                        g[P] = origin[P] + cursor;
                        g[Q] = origin[Q] + crossOffset + (cfg.align === 'end' ? lineCross - g[X] : cfg.align === 'center' ? (lineCross - g[X]) / 2 : 0);
                        rects[k] = g;
                        cursor += g[M] + spacing;
                    }
                    crossOffset += lineCross + gap;
                }
                if (crossOffset - gap + pad > box[X] + 0.5 && lines.some(l => l.length)) {
                    overflow.push({ part: id || null, kind: 'container', axis: row ? 'height' : 'width', need: crossOffset - gap + pad, have: box[X] });
                }
            }
            // A hidden part takes no room. It keeps its size at the start of the container, so a scene can still draw it hidden.
            for (const k of kids[id] || []) {
                if (rects[k]) { continue; }
                const d = declared(k), n = want(k);
                if (d && (id === '' || (cfg.mode || 'free') === 'free')) { rects[k] = [d[0] + origin[0], d[1] + origin[1], d[2], d[3]]; }
                else { rects[k] = [box[0] + pad, box[1] + pad, d ? d[2] : n.w, d ? d[3] : n.h]; }
            }
            // Then the containers in this one, each in its own rect.
            for (const k of (kids[id] || []).filter(k => parts[k].kind === 'box')) {
                if (kids[k] && parts[k].kind === 'box') {
                    const d = declared(k);
                    arrange(k, config(parts[k].flow, rects[k][2], scale), rects[k], d ? { w: d[2], h: d[3] } : { w: rects[k][2], h: rects[k][3] });
                }
            }
        }

        for (const [id, p] of Object.entries(parts)) { if (p.boundary) { rects[id] = [0, 0, size.w, size.h]; } }
        const rootCfg = config(component.layout, size.w, scale);
        arrange('', rootCfg, [0, 0, size.w, size.h], component.size || size);
        for (const k of Object.keys(parts)) {
            if (parts[k].kind === 'text' && rects[k] && shown(k) && o.texts && o.texts[k]) {
                const need = measure(o.texts[k], (o.fontSizes || {})[k] || 11).w;
                if (need > rects[k][2] + 0.5) { overflow.push({ part: k, kind: 'text', axis: 'width', need, have: rects[k][2] }); }
            }
        }
        for (const [id, g] of Object.entries(rects)) {
            const p = parts[id];
            if (p.kind === 'child') { p.at = g.slice(0, 2); p.size = g.slice(2); } else { p.rect = g; }
        }
        const pad = space(rootCfg.padding, 'inset');
        const placed = (kids[''] || []).filter(k => rects[k] && shown(k));
        const content = {
            w: Math.max(2 * pad, ...placed.map(k => rects[k][0] + rects[k][2] + pad)),
            h: Math.max(2 * pad, ...placed.map(k => rects[k][1] + rects[k][3] + pad))
        };
        return { parts, rects, size: { w: size.w, h: size.h }, config: rootCfg, intrinsic: content, overflow };
    }

    DSM.layout = { config, validate, solve, uses, measureText };
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('./contrast.js') : {}));
if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
