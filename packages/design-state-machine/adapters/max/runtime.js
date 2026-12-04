// design-state-machine / Max adapter: runtime helpers for v8 and v8ui.
//
// Appended to the Max bundle after the core. It reads colours from the Live
// theme through max.getcolor(), and falls back to the role's fallback colour
// when Max has no value (outside Live, or an unknown role).
var DSM = (function (DSM) {
    'use strict';

    const maxa = DSM.max = DSM.max || {};

    function fallback(role) {
        const r = DSM.tokens.roles.roles[role];
        if (!r) { throw new Error(`dsm max: unknown role ${role}`); }
        return DSM.contrast.parse(r.fallback);
    }

    // The binding of a role: a Live role, or { live, lighten } for a colour that Max has no role for (lighten: 0..255, added to
    // each channel of the Live role), or { fixed: true } for a colour that does not follow the theme (its fallback).
    function binding(role) {
        const b = DSM.max.roles.roles[role];
        return typeof b === 'string' ? { live: b, lighten: 0 } : (b || null);
    }
    // [r, g, b, a], 0..1, for a design role in the current Live theme.
    function color(role) {
        const b = binding(role);
        // A fixed role has no Live role on purpose: it keeps its own colour in every theme.
        if (!b || b.fixed) { return fallback(role); }
        let c = null;
        try {
            c = (typeof max === 'object' && max && typeof max.getcolor === 'function') ? max.getcolor(b.live) : null;
        } catch (e) {
            c = null;
        }
        if (!(Array.isArray(c) && c.length >= 3)) { return fallback(role); }
        c = c.length === 3 ? c.concat(1) : c.slice(0, 4);
        return b.lighten ? c.map((v, i) => (i < 3 ? Math.min(1, v + b.lighten / 255) : v)) : c;
    }

    // Every role at once, for a display that reads the theme once per frame.
    function palette() {
        const out = {};
        for (const role of Object.keys(DSM.tokens.roles.roles)) { out[role] = color(role); }
        return out;
    }

    // The attribute expression that binds a native live.* colour to a role,
    // as Ableton's own patchers write it.
    // A computed role has no expression of its own: a native object takes the nearest Live role.
    function expression(role) {
        const b = binding(role);
        if (!b || b.fixed) { throw new Error(`dsm max: role ${role} has no Live binding`); }
        return `themecolor.${b.live}`;
    }

    maxa.color = color;
    maxa.binding = binding;
    maxa.palette = palette;
    maxa.expression = expression;
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : {});

// Draw a list of marks (core/draw.js) with mgraphics. Colours come from the
// theme through the design roles; `inactive` draws every mark in the inactive
// role (bypass). `glow` adds a soft, wider pass under the nearest marks.
var DSM = (function (DSM) {
    'use strict';
    function drawMarks(g, marks, opts) {
        const o = Object.assign({ inactive: false, glow: 0, palette: null }, opts || {});
        const pal = o.palette || DSM.max.palette();
        const col = (role, a) => {
            const c = pal[o.inactive ? 'state.inactive' : role] || pal['signal.primary'];
            g.set_source_rgba(c[0], c[1], c[2], Math.max(0, Math.min(1, a)));
        };
        if (o.glow > 0) {
            for (const m of marks) {
                if (m.kind !== 'line' || m.depth > 0.45) { continue; }
                col(m.role, m.alpha * o.glow * 0.18);
                g.set_line_width(m.width * 4);
                g.move_to(m.x1, m.y1); g.line_to(m.x2, m.y2); g.stroke();
            }
        }
        // Lines with the same role, alpha and width (to 1/20 and 1/10) share
        // one path, so thousands of marks cost tens of strokes. Marks stay in
        // far-to-near order between batches.
        // A line that starts where the last one ended continues the path with
        // no move_to: a curve inside one depth band is one polyline.
        let key = null, open = false, ex = NaN, ey = NaN;
        const flush = () => { if (open) { g.stroke(); open = false; } ex = NaN; };
        for (const m of marks) {
            if (m.kind === 'line') {
                const a = Math.round(m.alpha * 20) / 20, w = Math.round(m.width * 10) / 10;
                const k = m.role + '|' + a + '|' + w;
                if (k !== key) { flush(); key = k; col(m.role, a); g.set_line_width(w); }
                if (m.x1 !== ex || m.y1 !== ey) { g.move_to(m.x1, m.y1); }
                g.line_to(m.x2, m.y2); ex = m.x2; ey = m.y2; open = true;
            } else if (m.kind === 'dot') {
                flush(); key = null;
                col(m.role, m.alpha);
                g.ellipse(m.x - m.r, m.y - m.r, m.r * 2, m.r * 2); g.fill();
            }
        }
        flush();
    }
    DSM.max.drawMarks = drawMarks;
    return DSM;
})(DSM);

// Draw a scene (DSM.component.scene) with mgraphics: the same display list that
// the web adapter paints as SVG. Colours come from the theme through the design
// roles. opts: { x, y } moves the origin; { palette } replaces the theme.
var DSM = (function (DSM) {
    'use strict';
    // Max's MGraphics has no clip() method. Clip polylines before drawing them.
    function clipLine(a, b, r) {
        const dx=b[0]-a[0],dy=b[1]-a[1],p=[-dx,dx,-dy,dy],q=[a[0]-r[0],r[0]+r[2]-a[0],a[1]-r[1],r[1]+r[3]-a[1]];
        let lo=0,hi=1;
        for(let k=0;k<4;k++){if(p[k]===0){if(q[k]<0)return null;}else{const t=q[k]/p[k];if(p[k]<0)lo=Math.max(lo,t);else hi=Math.min(hi,t);if(lo>hi)return null;}}
        return [[a[0]+lo*dx,a[1]+lo*dy],[a[0]+hi*dx,a[1]+hi*dy]];
    }
    function intersect(a,b){const x=Math.max(a[0],b[0]),y=Math.max(a[1],b[1]);return [x,y,Math.max(0,Math.min(a[0]+a[2],b[0]+b[2])-x),Math.max(0,Math.min(a[1]+a[3],b[1]+b[3])-y)];}
    function fitText(g,text,width,size) {
        text=String(text);const measure=t=>typeof g.text_measure==='function'?g.text_measure(t)[0]:t.length*size*.55;
        if(measure(text)<=width)return text;
        if(measure('…')>width)return '';
        let lo=0,hi=text.length;
        while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(measure(text.slice(0,mid)+'…')<=width)lo=mid;else hi=mid-1;}
        return text.slice(0,lo)+'…';
    }
    function drawScene(g, scene, opts) {
        const o = Object.assign({ x: 0, y: 0, palette: null }, opts || {});
        const pal = o.palette || DSM.max.palette();
        let opacity = 1;
        const rgba = (role, a) => { const c = Array.isArray(role) ? role : pal[role] || pal['signal.primary']; g.set_source_rgba(c[0], c[1], c[2], Math.max(0, Math.min(1, a * c[3] * opacity))); };
        for (const item of scene.items) {
            if (item.hidden) { continue; }
            opacity = item.opacity === undefined ? 1 : item.opacity;
            const ox = o.x + (item.dx || 0), oy = o.y + (item.dy || 0);
            if (item.kind === 'text') {
                if (!item.text || !item.color) { continue; }
                rgba(item.color, 1);
                g.set_font_size(item.size);
                const text=fitText(g,item.text,item.rect[2],item.size);
                const w = typeof g.text_measure === 'function' ? g.text_measure(text)[0] : text.length * item.size * 0.55;
                const r = item.rect;
                const x = item.align === 'center' ? r[0] + (r[2] - w) / 2 : (item.align === 'right' ? r[0] + r[2] - w : r[0]);
                if (item.angle) { g.save(); g.translate(ox + r[0] + r[2] / 2, oy + r[1] + r[3] / 2); g.rotate(item.angle * Math.PI / 180); g.translate(-(r[0] + r[2] / 2), -(r[1] + r[3] / 2)); g.move_to(x, r[1] + r[3] / 2 + item.size * 0.35); g.show_text(text); g.restore(); }
                else { g.move_to(ox + x, oy + r[1] + r[3] / 2 + item.size * 0.35); g.show_text(text); }
            } else if (item.kind === 'path') {
                // Draw the first `reveal` of the line, by length.
                // Rotate about the scene pivot before the device translation.
                // Knob needles and their value arcs share this angle convention.
                const angle = (item.rotate || 0) * Math.PI / 180;
                const pts = item.pivot && angle ? item.points.map(p => {
                    const x = p[0] - item.pivot[0], y = p[1] - item.pivot[1];
                    return [item.pivot[0] + x * Math.cos(angle) - y * Math.sin(angle),
                            item.pivot[1] + x * Math.sin(angle) + y * Math.cos(angle)];
                }) : item.points;
                const len = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
                let left = Math.max(0, Math.min(1, item.reveal)) * len.reduce((a, b) => a + b, 0);
                if (left <= 0) { continue; }
                rgba(item.stroke, 1);
                g.set_line_width(item.strokeWidth);
                g.move_to(ox + pts[0][0], oy + pts[0][1]);
                for (let i = 1; i < pts.length && left > 0; i++) {
                    const t = Math.min(1, left / len[i - 1]);
                    g.line_to(ox + pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, oy + pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t);
                    left -= len[i - 1];
                }
                g.stroke();
            } else if (item.kind === 'marks') {
                // what a display draws never leaves its rect
                g.save();
                if (typeof g.clip === 'function') { g.rectangle(ox + item.rect[0], oy + item.rect[1], item.rect[2], item.rect[3]); g.clip(); }
                for (const m of item.marks) {
                    const a = m.alpha === undefined ? 1 : m.alpha;
                    // a mark may have its own clip rect, in the coordinates of the part
                    const cut = Array.isArray(m.clip) && m.clip.length === 4;
                    if (cut) { g.save(); if (typeof g.clip === 'function') { g.rectangle(ox + item.rect[0] + m.clip[0], oy + item.rect[1] + m.clip[1], m.clip[2], m.clip[3]); g.clip(); } }
                    if (m.t === 'line') {
                        rgba(m.role, a); g.set_line_width(m.width || 1);
                        const bounds=cut?intersect([0,0,item.rect[2],item.rect[3]],m.clip):[0,0,item.rect[2],item.rect[3]];
                        // one path for each run of the line inside the bounds, with round joins, so a curve of many points is smooth
                        if (typeof g.set_line_join === 'function') { g.set_line_join('round'); }
                        let joined=false;
                        for(let k=1;k<m.points.length;k++){
                            const edge=clipLine(m.points[k-1],m.points[k],bounds);if(!edge){joined=false;continue;}
                            const from=edge[0][0]===m.points[k-1][0]&&edge[0][1]===m.points[k-1][1];
                            if(!joined||!from)g.move_to(ox+item.rect[0]+edge[0][0],oy+item.rect[1]+edge[0][1]);
                            g.line_to(ox+item.rect[0]+edge[1][0],oy+item.rect[1]+edge[1][1]);
                            joined=edge[1][0]===m.points[k][0]&&edge[1][1]===m.points[k][1];
                        }
                        g.stroke();
                    } else if (m.t === 'path') {
                        const trace = () => {
                            for (const points of m.paths || []) {
                                points.forEach((p, i) => { if (i === 0) { g.move_to(ox + item.rect[0] + p[0], oy + item.rect[1] + p[1]); } else { g.line_to(ox + item.rect[0] + p[0], oy + item.rect[1] + p[1]); } });
                                if (m.closed && points.length) { g.close_path(); }
                            }
                        };
                        if (m.fill) { rgba(m.fill, a); trace(); g.fill(); }
                        if (m.stroke) { rgba(m.stroke, a); g.set_line_width(m.width || 1); trace(); g.stroke(); }
                    } else if (m.t === 'dot') {
                        const x = ox + item.rect[0] + m.x - m.r, y = oy + item.rect[1] + m.y - m.r;
                        if (m.fill) { rgba(m.fill, a); g.ellipse(x, y, m.r * 2, m.r * 2); g.fill(); }
                        if (m.stroke) { rgba(m.stroke, a); g.set_line_width(m.width || 1); g.ellipse(x, y, m.r * 2, m.r * 2); g.stroke(); }
                    } else if (m.text) {
                        rgba(m.role, a); g.set_font_size(m.size || 8);
                        const room=m.align==='center'?2*Math.min(m.x,item.rect[2]-m.x):m.align==='right'?m.x:item.rect[2]-m.x;
                        const text=fitText(g,m.text,Math.max(0,room),m.size||8);
                        const w = typeof g.text_measure === 'function' ? g.text_measure(text)[0] : text.length * (m.size || 8) * 0.55;
                        g.move_to(ox + item.rect[0] + m.x - (m.align === 'center' ? w / 2 : (m.align === 'right' ? w : 0)), oy + item.rect[1] + m.y);
                        g.show_text(text);
                    }
                    if (cut) { g.restore(); }
                }
                g.restore();
            } else if (item.kind === 'cells') {
                // The cell marks come from the shared geometry (DSM.component.cellMarks). They never leave the rect of the part.
                g.save();
                if (typeof g.clip === 'function') { g.rectangle(ox + item.rect[0], oy + item.rect[1], item.rect[2], item.rect[3]); g.clip(); }
                for (const m of DSM.component.cellMarks(item)) {
                    const role = item.roles[m.role];
                    if (m.t === 'dot') { rgba(role, m.alpha); g.ellipse(ox + m.cx - m.r, oy + m.cy - m.r, m.r * 2, m.r * 2); g.fill(); continue; }
                    const r = m.rect;
                    g.rectangle_rounded(ox + r[0], oy + r[1], r[2], r[3], m.radius * 2, m.radius * 2);
                    rgba(role, m.alpha);
                    if (m.t === 'outline') { g.set_line_width(m.width); g.stroke(); } else { g.fill(); }
                }
                g.restore();
            } else if (item.kind === 'arc') {
                // An arc from the top, clockwise. The lab and Live turn it with the clock; here it shows still.
                rgba(item.stroke, 1);
                g.set_line_width(item.strokeWidth);
                const start = ((item.start || 0) - 90 + Math.min(0, item.sweep) * 360) * Math.PI / 180;
                g.arc(ox + item.center[0], oy + item.center[1], item.r, start, start + Math.abs(item.sweep) * 2 * Math.PI);
                g.stroke();
            } else {
                const r = item.rect;
                const path = () => { if (item.radius > 0) { g.rectangle_rounded(ox + r[0], oy + r[1], r[2], r[3], item.radius * 2, item.radius * 2); } else { g.rectangle(ox + r[0], oy + r[1], r[2], r[3]); } };
                if (item.kind === 'box' && item.fill) { path(); rgba(item.fill, item.alpha); g.fill(); }
                if (item.stroke) { path(); rgba(item.stroke, item.kind === 'box' ? item.alpha : 1); g.set_line_width(item.strokeWidth); g.stroke(); }
            }
        }
    }
    DSM.max.drawScene = drawScene;
    DSM.max.clipLine = clipLine;
    return DSM;
})(DSM);
