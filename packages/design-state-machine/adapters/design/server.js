'use strict';
// The routes of DSM Design on the canvas server:
//   GET  /design                 the editor (design.html, design.js, design.css)
//   GET  /api/design/state       the files and the open file
//   GET  /api/design/events      server-sent events: a revision of a file changed
//   GET  /api/design/assets/<n>  an imported image
//   POST /api/design/tool        a tool call (the stdio MCP bridge, and the editor)
//   POST /api/design/command     an action of the editor that is not a tool (selection, page, undo, layer flags)
//   POST /design/mcp             the MCP server over Streamable HTTP (JSON replies)
const fs = require('node:fs');
const path = require('node:path');
const { DesignStore } = require('./store.js');
const { Measurer } = require('./measure.js');
const { call } = require('./tools.js');
const { handler } = require('./mcp.js');
const M = require('./model.js');
const { promote } = require('./promote.js');

const FILES = { '/design': ['design.html', 'text/html'], '/design/': ['design.html', 'text/html'], '/design/design.js': ['design.js', 'text/javascript'], '/design/inspector.js': ['inspector.js', 'text/javascript'], '/design/tools-ui.js': ['tools-ui.js', 'text/javascript'], '/design/theme.js': ['theme.js', 'text/javascript'], '/design/design.css': ['design.css', 'text/css'] };

function attach({ root, log = console.log }) {
    const store = new DesignStore(root), measure = new Measurer(store), ctx = { store, measure, log };
    const execute = (name, args) => call(ctx, name, args);
    const rpc = handler(execute);
    const sessions = new Set();
    const assert = (ok, message) => { if (!ok) throw new Error(message); };

    function command(c) {
        const file = store.file(c.fileId);
        switch (c.type) {
        case 'select': return store.touch(file.id, f => { f.selection = (c.ids || []).filter(id => f.nodes[id] && f.nodes[id].type !== 'Root'); });
        case 'set_active_page': assert(file.pages.some(p => p.id === c.pageId && p.type === 'page'), 'Unknown page'); return store.touch(file.id, Object.assign(f => { f.activePageId = c.pageId; f.selection = []; }, { persist: true }));
        case 'open_file': store.openFile(c.fileId); return {};
        case 'close_file': store.closeFile(c.fileId); return {};
        case 'get_html': { const ids = (c.ids || []).filter(id => file.nodes[id] && file.nodes[id].type !== 'Root'); const artboards = ids.length > 0 && ids.every(id => M.isArtboard(file, file.nodes[id])); return { html: ids.map(id => M.html(file, id, { ids: false, root: artboards })).join('\n'), artboards }; }
        // Export settings on a layer, as Paper keeps them: [{ format, scale }]. export with "nodes-with-exports-only" uses them.
        case 'set_exports': {
            assert(Array.isArray(c.exports) && c.exports.length <= 8, 'Pass exports: [{ format, scale }]');
            for (const x of c.exports) { assert(['png', 'jpg', 'pdf', 'svg', 'webp', 'avif'].includes(x.format), 'Unknown export format'); assert(/^\d+(\.\d+)?(x|w|h|p)$/.test(x.scale), 'Invalid export scale'); }
            return store.mutate(file.id, f => { for (const id of c.ids || []) { const n = M.node(f, id); if (c.exports.length) n.exports = c.exports.map(x => ({ format: x.format, scale: x.scale })); else delete n.exports; } });
        }
        case 'undo': return store.undo(file.id);
        case 'redo': return store.undo(file.id, true);
        case 'set_flags': return store.mutate(file.id, f => { for (const id of c.ids) { const n = M.node(f, id); if (c.hidden !== undefined) { if (c.hidden) n.hidden = true; else delete n.hidden; } if (c.locked !== undefined) { if (c.locked) n.locked = true; else delete n.locked; } } });
        case 'set_page_background': return store.mutate(file.id, f => { const p = f.pages.find(p => p.id === c.pageId); assert(p, 'Unknown page'); p.background = String(c.background).slice(0, 40); });
        case 'delete_page': return store.mutate(file.id, f => { const pages = f.pages.filter(p => p.type === 'page'); assert(pages.length > 1, 'A file needs 1 page'); const p = f.pages.find(p => p.id === c.pageId); assert(p, 'Unknown page'); for (const id of [p.rootId, ...M.descendants(f, p.rootId)]) delete f.nodes[id]; f.pages = f.pages.filter(x => x !== p); if (f.activePageId === p.id) f.activePageId = f.pages.find(x => x.type === 'page').id; f.selection = []; });
        case 'promote_to_component': return promote(file, c.ids || file.selection, { name: c.name, theme: c.theme, save: !!c.save, projectRoot: root });
        }
        throw new Error('Unknown command: ' + c.type);
    }

    async function handle(req, res, url, respond) {
        const p = url.pathname;
        if (req.method === 'GET') {
            if (FILES[p]) return respond(200, fs.readFileSync(path.join(__dirname, FILES[p][0]), 'utf8'), FILES[p][1]);
            if (p === '/api/design/state') { const file = store.file(url.searchParams.get('fileId') || undefined); return respond(200, { files: store.list(), open: store.open, activeFileId: store.activeFileId, file, header: store.header(file), reset: M.RESET_CSS, baseFont: M.BASE_FONT }); }
            if (p.startsWith('/api/design/assets/')) { try { const a = store.asset(p.split('/').pop()); return respond(200, a.data, a.type); } catch { return respond(404, { error: 'Asset not found' }); } }
            if (p === '/api/design/events') {
                res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' }); res.write(': connected\n\n');
                const send = e => res.write('data: ' + JSON.stringify(e) + '\n\n'), timer = setInterval(() => res.write(': heartbeat\n\n'), 20000);
                store.listeners.add(send); req.on('close', () => { store.listeners.delete(send); clearInterval(timer); }); return;
            }
            if (p === '/design/mcp') return respond(405, { error: 'This MCP server sends no stream. Use POST.' });
            if (p === '/api/design/measure') { const file = store.file(url.searchParams.get('fileId') || undefined); return respond(200, await measure.page(file, url.searchParams.get('pageId') || file.activePageId)); }
            return respond(404, { error: 'Not found' });
        }
        if (req.method === 'DELETE' && p === '/design/mcp') { sessions.delete(req.headers['mcp-session-id']); return respond(200, {}); }
        if (req.method !== 'POST') return respond(405, { error: 'Use POST' });
        let body = ''; for await (const chunk of req) { body += chunk; if (body.length > 18 * 1024 * 1024) return respond(413, { error: 'Request too large' }); }
        const args = JSON.parse(body || '{}');
        if (p === '/design/mcp') {
            const batch = Array.isArray(args), replies = (await Promise.all((batch ? args : [args]).map(m => rpc(m)))).filter(Boolean);
            if (!replies.length) { res.writeHead(202); return res.end(); }
            const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
            if (!batch && args.method === 'initialize') { const id = require('node:crypto').randomUUID(); sessions.add(id); headers['Mcp-Session-Id'] = id; }
            res.writeHead(200, headers); return res.end(JSON.stringify(batch ? replies : replies[0]));
        }
        // The editor's own edits show no working indicator: that is for agents.
        if (p === '/api/design/tool') return respond(200, await call({ ...ctx, editor: !!args.editor }, args.name, args.arguments || {}));
        if (p === '/api/design/upload') { assert(typeof args.data === 'string', 'Pass data (base64)'); const ext = String(args.name || '').split('.').pop().toLowerCase(); assert(/^(png|jpe?g|gif|webp|svg|avif)$/.test(ext), 'Choose a PNG, JPEG, GIF, WebP, SVG or AVIF image'); return respond(200, { url: store.importData(Buffer.from(args.data, 'base64'), ext) }); }
        if (p === '/api/design/command') return respond(200, { result: command(args) ?? {}, state: { revision: store.file(args.fileId).revision } });
        return respond(404, { error: 'Not found' });
    }
    return { store, measure, handle, execute };
}
module.exports = { attach };
