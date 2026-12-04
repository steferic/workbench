#!/usr/bin/env node
'use strict';
// The project's own kits, hosts and components load with the DSM (tools/sources.js): name the project first.
if (require.main === module && process.argv.includes('--project')) process.env.DSM_PROJECT = require('node:path').resolve(process.argv[process.argv.indexOf('--project') + 1]);
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Store, ROOT } = require('./store.js');
const api = require('./tools.js');
const DSM = require('../../index.js');
function bundle() {
    const read = p => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), 'utf8');
    const classic = p => read(p).replace(/\nif \(typeof module === 'object'[^\n]*\n?/g, '\n').replace(/\(typeof require === 'function' \? require\([^)]*\) : \{\}\)/g, '{}');
    // The kits and the hosts of the DSM and of the project (tools/sources.js).
    const lists = require('../../tools/sources.js').lists(DSM.project && require('../../tools/sources.js').project(DSM.project.root));
    const kits = ['kits/audio-device/mapping.js', ...lists.kits];
    const effectsFile = require('../../tools/sources.js').effectsFile();
    const effects = effectsFile ? JSON.parse(fs.readFileSync(effectsFile, 'utf8')).effects : [];
    return [read('vendor/pmath.js').replace(/if \(typeof module === 'object'[^\n]*\n?/, ''), 'var DSM = { pm: PMATH, stageHosts: {} };',
        ...['core/machine.js','core/motion.js','core/contrast.js','core/layout.js','core/component.js','core/geometry.js','core/draw.js','core/instance.js','core/explore.js','adapters/web/svg.js','adapters/web/animator.js',...kits].map(classic),
        'DSM.projectCameraEffects = ' + JSON.stringify(Object.fromEntries(effects.map(effect => [effect.id, effect]))) + ';',
        'DSM.cameraEffects = { ...DSM.projectCameraEffects };',
        'DSM.tokens = ' + JSON.stringify(DSM.tokens) + ';', classic('kits/visual-patterns/engine.js'), read('adapters/canvas/system.js'), read('adapters/canvas/profile.js'),
        ...lists.webHosts.map(f => read(f)),
        read('adapters/web/preview-hosts.js'), read('adapters/canvas/live.js')].join('\n;\n');
}
function refreshSource(store,changes,refreshBundle){
    if(!changes.length)return {reloaded:false};
    const managed=changes.some(c=>{
        const projectData=c.root===store.root&&[store.project.components,store.project.systems,store.project.visualPatterns].some(dir=>c.path.startsWith(dir+'/'));
        const sharedComponent=c.root===ROOT&&c.path.startsWith('components/');
        if(!projectData&&!sharedComponent)return false;
        if(c.root!==store.root||!store.known.has(c.path))return true;
        const file=path.join(c.root,c.path),disk=fs.existsSync(file)?fs.readFileSync(file,'utf8'):null;
        return disk!==store.known.get(c.path);
    });
    const result=managed?store.reloadFromDisk():{};
    refreshBundle();
    const restartRequired=changes.some(c=>c.root===ROOT&&(/^(core\/|tokens\/|index\.js$|adapters\/canvas\/.*\.js$|kits\/visual-patterns\/engine\.js$)/.test(c.path))||c.root===store.root&&c.path==='.dsm/project.json');
    return {...result,reloaded:true,restartRequired};
}
// The files that the server reads once: the kits and the node options (required by Node), and the browser runtime (the bundle).
// A watcher reloads them after an edit, so that an agent does not restart the server. A change of the server's own code
// (core/, tokens/, adapters/canvas/) still needs a restart: the watcher prints that.
const HOT = /^(kits\/[^/]+\/.*\.js|adapters\/web\/(svg|animator|preview-hosts)\.js|adapters\/web\/stage\/hosts\/.*\.js|adapters\/canvas\/(live|system|profile)\.js|components\/.*\.json|dist\/camera-catalog\.json)$/;
const COLD = /^(core\/.*\.js|tokens\/.*|index\.js|adapters\/canvas\/(?!live|system|profile).*\.js|adapters\/design\/.*\.(js|json))$/;
function hotReload(store, files, rebuild, log = console.log) {
    const js = files.filter(f => f.endsWith('.js'));
    const kitsOfProject = DSM.project && DSM.project.dirs.kits;
    for (const f of js) {
        const abs = path.isAbsolute(f) ? f : path.join(ROOT, f);
        if (!require.cache[abs]) continue;
        delete require.cache[abs];
        if (f.startsWith('kits/') || (kitsOfProject && abs.startsWith(kitsOfProject + path.sep))) { try { require(abs); } catch (e) { log('hot reload: ' + f + ': ' + e.message); } }
    }
    const projectComponents = DSM.project && DSM.project.dirs.components;
    const nodes = files.some(f => /^(kits\/camera-node\/|components\/|dist\/camera-catalog)/.test(f) || (projectComponents && f.startsWith(projectComponents + path.sep)));
    let result = {};
    if (nodes) { try { result = store.reloadFromDisk(); } catch (e) { log('hot reload: the store did not reload: ' + e.message); } }
    rebuild();
    return { ...result, files };
}
// The pages of the browser. The server reads them from disk on each request: a change needs a reload of the page, not a restart.
const ASSETS = { '/': ['index.html','text/html'], '/client.js': ['client.js','text/javascript'], '/reference-inspector.js':['reference-inspector.js','text/javascript'], '/workspace.js':['workspace.js','text/javascript'], '/composition.js':['composition.js','text/javascript'], '/composer.js':['composer.js','text/javascript'], '/scenarios.js':['scenarios.js','text/javascript'], '/property-sources.js':['property-sources.js','text/javascript'], '/preview.js':['preview.js','text/javascript'], '/design-inspector.js':['design-inspector.js','text/javascript'], '/navigation.js':['navigation.js','text/javascript'], '/visuals.js':['visuals.js','text/javascript'], '/style.css': ['style.css','text/css'] };
// DSM Design (adapters/design/) has browser files of its own.
const DESIGN_ASSETS = ['design.html', 'design.js', 'inspector.js', 'tools-ui.js', 'theme.js', 'design.css'].map(f => 'adapters/design/' + f);
const BROWSER = new Set([...Object.values(ASSETS).map(([f]) => 'adapters/canvas/' + f), ...DESIGN_ASSETS]);
// A browser file that the server does not require: a change of it is not a reason to restart.
const browserOnly = f => BROWSER.has(f) && !require.cache[path.join(ROOT, f)];
const digest = s => require('node:crypto').createHash('sha1').update(s).digest('hex').slice(0, 12);
const readOrNull = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
// The code that the server runs, as it was at the start. A file that differs from it now makes the server stale: only a restart loads it.
function codeStatus() {
    const files = ['index.js', ...['core', 'tokens', 'adapters/canvas', 'adapters/design'].flatMap(dir => fs.readdirSync(path.join(ROOT, dir), { recursive: true }).map(f => dir + '/' + f.split(path.sep).join('/')))].filter(f => COLD.test(f) && !browserOnly(f));
    const start = new Map(files.map(f => [f, digest(readOrNull(path.join(ROOT, f)) ?? '')])), stale = new Set();
    return {
        stale: () => [...stale],
        // It returns true when the list of stale files changed.
        check(changed) { const before = stale.size; for (const f of changed) { if (browserOnly(f)) continue; const now = readOrNull(path.join(ROOT, f)); if (now !== null && start.get(f) === digest(now) || now === null && !start.has(f)) stale.delete(f); else stale.add(f); } return stale.size !== before || changed.some(f => stale.has(f)); }
    };
}
function clientVersion(js) { return digest(js + [...Object.values(ASSETS).map(([f]) => path.join(__dirname, f)), ...DESIGN_ASSETS.map(f => path.join(ROOT, f))].map(readOrNull).join('\0')); }
// The data of the store (design systems, visual patterns) that changed on disk and differs from what the store saved.
function changedData(store, files) { return files.filter(rel => /\.json$/.test(rel) && readOrNull(path.join(store.root, rel)) !== (store.known.has(rel) ? store.known.get(rel) : null)); }
function watchSources(store, rebuild, onReload, log = console.log, { code = codeStatus(), onStatus = () => {} } = {}) {
    let pending = new Set(), pendingData = new Set(), timer = null;
    const flush = () => {
        const files = [...pending], data = [...pendingData]; pending = new Set(); pendingData = new Set(); timer = null;
        const hot = files.filter(f => HOT.test(f) || path.isAbsolute(f)), cold = files.filter(f => COLD.test(f) && !browserOnly(f)), browser = files.filter(f => BROWSER.has(f));
        if (code.check(cold)) { const stale = code.stale(); log(stale.length ? 'restart the server: it does not reload ' + stale.join(', ') : 'the server code is the same as at the start again'); }
        let status = cold.length > 0 || browser.length > 0;
        if (hot.length) {
            const r = hotReload(store, hot, rebuild, log);
            log('hot reload: ' + hot.join(', ') + (r.revision ? ' (revision ' + r.revision + ')' : ''));
            onReload(r); status = true;
        }
        const outside = changedData(store, data);
        if (outside.length) {
            try { const r = store.reloadFromDisk(); store.dataError = null; log('reload: ' + outside.join(', ') + ' changed on disk (revision ' + r.revision + ')'); }
            catch (e) { store.dataError = outside.join(', ') + ': ' + e.message; log('reload: the store did not reload: ' + store.dataError); }
            status = true;
        } else if (data.length && store.dataError && !changedData(store, [...store.known.keys()]).length) { store.dataError = null; status = true; }
        if (status) onStatus();
    };
    const queue = () => { clearTimeout(timer); timer = setTimeout(flush, 300); };
    const watcher = fs.watch(ROOT, { recursive: true }, (type, name) => {
        if (!name) return;
        const f = name.split(path.sep).join('/');
        if (!HOT.test(f) && !COLD.test(f) && !BROWSER.has(f)) return;
        pending.add(f); queue();
    });
    // The project's kits, web hosts and components: hot, as the DSM's are.
    const own = DSM.project ? ['kits', 'hostsWeb', 'components'].map(k => DSM.project.dirs[k]).filter(d => d && fs.existsSync(d)) : [];
    const projectWatchers = own.map(dir => fs.watch(dir, { recursive: true }, (type, name) => {
        if (!name || !/\.(js|json)$/.test(name)) return;
        pending.add(path.join(dir, name)); queue();
    }));
    // The design systems and the visual patterns of the store: a file that a person or an agent edits outside the editor loads again.
    const dataWatchers = [store.project.systems, store.project.visualPatterns].map(rel => path.join(store.root, rel)).filter(d => fs.existsSync(d)).map(dir => fs.watch(dir, (type, name) => {
        if (!name || !name.endsWith('.json')) return;
        pendingData.add(path.relative(store.root, path.join(dir, name)).split(path.sep).join('/')); queue();
    }));
    return { close: () => { clearTimeout(timer); watcher.close(); for (const w of [...projectWatchers, ...dataWatchers]) w.close(); }, flush };
}
function start({ root = process.cwd(), port = 4191, watch = false } = {}) {
    const dir = path.join(root, '.dsm'); fs.mkdirSync(dir, { recursive: true });
    const lock = path.join(dir, 'editor.lock');
    if (fs.existsSync(lock)) {
        const pid = Number(fs.readFileSync(lock, 'utf8')); let alive = false;
        try { process.kill(pid, 0); alive = true; } catch {}
        if (alive) throw new Error('An editor already owns this project (PID ' + pid + '). Use its server.');
        fs.unlinkSync(lock);
    }
    fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
    let store;
    try { store = new Store(root); } catch (e) { fs.unlinkSync(lock); throw e; }
    const design = require('../design/server.js').attach({ root });
    let js = bundle(), version = clientVersion(js);
    let chat;
    const reloaders = new Set(), statusListeners = new Set(), code = watch ? codeStatus() : null;
    const status = () => ({ pid: process.pid, version, stale: code ? code.stale() : [], dataError: store.dataError || null });
    const server = http.createServer(async (req, res) => {
        const respond = (status, value, type = 'application/json') => { res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(type === 'application/json' ? JSON.stringify(value) : value); };
        try {
            // Local-only API. Reject browser requests from other origins and DNS rebinding.
            const host = req.headers.host || '';
            if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host)) return respond(403, { error: 'Local host required' });
            if (req.headers.origin && req.headers.origin !== 'http://' + host) return respond(403, { error: 'Same-origin request required' });
            const url = new URL(req.url, 'http://' + host);
            // DSM Design: the pure design section (HTML and CSS) and its MCP server (adapters/design/server.js).
            if (url.pathname === '/design' || url.pathname.startsWith('/design/') || url.pathname.startsWith('/api/design/')) return await design.handle(req, res, url, respond);
            if (req.method === 'GET') {
                if (url.pathname.startsWith('/api/project-assets/')) {
                    try { const asset=require('./project-assets').read(store.root,decodeURIComponent(url.pathname.slice('/api/project-assets/'.length))); return respond(200,asset.data,asset.type); }
                    catch { return respond(404,{error:'Preview asset not found'}); }
                }
                if (/^\/api\/references\/[^/]+\/image$/.test(url.pathname)) {const {reference,data}=require('./references').bytes(store,url.pathname.split('/')[3]);return respond(200,data,reference.mimeType);}
                if (url.pathname === '/api/chat') return respond(200, chat.snapshot());
                if (url.pathname === '/api/state') return respond(200, store.snapshot());
                if (url.pathname === '/api/components') return respond(200, { ...store.components, ...store.state.componentEdits });
                if (url.pathname === '/api/tools') return respond(200, api.tools);
                if (url.pathname === '/api/server') return respond(200, status());
                if (url.pathname === '/api/events') {
                    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
                    res.write(': connected\n\n'); const notify = revision => res.write('data: ' + revision + '\n\n'), reload = () => res.write('event: reload\ndata: 1\n\n'), server = () => res.write('event: server\ndata: ' + JSON.stringify(status()) + '\n\n');
                    store.listeners.add(notify); reloaders.add(reload); statusListeners.add(server); server(); const timer = setInterval(() => res.write(': heartbeat\n\n'), 20000);
                    req.on('close', () => { store.listeners.delete(notify); reloaders.delete(reload); statusListeners.delete(server); clearInterval(timer); }); return;
                }
                if (url.pathname === '/runtime.js') return respond(200, js, 'text/javascript');
                const asset = ASSETS[url.pathname];
                if (asset) return respond(200, fs.readFileSync(path.join(__dirname, asset[0]), 'utf8'), asset[1]);
                return respond(404, { error: 'Not found' });
            }
            if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json')) return respond(415, { error: 'Use JSON POST' });
            let body = ''; for await (const chunk of req) { body += chunk; if (body.length > 18*1024*1024) return respond(413, { error: 'Request too large' }); }
            const args = JSON.parse(body);
            if (url.pathname === '/api/chat/send') return respond(200, chat.send(args.provider,args.message,args.mode));
            if (url.pathname === '/api/chat/stop') {chat.stop();return respond(200,chat.snapshot());}
            if (url.pathname === '/api/chat/providers') return respond(200,await chat.discover());
            if (url.pathname === '/api/command') return respond(200, { result: store.dispatch(args.command, args.expectedRevision), state: store.snapshot() });
            if (url.pathname === '/api/tool') return respond(200, await api.call(store, args.name, args.arguments));
            return respond(404, { error: 'Not found' });
        } catch (e) { respond(400, { error: e.message }); }
    });
    // The CLI (tools/dsm.js) finds the server of a project by this file
    const portFile = path.join(dir, 'editor.port');
    server.on('listening', () => { try { fs.writeFileSync(portFile, String(server.address().port)); } catch {} });
    const clean = () => { if (fs.existsSync(lock) && fs.readFileSync(lock,'utf8') === String(process.pid)) { fs.unlinkSync(lock); try { fs.unlinkSync(portFile); } catch {} } };
    chat=new (require('./chat').Chat)(store,()=> 'http://127.0.0.1:'+server.address().port,{afterCode:changes=>refreshSource(store,changes,()=>{js=bundle();})});
    chat.discover().catch(()=>{});
    if (watch) { const w = watchSources(store, () => { js = bundle(); }, () => { for (const r of reloaders) r(); }, console.log, { code, onStatus: () => { version = clientVersion(js); for (const l of statusListeners) l(); } }); server.on('close', () => w.close()); }
    server.on('close',()=>chat.close());
    server.on('close', clean); server.on('error', clean);
    server.listen(port, '127.0.0.1');
    return { server, store, chat, clean };
}
if (require.main === module) {
    const arg = (key, fallback) => { const i = process.argv.indexOf(key); return i >= 0 ? process.argv[i + 1] : fallback; };
    const port = Number(arg('--port', 4191)), root = path.resolve(arg('--project', process.cwd()));
    const app = start({ root, port, watch: !process.argv.includes('--no-watch') });
    app.server.on('listening', () => console.log('DSM Canvas → http://127.0.0.1:' + app.server.address().port + '\nProject: ' + root));
    process.on('SIGINT', () => { app.chat.close(); app.clean(); process.exit(0); });
    process.on('SIGTERM', () => { app.chat.close(); app.clean(); process.exit(0); });
    process.on('exit', app.clean);
}
module.exports = { start, bundle, refreshSource, hotReload, watchSources, codeStatus, changedData, HOT, COLD };
