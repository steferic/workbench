// A cache on the disk for the slow checks that depend only on their inputs (Node only).
//
// DSM.explore.check and the walks of tests/model.test.js take seconds for a big device, and every test run, canvas
// sync and m4l build did them again for every component. This file keeps their results in .cache/ under a hash of all
// that they depend on: the component and the components that it holds (its children, and theirs), the tokens, the
// source of the engine (core/, tokens/, the shared kit files, index.js) and any extra text the caller gives (a test
// file). A change in any of them gives a new key, so a result is never stale; an old entry is only unused.
//
//   checked(DSM, component, options)   DSM.explore.check, through the cache: { errors, warnings }
//   memo(key, fn)                      fn() (plain data), kept under the key
//   passed(key) / pass(key)            for a test: whether this key passed before; remember that it passed
//   key(DSM, component, ...extra)      the key of a component (with its children, the tokens and the engine)
//
// DSM_NOCACHE=1 turns the cache off (every check and test runs). Delete .cache/ to start again.
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, '.cache', 'dsm');
const off = () => !!process.env.DSM_NOCACHE;
const sha = s => crypto.createHash('sha1').update(s).digest('hex');

// The files that every component's result can depend on.
const ENGINE = ['index.js', 'core', 'tokens', 'vendor', 'kits/audio-device/compose.js', 'kits/audio-device/mapping.js', 'kits/audio-device/sections.json',
    'kits/audio-device/regions', 'adapters/web/svg.js', 'tools/cache.js', 'tools/sources.js'];
let engine = null;
function engineHash() {
    if (engine) return engine;
    const h = crypto.createHash('sha1');
    const add = rel => {
        const abs = path.join(ROOT, rel); if (!fs.existsSync(abs)) return;
        if (fs.statSync(abs).isDirectory()) { for (const f of fs.readdirSync(abs).sort()) add(rel + '/' + f); return; }
        h.update(rel + '\0'); h.update(fs.readFileSync(abs)); h.update('\0');
    };
    ENGINE.forEach(add);
    return (engine = h.digest('hex'));
}

// The tokens in use (a project can load its own): hashed once per tokens object.
const tokenHashes = new WeakMap();
function tokensHash(DSM) {
    const t = DSM.tokens; if (!t || typeof t !== 'object') return '';
    if (!tokenHashes.has(t)) tokenHashes.set(t, sha(JSON.stringify(t)));
    return tokenHashes.get(t);
}

// The component and every component that it holds, by name.
function closure(DSM, component) {
    const out = [JSON.stringify(component)], seen = new Set();
    const visit = c => {
        for (const p of Object.values((c && c.parts) || {})) {
            const n = p && p.component; if (typeof n !== 'string' || seen.has(n)) continue;
            seen.add(n); const child = DSM.components && DSM.components[n];
            out.push(n + ':' + (child ? JSON.stringify(child) : 'missing')); if (child) visit(child);
        }
    };
    visit(component);
    return out.join('\n');
}

function key(DSM, component, ...extra) {
    return sha([engineHash(), tokensHash(DSM), closure(DSM, component), ...extra.map(String)].join('\n--\n'));
}

const file = k => path.join(DIR, k.slice(0, 2), k + '.json');
function read(k) { if (off()) return null; try { return JSON.parse(fs.readFileSync(file(k), 'utf8')); } catch (_) { return null; } }
function write(k, value) {
    if (off()) return;
    try {
        const f = file(k), tmp = f + '.' + process.pid + '.tmp';
        fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(tmp, JSON.stringify(value)); fs.renameSync(tmp, f);
    } catch (_) { /* a cache that cannot write only runs slower */ }
}

// DSM.explore.check through the cache. Only the errors and the warnings are kept (not the audit).
function checked(DSM, component, options) {
    if (options && options.impl) return DSM.explore.check(component, options);
    const k = key(DSM, component, 'check', JSON.stringify(options || {}));
    const hit = read(k); if (hit) return hit;
    const r = DSM.explore.check(component, options), out = { errors: r.errors, warnings: r.warnings };
    write(k, out); return out;
}

// Any result that is plain data: the value under the key k, or fn() (then kept).
function memo(k, fn) { const hit = read('m' + k); if (hit) return hit.v; const v = fn(); write('m' + k, { v }); return v; }

const passed = k => !!read('t' + k);
const pass = k => write('t' + k, { pass: true });

module.exports = { checked, key, memo, passed, pass, engineHash, off };
