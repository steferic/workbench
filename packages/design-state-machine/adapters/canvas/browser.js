'use strict';
// A headless Chromium browser that this process drives with the DevTools protocol.
// The protocol goes through a pipe (--remote-debugging-pipe), so the browser opens no port and Node needs no WebSocket.
// The --screenshot, --dump-dom and --print-to-pdf flags are not used: Brave writes no file for them in headless mode.
// The browser runs with a temporary profile, so it does not touch the profile of the person.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const FLAGS = ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--remote-debugging-pipe'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const firstLine = text => String(text).split('\n').filter(Boolean)[0] || '';

// withPage(bin, options, fn): starts the browser, gives fn one empty page, and stops the browser when fn ends.
// options: flags (more command-line flags), timeout (ms for the whole call, 30000 by default).
// The page has:
//   send(method, params)    one command of the protocol, to the page
//   size(width, height, scale)  the viewport in CSS pixels, and the device pixels for each of them
//   load(url, ms)           goes to the URL and waits for the load event and for the fonts (ms at most for each, 8000 by default)
//   evaluate(expression)    the value of a JavaScript expression; a promise is awaited
//   png()                   a Buffer: the viewport as a PNG
//   pdf()                   a Buffer: the page as a PDF, at the page size of its CSS, with no header and no footer
async function withPage(bin, options, fn) {
    const o = options || {};
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-browser-'));
    const child = spawn(bin, [...FLAGS, `--user-data-dir=${path.join(dir, 'profile')}`, ...(o.flags || []), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
    const pending = new Map(), waiting = [];
    let nextId = 0, buffer = '', stderr = '', closed = null;
    const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
    // The first failure ends every command that waits, and every later command.
    const fail = e => {
        if (closed) { return; }
        closed = e;
        for (const p of pending.values()) { p.reject(e); }
        for (const w of waiting) { w.reject(e); }
        pending.clear(); waiting.length = 0;
    };
    child.once('error', e => fail(new Error(`The browser did not start: ${e.message}`)));
    child.once('exit', code => fail(new Error(`The browser stopped (exit ${code})${stderr ? ': ' + firstLine(stderr) : ''}`)));
    child.stderr.setEncoding('utf8').on('data', s => { if (stderr.length < 4000) { stderr += s; } });
    for (const pipe of [child.stdio[3], child.stdio[4]]) { pipe.on('error', e => fail(new Error(`The pipe to the browser broke: ${e.message}`))); }
    // A message is JSON that ends with a NUL character.
    child.stdio[4].setEncoding('utf8').on('data', chunk => {
        buffer += chunk;
        for (let end = buffer.indexOf('\0'); end >= 0; end = buffer.indexOf('\0')) {
            const text = buffer.slice(0, end); buffer = buffer.slice(end + 1);
            let m; try { m = JSON.parse(text); } catch (e) { continue; }
            if (m.id !== undefined) {
                const p = pending.get(m.id); if (!p) { continue; }
                pending.delete(m.id);
                if (m.error) { p.reject(new Error(`${p.method}: ${m.error.message}`)); } else { p.resolve(m.result); }
            } else {
                for (let i = waiting.length - 1; i >= 0; i--) { if (waiting[i].method === m.method) { waiting.splice(i, 1)[0].resolve(m.params); } }
            }
        }
    });
    const command = (method, params, sessionId) => new Promise((resolve, reject) => {
        if (closed) { reject(closed); return; }
        const id = ++nextId;
        pending.set(id, { resolve, reject, method });
        child.stdio[3].write(JSON.stringify(Object.assign({ id, method, params: params || {} }, sessionId ? { sessionId } : {})) + '\0');
    });
    // The next event with this name. If it does not come in ms, the result is null.
    const event = (method, ms) => new Promise((resolve, reject) => {
        if (closed) { reject(closed); return; }
        const w = { method, reject, resolve: v => { clearTimeout(timer); resolve(v); } };
        const timer = setTimeout(() => { const i = waiting.indexOf(w); if (i >= 0) { waiting.splice(i, 1); } resolve(null); }, ms);
        waiting.push(w);
    });
    const limit = o.timeout || 30000;
    const timer = setTimeout(() => fail(new Error(`The browser did not finish in ${limit / 1000} s`)), limit);
    try {
        const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
        const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true });
        const send = (method, params) => command(method, params, sessionId);
        await send('Page.enable');
        const evaluate = async expression => {
            const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
            if (r.exceptionDetails) { throw new Error(firstLine((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text)); }
            return r.result.value;
        };
        const page = {
            send, evaluate,
            size: (width, height, scale) => send('Emulation.setDeviceMetricsOverride', { width: Math.ceil(width), height: Math.ceil(height), deviceScaleFactor: scale || 1, mobile: false }),
            async load(url, ms) {
                const loaded = event('Page.loadEventFired', ms || 8000);
                loaded.catch(() => {});
                const r = await send('Page.navigate', { url });
                if (r.errorText) { throw new Error(`The browser did not load ${url}: ${r.errorText}`); }
                await loaded;
                // A font that does not arrive (no network) must not stop the picture.
                await Promise.race([evaluate('document.fonts.ready.then(() => true)'), sleep(ms || 8000)]);
            },
            png: async () => Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'),
            pdf: async () => Buffer.from((await send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true, displayHeaderFooter: false })).data, 'base64')
        };
        return await fn(page);
    } finally {
        clearTimeout(timer);
        if (closed) { child.kill('SIGKILL'); } else { command('Browser.close').catch(() => {}); }
        if (await Promise.race([exited.then(() => false), sleep(2000).then(() => true)])) { child.kill('SIGKILL'); await exited; }
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
}

module.exports = { withPage };
