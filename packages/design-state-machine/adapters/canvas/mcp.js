#!/usr/bin/env node
'use strict';
// Stdio bridge to the single local editor process. Never opens a second store.
const readline = require('node:readline');
const { tools, known, WORKFLOW } = require('./tools.js');
const i = process.argv.indexOf('--url');
const base = i < 0 ? 'http://127.0.0.1:4191' : process.argv[i + 1];
const url = new URL(base);
if (!['127.0.0.1','localhost'].includes(url.hostname) || url.protocol !== 'http:') throw new Error('Use a local editor URL');
let initialized = false;
async function rpc(m) {
    const reply = result => ({ jsonrpc: '2.0', id: m.id, result });
    const error = (code, message) => ({ jsonrpc: '2.0', id: m.id ?? null, error: { code, message } });
    if (m.jsonrpc !== '2.0' || typeof m.method !== 'string') return error(-32600, 'Invalid request');
    if (m.id === undefined) return null;
    if (m.method === 'initialize') { initialized = true; return reply({ protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'dsm-canvas', version: '0.1.0' }, instructions: 'A project-local state-first design canvas. Read tool schemas: this is a Paper-shaped subset, not full compatibility. Get revision before editing; pass expectedRevision to detect conflicts. Start the canvas server first.\n' + WORKFLOW }); }
    if (m.method === 'ping') return reply({});
    if (!initialized) return error(-32000, 'Initialize first');
    if (m.method === 'tools/list') return reply({ tools });
    if (m.method !== 'tools/call') return error(-32601, 'Method not found');
    try {
        if (!known(m.params?.name)) throw new Error('Unknown tool');
        const response = await fetch(base + '/api/tool', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(m.params), signal: AbortSignal.timeout(120000) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        return reply({ content: m.params.name==='get_reference_image' ? [{type:'text',text:JSON.stringify(result.reference)},{type:'image',mimeType:result.mimeType,data:result.data}] : m.params.name==='get_screenshot' ? [{type:'text',text:JSON.stringify({nodeId:result.nodeId,name:result.name,story:result.story,width:result.width,height:result.height})},{type:'image',mimeType:result.mimeType,data:result.data}] : [{ type: 'text', text: JSON.stringify(result) }], isError: false });
    } catch (e) { return reply({ content: [{ type: 'text', text: e.message }], isError: true }); }
}
if (require.main === module) {
    const lines = readline.createInterface({ input: process.stdin });
    let queue = Promise.resolve();
    lines.on('line', line => { queue = queue.then(async () => {
        let result;
        try { result = await rpc(JSON.parse(line)); } catch { result = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }; }
        if (result) process.stdout.write(JSON.stringify(result) + '\n');
    }); });
}
module.exports = { rpc };
