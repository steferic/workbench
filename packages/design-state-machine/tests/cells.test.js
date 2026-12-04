// The `cells` part: a grid of cells that the host fills. The geometry follows paint() of the
// LFO-Seq display (m4l-devices, js/lfoseq_ui.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');

const item = (over) => Object.assign({
    kind: 'cells', part: 'cells', rect: [0, 0, 140, 132], pad: 5, bottom: 11, cols: 4, rows: 4, hidden: false, dy: 0,
    values: new Array(64).fill(1), trigs: new Array(64).fill(1), current: -1, edit: -1,
    roles: { line: 'line.display', fill: 'signal.primary', dot: 'line.control', current: 'text.display', edit: 'signal.secondary' }
}, over);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test('the cells fill the grid with a margin of 5, and leave 11 for the hint', () => {
    const marks = DSM.component.cellMarks(item());
    const outlines = marks.filter(m => m.t === 'outline');
    assert.equal(outlines.length, 16);
    near(outlines[0].rect[0], 5 + 1); near(outlines[0].rect[1], 5 + 1);
    near(outlines[0].rect[2], 130 / 4 - 2); near(outlines[0].rect[3], (132 - 10 - 11) / 4 - 2);
    const last = outlines[15].rect;
    near(last[0] + last[2] + 1, 135, 'the last cell ends at the margin');
    near(last[1] + last[3] + 1, 132 - 5 - 11, 'and above the hint');
});

test('the size of the square follows the value, from 18 % to the whole of the cell less 7', () => {
    const sq = v => DSM.component.cellMarks(item({ values: new Array(64).fill(v) })).find(m => m.t === 'square').rect[2];
    const full = Math.min(130 / 4, (132 - 21) / 4) - 7;
    near(sq(1), full); near(sq(0), full * 0.18); near(sq(0.5), full * 0.59);
    near(sq(2), full);        // a value above 1 is clamped
});

test('a cell with no trigger is a dot, and the playhead and the edited cell get their own outline', () => {
    const trigs = new Array(64).fill(1); trigs[2] = 0;
    const marks = DSM.component.cellMarks(item({ trigs, current: 5, edit: 7 }));
    assert.equal(marks.filter(m => m.t === 'dot').length, 1);
    assert.equal(marks.filter(m => m.t === 'square').length, 15);
    assert.equal(marks.filter(m => m.role === 'current').length, 1);
    assert.equal(marks.filter(m => m.role === 'edit' && m.t === 'outline').length, 1);
    assert.equal(marks.find(m => m.t === 'square' && m.alpha === 1) !== undefined, true, 'the current cell is at full strength');
    const edited = marks.filter(m => m.t === 'square' && m.role === 'edit');
    assert.equal(edited.length, 1, 'the edited cell takes the edit colour');
});

test('a role that the look does not give is not drawn: without a current role there is no playhead', () => {
    const marks = DSM.component.cellMarks(item({ current: 3, roles: { line: 'line.display', fill: 'signal.primary', dot: 'line.control', current: null, edit: null } }));
    assert.equal(marks.filter(m => m.role === 'current').length, 0);
});

test('cols and rows change the grid, and the SVG draws every mark inside one group', () => {
    const svg = DSM.web.svg({ size: { w: 140, h: 132 }, items: [item({ cols: 2, rows: 3 })] });
    assert.match(svg, /<g data-part="cells"[^>]*>/);
    assert.equal((svg.match(/stroke-width="0\.6"/g) || []).length, 6, '2 x 3 cells');
    assert.match(svg, /fill="#E8B86D"/, 'the value squares take the fill role');
});

test('a component with a cells part takes its data from the host, and validate() checks it', () => {
    const c = { schema: 'dsm-component-v1', name: 'g', machine: { id: 'g', initial: 'a', states: { a: {} } }, size: { w: 140, h: 132 },
        parts: { cells: { kind: 'cells', rect: [0, 0, 140, 132], pad: 5, bottom: 11 } }, look: [{ part: 'cells', set: { stroke: 'line.display', fill: 'signal.primary', dot: 'line.control' } }] };
    assert.deepEqual(DSM.component.validate(c, { roles: DSM.tokens.roles.roles, motion: DSM.tokens.motion.tokens }), []);
    const actor = DSM.createMachine(c.machine).start();
    const s = DSM.component.scene(c, actor, { data: { cells: { cols: 8, rows: 2, values: [0, 1], trigs: [1, 0], current: 1 } } });
    assert.equal(s.items[0].cols, 8);
    assert.equal(s.items[0].rows, 2);
    assert.equal(s.items[0].current, 1);
    const bad = JSON.parse(JSON.stringify(c)); bad.look[0].set.dot = 'no.such.role';
    assert.match(DSM.component.validate(bad, { roles: DSM.tokens.roles.roles }).join('\n'), /unknown role no\.such\.role/);
});

test('the animator draws cells in their own colours and moves only the part', () => {
    const c = { schema: 'dsm-component-v1', name: 'g', machine: { id: 'g', initial: 'a', states: { a: {} } }, size: { w: 140, h: 132 },
        parts: { cells: { kind: 'cells', rect: [0, 0, 140, 132], pad: 5, bottom: 11 } }, look: [{ part: 'cells', set: { stroke: 'line.display', fill: 'signal.primary' } }] };
    const actor = DSM.createMachine(c.machine).start();
    const drawn = {};
    const anim = DSM.web.animator({ rgba: DSM.web.rgbaFrom(DSM.tokens.roles.roles && Object.fromEntries(Object.entries(DSM.tokens.roles.roles).map(([r, v]) => [r, v.fallback]))), draw: (part, it, extra) => { drawn[part] = { it, extra }; } });
    anim.snap(DSM.component.scene(c, actor, { data: { cells: { cols: 2, rows: 2 } } }), 0);
    anim.step(16);
    assert.match(drawn.cells.it.colors.fill, /^rgba\(232,184,109,1\)$/);
    const html = DSM.web.describe(drawn.cells.it, x => x, drawn.cells.extra);
    assert.match(html.inner, /rgba\(232,184,109,1\)/);
});
