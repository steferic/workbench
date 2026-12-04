#!/usr/bin/env node
// The state lab's local server. It serves the lab page and, from the
// consumer repo named by a config file, only the folders the config lists:
// built devices, scenarios, theme dumps and fonts. It listens on 127.0.0.1.
//
//   node adapters/max/lab/serve.js --config <project>/lab.config.json [--port 5174]
//
// lab.config.json (paths relative to the config file):
//   { "name": "m4l-devices", "build": "build", "scenarios": "tools/lab",
//     "themes": "../design-state-machine/adapters/max/probe",
//     "fonts": { "sans": "assets/fonts/Inter-Variable.ttf" },
//     "liveApp": "/Applications/Ableton Live 12 Suite.app" }
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const LAB = __dirname;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8', '.amxd': 'application/octet-stream', '.ttf': 'font/ttf', '.otf': 'font/otf',
    '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };

function args() {
    const a = process.argv.slice(2), out = { port: 5174 };
    for (let i = 0; i < a.length; i++) {
        if (a[i] === '--config') { out.config = path.resolve(a[++i]); }
        else if (a[i] === '--port') { out.port = Number(a[++i]); }
    }
    if (!out.config) { console.error('usage: serve.js --config <lab.config.json> [--port n]'); process.exit(2); }
    return out;
}

function loadConfig(file) {
    const c = JSON.parse(fs.readFileSync(file, 'utf8'));
    const base = path.dirname(file);
    const abs = p => (p ? path.resolve(base, p) : null);
    return {
        name: c.name || path.basename(base),
        build: abs(c.build || 'build'),
        scenarios: abs(c.scenarios),
        themes: abs(c.themes),
        fonts: Object.fromEntries(Object.entries(c.fonts || {}).map(([k, v]) => [k, abs(v)])),
        liveApp: c.liveApp || '/Applications/Ableton Live 12 Suite.app'
    };
}

function list(dir, ext) {
    if (!dir || !fs.existsSync(dir)) { return []; }
    return fs.readdirSync(dir).filter(f => f.endsWith(ext)).sort();
}

function maxDefaults(cfg) {
    const f = path.join(cfg.liveApp, 'Contents/App-Resources/Max/Max.app/Contents/Resources/C74/interfaces/maxcolors.json');
    if (!fs.existsSync(f)) { return null; }
    const roles = {};
    for (const c of JSON.parse(fs.readFileSync(f, 'utf8')).colors) { if (c.id.startsWith('live_')) { roles[c.id] = c.oncolor; } }
    return { probe: 'max-defaults', label: 'Max defaults (not a Live theme)', roles };
}

function send(res, code, body, type) {
    res.writeHead(code, { 'Content-Type': type || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(body);
}

function file(res, p) {
    fs.readFile(p, (err, data) => {
        if (err) { send(res, 404, 'not found'); return; }
        send(res, 200, data, TYPES[path.extname(p)] || 'application/octet-stream');
    });
}

// Only a file inside one of the listed folders; never a path that escapes.
function inside(dir, rel) {
    if (!dir) { return null; }
    const p = path.resolve(dir, rel);
    return p === dir || p.startsWith(dir + path.sep) ? p : null;
}

function main() {
    const opt = args();
    const cfg = loadConfig(opt.config);
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://lab');
        const p = decodeURIComponent(url.pathname);
        if (req.method !== 'GET') { send(res, 405, 'GET only'); return; }
        if (p === '/' || p === '/index.html') { file(res, path.join(LAB, 'index.html')); return; }
        if (p === '/api/config') {
            const devices = list(cfg.build, '.amxd').filter(f => f !== 'roundtrip.amxd').map(f => ({ name: f.replace(/\.amxd$/, ''), file: f }));
            const themes = list(cfg.themes, '.json').map(f => ({ name: f.replace(/\.json$/, ''), file: f }));
            send(res, 200, JSON.stringify({ name: cfg.name, devices, scenarios: list(cfg.scenarios, '.js'), themes,
                fonts: Object.fromEntries(Object.entries(cfg.fonts).map(([k, v]) => [k, `/fonts/${k}${path.extname(v)}`])) }), TYPES['.json']);
            return;
        }
        if (p === '/api/theme/max-defaults') {
            const d = maxDefaults(cfg);
            if (d) { send(res, 200, JSON.stringify(d), TYPES['.json']); } else { send(res, 404, 'no maxcolors.json'); }
            return;
        }
        const route = (prefix, dir) => (p.startsWith(prefix) ? inside(dir, p.slice(prefix.length)) : undefined);
        let hit;
        if ((hit = route('/lab/', LAB)) !== undefined) { return hit ? file(res, hit) : send(res, 403, 'no'); }
        if ((hit = route('/build/', cfg.build)) !== undefined) { return hit ? file(res, hit) : send(res, 403, 'no'); }
        if ((hit = route('/scenarios/', cfg.scenarios)) !== undefined) { return hit ? file(res, hit) : send(res, 403, 'no'); }
        if ((hit = route('/themes/', cfg.themes)) !== undefined) { return hit ? file(res, hit) : send(res, 403, 'no'); }
        if (p.startsWith('/fonts/')) {
            const key = path.basename(p).replace(/\.[^.]+$/, '');
            return cfg.fonts[key] ? file(res, cfg.fonts[key]) : send(res, 404, 'no font');
        }
        send(res, 404, 'not found');
    });
    server.listen(opt.port, '127.0.0.1', () => {
        console.log(`DSM state lab for ${cfg.name}: http://127.0.0.1:${opt.port}/`);
    });
}

if (require.main === module) { main(); }
module.exports = { loadConfig, inside };
