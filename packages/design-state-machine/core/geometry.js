// design-state-machine: geometry. Shapes, fields, rotation and projection.
//
// Everything here is plain math. A shape is data:
//
//   { dim: 3 | 4 | 2,
//     points: [[x, y, z(, w)], ...],          vertices or particles
//     edges:  [[i, j], ...],                  lines between points
//     curves: [[[x, y, z], ...], ...],        polylines (open unless closed: true)
//     closed: [bool per curve] }
//
// Shapes are centred on the origin and fit in the unit ball, so one camera
// frames any of them. Anything that moves takes a time or a phase argument:
// the host passes it, nothing here reads a clock. Anything random takes a
// seed, so the same call always draws the same shape.
var DSM = (function (DSM) {
    'use strict';

    const TAU = Math.PI * 2;
    const PHI = (1 + Math.sqrt(5)) / 2;

    // ------------------------------------------------------------ vectors

    const v3 = {
        add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
        sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
        scale: (a, k) => [a[0] * k, a[1] * k, a[2] * k],
        dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
        cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
        len: a => Math.hypot(a[0], a[1], a[2]),
        norm: a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
        lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
    };

    // ------------------------------------------------------------ rotation

    // A 3x3 rotation from Euler angles (radians), applied x, then y, then z.
    function rot3(ax, ay, az) {
        const cx = Math.cos(ax), sx = Math.sin(ax), cy = Math.cos(ay), sy = Math.sin(ay), cz = Math.cos(az), sz = Math.sin(az);
        return [
            [cy * cz, sx * sy * cz - cx * sz, cx * sy * cz + sx * sz],
            [cy * sz, sx * sy * sz + cx * cz, cx * sy * sz - sx * cz],
            [-sy, sx * cy, cx * cy]
        ];
    }

    function apply3(m, p) {
        return [
            m[0][0] * p[0] + m[0][1] * p[1] + m[0][2] * p[2],
            m[1][0] * p[0] + m[1][1] * p[1] + m[1][2] * p[2],
            m[2][0] * p[0] + m[2][1] * p[1] + m[2][2] * p[2]
        ];
    }

    // A rotation in one of the six planes of 4D space (xy, xz, xw, yz, yw, zw).
    // Rotations in xw, yw and zw turn the shape "through" the fourth
    // dimension: that is what makes a tesseract fold into itself.
    const PLANES = { xy: [0, 1], xz: [0, 2], xw: [0, 3], yz: [1, 2], yw: [1, 3], zw: [2, 3] };
    function rot4(p, angles) {
        let q = p.slice(0, 4);
        while (q.length < 4) { q.push(0); }
        for (const name of Object.keys(angles)) {
            const pl = PLANES[name];
            if (!pl) { throw new Error(`geometry: no 4D plane ${name}`); }
            const [i, j] = pl, a = angles[name], c = Math.cos(a), s = Math.sin(a);
            const qi = q[i], qj = q[j];
            q[i] = qi * c - qj * s;
            q[j] = qi * s + qj * c;
        }
        return q;
    }

    // 4D -> 3D by perspective from a point on the w axis. `d` is the viewer's
    // distance; a larger d flattens the inner cube of a tesseract.
    function from4(p, d) {
        const k = 1 / (d - p[3]);
        return [p[0] * k, p[1] * k, p[2] * k];
    }

    // ------------------------------------------------------------ camera

    // A camera looks down -z at the origin from `distance`. `fov` is the
    // vertical field in radians; 0 is orthographic. project() returns screen
    // points in [-1, 1] (y up) with a depth: 0 nearest, 1 farthest, across
    // the unit ball.
    function camera(opts) {
        const o = Object.assign({ distance: 3.2, fov: 0.7, rotation: null, orientation: null }, opts || {});
        return o;
    }

    // A camera orientation as a quaternion (pmndrs/math): turn by `yaw`
    // around the vertical axis, then tilt by `pitch`. Unlike Euler angles it
    // never flips, and two orientations blend with slerp.
    function orbit(yaw, pitch, roll) {
        const Q = DSM.pm.quat, qy = Q.create(), qx = Q.create(), qz = Q.create(), out = Q.create();
        Q.setAxisAngle(qy, [0, 1, 0], yaw || 0);
        Q.setAxisAngle(qx, [1, 0, 0], pitch || 0);
        Q.setAxisAngle(qz, [0, 0, 1], roll || 0);
        Q.multiply(out, qx, qy);
        Q.multiply(out, qz, out);
        return out;
    }

    function slerp(a, b, t) { const out = DSM.pm.quat.create(); return DSM.pm.quat.slerp(out, a, b, t); }

    const _pq = [0, 0, 0];
    function project(cam, p) {
        const q = cam.orientation ? DSM.pm.vec3.transformQuat(_pq, p, cam.orientation)
            : cam.rotation ? apply3(cam.rotation, p) : p;
        const z = cam.distance - q[2];
        let x, y;
        if (cam.fov > 0) {
            const f = 1 / Math.tan(cam.fov / 2);
            x = q[0] * f / z;
            y = q[1] * f / z;
        } else {
            x = q[0] / 1.15;
            y = q[1] / 1.15;
        }
        const depth = Math.max(0, Math.min(1, (z - (cam.distance - 1)) / 2));
        return [x, y, depth];
    }

    // ------------------------------------------------------------ helpers

    function fit(shape, radius) {
        const r = radius || 1;
        let m = 0;
        const all = shape.points.concat(...(shape.curves || []));
        for (const p of all) { m = Math.max(m, Math.hypot(...p)); }
        if (!m) { return shape; }
        const k = r / m;
        const sc = p => p.map(v => v * k);
        return Object.assign({}, shape, {
            points: shape.points.map(sc),
            curves: (shape.curves || []).map(c => c.map(sc))
        });
    }

    function shape(dim, points, edges, curves, closed) {
        return { dim: dim, points: points || [], edges: edges || [], curves: curves || [], closed: closed || [] };
    }

    // ------------------------------------------------------------ 3D solids

    // A cube as 8 corners and 12 edges; `subdivide` adds points along edges
    // (for dots that travel).
    function cube() {
        const pts = [];
        for (let i = 0; i < 8; i++) { pts.push([(i & 1) ? 1 : -1, (i & 2) ? 1 : -1, (i & 4) ? 1 : -1].map(v => v / Math.sqrt(3))); }
        const edges = [];
        for (let i = 0; i < 8; i++) { for (let b = 0; b < 3; b++) { const j = i ^ (1 << b); if (j > i) { edges.push([i, j]); } } }
        return shape(3, pts, edges);
    }

    // A sphere as latitude and longitude rings.
    function sphere(opts) {
        const o = Object.assign({ lat: 9, lon: 12, steps: 48 }, opts || {});
        const curves = [], closed = [];
        for (let i = 1; i < o.lat; i++) {
            const th = Math.PI * i / o.lat, r = Math.sin(th), y = Math.cos(th), c = [];
            for (let k = 0; k < o.steps; k++) { const a = TAU * k / o.steps; c.push([r * Math.cos(a), y, r * Math.sin(a)]); }
            curves.push(c); closed.push(true);
        }
        for (let j = 0; j < o.lon; j++) {
            const a = Math.PI * j / o.lon, c = [];
            for (let k = 0; k < o.steps; k++) { const th = TAU * k / o.steps; c.push([Math.sin(th) * Math.cos(a), Math.cos(th), Math.sin(th) * Math.sin(a)]); }
            curves.push(c); closed.push(true);
        }
        return shape(3, [], [], curves, closed);
    }

    // Points spread evenly over a sphere (the Fibonacci lattice): a point
    // cloud with no poles and no seams.
    function fibonacciSphere(n) {
        const pts = [];
        for (let i = 0; i < n; i++) {
            const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), a = TAU * i / PHI;
            pts.push([r * Math.cos(a), y, r * Math.sin(a)]);
        }
        return shape(3, pts);
    }

    // The icosahedron, and a geodesic sphere made by splitting its faces.
    function icosahedron(frequency) {
        const t = PHI;
        let pts = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(v3.norm);
        let faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
            [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
        const f = Math.max(1, Math.round(frequency || 1));
        for (let level = 1; level < f; level++) {
            const cache = {}, next = [];
            const mid = (a, b) => {
                const key = a < b ? `${a}_${b}` : `${b}_${a}`;
                if (cache[key] === undefined) { pts.push(v3.norm(v3.lerp(pts[a], pts[b], 0.5))); cache[key] = pts.length - 1; }
                return cache[key];
            };
            for (const [a, b, c] of faces) {
                const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
                next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
            }
            faces = next;
        }
        const seen = {}, edges = [];
        for (const [a, b, c] of faces) {
            for (const [i, j] of [[a, b], [b, c], [c, a]]) {
                const key = i < j ? `${i}_${j}` : `${j}_${i}`;
                if (!seen[key]) { seen[key] = 1; edges.push([Math.min(i, j), Math.max(i, j)]); }
            }
        }
        return shape(3, pts, edges);
    }

    // A torus: R is the ring radius, r the tube radius (both before fitting).
    function torus(opts) {
        const o = Object.assign({ R: 1, r: 0.38, rings: 18, sides: 10, steps: 40 }, opts || {});
        const curves = [], closed = [];
        for (let i = 0; i < o.rings; i++) {
            const u = TAU * i / o.rings, c = [];
            for (let k = 0; k < o.steps; k++) {
                const v = TAU * k / o.steps;
                c.push([(o.R + o.r * Math.cos(v)) * Math.cos(u), o.r * Math.sin(v), (o.R + o.r * Math.cos(v)) * Math.sin(u)]);
            }
            curves.push(c); closed.push(true);
        }
        for (let j = 0; j < o.sides; j++) {
            const v = TAU * j / o.sides, c = [];
            for (let k = 0; k < o.steps * 2; k++) {
                const u = TAU * k / (o.steps * 2);
                c.push([(o.R + o.r * Math.cos(v)) * Math.cos(u), o.r * Math.sin(v), (o.R + o.r * Math.cos(v)) * Math.sin(u)]);
            }
            curves.push(c); closed.push(true);
        }
        return fit(shape(3, [], [], curves, closed));
    }

    // A (p, q) torus knot: winds p times around the axis and q times through
    // the hole. (2, 3) is the trefoil.
    function torusKnot(p, q, steps, tube) {
        const n = steps || 360, c = [];
        const R = 1, r = tube === undefined ? 0.42 : tube;
        for (let k = 0; k < n; k++) {
            const t = TAU * k / n, rr = R + r * Math.cos(q * t);
            c.push([rr * Math.cos(p * t), r * Math.sin(q * t), rr * Math.sin(p * t)]);
        }
        return fit(shape(3, [], [], [c], [true]));
    }

    // A Möbius strip: one side and one edge.
    function mobius(opts) {
        const o = Object.assign({ width: 0.45, rungs: 36, steps: 120 }, opts || {});
        const at = (u, v) => [(1 + v * Math.cos(u / 2)) * Math.cos(u), v * Math.sin(u / 2), (1 + v * Math.cos(u / 2)) * Math.sin(u)];
        const edge = [];
        for (let k = 0; k < o.steps * 2; k++) { const u = TAU * 2 * k / (o.steps * 2); edge.push(at(u, o.width)); }
        const curves = [edge], closed = [true];
        for (let i = 0; i < o.rungs; i++) {
            const u = TAU * i / o.rungs;
            curves.push([at(u, -o.width), at(u, 0), at(u, o.width)]); closed.push(false);
        }
        return fit(shape(3, [], [], curves, closed));
    }

    // A helix: `turns` around the y axis over its height.
    function helix(turns, steps, radius) {
        const n = steps || 240, t = turns || 4, r = radius || 0.6, c = [];
        for (let k = 0; k <= n; k++) { const u = k / n; c.push([r * Math.cos(TAU * t * u), 2 * u - 1, r * Math.sin(TAU * t * u)]); }
        return fit(shape(3, [], [], [c], [false]));
    }

    // A 3D Lissajous curve: three sines at frequency ratios a:b:c.
    function lissajous3(a, b, c, phase, steps) {
        const n = steps || 480, ph = phase || 0, out = [];
        for (let k = 0; k < n; k++) { const t = TAU * k / n; out.push([Math.sin(a * t + ph), Math.sin(b * t), Math.sin(c * t + ph / 2)]); }
        return fit(shape(3, [], [], [out], [true]));
    }

    // The Lorenz attractor, integrated with RK4 from a fixed start. The
    // trajectory never repeats and never leaves its two lobes.
    function lorenz(opts) {
        const o = Object.assign({ sigma: 10, rho: 28, beta: 8 / 3, dt: 0.01, steps: 1600, skip: 100 }, opts || {});
        const f = p => [o.sigma * (p[1] - p[0]), p[0] * (o.rho - p[2]) - p[1], p[0] * p[1] - o.beta * p[2]];
        // From (0.1, 0, 0) the trajectory circles one wing for over 14 time
        // units; this start crosses between the wings within the first few.
        let p = [-8, 8, 27];
        const c = [];
        for (let k = 0; k < o.steps + o.skip; k++) {
            const k1 = f(p), k2 = f(v3.add(p, v3.scale(k1, o.dt / 2))), k3 = f(v3.add(p, v3.scale(k2, o.dt / 2))), k4 = f(v3.add(p, v3.scale(k3, o.dt)));
            p = v3.add(p, v3.scale(v3.add(v3.add(k1, v3.scale(k2, 2)), v3.add(v3.scale(k3, 2), k4)), o.dt / 6));
            if (k >= o.skip) { c.push([p[0], p[2] - o.rho + 1, p[1]]); }
        }
        return fit(shape(3, [], [], [c], [false]));
    }

    // ------------------------------------------------------------ 4D

    // The tesseract: 16 corners, 32 edges. Rotate it with rot4, then take
    // it to 3D with from4.
    function tesseract() {
        const pts = [];
        for (let i = 0; i < 16; i++) { pts.push([(i & 1) ? 1 : -1, (i & 2) ? 1 : -1, (i & 4) ? 1 : -1, (i & 8) ? 1 : -1].map(v => v * 0.5)); }
        const edges = [];
        for (let i = 0; i < 16; i++) { for (let b = 0; b < 4; b++) { const j = i ^ (1 << b); if (j > i) { edges.push([i, j]); } } }
        return shape(4, pts, edges);
    }

    // The 16-cell (4D cross-polytope): 8 vertices, every pair joined except
    // opposites. The tesseract's dual.
    function cell16() {
        const pts = [];
        for (let a = 0; a < 4; a++) { for (const s of [1, -1]) { const p = [0, 0, 0, 0]; p[a] = s * 0.9; pts.push(p); } }
        const edges = [];
        for (let i = 0; i < 8; i++) { for (let j = i + 1; j < 8; j++) { if ((i >> 1) !== (j >> 1)) { edges.push([i, j]); } } }
        return shape(4, pts, edges);
    }

    // The Clifford torus: a flat torus that lives on the 3-sphere in 4D.
    // Rotated through w and projected, it turns inside out.
    function cliffordTorus(rings, steps) {
        const n = rings || 16, m = steps || 48, curves = [], closed = [], s = Math.SQRT1_2;
        for (let i = 0; i < n; i++) {
            const u = TAU * i / n, a = [], b = [];
            for (let k = 0; k < m; k++) {
                const v = TAU * k / m;
                a.push([s * Math.cos(u), s * Math.sin(u), s * Math.cos(v), s * Math.sin(v)]);
                b.push([s * Math.cos(v), s * Math.sin(v), s * Math.cos(u), s * Math.sin(u)]);
            }
            curves.push(a, b); closed.push(true, true);
        }
        return shape(4, [], [], curves, closed);
    }

    // The Hopf fibration: circles on the 3-sphere, one over each point of the
    // ordinary sphere, taken to 3D by stereographic projection. Every pair of
    // circles links exactly once. `bases` are points on the 2-sphere as
    // [theta, phi]; by default, rings of them at a few latitudes.
    function hopf(bases, steps) {
        const m = steps || 72;
        const list = bases || (function () {
            const out = [];
            for (const lat of [0.35, 0.8, 1.25]) { const k = Math.round(10 * Math.sin(lat) + 3); for (let i = 0; i < k; i++) { out.push([lat, TAU * i / k]); } }
            return out;
        })();
        const curves = [], closed = [];
        for (const [th, ph] of list) {
            const c = [];
            for (let k = 0; k < m; k++) {
                const t = TAU * k / m;
                // A point on the fibre over (th, ph), as a unit quaternion...
                const a = Math.cos(th / 2), b = Math.sin(th / 2);
                const x0 = a * Math.cos(t), x1 = a * Math.sin(t), x2 = b * Math.cos(t + ph), x3 = b * Math.sin(t + ph);
                // ...then stereographically from (0, 0, 0, 1) to 3D.
                const d = 1 - x3;
                c.push(d > 1e-3 ? [x0 / d, x1 / d, x2 / d] : [0, 0, 0]);
            }
            curves.push(c); closed.push(true);
        }
        return fit(shape(3, [], [], curves, closed), 1);
    }

    // Take a 4D shape through a 4D rotation to 3D.
    function to3(s, angles, d) {
        const dist = d || 2.2;
        const tr = p => from4(rot4(p, angles || {}), dist);
        return fit(shape(3, s.points.map(tr), s.edges, s.curves.map(c => c.map(tr)), s.closed), 1);
    }

    // ------------------------------------------------------------ 2D curves

    // The superformula (Gielis): one equation that draws circles, stars,
    // flowers and shells. m is the symmetry; n1..n3 the shape.
    function superformula(m, n1, n2, n3, steps, a, b) {
        const n = steps || 360, A = a || 1, B = b || 1, c = [];
        for (let k = 0; k < n; k++) {
            const t = TAU * k / n;
            const r = Math.pow(Math.pow(Math.abs(Math.cos(m * t / 4) / A), n2) + Math.pow(Math.abs(Math.sin(m * t / 4) / B), n3), -1 / n1);
            c.push([r * Math.cos(t), r * Math.sin(t), 0]);
        }
        return fit(shape(2, [], [], [c], [true]));
    }

    // A rose r = cos(k t); k = n/d gives n petals (2n if n is even).
    function rose(n, d, steps) {
        const k = n / (d || 1), turns = (d || 1) * ((n * (d || 1)) % 2 ? 1 : 2), m = steps || 480, c = [];
        for (let i = 0; i < m; i++) { const t = Math.PI * turns * i / m; const r = Math.cos(k * t); c.push([r * Math.cos(t), r * Math.sin(t), 0]); }
        return fit(shape(2, [], [], [c], [true]));
    }

    // A hypotrochoid (spirograph): a pen at distance d inside a circle of
    // radius r rolling inside a circle of radius R.
    function spirograph(R, r, d, steps) {
        const g = gcd(Math.round(R), Math.round(r));
        const turns = Math.round(r) / g, n = steps || 900, c = [];
        for (let i = 0; i < n; i++) {
            const t = TAU * turns * i / n;
            c.push([(R - r) * Math.cos(t) + d * Math.cos((R - r) / r * t), (R - r) * Math.sin(t) - d * Math.sin((R - r) / r * t), 0]);
        }
        return fit(shape(2, [], [], [c], [true]));
    }
    function gcd(a, b) { a = Math.abs(a); b = Math.abs(b); while (b) { const t = b; b = a % b; a = t; } return a || 1; }

    // A 2D Lissajous figure a:b with a phase: the classic oscilloscope shape.
    function lissajous(a, b, phase, steps) {
        const n = steps || 480, c = [];
        for (let i = 0; i < n; i++) { const t = TAU * i / n; c.push([Math.sin(a * t + (phase || 0)), Math.sin(b * t), 0]); }
        return fit(shape(2, [], [], [c], [true]));
    }

    // Phyllotaxis: seeds at the golden angle, as in a sunflower head.
    function phyllotaxis(n, angle) {
        const pts = [], ang = angle === undefined ? Math.PI * (3 - Math.sqrt(5)) : angle;
        for (let i = 0; i < n; i++) { const r = Math.sqrt((i + 0.5) / n); pts.push([r * Math.cos(i * ang), r * Math.sin(i * ang), 0]); }
        return shape(2, pts);
    }

    // A regular polygon or star {n/k}.
    function polygon(n, k, rotation) {
        const step = k || 1, pts = [], edges = [];
        for (let i = 0; i < n; i++) { const a = (rotation || 0) + TAU * i / n + Math.PI / 2; pts.push([Math.cos(a), Math.sin(a), 0]); }
        for (let i = 0; i < n; i++) { edges.push([i, (i + step) % n]); }
        return shape(2, pts, edges);
    }

    // ------------------------------------------------------------ noise

    // Seeded simplex noise in 2D, 3D and 4D (pmndrs/math), value range about
    // -1..1, and a seeded random number generator. loop(x, y, t, period)
    // walks a circle through the extra dimensions, so an animation of it
    // repeats every `period` with no seam: use it for idle motion that loops.
    function makeNoise(seed) {
        const P = DSM.pm, s = ((seed === undefined ? 1 : seed) >>> 0) || 1;
        const g2 = P.simplex2d.create(s), g3 = P.simplex3d.create(s), g4 = P.simplex4d.create(s), r = P.mulberry32.create(s);
        const n2 = (x, y) => P.simplex2d.sample(g2, x, y);
        const n3 = (x, y, z) => P.simplex3d.sample(g3, x, y, z);
        const n4 = (x, y, z, w) => P.simplex4d.sample(g4, x, y, z, w);
        const loop = (x, y, t, period, radius) => {
            const a = TAU * t / (period || 1), rr = radius === undefined ? 0.8 : radius;
            return n4(x, y, rr * Math.cos(a), rr * Math.sin(a));
        };
        return { n2, n3, n4, loop, rnd: () => P.mulberry32.sample(r) };
    }

    // Fractal noise: `octaves` layers, each twice the frequency, half the size.
    function fbm(noise, x, y, z, octaves) {
        let sum = 0, amp = 0.5, f = 1;
        for (let i = 0; i < (octaves || 4); i++) { sum += amp * noise.n3(x * f, y * f, z * f); f *= 2; amp *= 0.5; }
        return sum;
    }

    // ------------------------------------------------------------ fields

    // A curl field from noise: divergence-free, so particles swirl and never
    // bunch up or thin out. Returns [dx, dy] at (x, y) and time t.
    function curl2(noise, x, y, t, scale) {
        const s = scale || 1.6, e = 0.01;
        const n = (a, b) => noise.n3(a * s, b * s, t || 0);
        const dy = (n(x, y + e) - n(x, y - e)) / (2 * e);
        const dx = (n(x + e, y) - n(x - e, y)) / (2 * e);
        return [dy, -dx];
    }

    // Streamlines through a 2D vector field: `seeds` points, each traced
    // forward `steps` times by `h`. Lines stop at the edge of [-1, 1]^2.
    function streamlines(field, seeds, steps, h) {
        const curves = [], closed = [];
        for (const s of seeds) {
            let p = [s[0], s[1]];
            const c = [[p[0], p[1], 0]];
            for (let k = 0; k < (steps || 40); k++) {
                const v = field(p[0], p[1]);
                const l = Math.hypot(v[0], v[1]) || 1;
                p = [p[0] + v[0] / l * (h || 0.02), p[1] + v[1] / l * (h || 0.02)];
                if (Math.abs(p[0]) > 1 || Math.abs(p[1]) > 1) { break; }
                c.push([p[0], p[1], 0]);
            }
            if (c.length > 1) { curves.push(c); closed.push(false); }
        }
        return shape(2, [], [], curves, closed);
    }

    // Contour lines of a scalar field on [-1, 1]^2, by marching squares.
    // `levels` is a list of values; returns one segment list per level.
    function contours(fn, levels, res) {
        const n = res || 48, vals = [];
        for (let j = 0; j <= n; j++) { const row = []; for (let i = 0; i <= n; i++) { row.push(fn(-1 + 2 * i / n, -1 + 2 * j / n)); } vals.push(row); }
        const curves = [], closed = [], X = i => -1 + 2 * i / n;
        for (const L of levels) {
            for (let j = 0; j < n; j++) {
                for (let i = 0; i < n; i++) {
                    const a = vals[j][i], b = vals[j][i + 1], c = vals[j + 1][i + 1], d = vals[j + 1][i];
                    const pts = [];
                    const cross = (va, vb, pa, pb) => { if ((va < L) !== (vb < L)) { const t = (L - va) / (vb - va); pts.push([pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t, 0]); } };
                    cross(a, b, [X(i), X(j)], [X(i + 1), X(j)]);
                    cross(b, c, [X(i + 1), X(j)], [X(i + 1), X(j + 1)]);
                    cross(c, d, [X(i + 1), X(j + 1)], [X(i), X(j + 1)]);
                    cross(d, a, [X(i), X(j + 1)], [X(i), X(j)]);
                    if (pts.length >= 2) { curves.push([pts[0], pts[1]]); closed.push(false); }
                    if (pts.length === 4) { curves.push([pts[2], pts[3]]); closed.push(false); }
                }
            }
        }
        return shape(2, [], [], curves, closed);
    }

    // The interference of point sources (each [x, y, wavelength, phase]): the
    // field that two speakers or two stones in water make.
    function interference(sources) {
        return (x, y) => {
            let s = 0;
            for (const [sx, sy, wl, ph] of sources) { s += Math.cos(TAU * Math.hypot(x - sx, y - sy) / wl - (ph || 0)); }
            return s / sources.length;
        };
    }

    // A 3D displacement of a sphere by noise: a "blob" that breathes.
    function noiseSphere(noise, t, amount, opts) {
        const base = sphere(Object.assign({ lat: 12, lon: 16, steps: 48 }, opts || {}));
        const k = amount === undefined ? 0.25 : amount;
        // With opts.period the surface loops (4D noise on a circle); without it, t drifts through 3D noise.
        const per = opts && opts.period;
        const bump = per
            ? p => { const a = TAU * (t || 0) / per; return v3.scale(p, 1 + k * noise.n4(p[0] * 1.6, p[1] * 1.6, p[2] * 1.6 + 0.7 * Math.cos(a), 0.7 * Math.sin(a))); }
            : p => v3.scale(p, 1 + k * noise.n3(p[0] * 1.6, p[1] * 1.6, p[2] * 1.6 + (t || 0)));
        return fit(shape(3, [], [], base.curves.map(c => c.map(bump)), base.closed), 1);
    }

    DSM.geo = {
        TAU, PHI, v3, rot3, apply3, rot4, from4, camera, orbit, slerp, project, fit, shape,
        cube, sphere, fibonacciSphere, icosahedron, torus, torusKnot, mobius, helix, lissajous3, lorenz,
        tesseract, cell16, cliffordTorus, hopf, to3,
        superformula, rose, spirograph, lissajous, phyllotaxis, polygon,
        makeNoise, fbm, curl2, streamlines, contours, interference, noiseSphere
    };
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('./machine.js') : {}));

if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
