// design-state-machine: draw lists.
//
// render() turns a shape (core/geometry.js) and a camera into a list of
// screen-space marks that any platform can draw in order:
//
//   { kind: 'line', x1, y1, x2, y2, depth, alpha, width, role }
//   { kind: 'dot',  x, y, r, depth, alpha, role }
//
// Marks come sorted far to near, so a simple painter draws depth correctly.
// Depth is a cue, not a lighting model: far marks are thinner and fainter
// (fog), near ones stronger. Roles are design roles (tokens/roles.json).
var DSM = (function (DSM) {
    'use strict';

    const G = DSM.geo;

    const DEFAULTS = {
        rect: [0, 0, 100, 100],        // where the unit ball goes: x, y, w, h
        role: 'signal.primary',
        width: 1.2,                    // line width at mid depth
        alpha: 0.9,
        fog: 0.75,                     // 0: no depth cue; 1: far marks almost vanish
        dots: 1.6,                     // radius for points (0: none)
        reveal: 1,                     // fraction of each curve drawn, from its start
        pulses: null,                  // { count, phase, length, role, width }: bright runs along curves
        maxMarks: 4000,                // a budget: marks past it are dropped, farthest first
        bands: 12                      // depth bands: marks in one band share a fog step and keep curve order
    };

    function screen(o, p) {
        const [x, y, w, h] = o.rect, s = Math.min(w, h) / 2;
        return [x + w / 2 + p[0] * s, y + h / 2 - p[1] * s, p[2]];
    }

    // Depth is cued in bands: every mark in one band gets the same fog, so a
    // drawer can join a band's lines into one path, and a curve stays in
    // order inside its band (the sort below is stable).
    function band(o, depth) { return Math.min(o.bands - 1, Math.floor(depth * o.bands)); }

    function cue(o, depth) {
        depth = o.bands ? (band(o, depth) + 0.5) / o.bands : depth;
        const near = 1 - depth;
        const k = 1 - o.fog + o.fog * near;
        return { alpha: o.alpha * k, width: o.width * (0.55 + 0.9 * near) };
    }

    function render(shape, cam, opts) {
        const o = Object.assign({}, DEFAULTS, opts || {});
        const c = cam || G.camera();
        const flat = shape.dim === 2;
        const P = p => screen(o, flat ? [p[0] * 0.95, p[1] * 0.95, 0.5] : G.project(c, p));
        const marks = [];
        const seg = (a, b, role, alpha, width) => {
            const d = (a[2] + b[2]) / 2, q = cue(o, d);
            marks.push({ kind: 'line', x1: a[0], y1: a[1], x2: b[0], y2: b[1], depth: d,
                alpha: q.alpha * (alpha === undefined ? 1 : alpha), width: q.width * (width || 1), role: role || o.role });
        };

        const pts = shape.points.map(P);
        for (const [i, j] of shape.edges) { seg(pts[i], pts[j]); }
        if (o.dots > 0) {
            for (const p of pts) { const q = cue(o, p[2]); marks.push({ kind: 'dot', x: p[0], y: p[1], r: o.dots * (0.6 + 0.8 * (1 - p[2])), depth: p[2], alpha: q.alpha, role: o.role }); }
        }

        shape.curves.forEach((curve, ci) => {
            if (curve.length < 2) { return; }
            const sp = curve.map(P);
            const closed = !!shape.closed[ci];
            const n = closed ? sp.length : sp.length - 1;
            const upto = Math.max(0, Math.min(n, o.reveal * n));
            for (let k = 0; k < Math.floor(upto); k++) { seg(sp[k], sp[(k + 1) % sp.length]); }
            const rest = upto - Math.floor(upto);
            if (rest > 0 && Math.floor(upto) < n) {
                const a = sp[Math.floor(upto)], b = sp[(Math.floor(upto) + 1) % sp.length];
                seg(a, [a[0] + (b[0] - a[0]) * rest, a[1] + (b[1] - a[1]) * rest, a[2] + (b[2] - a[2]) * rest]);
            }
            // Pulses: short bright runs that travel along the curve. The head
            // moves continuously (it is interpolated inside a segment), so a
            // pulse glides at the frame rate instead of stepping from point
            // to point. It is the curve's own colour, brighter and wider,
            // fading from the head back to the tail.
            if (o.pulses) {
                const pu = Object.assign({ count: 1, phase: 0, length: 0.06, role: o.role, width: 1.8, alpha: 1.6 }, o.pulses);
                const at = u => {
                    const i = Math.floor(u), f = u - i;
                    const a = sp[((i % sp.length) + sp.length) % sp.length], b = sp[(((i + 1) % sp.length) + sp.length) % sp.length];
                    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
                };
                const len = Math.max(0.5, pu.length * n);
                for (let m = 0; m < pu.count; m++) {
                    const head = (((pu.phase + m / pu.count + ci * 0.137) % 1) + 1) % 1 * n, tail = head - len;
                    // Pieces: every segment boundary between tail and head.
                    let u = tail;
                    while (u < head) {
                        const next = Math.min(head, Math.floor(u) + 1);
                        if (closed || (u >= 0 && next <= n)) {
                            const k = (next - tail) / len;               // 0 at the tail, 1 at the head
                            seg(at(u), at(next), pu.role, pu.alpha * k, pu.width * (0.5 + 0.5 * k));
                        }
                        u = next;
                    }
                }
            }
        });

        if (o.bands) {
            for (const m of marks) { m.band = band(o, m.depth); }
            marks.sort((a, b) => b.band - a.band);
        } else {
            marks.sort((a, b) => b.depth - a.depth);
        }
        if (marks.length > o.maxMarks) { marks.splice(0, marks.length - o.maxMarks); }
        return marks;
    }

    // Marks for a 2D vector field as short strokes on a grid, each pointing
    // along the field and as strong as its magnitude (normalised to max).
    function fieldMarks(field, opts) {
        const o = Object.assign({ rect: [0, 0, 100, 100], grid: 14, length: 0.6, role: 'signal.secondary', alpha: 0.85, width: 1 }, opts || {});
        const [x, y, w, h] = o.rect, n = o.grid, out = [];
        const vals = [];
        let max = 1e-9;
        for (let j = 0; j < n; j++) {
            for (let i = 0; i < n; i++) {
                const u = -1 + 2 * (i + 0.5) / n, v = -1 + 2 * (j + 0.5) / n, f = field(u, v);
                const m = Math.hypot(f[0], f[1]);
                max = Math.max(max, m);
                vals.push([u, v, f, m]);
            }
        }
        const cell = Math.min(w, h) / n;
        for (const [u, v, f, m] of vals) {
            const cx = x + w / 2 + u * w / 2, cy = y + h / 2 - v * h / 2, k = m / max;
            const dx = f[0] / (m || 1) * cell * o.length * (0.3 + 0.7 * k), dy = -f[1] / (m || 1) * cell * o.length * (0.3 + 0.7 * k);
            out.push({ kind: 'line', x1: cx - dx / 2, y1: cy - dy / 2, x2: cx + dx / 2, y2: cy + dy / 2, depth: 0.5, alpha: o.alpha * (0.25 + 0.75 * k), width: o.width, role: o.role });
        }
        return out;
    }

    // Particles advected through a 2D field: call step() once per frame with
    // the elapsed ms; marks() returns each particle's short trail.
    class Flow {
        constructor(field, opts) {
            this.field = field;
            this.o = Object.assign({ count: 180, trail: 8, speed: 0.35, seed: 3, life: 3000 }, opts || {});
            const noise = G.makeNoise(this.o.seed);
            this.rnd = noise.rnd;
            this.parts = [];
            for (let i = 0; i < this.o.count; i++) { this.parts.push(this.spawn(true)); }
        }
        spawn(anyAge) {
            const p = [this.rnd() * 2 - 1, this.rnd() * 2 - 1];
            return { p: p, trail: [p.slice()], age: anyAge ? this.rnd() * this.o.life : 0 };
        }
        step(dt) {
            const s = this.o.speed * (dt / 1000);
            for (let i = 0; i < this.parts.length; i++) {
                const q = this.parts[i];
                const v = this.field(q.p[0], q.p[1]);
                const l = Math.hypot(v[0], v[1]) || 1;
                q.p = [q.p[0] + v[0] / l * s, q.p[1] + v[1] / l * s];
                q.trail.push(q.p.slice());
                if (q.trail.length > this.o.trail) { q.trail.shift(); }
                q.age += dt;
                if (q.age > this.o.life || Math.abs(q.p[0]) > 1 || Math.abs(q.p[1]) > 1) { this.parts[i] = this.spawn(false); }
            }
        }
        marks(opts) {
            const o = Object.assign({ rect: [0, 0, 100, 100], role: 'signal.secondary', alpha: 0.9, width: 1 }, opts || {});
            const [x, y, w, h] = o.rect, out = [];
            const S = p => [x + w / 2 + p[0] * w / 2, y + h / 2 - p[1] * h / 2];
            for (const q of this.parts) {
                const fade = Math.min(1, q.age / 300) * Math.min(1, (this.o.life - q.age) / 300);
                for (let k = 1; k < q.trail.length; k++) {
                    const a = S(q.trail[k - 1]), b = S(q.trail[k]);
                    out.push({ kind: 'line', x1: a[0], y1: a[1], x2: b[0], y2: b[1], depth: 0.5, alpha: o.alpha * fade * k / q.trail.length, width: o.width, role: o.role });
                }
            }
            return out;
        }
    }

    DSM.draw = { render, fieldMarks, Flow, DEFAULTS };
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('./geometry.js') : {}));

if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
