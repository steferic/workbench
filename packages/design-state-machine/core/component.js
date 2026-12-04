// design-state-machine: components.
//
// A component joins a machine to its appearance. `look` says how each state
// looks, as properties per named part; `motion` says which motion token plays
// when a transition happens. Both refer to roles and tokens by name only, so
// one component definition serves every adapter.
//
//   {
//     "schema": "dsm-component-v1",
//     "name": "control",
//     "machine": { ...statechart... },
//     "look":   [ { "when": "interaction.hover", "part": "body", "set": { "fill": "surface.raised" } } ],
//     "motion": [ { "to": "interaction.hover", "token": "hover" } ]
//   }
//
// Look rules apply in order, and a later rule wins, so general rules come
// first and specific ones (such as "availability.disabled") come last. A rule
// without `when` is the base look. `when` may be a list: every path must be
// active.
//
// A component also declares what it does not do, so that a check can tell
// "left out" from "decided": `invariants`, `ignore` and `still` (see
// core/explore.js, and docs/spec.md section 7).
var DSM = (function (DSM) {
    'use strict';

    function activeAll(actor, when) {
        if (when === undefined) { return true; }
        const list = Array.isArray(when) ? when : [when];
        return list.every(p => actor.matches(p));
    }

    function partStyle(part) {
        if (!part || !part.style) { return {}; }
        const styles = DSM.tokens && DSM.tokens.styles && DSM.tokens.styles.patterns;
        if (!styles || !styles[part.style]) { throw new Error('Unknown part style: ' + part.style); }
        return Object.assign({}, styles[part.style]);
    }

    const ROLE_KEYS = ['fill', 'stroke', 'text', 'dot', 'current', 'edit'];
    const VARIANT_PATCH_KEYS = ['roles', 'size', 'surround', 'layout', 'slots', 'parts', 'look'];

    function variantCombinations(component) {
        const v = component && component.variants;
        if (!v || typeof v !== 'object') { return [null]; }
        const axes = Object.keys(v);
        if (!axes.length) { return [null]; }
        let combos = [{}];
        for (const axis of axes) {
            const opts = Object.keys(v[axis] || {});
            const next = [];
            for (const c of combos) {
                for (const opt of opts) { next.push(Object.assign({}, c, { [axis]: opt })); }
            }
            combos = next;
        }
        return combos;
    }

    function variantKey(selection) {
        if (!selection || typeof selection !== 'object') { return ''; }
        return Object.keys(selection).map(k => `${k}=${selection[k]}`).join(', ');
    }

    function remapRoleSet(set, roleMap) {
        if (!set || !roleMap) { return set; }
        let changed = false;
        const out = Object.assign({}, set);
        for (const k of ROLE_KEYS) {
            if (typeof out[k] === 'string' && Object.hasOwn(roleMap, out[k])) {
                out[k] = roleMap[out[k]];
                changed = true;
            }
        }
        return changed ? out : set;
    }

    // Resolve a component with a variant selection ({ axis: option }).
    // Merges defaultVariants with the selection and applies roles, size, surround,
    // layout, slots, parts and look overrides without mutating the source component.
    function resolveVariant(component, selection) {
        const v = component && component.variants;
        if (!v || typeof v !== 'object') { return component; }
        const axes = Object.keys(v);
        if (!axes.length) { return component; }
        const explicit = selection && typeof selection === 'object' ? selection : null;
        if (!explicit && !component.defaultVariants) { return component; }
        const chosen = {};
        for (const axis of axes) {
            const opts = Object.keys(v[axis] || {});
            const def = component.defaultVariants && component.defaultVariants[axis];
            const val = explicit && explicit[axis] !== undefined ? explicit[axis] : (def !== undefined ? def : opts[0]);
            if (val !== undefined) { chosen[axis] = val; }
        }
        const roleMap = {};
        let hasRoles = false;
        let size = component.size ? Object.assign({}, component.size) : undefined;
        let surround = component.surround;
        let layout = component.layout ? Object.assign({}, component.layout) : undefined;
        let slots = component.slots ? Object.assign({}, component.slots) : undefined;
        let parts = null;
        const extraLook = [];
        for (const axis of axes) {
            const optName = chosen[axis];
            if (optName === undefined) { continue; }
            const patch = v[axis] && v[axis][optName];
            if (!patch || typeof patch !== 'object') { continue; }
            if (patch.roles) {
                for (const [from, to] of Object.entries(patch.roles)) { roleMap[from] = to; hasRoles = true; }
            }
            if (patch.size) { size = Object.assign(size || {}, patch.size); }
            if (patch.surround !== undefined) { surround = patch.surround; }
            if (patch.layout) { layout = Object.assign(layout || {}, patch.layout); }
            if (patch.slots) { slots = Object.assign(slots || {}, patch.slots); }
            if (patch.parts) {
                if (!parts) { parts = Object.assign({}, component.parts || {}); }
                for (const [pid, pp] of Object.entries(patch.parts)) {
                    if (!parts[pid]) { continue; }
                    const base = parts[pid];
                    const merged = Object.assign({}, base, pp);
                    if (base.layout && pp.layout) { merged.layout = Object.assign({}, base.layout, pp.layout); }
                    if (base.flow && pp.flow) { merged.flow = Object.assign({}, base.flow, pp.flow); }
                    parts[pid] = merged;
                }
            }
            if (Array.isArray(patch.look)) { extraLook.push(...patch.look); }
        }
        if (hasRoles && surround && Object.hasOwn(roleMap, surround)) { surround = roleMap[surround]; }
        const baseLook = (component.look || []).concat(extraLook);
        const lookRules = hasRoles
            ? baseLook.map(r => (r && r.set ? Object.assign({}, r, { set: remapRoleSet(r.set, roleMap) }) : r))
            : baseLook;
        const out = Object.assign({}, component, {
            look: lookRules,
            _variant: chosen,
            _roleMap: hasRoles ? roleMap : null
        });
        if (size !== undefined) { out.size = size; }
        if (surround !== undefined) { out.surround = surround; }
        if (layout !== undefined) { out.layout = layout; }
        if (slots !== undefined) { out.slots = slots; }
        if (parts) { out.parts = parts; }
        return out;
    }

    // The resolved look for the actor's current state: { part: { prop: value } }.
    function look(component, actor, options) {
        const comp = options && options.variant !== false ? resolveVariant(component, options.variant) : (component.defaultVariants && (!options || options.variant !== false) ? resolveVariant(component) : component);
        const roleMap = comp._roleMap || null;
        const out = {};
        for (const [name, part] of Object.entries(comp.parts || {})) {
            if (part.style) { out[name] = remapRoleSet(partStyle(part), roleMap); }
        }
        for (const rule of comp.look || []) {
            if (!activeAll(actor, rule.when)) { continue; }
            const part = rule.part || 'root';
            out[part] = Object.assign(out[part] || {}, rule.set);
        }
        return out;
    }

    function pathOf(machine, id) {
        const n = machine._byId[id];
        return n ? n.path.join('.') : id;
    }

    // Does a rule match the last change? A rule matches on `event`, `from` (a
    // state that was exited) and `to` (a state that was entered); each field
    // it names must match. Motion rules and `still` rules use the same test.
    function changeMatches(rule, actor) {
        const change = actor.lastChange;
        const m = actor.machine;
        if (rule.event && rule.event !== change.event.type) { return false; }
        if (rule.from && !change.exited.some(id => pathOf(m, id) === rule.from)) { return false; }
        if (rule.to && !change.entered.some(id => pathOf(m, id) === rule.to)) { return false; }
        return true;
    }

    // The motion tokens for the last change: one entry per matching rule.
    function motionFor(component, actor) {
        const out = [];
        for (const rule of component.motion || []) {
            if (changeMatches(rule, actor)) { out.push({ token: rule.token, part: rule.part || 'root', rule: rule }); }
        }
        return out;
    }

    // ------------------------------------------------------------ anatomy
    //
    // `parts` says what a component is made of and where each part sits, in
    // abstract units (1 unit = 1 device pixel at 100% zoom):
    //
    //   "size":  { "w": 120, "h": 32 },
    //   "slots": { "label": "Random" },             sample content; a consumer overrides it
    //   "parts": {
    //     "body":  { "kind": "box",  "rect": [0, 0, 120, 32], "radius": "control", "boundary": true },
    //     "text":  { "kind": "text", "slot": "label", "rect": [0, 0, 120, 32], "align": "center", "type": "label", "on": "body" },
    //   A text may end with a fixed `suffix` after the text of its slot (the caret of a menu: "suffix": " ▾").
    //     "focus": { "kind": "ring", "around": "body", "outset": 3 }
    //   }
    //
    // Parts are drawn in the order that they are listed. A look rule sets the
    // properties of a part: fill, stroke, text (a role), alpha, width, and
    // more: `hidden` (true or false), `slot` (which content a text shows),
    // `rect` and `radius` (a box or text that moves or changes size in a
    // state), `elevation` (a box or an arc: flat, raised-sm, raised, raised-lg, inset-sm, inset),
    // `dy` and `dx` (move any part), `angle` on a text part (a fixed turn, in degrees, about the centre of its rect); a part with `clip: true` is cut to the frame of the device (a panel that opens is a wipe, not a fade), `reveal` (how much of a path
    // is drawn, 0 to 1) and `sweep` (how much of an arc is drawn, 0 to 1).
    //
    // A look value may also be an expression of a number that the host supplies
    // (a knob's position): { "input": "value", "scale": 0.75, "offset": 0 }. The
    // component declares its inputs in `values`.
    //
    // More part kinds draw marks that a box cannot:
    //   "tick": { "kind": "path", "points": [[10, 20], [16, 26], [28, 12]] }
    //   "wait": { "kind": "arc", "center": [20, 20], "r": 9, "sweep": 0.3, "spin": "spin" }
    // `spin` names a periodic motion token: the adapter turns the arc. An arc starts
    // at `start` degrees (0 = the top) and `sweep` may be negative. A path with a
    // `pivot` turns about it by the look's `rotate` (a knob's needle). A `plot` is
    // a line that the host draws from data, and `pulse` (a periodic token) makes any
    // part breathe. A `child` is another component with a machine of its own:
    //   "rate": { "kind": "child", "component": "knob", "at": [8, 117], "size": [48, 58],
    //             "slots": { "label": "Rate" }, "bind": [{ "when": ["rate.sync"], "send": "SYNC", "otherwise": "HZ" }] }
    // A `bind` sends an event to the child whenever the parent is (or is not) in the
    // states of `when`; see core/instance.js.
    // `scene()` joins the parts to the look of the current state and gives a
    // display list. An adapter only paints the list; it never reads the machine.

    const FALLBACK_SCALE = {
        type: { caption: { size: 10 }, label: { size: 11 }, value: { size: 12 }, title: { size: 13 } },
        stroke: { guide: 1, curve: 1.5, focus: 2 },
        radius: { control: 3, panel: 6 }
    };
    const KINDS = ['image', 'box', 'text', 'ring', 'path', 'arc', 'plot', 'cells', 'marks', 'child'];
    // Elevation: how far a box or an arc stands out of its ground (positive) or sinks into it (negative). A look rule names a level; the
    // display list holds the number, so that an animator can move between levels. An adapter that has no depth ignores it.
    const ELEVATIONS = { 'raised-lg': 1.6, raised: 1, 'raised-sm': 0.55, flat: 0, 'inset-sm': -0.55, inset: -1 };

    function scaleOf(options) {
        return (options && options.scale) || (DSM.tokens && DSM.tokens.scale) || FALLBACK_SCALE;
    }

    function radiusOf(v, scale) {
        if (v === undefined) { return 0; }
        return typeof v === 'number' ? v : (scale.radius && scale.radius[v]) || 0;
    }

    // The display list for the actor's current state:
    //   { size, items: [ { part, kind, hidden, rect, ... } ] }
    // box:  radius, fill, stroke (roles or null), strokeWidth, alpha
    // text: text (the string), slot, color (a role), size, align
    // ring: radius, stroke (a role or null), strokeWidth
    // A hidden item stays in the list, so that an adapter keeps one element per part.
    // A look value may be an expression of an input that the host supplies: a
    // number that the design cannot know (the position of a knob).
    //   { "input": "value", "scale": 0.75, "offset": 0, "min": 0, "max": 1 }
    // The input is read from options.values, or from the default that the
    // component declares in `values`.
    function resolveValue(v, values, component) {
        if (!v || typeof v !== 'object' || Array.isArray(v) || v.input === undefined) { return v; }
        const declared = component.values && component.values[v.input];
        let x = values && values[v.input] !== undefined ? values[v.input] : (declared && declared.default !== undefined ? declared.default : 0);
        x = x * (v.scale === undefined ? 1 : v.scale) + (v.offset || 0);
        if (v.min !== undefined) { x = Math.max(v.min, x); }
        if (v.max !== undefined) { x = Math.min(v.max, x); }
        return x;
    }

    // An item of a child scene, moved to where the child sits. A stretch (sx, sy)
    // changes boxes, texts, rings and plots, so that one small widget serves
    // several sizes. By default, paths and arcs keep their size. A contained
    // page instance scales the complete drawing uniformly.
    function shiftItem(it, at, sx, sy, prefix, hidden, dy, dx, clip, contain) {
        const out = Object.assign({}, it, { part: prefix + '/' + it.part });
        if (it.rect) { out.rect = [at[0] + it.rect[0] * sx, at[1] + it.rect[1] * sy, it.rect[2] * sx, it.rect[3] * sy]; }
        if (it.points) { out.points = it.points.map(p => [p[0] * (contain ? sx : 1) + at[0], p[1] * (contain ? sy : 1) + at[1]]); }
        if (it.center) { out.center = [it.center[0] * (contain ? sx : 1) + at[0], it.center[1] * (contain ? sy : 1) + at[1]]; }
        if (it.pivot) { out.pivot = [it.pivot[0] * (contain ? sx : 1) + at[0], it.pivot[1] * (contain ? sy : 1) + at[1]]; }
        if (hidden) { out.hidden = true; }
        if (clip) { out.clip = true; }
        if (contain) {
            // Page instances scale as a complete drawing; native widget stretching keeps its old behavior.
            for (const key of ['r', 'radius', 'size', 'strokeWidth', 'pad', 'bottom']) if (typeof it[key] === 'number') out[key] = it[key] * sx;
            if (it.marks) out.marks = it.marks.map(mark => {
                const m = Object.assign({}, mark);
                for (const key of ['x', 'y', 'r', 'radius', 'size', 'width']) if (typeof m[key] === 'number') m[key] *= sx;
                if (m.points) m.points = m.points.map(p => p.map(v => v * sx));
                if (m.paths) m.paths = m.paths.map(ps => ps.map(p => p.map(v => v * sx)));
                if (m.width === undefined && m.t !== 'text') m.width = sx;
                if (m.size === undefined && m.t === 'text') m.size = 10 * sx;
                for (const key of ['rect', 'clip']) if (Array.isArray(m[key])) m[key] = m[key].map(v => v * sx);
                return m;
            });
        }
        out.dy = (it.dy || 0) * (contain ? sy : 1) + dy;
        out.dx = (it.dx || 0) * (contain ? sx : 1) + (dx || 0);
        return out;
    }

    // The marks of a `cells` item, in the item's own coordinates plus its rect: an adapter draws them
    // without knowing the grid. { t: 'outline' | 'square' | 'dot', role, alpha, ... }
    function cellMarks(item) {
        const r = item.rect, out = [];
        const cw = (r[2] - 2 * item.pad) / item.cols, ch = (r[3] - 2 * item.pad - item.bottom) / item.rows;
        const n = item.cols * item.rows;
        for (let k = 0; k < n; k++) {
            const x = r[0] + item.pad + (k % item.cols) * cw, y = r[1] + item.pad + Math.floor(k / item.cols) * ch;
            const cx = x + cw / 2, cy = y + ch / 2;
            const v = Math.max(0, Math.min(1, item.values[k] === undefined ? 0 : item.values[k]));
            const size = Math.max(1, Math.min(cw, ch) - 7) * (0.18 + 0.82 * v);
            if (item.roles.line) { out.push({ t: 'outline', role: 'line', rect: [x + 1, y + 1, cw - 2, ch - 2], radius: 2, width: 0.6, alpha: 1 }); }
            if (item.trigs[k]) {
                const role = k === item.edit && item.roles.edit ? 'edit' : 'fill';
                if (item.roles[role]) { out.push({ t: 'square', role, rect: [cx - size / 2, cy - size / 2, size, size], radius: 1, alpha: k === item.current ? 1 : 0.75 }); }
            } else if (item.roles.dot) {
                out.push({ t: 'dot', role: 'dot', cx, cy, r: Math.max(1.5, size / 4), alpha: 0.8 });
            }
            if (k === item.current && item.roles.current) { out.push({ t: 'outline', role: 'current', rect: [x + 1, y + 1, cw - 2, ch - 2], radius: 2, width: 1.2, alpha: 1 }); }
            if (k === item.edit && item.roles.edit) { out.push({ t: 'outline', role: 'edit', rect: [x + 2, y + 2, cw - 4, ch - 4], radius: 2, width: 1.2, alpha: 1 }); }
        }
        return out;
    }

    function scene(component, actor, options) {
        const o = options || {};
        if (o.variant !== false && (o.variant || component.defaultVariants)) {
            component = resolveVariant(component, o.variant);
        }
        const scale = scaleOf(o);
        const rawLooks = look(component, actor, { variant: false });
        const values = o.values || {};
        const looks = {};
        for (const k of Object.keys(rawLooks)) {
            looks[k] = {};
            for (const p of Object.keys(rawLooks[k])) { looks[k][p] = resolveValue(rawLooks[k][p], values, component); }
        }
        const slots = Object.assign({}, component.slots, o.slots || {});
        const intrinsic = {};
        for (const [id, child] of Object.entries(o.children || {})) intrinsic[id] = child.measure ? child.measure(scale,{visibility:o.visibility?.[id]}) : child.component.size;
        const hidden = Object.fromEntries(Object.entries(looks).map(([id,l]) => [id,l.hidden === true]));
        // The text of each text part, so that a part that hugs its text gets its size.
        const texts = {}, fontSizes = {};
        for (const [id, def] of Object.entries(component.parts || {})) {
            if (def.kind !== 'text') { continue; }
            const slot = (looks[id] && looks[id].slot) || def.slot;
            texts[id] = (slots[slot] === undefined ? '' : String(slots[slot])) + (def.suffix || '');
            fontSizes[id] = def.size || (scale.type[def.type || 'label'] || scale.type.label).size;
        }
        const layout = (o.size || DSM.layout.uses(component)) && DSM.layout.solve(component, {size:o.size,scale,intrinsic,visibility:o.visibility,hidden,texts,fontSizes,measureText:o.measureText});
        const parts = layout ? layout.parts : component.parts || {};
        const items = [];
        const boxes = {};
        const widthOf = (l, dflt) => (l.width === 'focus' ? scale.stroke.focus : (typeof l.width === 'number' ? l.width : dflt));
        for (const name of Object.keys(parts)) {
            const def = parts[name];
            const l = looks[name] || {};
            if (def.kind === 'child') {
                // A child is a component of its own, with its own machine. The parent's
                // look can hide it or move it; everything else is the child's.
                const ch = o.children && o.children[name];
                if (!ch) { continue; }
                const sub = ch.scene({
                    slots: Object.assign({}, def.slots, o.boundSlots && o.boundSlots[name], o.slots && typeof o.slots[name] === 'object' ? o.slots[name] : {}),
                    values: values[name], data: o.data && o.data[name], visibility:o.visibility && o.visibility[name], size:ch.component.layout ? {w:def.size?.[0]||ch.component.size.w,h:def.size?.[1]||ch.component.size.h}:undefined, scale
                });
                const extent = sub.viewport || sub.size;
                let sx = def.size && extent.w ? def.size[0] / extent.w : 1;
                let sy = def.size && extent.h ? def.size[1] / extent.h : 1;
                if (def.fit === 'contain') sx = sy = Math.min(sx, sy);
                for (const it of sub.items) { items.push(shiftItem(it, [(def.at?.[0]||0)-(sub.viewport?.x||0)*sx, (def.at?.[1]||0)-(sub.viewport?.y||0)*sy], sx, sy, name, l.hidden === true || o.visibility?.[name] === false, typeof l.dy === 'number' ? l.dy : 0, typeof l.dx === 'number' ? l.dx : 0, def.clip === true, def.fit === 'contain')); }
                continue;
            }
            const item = { part: name, kind: def.kind, hidden: l.hidden === true || o.visibility?.[name] === false, dy: typeof l.dy === 'number' ? l.dy : 0, dx: typeof l.dx === 'number' ? l.dx : 0 };
            if (def.pulse) { item.pulse = def.pulse; }
            if (def.clip === true) { item.clip = true; }
            if (def.surface && (def.kind === 'box' || def.kind === 'arc')) { item.surface = def.surface; }
            if (def.kind === 'box') {
                item.rect = (l.rect || def.rect).slice();
                item.radius = radiusOf(l.radius !== undefined ? l.radius : def.radius, scale);
                item.fill = l.fill || null;
                item.stroke = l.stroke || null;
                item.strokeWidth = item.stroke ? widthOf(l, scale.stroke.guide) : 0;
                item.alpha = l.alpha === undefined ? 1 : l.alpha;
                if (l.elevation !== undefined) { item.elevation = ELEVATIONS[l.elevation] || 0; }
                boxes[name] = item;
            } else if (def.kind === 'image') {
                item.rect = (l.rect || def.rect).slice();
                item.src = def.src;
                item.fit = def.fit || 'contain';
            } else if (def.kind === 'text') {
                const slot = l.slot || def.slot;
                item.rect = (l.rect || def.rect).slice();
                item.slot = slot;
                item.text = (slots[slot] === undefined ? '' : String(slots[slot])) + (def.suffix || '');
                item.color = l.text || null;
                item.size = def.size || (scale.type[def.type || 'label'] || scale.type.label).size;
                item.align = def.align || 'left';
                if (typeof def.font === 'string') item.font = def.font;
                if (typeof def.angle === 'number') { item.angle = def.angle; }
            } else if (def.kind === 'ring') {
                const b = boxes[def.around];
                const out = def.outset === undefined ? 3 : def.outset;
                item.rect = b ? [b.rect[0] - out, b.rect[1] - out, b.rect[2] + 2 * out, b.rect[3] + 2 * out] : [0, 0, 0, 0];
                item.radius = b ? b.radius + out : 0;
                item.stroke = l.stroke || null;
                item.strokeWidth = item.stroke ? widthOf(l, scale.stroke.guide) : 0;
                if (!item.stroke) { item.hidden = true; }
            } else if (def.kind === 'path') {
                item.points = def.points.map(p => p.slice());
                item.stroke = l.stroke || null;
                item.strokeWidth = item.stroke ? widthOf(l, scale.stroke.curve) : 0;
                item.reveal = l.reveal === undefined ? 1 : l.reveal;
                if (def.pivot) { item.pivot = def.pivot.slice(); item.rotate = l.rotate || 0; }
                if (!item.stroke) { item.hidden = true; }
            } else if (def.kind === 'arc') {
                item.center = def.center.slice();
                item.r = def.r;
                item.stroke = l.stroke || null;
                item.strokeWidth = item.stroke ? widthOf(l, scale.stroke.curve) : 0;
                item.start = l.start !== undefined ? l.start : (def.start || 0);
                item.sweep = l.sweep === undefined ? (def.sweep === undefined ? 0.25 : def.sweep) : l.sweep;
                item.spin = def.spin || null;
                if (l.elevation !== undefined) { item.elevation = ELEVATIONS[l.elevation] || 0; }
                if (!item.stroke) { item.hidden = true; }
            } else if (def.kind === 'cells') {
                // A grid of cells that the host fills: a value and a trigger for each, the current one, the one that is edited.
                const data = (o.data && o.data[name]) || {};
                const max = (def.maxCols || 8) * (def.maxRows || 8);
                item.rect = (l.rect || def.rect).slice();
                item.pad = def.pad === undefined ? 5 : def.pad;
                item.bottom = def.bottom || 0;
                item.cols = Math.max(1, Math.min(def.maxCols || 8, Math.round(data.cols || 4)));
                item.rows = Math.max(1, Math.min(def.maxRows || 8, Math.round(data.rows || 4)));
                item.values = Array.isArray(data.values) ? data.values : new Array(max).fill(0.5);
                item.trigs = Array.isArray(data.trigs) ? data.trigs : new Array(max).fill(1);
                item.current = data.current === undefined ? -1 : data.current;
                item.edit = data.edit === undefined ? -1 : data.edit;
                // Roles: line (the outline of a cell), fill (a value), dot (a cell with no trigger), current (the playhead), edit (the cell that is dragged).
                item.roles = { line: l.stroke || null, fill: l.fill || null, dot: l.dot || null, current: l.current || null, edit: l.edit || null };
                item.stroke = l.stroke || null;
                if (!item.roles.line && !item.roles.fill && !item.roles.dot) { item.hidden = true; }
            } else if (def.kind === 'marks') {
                // A drawing area that the host fills: lines, dots and texts in the coordinates of the part.
                //   { t: 'line', points: [[x, y], ...], role, alpha, width }
                //   { t: 'dot', x, y, r, fill: role|null, stroke: role|null, alpha, width }
                //   { t: 'text', text, x, y, size, role, alpha, align }
                const data = (o.data && o.data[name]) || {};
                item.rect = (l.rect || def.rect).slice();
                item.marks = Array.isArray(data.marks) ? data.marks : [];
                item.stroke = null;
            } else if (def.kind === 'plot') {
                // A line that the host draws from data: one number in -1..1 for each sample.
                const n = def.samples || 64;
                const data = o.data && o.data[name];
                item.rect = (l.rect || def.rect).slice();
                item.samples = n;
                item.pad = def.pad === undefined ? 3 : def.pad;
                item.values = Array.isArray(data) && data.length ? data : new Array(n).fill(0);
                item.stroke = l.stroke || null;
                item.strokeWidth = item.stroke ? widthOf(l, scale.stroke.curve) : 0;
                if (!item.stroke) { item.hidden = true; }
            }
            items.push(item);
        }
        const out = { size: layout ? layout.size : component.size || { w: 0, h: 0 }, items };
        // size is the authored maximum; viewport is the current visible frame.
        // Hosts must fit this extent, rather than reserving space for hidden panels.
        const frame = component.frame && items.find(item => item.part === component.frame && !item.hidden);
        if (frame && frame.rect && !o.size) out.viewport = { x: frame.rect[0] + (frame.dx || 0), y: frame.rect[1] + (frame.dy || 0), w: frame.rect[2], h: frame.rect[3] };
        if (layout) { out.overflow = layout.overflow; }
        return out;
    }

    // Structural checks for `size`, `slots` and `parts`.
    function validateAnatomy(component, m, problems, vocabMotion) {
        const name = component.name || '(unnamed)';
        const parts = component.parts;
        if (parts === undefined) { return; }
        const size = component.size;
        for (const error of DSM.layout.validate(component, DSM.tokens?.scale || FALLBACK_SCALE)) problems.push(name + ': ' + error);
        if (!size || !(size.w > 0) || !(size.h > 0)) { problems.push(`${name}: parts need a size { w, h }`); }
        if (component.category !== undefined && component.category !== 'device' && component.category !== 'camera-node' && component.category !== 'rack-member' && component.category !== 'page' && component.category !== 'component' && component.category !== 'base') { problems.push(`${name}: category is "device", "camera-node", "rack-member", "page", "component", "base" or absent`); }
        if (component.frame !== undefined && !(parts[component.frame] && parts[component.frame].kind === 'box')) { problems.push(`${name}: frame names ${component.frame}, which is not a box part`); }
        if (component.hit !== undefined && !(parts[component.hit] && parts[component.hit].kind === 'box')) { problems.push(`${name}: hit names ${component.hit}, which is not a box part`); }
        // A child must not contain its own parent, at any depth.
        const reaches = (n, seen) => {
            const c = DSM.components && DSM.components[n];
            if (!c || !c.parts) { return false; }
            return Object.keys(c.parts).some(k => c.parts[k].kind === 'child' && (c.parts[k].component === component.name || (seen.indexOf(c.parts[k].component) < 0 && reaches(c.parts[k].component, seen.concat(c.parts[k].component)))));
        };
        for (const k of Object.keys(parts)) { if (parts[k].kind === 'child' && (parts[k].component === component.name || reaches(parts[k].component, [parts[k].component]))) { problems.push(`${name}: the child ${k} contains ${name} again`); } }
        const slots = component.slots || {};
        // options.slots[child] holds a child's text, so a slot may not have a child's name.
        for (const k of Object.keys(slots)) { if (parts[k] && parts[k].kind === 'child') { problems.push(`${name}: the slot ${k} has the name of a child part`); } }
        const rect = (r, where) => { if (!Array.isArray(r) || r.length !== 4 || r.some(n => typeof n !== 'number')) { problems.push(`${name}: ${where} needs rect [x, y, w, h]`); } };
        for (const pname of Object.keys(parts)) {
            const p = parts[pname];
            const where = `part ${pname}`;
            if (KINDS.indexOf(p.kind) < 0) { problems.push(`${name}: ${where} has unknown kind ${p.kind}`); continue; }
            // A part without a rect is checked by DSM.layout.validate: a row or column can size it.
            if ((p.kind === 'box' || p.kind === 'text' || p.kind === 'plot' || p.kind === 'cells' || p.kind === 'marks') && p.rect !== undefined) { rect(p.rect, where); }
            if (p.kind === 'image') {
                rect(p.rect, where);
                if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(p.src || '')) problems.push(`${name}: ${where} needs an embedded PNG, JPEG or WebP image`);
                if (p.fit !== undefined && !['contain', 'cover'].includes(p.fit)) problems.push(`${name}: ${where} fit must be contain or cover`);
            }
            if (p.kind === 'cells' && !((p.maxCols === undefined || p.maxCols >= 1) && (p.maxRows === undefined || p.maxRows >= 1))) { problems.push(`${name}: ${where} needs maxCols and maxRows of at least 1`); }
            if (p.kind === 'plot' && !(p.samples >= 2)) { problems.push(`${name}: ${where} needs samples (at least 2)`); }
            if (p.pulse !== undefined && vocabMotion && !vocabMotion[p.pulse]) { problems.push(`${name}: ${where} pulses on unknown token ${p.pulse}`); }
            if (p.pivot !== undefined && !(Array.isArray(p.pivot) && p.pivot.length === 2)) { problems.push(`${name}: ${where} needs pivot [x, y]`); }
            if(p.contentSlot !== undefined && (p.kind!=='child'||typeof p.contentSlot!=='boolean'||(p.bind||[]).length))problems.push(`${name}: ${where} content slot must be an unbound child`);
            if(p.content !== undefined){
                const child=DSM.components?.[p.component];
                if(p.kind!=='child'||!p.content||typeof p.content!=='object'||Array.isArray(p.content))problems.push(`${name}: ${where} content must be a component map`);
                else for(const [slot,target]of Object.entries(p.content))if(!child?.parts?.[slot]?.contentSlot||!DSM.components?.[target])problems.push(`${name}: ${where} has an unknown content slot or component: ${slot}`);
            }
            if (p.kind === 'child') {
                if (typeof p.component !== 'string') { problems.push(`${name}: ${where} needs component`); }
                else if (DSM.components && !DSM.components[p.component]) { problems.push(`${name}: ${where} names unknown component ${p.component}`); }
                if (!(Array.isArray(p.at) && p.at.length === 2)) { problems.push(`${name}: ${where} needs at [x, y]`); }
                if (p.size !== undefined && !(Array.isArray(p.size) && p.size.length === 2 && p.size.every(n => n > 0))) { problems.push(`${name}: ${where} has a size that is not [w, h]`); }
                const child = DSM.components && DSM.components[p.component];
                if (p.variant !== undefined) {
                    if (!p.variant || typeof p.variant !== 'object' || Array.isArray(p.variant)) { problems.push(`${name}: ${where} variant must be an object`); }
                    else if (child) {
                        for (const [axis, optName] of Object.entries(p.variant)) {
                            if (!child.variants || !child.variants[axis]) { problems.push(`${name}: ${where} sets unknown variant axis ${axis} of ${p.component}`); }
                            else if (!Object.hasOwn(child.variants[axis], optName)) { problems.push(`${name}: ${where} sets unknown variant option ${axis}=${optName} of ${p.component}`); }
                        }
                    }
                }
                const childEvents = child ? DSM.createMachine(child.machine).events : null;
                const parentPaths = new Set(m.paths());
                for (const b of p.bind || []) {
                    for (const key of ['when', 'any', 'not']) {
                        for (const path of [].concat(b[key] === undefined ? [] : b[key])) { if (!parentPaths.has(path)) { problems.push(`${name}: ${where} binds on unknown state ${path}`); } }
                    }
                    if (b.groups !== undefined && !(Array.isArray(b.groups) && b.groups.every(g => Array.isArray(g)))) { problems.push(`${name}: a bind of ${where} has groups that are not a list of lists`); }
                    for (const g of Array.isArray(b.groups) ? b.groups : []) { for (const path of [].concat(g)) { if (!parentPaths.has(path)) { problems.push(`${name}: ${where} binds on unknown state ${path}`); } } }
                    for (const key of ['send', 'otherwise']) {
                        if (b[key] !== undefined && childEvents && childEvents.indexOf(b[key]) < 0) { problems.push(`${name}: ${where} sends ${b[key]}, which ${p.component} does not have`); }
                    }
                    for (const key of ['slot', 'otherwiseSlot']) {
                        for (const slot of Object.keys(b[key] || {})) { if (child && !(child.slots && child.slots[slot] !== undefined)) { problems.push(`${name}: a bind of ${where} sets the slot ${slot}, which ${p.component} does not have`); } }
                    }
                    if (b.send === undefined && b.otherwise === undefined && !b.slot && !b.otherwiseSlot) { problems.push(`${name}: a bind of ${where} does nothing`); }
                }
            }
            if (p.fit !== undefined && p.kind !== 'image' && (p.kind !== 'child' || p.fit !== 'contain')) { problems.push(`${name}: ${where} fit must be contain on a child part`); }
            if (p.kind === 'arc' && p.spin !== undefined && vocabMotion && !vocabMotion[p.spin]) { problems.push(`${name}: ${where} spins on unknown token ${p.spin}`); }
            if (p.kind === 'text') {
                if (slots[p.slot] === undefined) { problems.push(`${name}: ${where} names unknown slot ${p.slot}`); }
                if (p.on !== undefined && !(parts[p.on] && parts[p.on].kind === 'box')) { problems.push(`${name}: ${where} sits on ${p.on}, which is not a box part`); }
            }
            if (p.kind === 'path' && !(Array.isArray(p.points) && p.points.length >= 2 && p.points.every(q => Array.isArray(q) && q.length === 2 && q.every(n => typeof n === 'number')))) {
                problems.push(`${name}: ${where} needs points [[x, y], ...] with at least 2 points`);
            }
            if (p.fit !== undefined && p.kind !== 'image' && (p.kind !== 'child' || p.fit !== 'contain')) { problems.push(`${name}: ${where} fit must be contain on a child part`); }
            if (p.kind === 'arc' && !(Array.isArray(p.center) && p.center.length === 2 && p.r > 0)) { problems.push(`${name}: ${where} needs center [x, y] and r`); }
            if (p.kind === 'ring' && !(parts[p.around] && parts[p.around].kind === 'box' && Object.keys(parts).indexOf(p.around) < Object.keys(parts).indexOf(pname))) {
                problems.push(`${name}: ${where} must go around a box part that is listed before it`);
            }
        }
        for (const rule of component.look || []) {
            const part = rule.part || 'root';
            if (part !== 'root' && !parts[part]) { problems.push(`${name}: look names unknown part ${part}`); }
            if (rule.set && rule.set.slot !== undefined && slots[rule.set.slot] === undefined) { problems.push(`${name}: look sets unknown slot ${rule.set.slot}`); }
            if (rule.set && rule.set.rect !== undefined && (!Array.isArray(rule.set.rect) || rule.set.rect.length !== 4)) { problems.push(`${name}: look sets a rect that is not [x, y, w, h]`); }
            if (rule.set && rule.set.elevation !== undefined) {
                if (ELEVATIONS[rule.set.elevation] === undefined) { problems.push(`${name}: look sets elevation to ${JSON.stringify(rule.set.elevation)}; use one of ${Object.keys(ELEVATIONS).join(', ')}`); }
                const kind = parts[part] && parts[part].kind;
                if (part !== 'root' && kind && kind !== 'box' && kind !== 'arc') { problems.push(`${name}: look sets elevation on ${part}, which is a ${kind}; only a box or an arc has elevation`); }
            }
            for (const k of ['dx', 'dy', 'reveal', 'sweep', 'rotate', 'start']) {
                const v = rule.set && rule.set[k];
                if (v === undefined) { continue; }
                if (v && typeof v === 'object' && v.input !== undefined) {
                    if (!(component.values && component.values[v.input])) { problems.push(`${name}: look reads the input ${v.input}, which values does not declare`); }
                } else if (typeof v !== 'number') { problems.push(`${name}: look sets ${k} to a value that is not a number`); }
            }
        }
        for (const rule of component.motion || []) {
            const root = rule.part && String(rule.part).split('/')[0];
            if (rule.part && rule.part !== 'root' && !parts[rule.part] && !(parts[root] && parts[root].kind === 'child')) { problems.push(`${name}: motion names unknown part ${rule.part}`); }
        }
    }

    // Stories: [{ "name": "Sending", "why": "The button waits for the server.", "state": ["submission.submitting"] }]
    function validateStories(component, m, problems) {
        const name = component.name || '(unnamed)';
        const paths = new Set(m.paths());
        for (const st of component.stories || []) {
            if (!st || typeof st.name !== 'string' || !st.name) { problems.push(`${name}: a story needs a name`); continue; }
            if (!Array.isArray(st.state) || !st.state.length) { problems.push(`${name}: the story ${st.name} needs a state list`); continue; }
            for (const p of st.state) { if (!paths.has(p)) { problems.push(`${name}: the story ${st.name} names unknown state ${p}`); } }
            // A story may also set states of the children: { "rate": ["interaction.drag"] }.
            for (const id of Object.keys(st.children || {})) {
                const part = component.parts && component.parts[id];
                if (!part || part.kind !== 'child') { problems.push(`${name}: the story ${st.name} names ${id}, which is not a child`); continue; }
                const child = DSM.components && DSM.components[part.component];
                if (!child) { continue; }
                const childPaths = new Set(DSM.createMachine(child.machine).paths());
                for (const p of st.children[id]) { if (!childPaths.has(p)) { problems.push(`${name}: the story ${st.name} names unknown state ${p} of ${id}`); } }
            }
        }
    }

    // Key bindings: [{ "key": "Enter", "event": "KEY_OPEN", "when"?: state paths }]. A key
    // is a KeyboardEvent.key value, or "Character" for any printable key. An adapter sends
    // the first binding for the key whose `when` holds and whose event the machine accepts.
    function validateKeys(component, m, problems) {
        const name = component.name || '(unnamed)';
        const paths = new Set(m.paths());
        for (const k of component.keys || []) {
            if (!k || typeof k.key !== 'string' || !k.key) { problems.push(`${name}: a key binding needs a key`); continue; }
            if (m.events.indexOf(k.event) < 0) { problems.push(`${name}: key ${k.key} names unknown event ${k.event}`); }
            for (const p of [].concat(k.when === undefined ? [] : k.when)) { if (!paths.has(p)) { problems.push(`${name}: key ${k.key} names unknown state ${p}`); } }
        }
    }

    // The intents of a component: what the user means, and how each input
    // channel says it. `[{ "name": "activate", "pointer": ["POINTER_UP"], "keyboard": ["KEY_ACTIVATE"] }]`
    function validateIntents(component, m, problems) {
        const name = component.name || '(unnamed)';
        for (const it of component.intents || []) {
            if (!it || typeof it.name !== 'string' || !it.name) { problems.push(`${name}: an intent needs a name`); continue; }
            for (const ch of ['pointer', 'keyboard']) {
                for (const e of it[ch] || []) { if (m.events.indexOf(e) < 0) { problems.push(`${name}: intent ${it.name} names unknown ${ch} event ${e}`); } }
            }
        }
    }

    // What the component is to a person who cannot see it, for assistive technology:
    //   "a11y": { "role": "switch", "label": "label", "states": { "checked": "value.on" } }
    // `role` is the kind of control. `label` names a slot: its text is the name of the control (without it, the
    // name is the text that the control shows). `states` maps a state of the control (checked, pressed, expanded,
    // selected, invalid, busy) to the state paths of the machine that must all be active for it to be true.
    // The tables follow WAI-ARIA 1.2. An adapter writes the attributes; DSM.explore.check tests the rest.
    const A11Y = {
        roles: ['button', 'switch', 'checkbox', 'radio', 'tab', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option',
            'textbox', 'searchbox', 'combobox', 'listbox', 'slider', 'spinbutton', 'group', 'form', 'region', 'dialog', 'status', 'alert', 'img'],
        states: ['checked', 'pressed', 'expanded', 'selected', 'invalid', 'busy'],
        // The states that a role must have.
        needs: { switch: ['checked'], checkbox: ['checked'], radio: ['checked'], menuitemcheckbox: ['checked'], menuitemradio: ['checked'], combobox: ['expanded'] },
        // The roles that can have a state. A state that is not here can go on every role.
        only: { pressed: ['button'], checked: ['switch', 'checkbox', 'radio', 'menuitemcheckbox', 'menuitemradio', 'option'], selected: ['tab', 'option'] },
        // The roles that get their name from the text that they show.
        named: ['button', 'switch', 'checkbox', 'radio', 'tab', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option']
    };

    function validateA11y(component, m, problems) {
        const name = component.name || '(unnamed)', ax = component.a11y;
        if (ax === undefined) { return; }
        if (!ax || typeof ax !== 'object' || Array.isArray(ax)) { problems.push(`${name}: a11y must be an object`); return; }
        if (A11Y.roles.indexOf(ax.role) < 0) { problems.push(`${name}: a11y needs a role from this list: ${A11Y.roles.join(', ')}`); }
        if (ax.label !== undefined && (typeof ax.label !== 'string' || (component.slots || {})[ax.label] === undefined)) { problems.push(`${name}: a11y.label names unknown slot ${ax.label}`); }
        const paths = new Set(m.paths());
        for (const [state, when] of Object.entries(ax.states || {})) {
            if (A11Y.states.indexOf(state) < 0) { problems.push(`${name}: a11y.states has unknown state ${state} (use ${A11Y.states.join(', ')})`); }
            const list = [].concat(when === undefined || when === null ? [] : when);
            if (!list.length) { problems.push(`${name}: a11y.states.${state} needs a state path`); }
            for (const p of list) { if (!paths.has(p)) { problems.push(`${name}: a11y.states.${state} names unknown state ${p}`); } }
        }
        for (const k of Object.keys(ax)) { if (['role', 'label', 'states'].indexOf(k) < 0) { problems.push(`${name}: a11y has unknown field ${k}`); } }
    }

    // First-class component variants:
    //   "variants": { "tint": { "amber": { "roles": { ... }, "size": ..., "layout": ..., "slots": ..., "parts": ..., "look": [...] } } }
    //   "defaultVariants": { "tint": "amber" }
    function validateVariants(component, m, problems, vocab) {
        const name = component.name || '(unnamed)';
        const v = component.variants;
        if (v === undefined) {
            if (component.defaultVariants !== undefined) { problems.push(`${name}: defaultVariants requires variants`); }
            return;
        }
        if (!v || typeof v !== 'object' || Array.isArray(v)) { problems.push(`${name}: variants must be an object`); return; }
        const paths = new Set(m.paths());
        const parts = component.parts || {};
        const slots = component.slots || {};
        const scale = (DSM.tokens && DSM.tokens.scale) || FALLBACK_SCALE;
        for (const [axis, opts] of Object.entries(v)) {
            if (!opts || typeof opts !== 'object' || Array.isArray(opts) || !Object.keys(opts).length) {
                problems.push(`${name}: variant axis ${axis} must be a non-empty object of options`);
                continue;
            }
            for (const [optName, patch] of Object.entries(opts)) {
                const where = `variant ${axis}.${optName}`;
                if (!patch || typeof patch !== 'object' || Array.isArray(patch)) { problems.push(`${name}: ${where} must be an object`); continue; }
                for (const key of Object.keys(patch)) {
                    if (VARIANT_PATCH_KEYS.indexOf(key) < 0) { problems.push(`${name}: ${where} has unknown field ${key}`); }
                }
                if (patch.roles !== undefined) {
                    if (!patch.roles || typeof patch.roles !== 'object' || Array.isArray(patch.roles)) { problems.push(`${name}: ${where}.roles must be an object`); }
                    else if (vocab && vocab.roles) {
                        for (const [from, to] of Object.entries(patch.roles)) {
                            if (vocab.roles[to] === undefined) { problems.push(`${name}: ${where}.roles remaps ${from} to unknown role ${to}`); }
                        }
                    }
                }
                if (patch.surround !== undefined && vocab && vocab.roles && vocab.roles[patch.surround] === undefined) {
                    problems.push(`${name}: ${where}.surround names unknown role ${patch.surround}`);
                }
                if (patch.size !== undefined) {
                    if (!patch.size || typeof patch.size !== 'object' || (patch.size.w !== undefined && !(patch.size.w > 0)) || (patch.size.h !== undefined && !(patch.size.h > 0))) {
                        problems.push(`${name}: ${where}.size needs positive w or h`);
                    }
                }
                if (patch.slots !== undefined) {
                    if (!patch.slots || typeof patch.slots !== 'object' || Array.isArray(patch.slots)) { problems.push(`${name}: ${where}.slots must be an object`); }
                    else {
                        for (const sk of Object.keys(patch.slots)) {
                            if (!Object.hasOwn(slots, sk)) { problems.push(`${name}: ${where}.slots names unknown slot ${sk}`); }
                        }
                    }
                }
                if (patch.parts !== undefined) {
                    if (!patch.parts || typeof patch.parts !== 'object' || Array.isArray(patch.parts)) { problems.push(`${name}: ${where}.parts must be an object`); }
                    else {
                        for (const pid of Object.keys(patch.parts)) {
                            if (!parts[pid]) { problems.push(`${name}: ${where}.parts names unknown part ${pid}`); }
                        }
                    }
                }
                if (patch.look !== undefined) {
                    if (!Array.isArray(patch.look)) { problems.push(`${name}: ${where}.look must be a list`); }
                    else {
                        for (const rule of patch.look) {
                            const part = (rule && rule.part) || 'root';
                            if (part !== 'root' && !parts[part]) { problems.push(`${name}: ${where}.look names unknown part ${part}`); }
                            if (rule && rule.when !== undefined) {
                                for (const p of [].concat(rule.when)) { if (!paths.has(p)) { problems.push(`${name}: ${where}.look names unknown state ${p}`); } }
                            }
                            if (rule && rule.set && vocab && vocab.roles) {
                                for (const k of ROLE_KEYS) {
                                    const rv = rule.set[k];
                                    if (rv !== undefined && rv !== null && vocab.roles[rv] === undefined) {
                                        problems.push(`${name}: ${where}.look sets ${k} to unknown role ${rv}`);
                                    }
                                }
                            }
                        }
                    }
                }
                if (patch.layout !== undefined || patch.parts !== undefined) {
                    const resolved = resolveVariant(component, { [axis]: optName });
                    for (const e of DSM.layout.validate(resolved, scale)) { problems.push(`${name}: ${where}: ${e}`); }
                }
            }
        }
        if (component.defaultVariants !== undefined) {
            if (!component.defaultVariants || typeof component.defaultVariants !== 'object' || Array.isArray(component.defaultVariants)) {
                problems.push(`${name}: defaultVariants must be an object`);
            } else {
                for (const [axis, optName] of Object.entries(component.defaultVariants)) {
                    if (!v[axis]) { problems.push(`${name}: defaultVariants names unknown axis ${axis}`); }
                    else if (!Object.hasOwn(v[axis], optName)) { problems.push(`${name}: defaultVariants.${axis} names unknown option ${optName}`); }
                }
            }
        }
    }

    // Structural checks for a component definition. Tokens and roles are the
    // design's own vocabulary; an unknown name is an error, not a fallback.
    function validateComponent(component, vocab) {
        const problems = [];
        const name = component.name || '(unnamed)';
        if (component.schema !== 'dsm-component-v1') { problems.push(`${name}: schema must be dsm-component-v1`); }
        const machineProblems = DSM.validate(component.machine);
        for (const p of machineProblems) { problems.push(`${name}: ${p}`); }
        if (machineProblems.length) { return problems; }
        const m = DSM.createMachine(component.machine);
        const paths = new Set(m.paths());
        const checkPath = (p, where) => { if (!paths.has(p)) { problems.push(`${name}: ${where} names unknown state ${p}`); } };
        for (const rule of component.look || []) {
            if (rule.when !== undefined) { (Array.isArray(rule.when) ? rule.when : [rule.when]).forEach(p => checkPath(p, 'look')); }
            if (vocab && vocab.roles) {
                for (const k of Object.keys(rule.set || {})) {
                    const v = rule.set[k];
                    if (v !== null && (k === 'fill' || k === 'stroke' || k === 'text' || k === 'dot' || k === 'current' || k === 'edit') && vocab.roles[v] === undefined) {
                        problems.push(`${name}: look sets ${k} to unknown role ${v}`);
                    }
                }
            }
        }
        for (const [id, part] of Object.entries(component.parts || {})) {
            if (!part.style) { continue; }
            const styles = (vocab && vocab.styles) || (DSM.tokens && DSM.tokens.styles && DSM.tokens.styles.patterns) || {};
            const style = styles[part.style];
            if (!style) { problems.push(`${name}: ${id} names unknown style ${part.style}`); continue; }
            for (const key of ['fill', 'stroke', 'text']) {
                if (style[key] != null && vocab && vocab.roles && !Object.hasOwn(vocab.roles, style[key])) { problems.push(`${name}: style ${part.style} sets ${key} to unknown role ${style[key]}`); }
            }
        }
        validateDeclarations(component, m, problems);
        validateAnatomy(component, m, problems, vocab && vocab.motion);
        validateIntents(component, m, problems);
        validateKeys(component, m, problems);
        validateStories(component, m, problems);
        validateA11y(component, m, problems);
        validateVariants(component, m, problems, vocab);
        for (const rule of component.motion || []) {
            if (rule.from) { checkPath(rule.from, 'motion'); }
            if (rule.to) { checkPath(rule.to, 'motion'); }
            if (rule.event && m.events.indexOf(rule.event) < 0) { problems.push(`${name}: motion names unknown event ${rule.event}`); }
            if (vocab && vocab.motion && vocab.motion[rule.token] === undefined) {
                problems.push(`${name}: motion names unknown token ${rule.token}`);
            }
        }
        return problems;
    }

    // The three completeness fields. Each entry needs a `why`, so that the
    // next reader knows the choice was made on purpose.
    //   invariants  [{ never: [state paths], why }]       combinations that cannot happen
    //   ignore      [{ event, when?: state paths, why }]  events a state ignores on purpose
    //   still       [{ event?, from?, to?, part?, why }]  changes that snap on purpose (a part, or every part)
    function validateDeclarations(component, m, problems) {
        const name = component.name || '(unnamed)';
        const paths = new Set(m.paths());
        const list = v => (v === undefined ? [] : [].concat(v));
        const need = (entry, where) => {
            if (!entry || typeof entry !== 'object') { problems.push(`${name}: ${where} entry must be an object`); return false; }
            if (typeof entry.why !== 'string' || !entry.why.trim()) { problems.push(`${name}: ${where} entry ${JSON.stringify(entry.never || entry.event || entry.to || entry.from)} needs a why`); }
            return true;
        };
        const known = (p, where) => { if (!paths.has(p)) { problems.push(`${name}: ${where} names unknown state ${p}`); } };
        for (const inv of component.invariants || []) {
            if (!need(inv, 'invariants')) { continue; }
            if (!list(inv.never).length) { problems.push(`${name}: an invariant needs a never list`); }
            list(inv.never).forEach(p => known(p, 'invariants'));
        }
        for (const ig of component.ignore || []) {
            if (!need(ig, 'ignore')) { continue; }
            if (!list(ig.event).length) { problems.push(`${name}: an ignore entry needs an event`); }
            list(ig.event).forEach(e => { if (m.events.indexOf(e) < 0) { problems.push(`${name}: ignore names unknown event ${e}`); } });
            list(ig.when).forEach(p => known(p, 'ignore'));
        }
        for (const st of component.still || []) {
            if (!need(st, 'still')) { continue; }
            if (!st.event && !st.from && !st.to) { problems.push(`${name}: a still entry needs event, from or to`); }
            if (st.event && m.events.indexOf(st.event) < 0) { problems.push(`${name}: still names unknown event ${st.event}`); }
            if (st.part !== undefined && component.parts && !component.parts[st.part]) { problems.push(`${name}: still names unknown part ${st.part}`); }
            if (st.from) { known(st.from, 'still'); }
            if (st.to) { known(st.to, 'still'); }
        }
    }

    DSM.component = { partStyle, look, scene, cellMarks, motionFor, changeMatches, resolveValue, variantCombinations, variantKey, resolveVariant, validate: validateComponent, ELEVATIONS, A11Y };
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('./machine.js') : {}));

if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
