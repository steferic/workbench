// design-state-machine / web adapter: paints a scene (DSM.component.scene) as SVG.
//
// svg(scene, { color })              the SVG as a string: tiles, tests, static pages
// patch(svgEl, scene, { color })     updates an SVG that svg() made, in place
// apply(el, item, color, extra)      sets one element from one item (the animator uses this)
//
// `color(role)` turns a role name into a CSS colour. The default is the
// fallback palette of tokens/roles.json; a page passes
// role => `var(--dsm-color-...)` to follow its own theme, or a resolver for a
// named theme (see rgbaFrom).
//
// `extra` is what a moving item needs on top of the scene: { opacity, angle,
// shakeX, filter, text, font, filterId }. A classic script with no imports, like the core files.
//
// Elevation. A box or an arc whose item has a non-zero `elevation` gets an SVG filter: a raised shape (elevation > 0) casts two
// soft shadows, a light one at the top left (role shadow.highlight) and a dark one at the bottom right (role shadow.drop); a sunken
// shape (elevation < 0) holds the same two shadows on the inside, swapped, so that it looks carved into its ground. The offset and
// the blur grow with the size of the number, and the blur (the deviation) is always 2 times the offset: the same light for every shape. A filter has an id (`${idPrefix}-${part}`), and an id is unique in a document: a page
// that holds more than one SVG gives each one its own idPrefix (svg(scene, { idPrefix })).
// A theme may name a `font`: svg(scene, { font }) and the `font` of extra give the text its font family.
var DSM = (function (DSM) {
    'use strict';

    const PAD = 4;
    const FONT = 'Inter, ui-sans-serif, system-ui, sans-serif';
    const SVG_NS = 'http://www.w3.org/2000/svg';
    let eidSeq = 0;

    function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
    const num = v => Math.round(v * 1000) / 1000;

    function colorOf(opts) {
        if (opts && opts.color) { return opts.color; }
        const roles = (DSM.tokens && DSM.tokens.roles && DSM.tokens.roles.roles) || {};
        return role => (roles[role] ? roles[role].fallback : 'magenta');
    }

    // role -> [r, g, b, a] (r, g, b in 0..255) for a theme: { role: "#rrggbb" }.
    function rgbaFrom(theme) {
        return role => {
            const c = DSM.contrast.parse(theme[role] || '#ff00ff');
            return [c[0] * 255, c[1] * 255, c[2] * 255, c[3]];
        };
    }
    const byte = v => Math.round(Math.max(0, Math.min(255, v)));
    function css(c) { return `rgba(${byte(c[0])},${byte(c[1])},${byte(c[2])},${num(Math.max(0, Math.min(1, c[3])))})`; }

    function textPos(item) {
        const r = item.rect;
        const x = item.align === 'center' ? r[0] + r[2] / 2 : (item.align === 'right' ? r[0] + r[2] : r[0]);
        return { x, y: r[1] + r[3] / 2, anchor: item.align === 'center' ? 'middle' : (item.align === 'right' ? 'end' : 'start') };
    }

    // The id of the filter of a part: the characters of a part path ("mode_melt/hit") that an id cannot hold become "." or "_".
    const filterIdOf = (prefix, part) => `${prefix}-${String(part).replace(/\//g, '.').replace(/[^A-Za-z0-9_.-]/g, '_')}`;

    // The filter of an elevation: { attrs (the region), body (the primitives), sig }. `box` is [x, y, w, h] in the part's own coordinates.
    // The shadows grow with the size of the shape, up to the size of a card: a small shape (a dot, a groove) has tight shadows, or they would bury it.
    // The numbers that the stage can tune live (DialKit): every value is a multiplier of the built-in look, and 1 is that look.
    const TUNE = { button: { depth: 1, shadow: 1, edge: 1, pressed: 1 }, soft: { depth: 1, ratio: 2 } };
    function elevationFilter(e, hi, dr, box, small, surface) {
        if (surface === 'button') { return buttonFilter(e, hi, box); }
        const k = Math.abs(e) * Math.max(0.35, Math.min(1, (small || Math.min(box[2], box[3])) / 24));
        const classic = surface === 'classic';
        const d = num((classic ? 2.1 : 1.9 * TUNE.soft.depth) * k), sd = num(classic ? 2.3 * k : TUNE.soft.ratio * d);   // the blur is 2 times the offset: one soft light for every shape (a `classic` surface keeps the tighter shadows of the first neumorphic knobs)
        const m = 3 * sd + d + 2;
        const attrs = { filterUnits: 'userSpaceOnUse', x: num(box[0] - m), y: num(box[1] - m), width: num(box[2] + 2 * m), height: num(box[3] + 2 * m), 'color-interpolation-filters': 'sRGB' };
        const flood = (id, c) => `<feFlood flood-color="${esc(c)}" result="${id}"/>`;
        let body;
        if (e > 0) {
            body = `<feGaussianBlur in="SourceAlpha" stdDeviation="${sd}" result="b"/>`
                + `<feOffset in="b" dx="${-d}" dy="${-d}" result="bh"/>${flood('ch', hi)}<feComposite in="ch" in2="bh" operator="in" result="sh"/>`
                + `<feOffset in="b" dx="${d}" dy="${d}" result="bd"/>${flood('cd', dr)}<feComposite in="cd" in2="bd" operator="in" result="sd"/>`
                + '<feMerge><feMergeNode in="sh"/><feMergeNode in="sd"/><feMergeNode in="SourceGraphic"/></feMerge>';
        } else {
            body = '<feComponentTransfer in="SourceAlpha" result="inv"><feFuncA type="table" tableValues="1 0"/></feComponentTransfer>'
                + `<feGaussianBlur in="inv" stdDeviation="${sd}" result="b"/>`
                + `<feOffset in="b" dx="${d}" dy="${d}" result="bd"/>${flood('cd', dr)}<feComposite in="cd" in2="bd" operator="in" result="sdo"/><feComposite in="sdo" in2="SourceAlpha" operator="in" result="sd"/>`
                + `<feOffset in="b" dx="${-d}" dy="${-d}" result="bh"/>${flood('ch', hi)}<feComposite in="ch" in2="bh" operator="in" result="sho"/><feComposite in="sho" in2="SourceAlpha" operator="in" result="sh"/>`
                + '<feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="sd"/><feMergeNode in="sh"/></feMerge>';
        }
        return { attrs, body, sig: JSON.stringify(attrs) + body };
    }
    // The surface `button`: a small, crisp key (the style of the buttons of openai.fm). A raised key has a 0.5 px light edge inside at the top left, a
    // 0.5 px dark edge inside at the bottom right, and 5 tight shadows at the bottom right; a pressed key (e < 0) holds 2 soft shadows inside. The
    // numbers are the box-shadow list of that page; a negative spread is an erosion of the shape. The size of the shadows follows |e|.
    const BUTTON_DROPS = [[0.222, 0.222, 0.314, -0.5, 0.2], [0.605, 0.605, 0.856, -1, 0.18], [1.329, 1.329, 1.88, -1.5, 0.25], [2.95, 2.95, 4.172, -2, 0.1], [2.5, 2.5, 3, -2.5, 0.15], [-0.5, -0.5, 0, 0, 0.1]];
    function buttonFilter(e, hi, box) {
        const m = 10;
        const attrs = { filterUnits: 'userSpaceOnUse', x: num(box[0] - m), y: num(box[1] - m), width: num(box[2] + 2 * m), height: num(box[3] + 2 * m), 'color-interpolation-filters': 'sRGB' };
        const flood = (id, c) => `<feFlood flood-color="${esc(c)}" result="${id}"/>`;
        const inv = '<feComponentTransfer in="SourceAlpha" result="inv"><feFuncA type="table" tableValues="1 0"/></feComponentTransfer>';
        let body;
        if (e > 0) {
            const s = Math.max(0.4, Math.min(1.6, e)) * TUNE.button.depth, A = TUNE.button.shadow, EG = TUNE.button.edge;
            const nodes = [];
            body = '';
            BUTTON_DROPS.forEach((l, i) => {
                const src = l[3] < 0 ? `<feMorphology in="SourceAlpha" operator="erode" radius="${num(-l[3])}" result="e${i}"/>` : '';
                const from = l[3] < 0 ? `e${i}` : 'SourceAlpha';
                const blur = l[2] > 0 ? `<feGaussianBlur in="${from}" stdDeviation="${num(l[2] / 2 * s)}" result="g${i}"/>` : '';
                body += `${src}${blur}<feOffset in="${l[2] > 0 ? 'g' + i : from}" dx="${num(l[0] * s)}" dy="${num(l[1] * s)}" result="o${i}"/>${flood('c' + i, `rgba(0,0,0,${num(l[4] * A)})`)}<feComposite in="c${i}" in2="o${i}" operator="in" result="d${i}"/>`;
                nodes.push(`<feMergeNode in="d${i}"/>`);
            });
            body += `${inv}<feGaussianBlur in="inv" stdDeviation="0.5" result="b"/>`
                + `<feOffset in="b" dx="0.5" dy="0.5" result="bh"/>${flood('ch', hi)}<feComposite in="ch" in2="bh" operator="in" result="sho"/><feComposite in="sho" in2="SourceAlpha" operator="in" result="sh"/>`
                + `<feOffset in="b" dx="-0.5" dy="-0.5" result="bd"/>${flood('cd', `rgba(0,0,0,${num(0.15 * EG)})`)}<feComposite in="cd" in2="bd" operator="in" result="sdo"/><feComposite in="sdo" in2="SourceAlpha" operator="in" result="sd"/>`
                + `<feMerge>${nodes.join('')}<feMergeNode in="SourceGraphic"/><feMergeNode in="sd"/><feMergeNode in="sh"/></feMerge>`;
        } else {
            const s = Math.min(1, Math.abs(e) / 0.55) * TUNE.button.pressed;
            body = `${inv}<feGaussianBlur in="inv" stdDeviation="1" result="b"/>`
                + `<feOffset in="b" dx="0" dy="${num(s)}" result="b1"/>${flood('c1', 'rgba(0,0,0,0.15)')}<feComposite in="c1" in2="b1" operator="in" result="s1o"/><feComposite in="s1o" in2="SourceAlpha" operator="in" result="s1"/>`
                + `<feOffset in="b" dx="${num(s)}" dy="${num(-2 * s)}" result="b2"/>${flood('c2', 'rgba(0,0,0,0.08)')}<feComposite in="c2" in2="b2" operator="in" result="s2o"/><feComposite in="s2o" in2="SourceAlpha" operator="in" result="s2"/>`
                + '<feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="s1"/><feMergeNode in="s2"/></feMerge>';
        }
        return { attrs, body, sig: JSON.stringify(attrs) + body };
    }
    const filterMarkup = (id, f) => `<filter id="${esc(id)}"${Object.keys(f.attrs).map(k => ` ${k}="${esc(f.attrs[k])}"`).join('')}>${f.body}</filter>`;

    // Makes or updates the filter `id` in the SVG root of a live element.
    function syncFilter(root, id, f) {
        let el = root.querySelector(`filter[id="${id}"]`);
        if (!el) {
            let defs = root.querySelector('defs');
            if (!defs) { defs = root.ownerDocument.createElementNS(SVG_NS, 'defs'); root.insertBefore(defs, root.firstChild); }
            el = root.ownerDocument.createElementNS(SVG_NS, 'filter');
            el.setAttribute('id', id);
            defs.appendChild(el);
        }
        if (el.__sig !== f.sig) {
            for (const k of Object.keys(f.attrs)) { el.setAttribute(k, f.attrs[k]); }
            el.innerHTML = f.body;
            el.__sig = f.sig;
        }
    }

    // One item as an element: { tag, attrs, style, text }. The same description
    // makes the string (svg) and updates a live element (apply).
    function describe(item, color, extra) {
        const x = extra || {};
        const col = role => (role ? color(role) : null);
        const style = {};
        const attrs = { 'aria-hidden': item.hidden ? 'true' : 'false' };
        let tag = 'rect', text, inner;
        const font = item.font || x.font || FONT;
        const opacityOf = dflt => (x.opacity !== undefined ? x.opacity : (item.hidden ? 0 : dflt));
        if (item.kind === 'image') {
            tag = 'image';
            const r = item.rect;
            Object.assign(attrs, { x: num(r[0]), y: num(r[1]), width: num(r[2]), height: num(r[3]), href: /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(item.src || '') ? item.src : '', preserveAspectRatio: item.fit === 'cover' ? 'xMidYMid slice' : 'xMidYMid meet', 'pointer-events': 'none' });
            style.opacity = opacityOf(1);
        } else if (item.kind === 'text') {
            tag = 'text';
            const p = textPos(item);
            Object.assign(attrs, { x: num(p.x), y: num(p.y), 'font-size': item.size, 'font-family': font, 'text-anchor': p.anchor, 'dominant-baseline': 'central', 'pointer-events': 'none' });
            style.fill = col(item.color) || 'currentColor';
            style.opacity = opacityOf(1);
            text = x.text !== undefined ? x.text : item.text;
            if (String(text).includes('\n')) {
                const lines = String(text).split('\n'), first = item.rect[1] + item.size / 2;
                attrs.y = num(first);
                inner = lines.map((line, i) => `<tspan x="${num(p.x)}" y="${num(first + i * item.size * 1.45)}">${esc(line)}</tspan>`).join('');
            }
        } else if (item.kind === 'path') {
            tag = 'path';
            const reveal = Math.max(0, Math.min(1, item.reveal));
            attrs.d = 'M' + item.points.map(p => `${num(p[0])} ${num(p[1])}`).join(' L');
            Object.assign(attrs, { pathLength: 1, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none' });
            style.stroke = col(item.stroke) || 'none';
            style['stroke-width'] = item.strokeWidth || 0;
            style['stroke-dasharray'] = '1 1';
            style['stroke-dashoffset'] = num(1 - reveal);
            style.opacity = reveal <= 0.001 ? 0 : opacityOf(1);
        } else if (item.kind === 'plot') {
            tag = 'path';
            const r = item.rect, v = item.values, n = v.length;
            const pad = item.pad === undefined ? 3 : item.pad;
            const y = value => r[1] + r[3] / 2 - Math.max(-1, Math.min(1, value)) * (r[3] / 2 - pad);
            attrs.d = 'M' + v.map((value, i) => `${num(r[0] + (n > 1 ? i * r[2] / (n - 1) : 0))} ${num(y(value))}`).join(' L');
            Object.assign(attrs, { fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none' });
            style.stroke = col(item.stroke) || 'none';
            style['stroke-width'] = item.strokeWidth || 0;
            style.opacity = opacityOf(1);
        } else if (item.kind === 'cells') {
            tag = 'g';
            const paint = key => (item.colors ? item.colors[key] : color(item.roles[key]));
            style.opacity = opacityOf(1);
            inner = DSM.component.cellMarks(item).map(m => {
                const c = esc(paint(m.role));
                if (m.t === 'dot') { return `<circle cx="${num(m.cx)}" cy="${num(m.cy)}" r="${num(m.r)}" fill="${c}" opacity="${m.alpha}"/>`; }
                const r = m.rect, box = `x="${num(r[0])}" y="${num(r[1])}" width="${num(Math.max(0, r[2]))}" height="${num(Math.max(0, r[3]))}" rx="${m.radius}"`;
                return m.t === 'outline'
                    ? `<rect ${box} fill="none" stroke="${c}" stroke-width="${m.width}"/>`
                    : `<rect ${box} fill="${c}" opacity="${m.alpha}"/>`;
            }).join('');
        } else if (item.kind === 'marks') {
            tag = 'g';
            attrs['pointer-events'] = 'none';   // a display never catches the pointer: a control under it does
            // A mark may name a role, or a literal colour ('#rrggbb'): a swatch shows the user's colour, which is data, not the theme
            const paint = role => esc(typeof role === 'string' && role[0] === '#' ? role : (item.colors ? item.colors[role] : color(role)));
            style.opacity = opacityOf(1);
            const ox = item.rect[0], oy = item.rect[1];
            // A mark may have its own `clip` ([x, y, w, h] in the coordinates of the part): it is cut to that rect (a picture inside a display)
            const cutTo = (m, svg) => {
                if (!Array.isArray(m.clip) || m.clip.length !== 4 || !svg) { return svg; }
                const c = m.clip, x = ox + c[0], y = oy + c[1], w = Math.max(0, c[2]), hgt = Math.max(0, c[3]);
                return `<svg x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(hgt)}" viewBox="${num(x)} ${num(y)} ${num(w)} ${num(hgt)}" overflow="hidden" style="overflow:hidden">${svg}</svg>`;
            };
            inner = item.marks.map(m => cutTo(m, (() => {
                const a = m.alpha === undefined ? 1 : m.alpha;
                // blend: a CSS mix-blend-mode (screen mixes the channels of a picture additively)
                const bl = typeof m.blend === 'string' && /^[a-z-]+$/.test(m.blend) ? ` style="mix-blend-mode:${m.blend}"` : '';
                if (m.t === 'line') {
                    return `<polyline points="${m.points.map(p => `${num(ox + p[0])},${num(oy + p[1])}`).join(' ')}" fill="none" stroke="${paint(m.role)}" stroke-width="${m.width || 1}" stroke-linejoin="round" opacity="${a}"/>`;
                }
                if (m.t === 'path') {
                    const d = (m.paths || []).filter(ps => ps.length).map(ps => ps.map((p, i) => `${i ? 'L' : 'M'}${num(ox + p[0])},${num(oy + p[1])}`).join(' ') + (m.closed ? ' Z' : '')).join(' ');
                    return `<path d="${d}" fill="${m.fill ? paint(m.fill) : 'none'}" stroke="${m.stroke ? paint(m.stroke) : 'none'}" stroke-width="${m.width || 1}" stroke-linejoin="round" fill-rule="${m.fillRule === 'evenodd' ? 'evenodd' : 'nonzero'}" opacity="${a}"/>`;
                }
                if (m.t === 'rect') {
                    return `<rect x="${num(ox + m.rect[0])}" y="${num(oy + m.rect[1])}" width="${num(Math.max(0, m.rect[2]))}" height="${num(Math.max(0, m.rect[3]))}" rx="${m.radius || 0}" fill="${m.fill ? paint(m.fill) : 'none'}" stroke="${m.stroke ? paint(m.stroke) : 'none'}" stroke-width="${m.width || 1}" opacity="${a}"${bl}/>`;
                }
                if (m.t === 'dot') {
                    return `<circle cx="${num(ox + m.x)}" cy="${num(oy + m.y)}" r="${num(m.r)}" fill="${m.fill ? paint(m.fill) : 'none'}" stroke="${m.stroke ? paint(m.stroke) : 'none'}" stroke-width="${m.width || 1}" opacity="${a}"${bl}/>`;
                }
                const anchor = m.align === 'center' ? 'middle' : (m.align === 'right' ? 'end' : 'start');
                return `<text x="${num(ox + m.x)}" y="${num(oy + m.y)}" font-size="${m.size || 8}" font-family="${esc(font)}" text-anchor="${anchor}" fill="${paint(m.role)}" opacity="${a}">${esc(m.text)}</text>`;
            })())).join('');
        } else if (item.kind === 'arc') {
            tag = 'circle';
            const len = Math.max(0.002, Math.min(0.999, Math.abs(item.sweep)));
            Object.assign(attrs, { cx: item.center[0], cy: item.center[1], r: item.r, pathLength: 1, fill: 'none', 'stroke-linecap': 'round', 'pointer-events': 'none' });
            style.stroke = col(item.stroke) || 'none';
            style['stroke-width'] = item.strokeWidth || 0;
            style['stroke-dasharray'] = `${num(len)} ${num(1 - len)}`;
            style.opacity = Math.abs(item.sweep) < 0.002 ? 0 : opacityOf(1);
        } else {
            const r = item.rect;
            Object.assign(attrs, { x: num(r[0]), y: num(r[1]), width: num(Math.max(0, r[2])), height: num(Math.max(0, r[3])), rx: num(Math.max(0, item.radius)) });
            attrs['pointer-events'] = 'none';   // a box catches the pointer only when a host wires it (wireHit sets the style)
            style.fill = item.kind === 'box' && item.fill ? col(item.fill) : 'none';
            style.stroke = col(item.stroke) || 'none';
            style['stroke-width'] = item.strokeWidth || 0;
            style.opacity = opacityOf(item.kind === 'box' ? item.alpha : 1);
        }
        // What a display draws never leaves its rect: the marks and the cells are cut to it (a clip of the element, made with the marks)
        if ((item.kind === 'marks' || item.kind === 'cells') && inner !== undefined && item.rect) {
            // A nested svg with a viewBox in the same coordinates clips to its viewport: no id, so the same state always paints the same way
            const r = item.rect, box = `x="${num(r[0])}" y="${num(r[1])}" width="${num(Math.max(0, r[2]))}" height="${num(Math.max(0, r[3]))}"`;
            inner = `<svg ${box} viewBox="${num(r[0])} ${num(r[1])} ${num(Math.max(0, r[2]))} ${num(Math.max(0, r[3]))}" overflow="hidden" style="overflow:hidden">${inner}</svg>`;
        }
        if (item.clip) { attrs['clip-path'] = 'url(#dsm-frame)'; }
        const moves = [];
        const dx = x.shakeX || 0;
        const mx = dx + (item.dx || 0);
        if (mx || item.dy) { moves.push(`translate(${num(mx)} ${num(item.dy || 0)})`); }
        if (item.kind === 'text' && item.angle) { moves.push(`rotate(${num(item.angle)} ${num(item.rect[0] + item.rect[2] / 2)} ${num(item.rect[1] + item.rect[3] / 2)})`); }
        if (item.kind === 'arc') {
            // The circle starts at 3 o'clock. Turn it to `start` (degrees from the top); a negative sweep starts that far earlier.
            const from = (item.start || 0) + (item.sweep < 0 ? item.sweep * 360 : 0);
            moves.push(`rotate(${num(-90 + from + (x.angle || 0))} ${item.center[0]} ${item.center[1]})`);
        }
        if (item.kind === 'path' && item.pivot && item.rotate) { moves.push(`rotate(${num(item.rotate)} ${item.pivot[0]} ${item.pivot[1]})`); }
        if (moves.length) { attrs.transform = moves.join(' '); }
        // Elevation: a filter of the part (the caller gives its id), and then any filter that the animator adds (the flash of an event).
        let elev = null;
        if (item.elevation && (item.kind === 'box' || item.kind === 'arc') && x.filterId && Number(style.opacity) > 0.01) {
            const hi = item.shadow ? item.shadow.hi : color('shadow.highlight'), dr = item.shadow ? item.shadow.dr : color('shadow.drop');
            const box = item.kind === 'arc'
                ? (() => { const reach = item.r + (item.strokeWidth || 0); return [item.center[0] - reach, item.center[1] - reach, 2 * reach, 2 * reach]; })()
                : item.rect;
            elev = elevationFilter(item.elevation, hi, dr, box, item.kind === 'arc' ? 4 * (item.strokeWidth || 1) : undefined, item.surface);
            style.filter = `url(#${x.filterId})`;
        }
        if (x.filter) { style.filter = style.filter ? `${style.filter} ${x.filter}` : x.filter; }
        // A part that cannot be seen never catches the pointer, also where a stylesheet makes the parts selectable (the canvas)
        if (Number(style.opacity) <= 0.001) { style['pointer-events'] = 'none'; }
        return { tag, attrs, style, text, inner, elev };
    }

    function styleText(o) { return Object.keys(o).map(k => `${k}:${o[k]}`).join(';'); }

    // One fitting policy for live hosts, composed previews and static exports.
    function viewport(scene) { return scene.viewport || {x:0,y:0,w:scene.size.w,h:scene.size.h}; }
    function fit(svg, scene, options) {
        const o=options||{}, v=o.viewport||viewport(scene), w=v.w+2*PAD, h=v.h+2*PAD;
        const scale=o.scale===undefined?Math.max(.01,Math.min(3, (o.width||w)/w, (o.height||h)/h)):o.scale;
        svg.setAttribute('viewBox', `${v.x-PAD} ${v.y-PAD} ${w} ${h}`);
        svg.setAttribute('width', w*scale);svg.setAttribute('height', h*scale);
        const clip=svg.querySelector('#dsm-frame rect');
        if(clip){clip.setAttribute('x',v.x-PAD);clip.setAttribute('y',v.y-PAD);clip.setAttribute('width',w);clip.setAttribute('height',h);}
        return {width:w*scale,height:h*scale};
    }
    function svg(scene, opts) {
        const color = colorOf(opts);
        const v = viewport(scene), w = v.w + 2 * PAD, h = v.h + 2 * PAD;
        const prefix = (opts && opts.idPrefix) || 'e';
        const deep = scene.items.some(i => i.elevation);
        const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${v.x-PAD} ${v.y-PAD} ${w} ${h}" width="${w}" height="${h}" role="img"${deep ? ` data-eid="${esc(prefix)}" style="overflow:visible"` : ''}>`, '<defs><clipPath id="dsm-frame"><rect x="-100000" y="-100000" width="200000" height="200000"/></clipPath></defs>'];
        const filters = [];
        for (const item of scene.items) {
            const extra = { font: opts && opts.font, filterId: filterIdOf(prefix, item.part) };
            const d = describe(item, color, extra);
            if (d.elev) { filters.push(filterMarkup(extra.filterId, d.elev)); }
            const attrs = Object.keys(d.attrs).map(k => ` ${k}="${esc(d.attrs[k])}"`).join('');
            const head = `<${d.tag} data-part="${esc(item.part)}"${attrs} style="${esc(styleText(d.style))}"`;
            out.push(d.tag === 'text' ? `${head}>${d.inner === undefined ? esc(d.text) : d.inner}</text>` : (d.tag === 'g' ? `${head}>${d.inner}</g>` : `${head}/>`));
        }
        if (filters.length) { out[1] = out[1].replace('</defs>', filters.join('') + '</defs>'); }
        out.push('</svg>');
        return out.join('');
    }

    function apply(el, item, color, extra) {
        const root = el.ownerSVGElement;
        let ex = extra;
        if (item.elevation && root) {
            if (!root.__eid) { root.__eid = root.getAttribute('data-eid') || `e${++eidSeq}`; }
            ex = Object.assign({}, extra, { filterId: filterIdOf(root.__eid, item.part) });
        }
        const d = describe(item, color, ex);
        if (d.elev && root) { syncFilter(root, ex.filterId, d.elev); }
        for (const k of Object.keys(d.attrs)) { el.setAttribute(k, d.attrs[k]); }
        if (!('transform' in d.attrs)) { el.removeAttribute('transform'); }
        // An unseen part gives up the pointer, and gets back what a host set (wireHit, the boundary of a host) when it shows again
        if ('pointer-events' in d.style && el.__pe === undefined) { el.__pe = el.style.pointerEvents; }
        for (const k of Object.keys(d.style)) { el.style.setProperty(k, String(d.style[k])); }
        if (!('filter' in d.style)) { el.style.removeProperty('filter'); }
        if (!('pointer-events' in d.style) && el.__pe !== undefined) { el.style.pointerEvents = el.__pe; el.__pe = undefined; }
        if (d.tag === 'text') {
            if (d.inner !== undefined) { if (el.__inner !== d.inner) { el.innerHTML = d.inner; el.__inner = d.inner; } }
            else { if (el.__inner !== undefined || el.textContent !== d.text) el.textContent = d.text; delete el.__inner; }
        }
        if (d.tag === 'g' && el.__inner !== d.inner) { el.innerHTML = d.inner; el.__inner = d.inner; }
        // A part that a host wired to the pointer (data-hit) must not catch the pointer or the Tab key while it cannot be seen.
        if (el.dataset && el.dataset.hit) {
            const seen = Number(d.style.opacity) > 0.05;
            el.style.pointerEvents = seen ? 'all' : 'none';
            el.setAttribute('tabindex', seen ? '0' : '-1');
        }
    }

    function patch(svgEl, scene, opts) {
        const color = colorOf(opts);
        for (const item of scene.items) {
            const el = svgEl.querySelector(`[data-part="${item.part}"]`);
            if (el) { apply(el, item, color, opts && opts.font ? { font: opts.font } : undefined); }
        }
    }

    DSM.web = Object.assign(DSM.web || {}, { svg, viewport, fit, patch, apply, describe, css, rgbaFrom, PAD, tune: TUNE });
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('../../core/machine.js') : {}));

if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
