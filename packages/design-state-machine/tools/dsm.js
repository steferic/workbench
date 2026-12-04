#!/usr/bin/env node
'use strict';
// The canvas tools from a shell, for an agent with no MCP (Codex, a subagent). The same tools and replies as the MCP server.
//
//   node tools/dsm.js <tool> ['{"json": "arguments"}'] [--project dir] [--url http://127.0.0.1:4191] [--out file.png]
//   node tools/dsm.js list            the tools, one line each
//   node tools/dsm.js help <tool>     the arguments of one tool
//
// It sends the call to the server of the project when one runs (.dsm/editor.port), so the person sees each edit at once.
// With no server, it opens the project's store itself. An image (get_screenshot, get_reference_image) goes to a PNG file:
// the reply gives its path.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function args(argv) {
    const a = { tool: null, json: {}, project: process.cwd(), url: process.env.DSM_CANVAS_URL || null, out: null, rest: [] };
    for (let i = 0; i < argv.length; i++) {
        const v = argv[i];
        if (v === '--project') a.project = path.resolve(argv[++i]);
        else if (v === '--url') a.url = argv[++i];
        else if (v === '--out') a.out = argv[++i];
        else if (!a.tool) a.tool = v;
        else if (/^\s*\{/.test(v)) a.json = JSON.parse(v);
        else a.rest.push(v);
    }
    return a;
}

// The URL of the running server of the project, or null
function serverOf(project) {
    const dir = path.join(project, '.dsm'), lock = path.join(dir, 'editor.lock'), port = path.join(dir, 'editor.port');
    if (!fs.existsSync(lock)) return null;
    const pid = Number(fs.readFileSync(lock, 'utf8'));
    try { process.kill(pid, 0); } catch { return null; }
    if (fs.existsSync(port)) return 'http://127.0.0.1:' + Number(fs.readFileSync(port, 'utf8'));
    // A server that started before the port file: its command line has the port (server.js takes --port, 4191 by default)
    try {
        const cmd = require('node:child_process').execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
        if (/server\.js/.test(cmd)) { const m = cmd.match(/--port\s+(\d+)/); return 'http://127.0.0.1:' + (m ? m[1] : 4191); }
    } catch { /* no ps */ }
    return null;
}

async function run(a) {
    const url = a.url || serverOf(a.project);
    if (url) {
        const response = await fetch(url + '/api/tool', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: a.tool, arguments: a.json }), signal: AbortSignal.timeout(600000) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        return result;
    }
    const lock = path.join(a.project, '.dsm/editor.lock');
    if (fs.existsSync(lock)) throw new Error('A server owns this project, but its port is unknown. Pass --url.');
    const { Store } = require('../adapters/canvas/store.js');
    return require('../adapters/canvas/tools.js').call(new Store(a.project), a.tool, a.json);
}

// Compact output: one JSON line, and a long text field (a list of boards, an SVG) as plain lines after it
function print(result) {
    if (!result || typeof result !== 'object') { console.log(JSON.stringify(result)); return; }
    const long = Object.entries(result).filter(([, v]) => typeof v === 'string' && v.includes('\n'));
    const rest = Object.fromEntries(Object.entries(result).filter(([k]) => !long.some(([l]) => l === k)));
    console.log(JSON.stringify(rest));
    for (const [k, v] of long) console.log(`--- ${k}\n${v}`);
}

async function main() {
    const a = args(process.argv.slice(2));
    const { tools, known } = require('../adapters/canvas/tools.js');
    if (!a.tool || a.tool === 'list') { for (const t of tools) console.log(t.name.padEnd(24) + t.description.split('. ')[0]); return; }
    if (a.tool === 'help') {
        const t = tools.find(t => t.name === a.rest[0]); if (!t) throw new Error('Unknown tool: ' + a.rest[0]);
        console.log(t.description); console.log(JSON.stringify({ properties: t.inputSchema.properties, required: t.inputSchema.required })); return;
    }
    if (!known(a.tool)) throw new Error(`Unknown tool "${a.tool}". Run: node tools/dsm.js list`);
    const result = await run(a);
    if (result && result.data && /^image\//.test(result.mimeType || 'image/png')) {
        const out = path.resolve(a.out || path.join(os.tmpdir(), `dsm-${a.json.nodeId || a.json.referenceId || a.tool}.png`));
        fs.writeFileSync(out, Buffer.from(result.data, 'base64'));
        const { data, ...rest } = result;
        print({ ...rest, png: out });
        return;
    }
    print(result);
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { args, serverOf, print };
