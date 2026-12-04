'use strict';
// A PNG of an exported board, so that an agent can look at what it changed.
// It uses a headless Chromium browser (DSM_BROWSER, Chrome, Chromium, Brave) or rsvg-convert,
// and it tries the next one if one fails. browser.js drives the browser with the DevTools protocol,
// because Brave in headless mode writes no file for the --screenshot flag.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { withPage } = require('./browser.js');

// An image of more than about 1568 px on its long side costs tokens and gives the model no more detail.
const LONG_SIDE = 1568;
const BROWSERS = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    'google-chrome', 'chromium', 'chromium-browser',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', 'brave-browser'
];

const run = (bin, args) => new Promise((resolve, reject) => execFile(bin, args, { timeout: 15000 }, (e, stdout, stderr) => e ? reject(new Error(stderr || e.message)) : resolve(stdout)));
function onPath(name) {
    if (name.includes('/')) { return fs.existsSync(name) ? name : null; }
    for (const dir of (process.env.PATH || '').split(path.delimiter)) { const f = path.join(dir, name); if (fs.existsSync(f)) { return f; } }
    return null;
}
// The renderers that this machine has, in the order to try them.
function renderers() {
    const browsers = Array.from(new Set([process.env.DSM_BROWSER, ...BROWSERS].filter(Boolean).map(onPath).filter(Boolean)));
    const rsvg = onPath('rsvg-convert');
    return browsers.map(bin => ({ kind: 'browser', bin })).concat(rsvg ? [{ kind: 'rsvg', bin: rsvg }] : []);
}

// The size of an SVG from its width and height, or from its viewBox.
function svgSize(svg) {
    const attr = name => { const m = svg.match(new RegExp(`<svg[^>]*\\s${name}="([\\d.]+)`)); return m ? Number(m[1]) : null; };
    let w = attr('width'), h = attr('height');
    if (!w || !h) { const v = svg.match(/<svg[^>]*\sviewBox="[\d.-]+[ ,]+[\d.-]+[ ,]+([\d.]+)[ ,]+([\d.]+)"/); if (v) { w = Number(v[1]); h = Number(v[2]); } }
    if (!w || !h) { throw new Error('The SVG has no size'); }
    return { width: w, height: h };
}

// The scale that keeps the long side at LONG_SIDE or less. By default, a small board grows to 400 px on its long side, at 4 times or less.
function fit(size, scale) {
    const long = Math.max(size.width, size.height);
    const wanted = scale || Math.max(1, Math.min(4, 400 / long));
    return Math.min(wanted, LONG_SIDE / long);
}

async function png(svg, options) {
    const o = options || {};
    const list = o.renderer ? [o.renderer] : renderers();
    if (!list.length) { throw new Error('No renderer for a screenshot. Install Chrome or Chromium, or rsvg-convert, or set DSM_BROWSER.'); }
    const failed = [];
    for (const r of list) {
        try { return await render(svg, r, o.scale); } catch (e) { failed.push(`${path.basename(r.bin)}: ${e.message.split('\n')[0]}`); }
    }
    throw new Error('No renderer made a screenshot. ' + failed.join('; '));
}

async function render(svg, r, wantedScale) {
    const size = svgSize(svg), scale = fit(size, wantedScale);
    const width = Math.round(size.width * scale), height = Math.round(size.height * scale);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-shot-'));
    try {
        let data;
        if (r.kind === 'browser') {
            const file = path.join(dir, 'shot.html');
            const sized = svg.replace(/<svg\b/, `<svg style="display:block;width:${size.width}px;height:${size.height}px"`);
            fs.writeFileSync(file, `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;overflow:hidden}</style>${sized}`);
            data = await withPage(r.bin, { timeout: 15000 }, async page => { await page.size(size.width, size.height, scale); await page.load('file://' + file); return page.png(); });
        } else {
            const file = path.join(dir, 'shot.svg'), out = path.join(dir, 'shot.png');
            fs.writeFileSync(file, svg);
            await run(r.bin, ['-w', String(width), '-h', String(height), '-o', out, file]);
            if (!fs.existsSync(out)) { throw new Error('it wrote no file'); }
            data = fs.readFileSync(out);
        }
        return { mimeType: 'image/png', data: data.toString('base64'), width, height, renderer: r.kind };
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

module.exports = { png, renderers, svgSize, fit, LONG_SIDE };
