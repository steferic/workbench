// Preloaded into every Node process of a test run (tools/test.js sets NODE_OPTIONS). It notes what the process uses,
// and at exit writes it to $DSM_TRACK_DIR/<pid>.json; the runner hashes it, and a test file whose inputs did not change
// does not run again.
//
// What counts as an input:
//   - every file that the process reads, lists or finds missing, and every module that it loads, after index.js;
//   - from the load of index.js (which reads every kit and every component): the engine (core/, tokens/, vendor/,
//     adapters/web/, index.js and the kit files that add nothing of their own), always; a kit file only when the test
//     reads the name that it adds to DSM (DSM.lfo is kits/audio-device/lfo.js); a component only when the test
//     reads it from DSM.components (a test that lists DSM.components uses them all).
'use strict';
const fs = require('fs'), path = require('path'), Module = require('module');
const DIR = process.env.DSM_TRACK_DIR;
if (DIR) {
    const ROOT = path.join(__dirname, '..', '..'), INDEX = path.join(ROOT, 'index.js'), COMPONENTS = path.join(ROOT, 'components');
    const files = new Set(), dirs = new Set(), missing = new Set();
    let loading = 0;          // > 0 while index.js loads: its reads are not inputs by themselves
    const abs = p => { try { return typeof p === 'string' || p instanceof URL ? path.resolve(String(p instanceof URL ? p.pathname : p)) : null; } catch (_) { return null; } };
    const wrap = (obj, name, kind) => {
        const f = obj[name]; if (typeof f !== 'function') return;
        obj[name] = function (p, ...rest) {
            const a = loading ? null : abs(p);
            try {
                const r = f.call(this, p, ...rest);
                if (a) (kind === 'dir' ? dirs : files).add(a);
                if (a && kind === 'probe' && r === false) missing.add(a);
                return r;
            } catch (e) { if (a && e && e.code === 'ENOENT') missing.add(a); throw e; }
        };
    };
    wrap(fs, 'readFileSync', 'file'); wrap(fs, 'readdirSync', 'dir'); wrap(fs, 'existsSync', 'probe'); wrap(fs, 'statSync', 'file');
    const readFile = fs.readFile; fs.readFile = function (p, ...rest) { const a = abs(p); if (a) files.add(a); return readFile.call(this, p, ...rest); };
    const pr = fs.promises.readFile; fs.promises.readFile = function (p, ...rest) { const a = abs(p); if (a) files.add(a); return pr.call(this, p, ...rest); };

    // The load of index.js: which file adds which name to DSM.
    const owner = new Map(), loadedByIndex = new Set(), load = Module._load;
    let DSM = null;
    Module._load = function (request, parent, ...rest) {
        let file; try { file = Module._resolveFilename(request, parent); } catch (_) { return load.call(this, request, parent, ...rest); }
        if (file === INDEX && !DSM) {
            loading++;
            try { const out = load.call(this, request, parent, ...rest); DSM = out; instrument(out); return out; } finally { loading--; }
        }
        if (!loading) return load.call(this, request, parent, ...rest);
        const before = DSM || (require.cache[path.join(ROOT, 'core/machine.js')] || {}).exports;
        const keys = before ? new Set(Object.keys(before)) : null;
        const out = load.call(this, request, parent, ...rest);
        loadedByIndex.add(file);
        const after = DSM || (require.cache[path.join(ROOT, 'core/machine.js')] || {}).exports;
        if (keys && after) for (const k of Object.keys(after)) if (!keys.has(k) && !owner.has(k)) owner.set(k, file);
        return out;
    };
    function instrument(D) {
        // A kit file under kits/ that adds names: an input only when the test reads one of them.
        const kitOwned = new Set();
        const PROJECT = process.env.DSM_PROJECT ? path.resolve(process.env.DSM_PROJECT) : null;
        for (const [k, file] of owner) {
            if (!file.startsWith(path.join(ROOT, 'kits') + path.sep) && !(PROJECT && file.startsWith(PROJECT + path.sep))) continue;
            kitOwned.add(file);
            let v = D[k];
            Object.defineProperty(D, k, { configurable: true, enumerable: true, get() { files.add(file); return v; }, set(n) { v = n; } });
        }
        // Everything else that index.js loaded is the engine: always an input.
        // The component files (the DSM's and the project's: tools/sources.js), by name.
        const where = new Map(require(path.join(ROOT, 'tools/sources.js')).lists().components.map(f => [path.basename(f, '.json'), f]));
        const isComponent = f => f.endsWith('.json') && where.get(path.basename(f, '.json')) === f;
        for (const f of loadedByIndex) if (!kitOwned.has(f) && !isComponent(f)) files.add(f);
        files.add(INDEX);
        // A component is an input when the test reads it.
        const target = D.components, file = k => where.get(k) || path.join(COMPONENTS, k + '.json');
        const all = () => { dirs.add(COMPONENTS); if (D.project && D.project.dirs.components) dirs.add(D.project.dirs.components); for (const k of Object.keys(target)) files.add(file(k)); };
        D.components = new Proxy(target, {
            get(t, k) { if (typeof k === 'string' && Object.prototype.hasOwnProperty.call(t, k)) files.add(file(k)); return t[k]; },
            has(t, k) { if (typeof k === 'string') (Object.prototype.hasOwnProperty.call(t, k) ? files : missing).add(file(k)); return k in t; },
            ownKeys(t) { all(); return Reflect.ownKeys(t); },
            getOwnPropertyDescriptor(t, k) { if (typeof k === 'string' && Object.prototype.hasOwnProperty.call(t, k)) files.add(file(k)); return Reflect.getOwnPropertyDescriptor(t, k); },
        });
    }
    process.on('exit', () => {
        for (const f of Object.keys(require.cache)) if (!loadedByIndex.has(f)) files.add(f);
        for (const f of process.argv.slice(1)) { const a = abs(f); try { if (a && fs.statSync(a).isFile()) files.add(a); } catch (_) {} }
        try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(path.join(DIR, process.pid + '.json'), JSON.stringify({ files: [...files], dirs: [...dirs], missing: [...missing] })); } catch (_) {}
    });
}
