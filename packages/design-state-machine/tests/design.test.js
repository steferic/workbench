'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const H = require('../adapters/design/html.js'), M = require('../adapters/design/model.js');
const { DesignStore } = require('../adapters/design/store.js'), { call, tools } = require('../adapters/design/tools.js'), { handler } = require('../adapters/design/mcp.js');
const { Measurer } = require('../adapters/design/measure.js'), { renderers } = require('../adapters/canvas/screenshot.js');

function fixture(t, measure) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-design-test-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const store = new DesignStore(root), ctx = { store, measure: measure || { page: async () => ({ rects: {}, styles: {} }), rect: async () => null, shot: async () => { throw new Error('no browser in this test'); } } };
    const run = async (name, args = {}) => { const r = await call(ctx, name, args); return r.result ?? r; };
    return { root, store, ctx, run, file: () => store.file() };
}

test('the parser keeps text, line breaks and SVG drawing, and drops scripts, event attributes and unsafe URLs', () => {
    const f = M.emptyFile('F00000001', 't'), root = f.pages[0].rootId;
    const ids = M.build(f, H.parse(`<div layer-name="Card" style="display:flex;padding:8px;background:url(javascript:alert(1))"><h2 style="font-size:20px">Hello &amp; <b>welcome</b><br>back</h2><script>alert(1)</script><svg width="10" height="10" onload="x()"><circle r="4"/><foreignObject><div>x</div></foreignObject><a href="https://x.test"><path d="M0 0"/></a></svg><img src="https://x.test/a.png" alt="A"></div>`), root);
    const card = f.nodes[ids[0]];
    assert.equal(card.name, 'Card'); assert.equal(card.styles.background, undefined, 'a javascript: url is dropped'); assert.equal(card.styles.padding, '8px');
    const [h2, svg, img] = card.children.map(id => f.nodes[id]);
    assert.deepEqual([h2.type, h2.tag, h2.text], ['Text', 'h2', 'Hello & welcome\nback']);
    assert.equal(svg.type, 'SVG'); assert.doesNotMatch(svg.svg, /onload|foreignObject|<a\b|href/); assert.match(svg.svg, /<circle r="4"\/>/); assert.equal(svg.styles.width, '10px');
    assert.deepEqual([img.type, img.src, img.alt], ['Image', 'https://x.test/a.png', 'A']);
    assert.equal(card.children.length, 3, 'the script is gone');
});

test('the tools of the Paper MCP server: names and schemas, and the MCP handshake', async () => {
    assert.equal(tools.length, 37);
    for (const name of ['write_html', 'update_styles', 'get_jsx', 'get_computed_styles', 'find_nodes', 'move_nodes', 'duplicate_nodes', 'create_tokens', 'set_tokens', 'finish_working_on_nodes', 'get_screenshot']) assert.ok(tools.some(t => t.name === name), name);
    const rpc = handler(async name => { if (name === 'get_guide') return { text: 'guide' }; throw new Error('boom'); });
    const init = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
    assert.equal(init.result.serverInfo.name, 'dsm-design'); assert.equal(init.result.protocolVersion, '2025-06-18');
    assert.equal((await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).result.tools.length, 37);
    assert.equal((await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_guide', arguments: { topic: 'x' } } })).result.content[0].text, 'guide');
    const bad = await rpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_jsx', arguments: {} } });
    assert.equal(bad.result.isError, true); assert.equal(bad.result.content[0].text, 'boom');
    assert.equal(await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
});

test('an agent builds an artboard in steps: write_html, clone, duplicate, text, styles, move and JSX', async t => {
    const { run, file, store } = fixture(t);
    const info = await run('get_basic_info'); assert.equal(info.artboards.length, 0); assert.ok(info.file.fileId);
    const { nodeId: board } = await run('create_artboard', { name: 'Home', styles: { width: '390px', height: '844px', backgroundColor: '#fff' } });
    assert.deepEqual(file().working, [board], 'an agent edit shows a working indicator');
    const list = (await run('write_html', { targetNodeId: board, mode: 'insert-children', html: '<div layer-name="List" style="display:flex;flex-direction:column;gap:8px"><div layer-name="Row" style="display:flex;gap:4px"><div style="width:8px;height:8px"></div><span style="color:var(--color-ink)">One</span></div></div>' })).createdNodeIds[0];
    const row = file().nodes[list].children[0], label = file().nodes[row].children[1];
    const dup = await run('duplicate_nodes', { nodes: [{ id: row }] });
    assert.equal(Object.keys(dup.results[0].descendantIdMap).length, 2); const label2 = dup.results[0].descendantIdMap[label];
    await run('set_text_content', { updates: [{ nodeId: label2, textContent: 'Two' }] });
    await assert.rejects(run('set_text_content', { updates: [{ nodeId: row, textContent: 'x' }] }), /not a Text/);
    const clone = (await run('write_html', { targetNodeId: list, mode: 'insert-children', html: `<x-paper-clone node-id="${row}" style="opacity:0.5" layer-name="Third" />` })).createdNodeIds[0];
    assert.equal(file().nodes[clone].name, 'Third'); assert.equal(file().nodes[clone].styles.opacity, '0.5'); assert.notEqual(file().nodes[clone].children[0], label);
    const up = await run('update_styles', { updates: [{ nodeIds: [row], styles: { padding: 12, top: 4, fontWeight: 600 } }, { nodeIds: [board], styles: { height: 'fit-content' } }] });
    assert.equal(file().nodes[row].styles.padding, '12px'); assert.equal(file().nodes[row].styles.fontWeight, '600'); assert.deepEqual(up.ignoredStyles, { [row]: ['top'] });
    const moved = await run('move_nodes', { moves: [{ nodeId: clone, before: row }, { nodeId: label2, parentId: list, index: 0 }] });
    assert.deepEqual(file().nodes[list].children.slice(0, 2), [label2, clone]); assert.ok(moved.affectedParents.some(p => p.parentId === list));
    await assert.rejects(run('move_nodes', { moves: [{ nodeId: list, parentId: row }] }), /under itself/);
    const jsx = (await run('get_jsx', { nodeId: board, includeNodeIds: false })).jsx;
    assert.match(jsx, /^<div style=\{\{ display: 'flex', flexDirection: 'column', width: '390px', height: 'fit-content', backgroundColor: '#fff' \}\}>/);
    assert.match(jsx, /<span style=\{\{ color: 'var\(--color-ink\)' \}\}>One<\/span>/); assert.doesNotMatch(jsx, / id="/);
    const tw = (await run('get_jsx', { nodeId: row, format: 'tailwind' })).jsx;
    assert.match(tw, /className="flex gap-\[4px\] p-\[12px\] font-\[600\]"/); assert.match(tw, /className="text-ink"/, 'a colour token becomes its Tailwind class');
    assert.match((await run('get_tree_summary', { nodeId: board, depth: 1 })).summary, /Artboard "Home" \(\w+\) 390×\?\n  Frame "List" .*\n    … 4 children/);
    await run('finish_working_on_nodes', { nodeIds: [board] }); assert.deepEqual(file().working, []);
    await run('delete_nodes', { nodeIds: [clone] }); assert.equal(file().nodes[clone], undefined);
    store.undo(file().id); assert.ok(file().nodes[clone], 'undo brings the node back');
    const again = new DesignStore(store.root); assert.deepEqual(again.file(file().id).nodes, file().nodes, 'the file is saved');
});

test('tokens, find_nodes and pages behave as in Paper', async t => {
    const { run, file } = fixture(t, { page: async () => ({ rects: {}, styles: {} }), rect: async () => null });
    const created = await run('create_tokens', { tokens: [{ type: 'color', name: '--color-accent', value: '#1F4FFF' }, { type: 'spacing', name: 'bad', value: '4px' }] });
    assert.deepEqual(created.results.map(r => r.result), ['created', 'error']);
    const { nodeId: board } = await run('create_artboard', { name: 'A', styles: { width: '100px', height: '100px' } });
    await run('write_html', { targetNodeId: board, mode: 'insert-children', html: '<div style="background-color:var(--color-accent)">Get started</div><div style="color:#1f4fff">Plain</div>' });
    const byToken = await run('find_nodes', { filters: [{ styleValue: '--color-accent' }] });
    assert.deepEqual(byToken.results.map(r => r.matched[0].styleValue), ['var(--color-accent)']);
    const byColor = await run('find_nodes', { filters: [{ styleName: '*color*', styleValue: 'rgb(31, 79, 255)' }] });
    assert.deepEqual(byColor.results.map(r => r.matched[0].styleValue).sort(), ['#1f4fff', 'var(--color-accent)'], 'a literal colour also finds the token that resolves to it');
    assert.equal((await run('find_nodes', { textValue: 'get *' })).results.length, 1);
    await run('set_tokens', { tokens: [{ name: '--color-accent', newName: '--color-primary', value: '#000' }] });
    assert.equal((await run('get_tokens', { format: 'css' })).css, ':root {\n  --color-primary: #000;\n}');
    const p2 = await run('create_page', { name: 'Two', icon: 'design' });
    const pages = (await run('get_basic_info')).pages; assert.equal(pages.length, 2);
    await assert.rejects(run('arrange_pages', { order: [p2.pageId] }), /misses/);
    const arranged = await run('arrange_pages', { order: [p2.pageId, { type: 'divider' }, pages[0].id] });
    assert.deepEqual(arranged.pages.map(p => p.type), ['page', 'divider', 'page']);
    await assert.rejects(run('write_html', { targetNodeId: board, mode: 'insert-children', html: '<img src="paper-gen://a cat">' }), /not available/);
    await assert.rejects(run('get_comment_thread', { commentThreadId: 'x' }), /no comments/);
    assert.match((await call({ store: file && undefined || { file: () => file() } }, 'get_guide', { topic: 'paper-mcp-instructions' })).text, /Review checkpoints/);
});

test('write_html into a page root makes artboards side by side; a local image is copied into the project', async t => {
    const { run, file, root } = fixture(t);
    const png = path.join(root, 'pic.png'); fs.writeFileSync(png, Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a5230000000049454e44ae426082', 'hex'));
    const rootId = file().pages[0].rootId;
    const r = await run('write_html', { targetNodeId: rootId, mode: 'insert-children', html: `<div style="width:200px;height:100px"></div><img src="paper-asset://${png}" style="width:10px;height:10px">` });
    const [a, b] = r.createdNodeIds.map(id => file().nodes[id]);
    assert.deepEqual([a.styles.left, b.styles.left], ['0px', '280px'], '80 px apart'); assert.equal(b.type, 'Frame', 'an image in a page root gets a frame');
    const img = file().nodes[b.children[0]]; assert.match(img.src, /^\/api\/design\/assets\/[0-9a-f]{16}\.png$/);
    assert.ok(fs.existsSync(path.join(root, '.dsm/design/assets', img.src.split('/').pop())));
    await assert.rejects(run('write_html', { targetNodeId: rootId, mode: 'insert-children', html: '<img src="/etc/passwd">' }), /not an image/);
});

test('with a browser: layout, computed styles and a screenshot from headless Chromium', { skip: !renderers().some(r => r.kind === 'browser') && 'no Chromium' }, async t => {
    const { run, store, ctx } = fixture(t); ctx.measure = new Measurer(store);
    const { nodeId: board } = await run('create_artboard', { name: 'M', styles: { width: '300px', height: 'fit-content', padding: '20px', gap: '10px' } });
    const ids = (await run('write_html', { targetNodeId: board, mode: 'insert-children', html: '<p style="font-size:20px;line-height:30px;margin:0">Hi</p><div style="height:40px;background:#f00"></div>' })).createdNodeIds;
    const info = await run('get_basic_info'); assert.deepEqual([info.artboards[0].width, info.artboards[0].height], [300, 120]);
    const node = await run('get_node_info', { nodeId: ids[1] }); assert.deepEqual([node.x, node.y, node.width], [20, 60, 260]);
    const cs = (await run('get_computed_styles', { nodeIds: [ids[0]] })).styles[ids[0]]; assert.equal(cs.fontSize, '20px'); assert.equal(cs.marginTop, undefined, 'a <p> has no browser margin');
    const shot = await call(ctx, 'get_screenshot', { nodeId: board }); assert.equal(shot.image.mimeType, 'image/png'); assert.deepEqual([shot.result.width, shot.result.height], [300, 120]);
    const png = Buffer.from(shot.image.data, 'base64'); assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [300, 120], 'the pixels of the image');
    const pdf = await ctx.measure.shot(store.file(), board, { format: 'pdf', cap: false }); assert.equal(pdf.mimeType, 'application/pdf'); assert.equal(pdf.data.subarray(0, 5).toString(), '%PDF-');
    const boxes = Array.from(pdf.data.toString('latin1').matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/g), m => [Math.round(Number(m[1])), Math.round(Number(m[2]))]);
    assert.deepEqual(boxes, [[225, 90]], 'one page of 300 x 120 px (225 x 90 pt)');
});
