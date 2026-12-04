const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');
const G = DSM.geo;

const all = pts => pts.every(p => p.every(Number.isFinite));
const radius = s => Math.max(...s.points.concat(...s.curves).map(p => Math.hypot(...p.slice(0, 3))));

test('solids have the right counts: cube, tesseract, 16-cell, icosahedron, geodesic', () => {
    assert.deepEqual([G.cube().points.length, G.cube().edges.length], [8, 12]);
    assert.deepEqual([G.tesseract().points.length, G.tesseract().edges.length], [16, 32]);
    assert.deepEqual([G.cell16().points.length, G.cell16().edges.length], [8, 24]);
    const ico = G.icosahedron(1), geo = G.icosahedron(2);
    assert.deepEqual([ico.points.length, ico.edges.length], [12, 30]);
    // Euler: V - E + F = 2, with F = 80 faces at frequency 2.
    assert.equal(geo.points.length - geo.edges.length + 80, 2);
    assert(geo.points.every(p => Math.abs(Math.hypot(...p) - 1) < 1e-9), 'geodesic points lie on the sphere');
});

test('every shape is finite and fits the unit ball', () => {
    const n = G.makeNoise(4);
    const shapes = [G.cube(), G.sphere(), G.fibonacciSphere(200), G.icosahedron(2), G.torus(), G.torusKnot(2, 3), G.mobius(), G.helix(),
        G.lissajous3(3, 4, 5), G.lorenz({ steps: 600 }), G.to3(G.tesseract(), { xw: 0.7, yz: 0.2 }), G.to3(G.cell16(), { xw: 0.4 }),
        G.to3(G.cliffordTorus(8, 24), { xw: 0.6 }), G.hopf(null, 24), G.superformula(7, 0.2, 1.7, 1.7), G.rose(5, 1), G.spirograph(5, 3, 2),
        G.lissajous(3, 2, 0.5), G.phyllotaxis(300), G.polygon(7, 3), G.noiseSphere(n, 0.5)];
    for (const s of shapes) {
        assert(all(s.points) && s.curves.every(all), 'finite');
        assert(radius(s) <= 1 + 1e-9, `fits: ${radius(s)}`);
    }
});

test('a 4D rotation keeps lengths, and a w rotation changes the 3D shadow', () => {
    const p = [0.5, -0.5, 0.5, 0.5];
    const q = G.rot4(p, { xw: 1.1, yz: 0.4, zw: -0.3 });
    assert(Math.abs(Math.hypot(...p) - Math.hypot(...q)) < 1e-12);
    const a = G.to3(G.tesseract(), {}), b = G.to3(G.tesseract(), { xw: 0.8 });
    assert.notDeepEqual(a.points[0], b.points[0]);
});

test('the Hopf circles are closed and do not collapse', () => {
    const h = G.hopf(null, 48);
    assert(h.curves.length > 20);
    for (const c of h.curves) { assert(Math.hypot(...G.v3.sub(c[0], c[c.length / 2])) > 0.01); }
});

test('noise is seeded: the same seed gives the same field, another seed another', () => {
    const a = G.makeNoise(9), b = G.makeNoise(9), c = G.makeNoise(10);
    assert.equal(a.n3(0.3, 0.7, 0.1), b.n3(0.3, 0.7, 0.1));
    assert.notEqual(a.n3(0.3, 0.7, 0.1), c.n3(0.3, 0.7, 0.1));
    for (let i = 0; i < 50; i++) { assert(Math.abs(a.n3(i * 0.37, i * 0.11, 0.5)) <= 1.2); }
});

test('the curl field has no divergence: particles neither bunch nor spread', () => {
    const n = G.makeNoise(2), e = 1e-3;
    for (const [x, y] of [[0.1, 0.2], [-0.4, 0.5], [0.7, -0.3]]) {
        const div = (G.curl2(n, x + e, y, 0)[0] - G.curl2(n, x - e, y, 0)[0]) / (2 * e) + (G.curl2(n, x, y + e, 0)[1] - G.curl2(n, x, y - e, 0)[1]) / (2 * e);
        const mag = Math.hypot(...G.curl2(n, x, y, 0));
        assert(Math.abs(div) < 0.05 * Math.max(1, mag * 10), `div ${div}`);
    }
});

test('contours of a round field are circles of the right radius', () => {
    const c = G.contours((x, y) => Math.hypot(x, y), [0.5], 64);
    assert(c.curves.length > 20);
    for (const seg of c.curves) { for (const p of seg) { assert(Math.abs(Math.hypot(p[0], p[1]) - 0.5) < 0.02); } }
});

test('render sorts far to near, fogs the far side, keeps the budget, and reveals part of a curve', () => {
    const cam = G.camera({ rotation: G.rot3(0.3, 0.5, 0) });
    const m = DSM.draw.render(G.sphere(), cam, { rect: [0, 0, 100, 100] });
    for (let i = 1; i < m.length; i++) { assert(m[i - 1].band >= m[i].band, 'far bands first'); }
    const far = m[0], near = m[m.length - 1];
    assert(far.alpha < near.alpha && far.width < near.width);
    assert.equal(DSM.draw.render(G.lorenz({ steps: 900 }), cam, { maxMarks: 100 }).length, 100);
    const full = DSM.draw.render(G.helix(), cam, { dots: 0 }).length, half = DSM.draw.render(G.helix(), cam, { dots: 0, reveal: 0.5 }).length;
    assert(Math.abs(half - full / 2) <= 2);
});

test('a flow field moves its particles and keeps them inside the square', () => {
    const n = G.makeNoise(5);
    const f = new DSM.draw.Flow((x, y) => G.curl2(n, x, y, 0), { count: 50 });
    const before = f.parts.map(q => q.p.slice());
    for (let i = 0; i < 30; i++) { f.step(33); }
    assert(f.parts.some((q, i) => Math.hypot(q.p[0] - before[i][0], q.p[1] - before[i][1]) > 0.01));
    assert(f.parts.every(q => Math.abs(q.p[0]) <= 1.05 && Math.abs(q.p[1]) <= 1.05));
    assert(f.marks({ rect: [0, 0, 100, 100] }).length > 50);
});

test('the Lorenz attractor visits both wings', () => {
    const c = G.lorenz().curves[0];
    assert(c.filter(p => p[0] > 0.1).length > 100 && c.filter(p => p[0] < -0.1).length > 100);
});

test('a pulse glides: a tiny change of phase moves its head a tiny distance, in the curve colour', () => {
    const cam = G.camera({ rotation: G.rot3(0.3, 0.5, 0) });
    const heads = ph => DSM.draw.render(G.helix(3, 48), cam, { dots: 0, fog: 0, pulses: { phase: ph, length: 0.1 } })
        .filter(m => m.width > 1.25).sort((a, b) => b.width - a.width)[0];   // the widest piece is the head
    const a = heads(0.300), b = heads(0.301);
    const d = Math.hypot(a.x2 - b.x2, a.y2 - b.y2);
    assert(d > 0 && d < 1, `head moved ${d}`);
    const marks = DSM.draw.render(G.sphere(), cam, { role: 'signal.primary', pulses: { phase: 0.2 } });
    assert.deepEqual([...new Set(marks.map(m => m.role))], ['signal.primary']);
});

test('4D noise loops: the value at t and at t + period is the same', () => {
    const n = G.makeNoise(3);
    for (const [x, y] of [[0.2, 0.4], [-0.7, 0.1]]) {
        assert(Math.abs(n.loop(x, y, 0.3, 4) - n.loop(x, y, 4.3, 4)) < 1e-9);
        assert.notEqual(n.loop(x, y, 0.3, 4), n.loop(x, y, 1.3, 4));
    }
    assert(Math.abs(n.n4(0.1, 0.2, 0.3, 0.4)) <= 1.01);
});

test('an orbit camera sees the same as the matching rotation, and slerp blends two views', () => {
    const p = [0.3, -0.2, 0.5];
    const a = G.project(G.camera({ orientation: G.orbit(0, 0) }), p), b = G.project(G.camera(), p);
    assert(a.every((v, i) => Math.abs(v - b[i]) < 1e-9), 'identity orbit = no rotation');
    const q0 = G.orbit(0, 0), q1 = G.orbit(Math.PI / 2, 0), mid = G.slerp(q0, q1, 0.5);
    const m = G.project(G.camera({ orientation: mid }), [1, 0, 0]), e = G.project(G.camera({ orientation: G.orbit(Math.PI / 4, 0) }), [1, 0, 0]);
    assert(m.every((v, i) => Math.abs(v - e[i]) < 1e-9), 'halfway = a quarter turn');
});
