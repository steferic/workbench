'use strict';
// get_screenshot: a PNG of a board for the agent, and the flow that the MCP server and the canvas chat give to every agent.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../adapters/canvas/store.js');
const { call, tools, WORKFLOW } = require('../adapters/canvas/tools.js');
const shot = require('../adapters/canvas/screenshot.js');

function fixture(t) { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-shot-')); t.after(() => fs.rmSync(root, { recursive: true, force: true })); return new Store(root); }
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

test('the size of an SVG comes from its attributes or its viewBox, and the scale keeps the image small', () => {
    assert.deepEqual(shot.svgSize('<svg xmlns="x" width="120" height="40">'), { width: 120, height: 40 });
    assert.deepEqual(shot.svgSize('<svg viewBox="0 0 300 200">'), { width: 300, height: 200 });
    assert.throws(() => shot.svgSize('<svg>'), /no size/);
    assert.equal(shot.fit({ width: 42, height: 24 }), 4, 'a small board grows, at 4 times or less');
    assert.equal(shot.fit({ width: 200, height: 100 }), 2);
    assert.equal(shot.fit({ width: 800, height: 600 }), 1);
    assert.equal(shot.fit({ width: 3136, height: 100 }), 0.5, 'the long side stays at 1568 px or less');
    assert.equal(shot.fit({ width: 1000, height: 100 }, 2), shot.LONG_SIDE / 1000);
});

test('the flow tells the agent to save tokens, to use the check as the task list and to look at the result', () => {
    assert.match(WORKFLOW, /Do not read a whole component file/);
    assert.match(WORKFLOW, /docs\/spec\.md/);
    assert.match(WORKFLOW, /validate_component .* task list/);
    assert.match(WORKFLOW, /get_screenshot/);
    for (const name of ['get_screenshot', 'get_component', 'validate_component']) { assert.ok(tools.some(t => t.name === name), name); }
    const { invocation } = require('../adapters/canvas/chat.js');
    assert.ok(invocation, 'the chat module loads with the flow');
});

test('the MCP bridge sends the flow at initialize and returns a screenshot as an image', async t => {
    const http = require('node:http');
    const server = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ nodeId: 'b', name: 'Board', story: 'Off', width: 8, height: 4, mimeType: 'image/png', data: PNG.toString('base64') })); });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const old = process.argv; process.argv = [...old, '--url', 'http://127.0.0.1:' + server.address().port];
    delete require.cache[require.resolve('../adapters/canvas/mcp')];
    const { rpc } = require('../adapters/canvas/mcp');
    process.argv = old;
    const init = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    assert.ok(init.result.instructions.includes(WORKFLOW));
    const r = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_screenshot', arguments: { nodeId: 'b' } } });
    assert.equal(r.result.isError, false);
    assert.equal(r.result.content[1].type, 'image');
    assert.equal(r.result.content[1].mimeType, 'image/png');
    assert.equal(JSON.parse(r.result.content[0].text).data, undefined, 'the text part does not repeat the image');
});

test('get_screenshot makes a PNG of a component board', { skip: !shot.renderers().length && 'no renderer on this machine' }, async t => {
    const store = fixture(t);
    const board = store.state.document.boards.find(b => b.kind === 'component');
    const r = await call(store, 'get_screenshot', { nodeId: board.id });
    assert.equal(r.mimeType, 'image/png');
    assert.ok(Buffer.from(r.data, 'base64').subarray(0, 4).equals(PNG));
    assert.ok(Math.max(r.width, r.height) <= shot.LONG_SIDE);
    const image = Buffer.from(r.data, 'base64');
    assert.deepEqual([image.readUInt32BE(16), image.readUInt32BE(20)], [r.width, r.height], 'the image has the size that the reply gives');
    const system = store.state.document.boards.find(b => b.kind === 'system');
    if (system) { assert.throws(() => call(store, 'get_screenshot', { nodeId: system.id }), /get_tokens/); }
});

test('a browser that does not start gives its reason, and the browser driver removes its profile', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10"/></svg>';
    const before = fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('dsm-browser-')).length;
    await assert.rejects(shot.png(svg, { renderer: { kind: 'browser', bin: '/no/such/browser' } }), /No renderer made a screenshot\. browser: The browser did not start/);
    assert.equal(fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('dsm-browser-')).length, before);
});

test('every browser of this machine makes the image, at a scale below 1 too', { skip: !shot.renderers().some(r => r.kind === 'browser') && 'no browser on this machine' }, async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="3000" height="1000"><rect width="3000" height="1000" fill="#0088ff"/></svg>';
    for (const renderer of shot.renderers().filter(r => r.kind === 'browser')) {
        const r = await shot.png(svg, { renderer }), image = Buffer.from(r.data, 'base64');
        assert.ok(image.subarray(0, 4).equals(PNG), renderer.bin);
        assert.deepEqual([image.readUInt32BE(16), r.width], [shot.LONG_SIDE, shot.LONG_SIDE], renderer.bin);
    }
});
