#!/usr/bin/env node
// The test runner.
//   node tools/test.js                    the full run: every tests/*.test.js whose inputs changed since it passed
//   --all                                 the full run, every file (also DSM_NOCACHE=1)
//   node tools/test.js <name> [<name>...] run the tests of these components only
//   node tools/test.js --changed [--no-full]
//                                         run the tests of the components that git shows as changed. A changed kit file
//                                         gives the devices and nodes that use it (kitUsers); a shared kit file gives the full run
//   --list                                print the test files, and do not run them
//   --project <dir>                       the tests of a project (its .dsm/project.json names them, tools/sources.js) and the
//                                         completeness and model loops over its components; records in <dir>/.cache/dsm-tests/
// The runner gives the names to the loops over every component in
// tests/completeness.test.js and tests/model.test.js with the env var DSM_ONLY=a,b.
const fs = require('fs');
const path = require('path');
const { spawnSync, execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const TESTS = path.join(ROOT, 'tests');
const LOOPS = ['completeness.test.js', 'model.test.js'];
// The DSM's tests that check every device, which a project run (--project) runs over the project's devices too.
const PROJECT_LOOPS = [...LOOPS, 'devices.test.js', 'styles.test.js'];
// A change in these directories can change every component.
const SHARED = ['core/', 'tokens/', 'kits/'];
// The kit files that build every device or node. Any other .js file of a kit serves the devices or nodes that use it.
const SHARED_KITS = /^kits\/(camera-node\/nodekit\.js|audio-device\/(compose|mapping)\.js|generative\/|visual-patterns\/|[^/]+\/[^/]+\.json$|[^/]+\/regions\/)/;
// The files that use a kit, and the rule that gives the name of the device or node of each one
const NAMED = [
    /^components\/([^/]+)\.json$/,
    /^adapters\/web\/stage\/hosts\/([^/]+)\.js$/,
    /^adapters\/max\/hosts\/([^/]+)\.js$/,
    /^tools\/devgen\/devices\/([^/]+)\.py$/,
];
const USER_DIRS = ['adapters/web/stage/hosts', 'adapters/max/hosts', 'tools/devgen/devices', 'kits/camera-node', 'kits/audio-device'];
const nameOf = p => { for (const r of NAMED) { const m = r.exec(p); if (m && !m[1].startsWith('_')) return m[1]; } return null; };

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The test files for these component names. `files` is [{ file, text }], where
// `file` is the basename. The two loop files are always in the result.
function pick(names, files) {
    const out = new Set(LOOPS.filter(l => files.some(f => f.file === l)));
    for (const { file, text } of files) {
        if (out.has(file)) continue;
        for (const n of names) {
            const word = new RegExp(`(^|[^\\w-])${escape(n)}([^\\w-]|$)`);
            const quoted = new RegExp(`(["'\`])${escape(n)}\\1`);
            if (file.startsWith(n) || word.test(text) || quoted.test(text)) { out.add(file); break; }
        }
    }
    return [...out].sort();
}

// The component names that changed paths name, the changed test files, and the
// changed paths that can change every component.
// `files` (optional) is [{ path, text }] for kitUsers; the runner reads them from the disk when it is absent.
function fromChanged(paths, files) {
    const names = new Set(), tests = new Set(), shared = [];
    const kits = {};
    for (const p of paths) {
        const n = nameOf(p); if (n) names.add(n);
        const t = /^tests\/([^/]+\.test\.js)$/.exec(p);
        if (t) tests.add(t[1]);
        if (!SHARED.some(s => p.startsWith(s))) continue;
        // A kit file that serves some devices or nodes gives their names; a shared one can change every component
        const users = p.startsWith('kits/') && (files = files || userFiles()) && kitUsers(p, files);
        if (users) { kits[p] = users; users.names.forEach(x => names.add(x)); users.tests.forEach(x => tests.add(x)); } else shared.push(p);
    }
    return { names: [...names], tests: [...tests], shared, kits };
}

// The devices and nodes that a kit file serves. `files` is [{ path, text }] (the files of USER_DIRS and the tests). A kit file
// registers names on DSM (DSM.toneDisplay = ...); a file that reads one of them uses the kit. A kit that another kit uses
// passes on the users of that kit. A kit file with the name of a device (kits/audio-device/<name>.js) serves that device.
// The result is null for a shared kit file, or a kit file that no file uses: then the caller runs everything.
function kitUsers(kit, files) {
    if (SHARED_KITS.test(kit) || !kit.endsWith('.js')) return null;
    const byPath = new Map(files.map(f => [f.path, f.text]));
    const names = new Set(), tests = new Set(), seen = new Set();
    const visit = k => {
        if (seen.has(k)) return; seen.add(k);
        const text = byPath.get(k); if (text === undefined) return;
        const own = [...text.matchAll(/\bDSM\.([A-Za-z_$][\w$]*)\s*=(?!=)/g)].map(m => m[1]);
        const base = path.basename(k, '.js');
        if (k.startsWith('kits/audio-device/')) names.add(base);
        if (!own.length) return;
        const uses = new RegExp(`\\bDSM\\.(${own.map(escape).join('|')})\\b`);
        for (const f of files) {
            if (f.path === k || !uses.test(f.text)) continue;
            if (f.path.startsWith('tests/')) { tests.add(path.basename(f.path)); continue; }
            if (f.path.startsWith('kits/')) { if (!SHARED_KITS.test(f.path)) visit(f.path); continue; }
            const n = nameOf(f.path); if (n) names.add(n);
        }
    };
    visit(kit);
    // A test that loads the kit file by its path
    const base = kit.replace(/\.js$/, '');
    for (const f of files) if (f.path.startsWith('tests/') && f.text.includes(base)) tests.add(path.basename(f.path));
    if (!names.size && !tests.size) return null;
    return { names: [...names].sort(), tests: [...tests].sort() };
}

function userFiles() {
    const out = [];
    for (const dir of [...USER_DIRS, 'tests']) {
        const abs = path.join(ROOT, dir); if (!fs.existsSync(abs)) continue;
        for (const f of fs.readdirSync(abs)) if (/\.(js|py)$/.test(f)) out.push({ path: dir + '/' + f, text: fs.readFileSync(path.join(abs, f), 'utf8') });
    }
    return out;
}

function changedPaths() {
    const run = cmd => execSync(cmd, { cwd: ROOT, encoding: 'utf8' });
    const status = run('git status --porcelain -uall').split('\n').filter(Boolean)
        .map(l => l.slice(3).split(' -> ').pop().replace(/^"|"$/g, ''));
    const diff = run('git diff --name-only HEAD').split('\n').filter(Boolean);
    return [...new Set([...status, ...diff])];
}

function distance(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
        for (let j = 1; j <= b.length; j++) {
            d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        }
    }
    return d[a.length][b.length];
}

function closeNames(name, known) {
    return known
        .map(k => ({ k, d: k.includes(name) || name.includes(k) ? 0 : distance(name, k) }))
        .filter(x => x.d <= Math.max(2, Math.floor(name.length / 3)))
        .sort((x, y) => x.d - y.d || x.k.localeCompare(y.k))
        .slice(0, 6).map(x => x.k);
}

const allTestFiles = () => fs.readdirSync(TESTS).filter(f => f.endsWith('.test.js')).sort();

// Every test file runs in its own process, several at a time; the two loop files run in shards (DSM_SHARD=k/n), so
// that a run with a cold cache (tools/cache.js) uses every core. A preload (tools/testcache/track.js, and
// tools/testcache/site/sitecustomize.py for the Python that a test starts) notes the inputs of each process: the files
// that it reads, the components and the kit names that it uses, and the engine. When a test file passes in a full run,
// the runner keeps its inputs with their size, time and hash (.cache/tests/). At the next full run, a test file whose
// inputs are all the same does not run again: its result cannot change. --all (or DSM_NOCACHE=1) runs every file.
const SHARDS = Math.max(1, Math.min(8, Math.floor(require('os').cpus().length / 2)));
// A project run (--project <dir>) keeps its records in the project (.cache/dsm-tests/), and its inputs can be files of
// the project or of the DSM.
let RECORDS = path.join(ROOT, '.cache', 'tests'), HOMES = [ROOT];
const TRACK = path.join(require('os').tmpdir(), 'dsm-track-' + process.pid);
const crypto = require('crypto');
const sha = b => crypto.createHash('sha1').update(b).digest('hex');
const counts = p => HOMES.some(h => p.startsWith(h + path.sep)) && !/[\/\\](node_modules|__pycache__|\.cache|\.git|\.dsm)[\/\\]/.test(p);
const seen = new Map();
function state(p, old) {
    if (seen.has(p)) return seen.get(p);
    let st; try { st = fs.statSync(p); } catch (_) { seen.set(p, ['absent']); return seen.get(p); }
    let out;
    if (st.isDirectory()) out = ['dir', 0, 0, sha(fs.readdirSync(p).sort().join('\n'))];
    else if (old && old[0] === 'file' && old[1] === st.size && old[2] === st.mtimeMs) out = old;
    else out = ['file', st.size, st.mtimeMs, sha(fs.readFileSync(p))];
    seen.set(p, out); return out;
}
const recordOf = id => path.join(RECORDS, id.replace(/[^\w.-]/g, '_') + '.json');
// Why a job must run, or null when its inputs did not change since it passed.
function why(id) {
    let r; try { r = JSON.parse(fs.readFileSync(recordOf(id), 'utf8')); } catch (_) { return 'not run before'; }
    for (const [p, old] of Object.entries(r.inputs)) { const now = state(p, old); if (now[0] !== old[0] || now[3] !== old[3]) return path.relative(HOMES[HOMES.length - 1], p) + ' changed'; }
    return null;
}
function runNodeTest(files, env, opts = {}) {
    const { spawn } = require('child_process');
    const jobs = [];
    // A file is a name in tests/ (the DSM's), or an absolute path (a project's test, which runs in the project).
    for (const f of files) {
        const abs = path.isAbsolute(f) ? f : path.join(TESTS, f), name = path.isAbsolute(f) ? path.basename(f) : f, cwd = path.isAbsolute(f) && opts.project ? opts.project.root : ROOT;
        if (LOOPS.includes(name) && !path.isAbsolute(f)) for (let k = 0; k < SHARDS; k++) jobs.push({ id: `${name}#${k}of${SHARDS}`, file: abs, cwd, env: { DSM_SHARD: `${k}/${SHARDS}` } });
        else jobs.push({ id: name, file: abs, cwd, env: {} });
    }
    // Only a full run keeps and uses the records (a run of some components passes for those only). A project run is
    // the full run of the project.
    const keep = (!env.DSM_ONLY || !!opts.project) && !opts.all && !process.env.DSM_NOCACHE;
    const todo = keep ? jobs.filter(j => (j.reason = why(j.id))) : jobs;
    if (opts.list) { for (const j of jobs) console.log((todo.includes(j) ? 'run   ' : 'skip  ') + j.id + (j.reason ? '  (' + j.reason + ')' : '')); return 0; }
    const t0 = Date.now(), results = [];
    const track = { NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require ${path.join(__dirname, 'testcache/track.js')}`.trim(),
        PYTHONPATH: [path.join(__dirname, 'testcache/site'), process.env.PYTHONPATH].filter(Boolean).join(path.delimiter), PYTHONDONTWRITEBYTECODE: '1' };
    const one = j => new Promise(resolve => {
        const dir = path.join(TRACK, j.id.replace(/\W/g, '_')); fs.rmSync(dir, { recursive: true, force: true });
        const p = spawn(process.execPath, ['--test', j.file], { cwd: j.cwd, env: { ...process.env, ...env, ...j.env, ...(keep ? { ...track, DSM_TRACK_DIR: dir } : {}) } });
        let out = ''; p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
        const start = Date.now();
        p.on('close', code => {
            if (code === 0 && keep) {
                const inputs = {};
                for (const n of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
                    let t; try { t = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); } catch (_) { continue; }
                    for (const q of [...t.files, ...t.dirs, ...t.missing]) if (counts(q) && !inputs[q]) { seen.delete(q); inputs[q] = state(q); }
                }
                fs.mkdirSync(RECORDS, { recursive: true }); fs.writeFileSync(recordOf(j.id), JSON.stringify({ inputs }));
            } else if (code !== 0) { try { fs.unlinkSync(recordOf(j.id)); } catch (_) {} }
            fs.rmSync(dir, { recursive: true, force: true });
            const tests = (/^ℹ tests (\d+)/m.exec(out) || [])[1] | 0;
            resolve({ j, code: code === null ? 1 : code, out, tests, secs: (Date.now() - start) / 1000 });
        });
    });
    return (async () => {
        const width = Math.max(2, require('os').cpus().length - 1); let next = 0;
        await Promise.all(Array.from({ length: Math.min(width, todo.length) }, async () => {
            while (next < todo.length) { const r = await one(todo[next++]); results.push(r); if (r.code) process.stdout.write(`\n✖ ${r.j.id}\n${r.out}\n`); }
        }));
        fs.rmSync(TRACK, { recursive: true, force: true });
        const failed = results.filter(r => r.code), slow = results.filter(r => !r.code).sort((a, b) => b.secs - a.secs).slice(0, 3);
        console.log(`${results.length - failed.length} of ${todo.length} test files passed (${results.reduce((a, r) => a + r.tests, 0)} tests)` +
            (keep ? `; ${jobs.length - todo.length} unchanged (passed before with the same inputs)` : '') + `; ${((Date.now() - t0) / 1000).toFixed(1)} s.`);
        if (slow.length) console.log('Slowest: ' + slow.map(r => `${r.j.id} ${r.secs.toFixed(1)} s`).join(', '));
        if (failed.length) console.log('Failed: ' + failed.map(r => r.j.id).join(', '));
        return failed.length ? 1 : 0;
    })();
}

function main(argv) {
    // --project <dir>: the project's own tests (its tests folder, tools/sources.js), and the completeness and model loops
    // over its components. Every process gets DSM_PROJECT (the DSM loads the project) and DSM_ROOT (where the DSM is).
    const pi = argv.indexOf('--project');
    if (pi >= 0) {
        const Sources = require('./sources.js'), project = Sources.project(argv[pi + 1]);
        if (!project || !project.dirs.tests) { console.error('--project needs a folder whose .dsm/project.json names its tests'); return 2; }
        argv = argv.slice(0, pi).concat(argv.slice(pi + 2));
        RECORDS = path.join(project.root, '.cache', 'dsm-tests'); HOMES = [ROOT, project.root];
        const flags = new Set(argv.filter(a => a.startsWith('--')));
        const own = Sources.files(project.dirs.components, '.json').map(f => path.basename(f, '.json'));
        return runNodeTest([...Sources.files(project.dirs.tests, '.test.js'), ...PROJECT_LOOPS], { DSM_PROJECT: project.root, DSM_ROOT: ROOT, DSM_ONLY: own.join(',') || ' ' },
            { project, all: flags.has('--all'), list: flags.has('--list') });
    }
    const flags = new Set(argv.filter(a => a.startsWith('--')));
    const unknownFlag = [...flags].find(f => !['--changed', '--no-full', '--list', '--all'].includes(f));
    if (unknownFlag) { console.error(`Unknown option ${unknownFlag}. Use --changed, --no-full, --all, --list or --project <dir>.`); return 2; }
    const run = (files, env) => runNodeTest(files, env, { all: flags.has('--all'), list: flags.has('--list') });
    let names = argv.filter(a => !a.startsWith('--'));
    let extraTests = [], others = [];

    if (!names.length && !flags.has('--changed')) return run(allTestFiles(), {});

    const known = Object.keys(require('../index.js').components);
    const unknown = names.filter(n => !known.includes(n));
    if (unknown.length) {
        for (const n of unknown) {
            const close = closeNames(n, known);
            console.error(`No component is named "${n}".${close.length ? ` Close names: ${close.join(', ')}.` : ''}`);
        }
        return 2;
    }

    if (flags.has('--changed')) {
        const ch = fromChanged(changedPaths());
        if (ch.shared.length) {
            console.log(`These changed files can change every component:\n  ${ch.shared.join('\n  ')}`);
            if (!flags.has('--no-full')) {
                console.log('The runner runs the full suite. Give --no-full to run only the tests of the changed components.');
                return run(allTestFiles(), {});
            }
        }
        for (const [kit, u] of Object.entries(ch.kits)) console.log(`${kit} serves: ${u.names.join(', ') || '(no device)'}${u.tests.length ? ` (tests: ${u.tests.join(', ')})` : ''}`);
        // A node or host with no components/<name>.json (a camera node) has no loop to limit, but the tests that name it run
        others = ch.names.filter(n => !known.includes(n));
        if (others.length) console.log(`No components/<name>.json, so only the tests that name them: ${others.join(', ')}`);
        names = [...new Set([...names, ...ch.names.filter(n => known.includes(n))])];
        extraTests = ch.tests;
    }

    const files = allTestFiles();
    const texts = files.map(file => ({ file, text: fs.readFileSync(path.join(TESTS, file), 'utf8') }));
    let picked = names.length ? pick(names, texts) : [];
    if (others.length) picked = picked.concat(pick(others, texts).filter(f => !LOOPS.includes(f) || names.length));
    picked = [...new Set([...picked, ...extraTests.filter(t => files.includes(t))])].sort();
    if (!picked.length) { console.log('No changed component and no changed test. Nothing to run.'); return 0; }

    console.log(`Components: ${names.length ? names.join(', ') : '(none)'}`);
    console.log(`Test files (${picked.length}):\n  ${picked.join('\n  ')}\n`);
    // With no names, DSM_ONLY is empty and the loop files cover no component.
    return run(picked, { DSM_ONLY: names.join(',') || ' ' });
}

module.exports = { pick, fromChanged, closeNames, kitUsers };

if (require.main === module) Promise.resolve(main(process.argv.slice(2))).then(code => process.exit(code));
