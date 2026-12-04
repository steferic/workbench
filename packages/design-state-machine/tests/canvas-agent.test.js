// The canvas tools for agents: small replies by default, merged tools that keep the older names, the CLI, and the hot reload.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../adapters/canvas/store.js');
const { call, tools, known } = require('../adapters/canvas/tools.js');
const Summary = require('../adapters/canvas/summary.js');
const { HOT, COLD, hotReload } = require('../adapters/canvas/server.js');
const Cli = require('../tools/dsm.js');

function fixture(t) { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-agent-')); t.after(() => fs.rmSync(root, { recursive: true, force: true })); return { root, store: new Store(root) }; }
const size = v => JSON.stringify(v).length;

test('get_component gives an outline by default, and the whole model only with full', t => {
    const { store } = fixture(t);
    const outline = call(store, 'get_component', { component: 'send-button' });
    assert.deepEqual(outline.axes, { availability: ['enabled', 'disabled'], interaction: ['rest', 'hover', 'pressed'], focus: ['blurred', 'focused'], job: ['idle', 'sending'] });
    assert.ok(outline.parts.includes('label text on=body slot=label'));
    assert.deepEqual(outline.stories, ['Rest', 'Hover', 'Sending', 'Focused', 'Disabled']);
    assert.equal(outline.exploration, undefined);
    const full = call(store, 'get_component', { component: 'send-button', full: true });
    assert.ok(full.exploration && full.component);
    assert.ok(size(outline) * 10 < size(full), `${size(outline)} against ${size(full)}`);
});

test('get_component with part gives its rules and its look in each story', t => {
    const { store } = fixture(t);
    const p = call(store, 'get_component', { component: 'send-button', part: 'spinner' });
    assert.equal(p.definition.kind, 'box');
    assert.ok(p.look.some(r => r.when === 'job.sending'));
    assert.ok(p.motion.some(r => r.part === 'spinner' && r.token === 'spring-pop'));
    assert.equal(p.stories['(initial)'].hidden, true);
    assert.equal(p.stories.Sending.hidden, false);
    assert.equal(p.stories.Hover, 'as (initial)');
    assert.throws(() => call(store, 'get_component', { component: 'send-button', part: 'labl' }), /Parts: .*label/);
    assert.throws(() => call(store, 'get_component', { component: 'send-buton' }), /Close names: send-button/);
});

test('the look rules that set the same values join into one group', () => {
    const rules = [{ part: 'a', when: ['x.on', 'y.on'], set: { hidden: false } }, { part: 'a', when: ['x.on', 'y.off'], set: { hidden: false } }, { part: 'a', set: { hidden: true } }];
    assert.deepEqual(Summary.groupLooks(rules), [{ whenAny: ['x.on+y.on', 'x.on+y.off'], set: { hidden: false } }, { when: '(base)', set: { hidden: true } }]);
});

test('the board reads are one line for each board, with a filter and pages', t => {
    const { store } = fixture(t);
    const basic = call(store, 'get_basic_info');
    assert.equal(basic.artboards, undefined);
    assert.equal(basic.boards.component + basic.boards.system, store.state.document.boards.length);
    const tree = call(store, 'get_tree_summary', { filter: 'ableton' });
    assert.equal(tree.matched, 2);
    assert.match(tree.boards, /^system-ableton \| Ableton \/ Design system \| system$/m);
    const page = call(store, 'get_tree_summary', { limit: 1 });
    assert.equal(page.shown, 1); assert.match(page.more, /offset 1/);
    assert.equal(call(store, 'find_nodes', { name: 'neomorphic' }).matched, 2);
});

test('the MCP list is short, and every older name still works', t => {
    const { store } = fixture(t);
    assert.ok(tools.length <= 36, `${tools.length} tools`);
    assert.equal(new Set(tools.map(x => x.name)).size, tools.length);
    for (const t of tools) assert.equal(t.inputSchema.properties.fileId, undefined, t.name);
    for (const name of ['rename_nodes', 'set_story', 'insert_page_item', 'add_reference', 'set_page_viewport', 'add_camera_nodes', 'find_nodes', 'get_children']) assert.ok(known(name), name);
    const id = store.state.document.boards.find(b => b.kind === 'component').id;
    let rev = store.state.document.revision;
    call(store, 'rename_nodes', { nodeId: id, name: 'Old name', expectedRevision: rev });
    assert.equal(store.state.document.boards.find(b => b.id === id).name, 'Old name');
    rev = store.state.document.revision;
    call(store, 'update_board', { nodeId: id, name: 'New name', left: 10, width: 300, expectedRevision: rev });
    const b = store.state.document.boards.find(b => b.id === id);
    assert.deepEqual([b.name, b.x, b.width], ['New name', 10, 300]);
    assert.throws(() => call(store, 'update_board', { nodeId: id }), /at least one/);
    const page = call(store, 'edit_page', { op: 'create', name: 'Agent page', width: 400, height: 300, expectedRevision: store.state.document.revision });
    assert.ok(page);
    assert.ok(store.state.document.boards.some(b => b.name === 'Agent page'));
    assert.throws(() => call(store, 'edit_page', { op: 'paint' }), /op must be one of create/);
});

test('the CLI reads its arguments, prints long text as lines, and finds no server where none runs', t => {
    const a = Cli.args(['get_component', '{"component":"knob"}', '--project', '/tmp', '--out', 'x.png']);
    assert.deepEqual([a.tool, a.json.component, a.project, a.out], ['get_component', 'knob', '/tmp', 'x.png']);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-cli-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    assert.equal(Cli.serverOf(root), null);
    fs.mkdirSync(path.join(root, '.dsm')); fs.writeFileSync(path.join(root, '.dsm/editor.lock'), String(process.pid)); fs.writeFileSync(path.join(root, '.dsm/editor.port'), '4999');
    assert.equal(Cli.serverOf(root), 'http://127.0.0.1:4999');
    const lines = []; const log = console.log; console.log = s => lines.push(s);
    try { Cli.print({ total: 2, boards: 'a | A\nb | B' }); } finally { console.log = log; }
    assert.deepEqual(lines, ['{"total":2}', '--- boards\na | A\nb | B']);
});

test('the watcher reloads the kits, the node options and the hosts, and asks for a restart for the server code', () => {
    for (const f of ['kits/camera-node/nodekit.js', 'adapters/web/stage/hosts/_camera-node.js', 'adapters/web/svg.js', 'adapters/canvas/live.js', 'components/knob.json']) assert.ok(HOT.test(f), f);
    for (const f of ['core/explore.js', 'adapters/canvas/store.js', 'adapters/canvas/tools.js', 'index.js']) { assert.ok(COLD.test(f), f); assert.ok(!HOT.test(f), f); }
    for (const f of ['tests/web.test.js', 'docs/spec.md', 'dist/gallery.html']) assert.ok(!HOT.test(f) && !COLD.test(f), f);
    // A component reloads the store; a host only rebuilds the bundle (a project's files: watched in its own folders)
    let reloads = 0, bundles = 0;
    const store = { reloadFromDisk: () => { reloads++; return { revision: 9 }; } };
    assert.equal(hotReload(store, ['adapters/web/stage/hosts/_camera-node.js'], () => bundles++).revision, undefined);
    assert.equal(hotReload(store, ['components/knob.json'], () => bundles++).revision, 9);
    assert.deepEqual([reloads, bundles], [1, 2]);
});
