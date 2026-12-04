#!/usr/bin/env node
'use strict';
// The MCP server of DSM Design, with the tools of the Paper desktop MCP server.
// Two transports: Streamable HTTP at /design/mcp on the canvas server (as Paper serves http://127.0.0.1:29979/mcp),
// and stdio (this file): a bridge that sends each call to that server. It never opens a second store.
const readline = require('node:readline');
const { tools, known, INSTRUCTIONS } = require('./tools.js');

// A JSON-RPC handler. execute(name, args) returns { result } or { text }, and { image } for a screenshot.
function handler(execute) {
    return async function rpc(m) {
        const reply = result => ({ jsonrpc: '2.0', id: m.id, result });
        const error = (code, message) => ({ jsonrpc: '2.0', id: m.id ?? null, error: { code, message } });
        if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return error(-32600, 'Invalid request');
        if (m.id === undefined) return null; // a notification
        if (m.method === 'initialize') return reply({ protocolVersion: ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'].includes(m.params?.protocolVersion) ? m.params.protocolVersion : '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'dsm-design', version: '0.1.0' }, instructions: INSTRUCTIONS });
        if (m.method === 'ping') return reply({});
        if (m.method === 'tools/list') return reply({ tools });
        if (m.method !== 'tools/call') return error(-32601, 'Method not found');
        try {
            if (!known(m.params?.name)) throw new Error('Unknown tool: ' + m.params?.name);
            const r = await execute(m.params.name, m.params.arguments || {});
            const content = [{ type: 'text', text: r.text ?? JSON.stringify(r.result) }];
            if (r.image) content.push({ type: 'image', mimeType: r.image.mimeType, data: r.image.data });
            return reply({ content });
        } catch (e) { return reply({ content: [{ type: 'text', text: e.message }], isError: true }); }
    };
}

if (require.main === module) {
    const i = process.argv.indexOf('--url'), base = i < 0 ? 'http://127.0.0.1:4191' : process.argv[i + 1], url = new URL(base);
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.protocol !== 'http:') throw new Error('Use a local editor URL');
    const rpc = handler(async (name, args) => {
        const res = await fetch(base + '/api/design/tool', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, arguments: args }), signal: AbortSignal.timeout(120000) });
        const body = await res.json(); if (!res.ok) throw new Error(body.error); return body;
    });
    const lines = readline.createInterface({ input: process.stdin }); let queue = Promise.resolve();
    lines.on('line', line => { queue = queue.then(async () => {
        let result; try { result = await rpc(JSON.parse(line)); } catch { result = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }; }
        if (result) process.stdout.write(JSON.stringify(result) + '\n');
    }); });
}
module.exports = { handler };
