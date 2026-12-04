'use strict';
// Layout and pixels of a design page, from a headless Chromium (the browsers of adapters/canvas/screenshot.js,
// driven by adapters/canvas/browser.js).
// page(): the page loads, and a script in it measures every node and returns the result.
// shot(): a PNG of one node at its measured size. Results are kept for each revision of the file.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const M = require('./model.js');
const { renderers, LONG_SIDE } = require('../canvas/screenshot.js');
const { withPage } = require('../canvas/browser.js');

const browser = () => { const b = renderers().find(r => r.kind === 'browser'); if (!b) throw new Error('No Chrome or Chromium for layout and screenshots. Install one, or set DSM_BROWSER.'); return b.bin; };
const FLAGS = ['--allow-file-access-from-files'];

// The computed styles that get_computed_styles reports when they differ from the default of the element.
const PROPS = ['display','position','top','right','bottom','left','zIndex','width','height','minWidth','maxWidth','minHeight','maxHeight','flexDirection','flexWrap','alignItems','alignContent','justifyContent','alignSelf','flexGrow','flexShrink','flexBasis','gap','rowGap','columnGap','paddingTop','paddingRight','paddingBottom','paddingLeft','marginTop','marginRight','marginBottom','marginLeft','backgroundColor','backgroundImage','backgroundSize','backgroundPosition','backgroundRepeat','color','fontFamily','fontSize','fontWeight','fontStyle','lineHeight','letterSpacing','textAlign','textTransform','textDecorationLine','whiteSpace','borderTopWidth','borderRightWidth','borderBottomWidth','borderLeftWidth','borderTopStyle','borderRightStyle','borderBottomStyle','borderLeftStyle','borderTopColor','borderRightColor','borderBottomColor','borderLeftColor','borderTopLeftRadius','borderTopRightRadius','borderBottomRightRadius','borderBottomLeftRadius','boxShadow','opacity','overflow','transform','filter','backdropFilter','mixBlendMode','objectFit','fill','stroke','strokeWidth','aspectRatio'];

function fontLinks(file) {
    const fams = M.fontsUsed(file); if (!fams.length) return '';
    const weights = [100,200,300,400,500,600,700,800,900].flatMap(w => [w, w + 'i']).join(',');
    return `<link rel="stylesheet" href="https://fonts.googleapis.com/css?family=${fams.map(f => encodeURIComponent(f).replace(/%20/g, '+') + ':' + weights).join('|')}&display=block">`;
}
// The document of a page (or of only some artboards). Assets load from the assets folder as file:// URLs.
function documentOf(file, store, { pageId, artboards, offset = { x: 0, y: 0 } } = {}) {
    const page = file.pages.find(p => p.id === (pageId || file.activePageId)), rootNode = file.nodes[page.rootId];
    const ids = artboards || rootNode.children;
    let body = ids.map(id => M.html(file, id)).join('\n');
    body = body.replace(/\/api\/design\/assets\/([0-9a-f]{16}\.[a-z]+)/g, (m, n) => 'file://' + path.join(store.assets, n));
    return `<!doctype html><html><head><meta charset="utf-8">${fontLinks(file)}<style>:root{${M.tokenCss(file)}} *,*::before,*::after{box-sizing:border-box} html,body{margin:0;padding:0} body{position:relative;background:transparent;${M.BASE_FONT}} ${M.RESET_CSS} #__stage{position:absolute;left:${-offset.x}px;top:${-offset.y}px}</style></head><body><div id="__stage">${body}</div></body></html>`;
}
// An expression for the page: its value is the measurement, as JSON.
const MEASURE = props => `(async()=>{try{await document.fonts.ready}catch(e){}
const props=${JSON.stringify(props)},out={rects:{},styles:{}},probe=document.createElement('div');probe.style.cssText='position:absolute;visibility:hidden;left:-99999px';document.body.append(probe);
const defaults={};const def=tag=>{if(!defaults[tag]){const e=document.createElementNS(tag==='svg'?'http://www.w3.org/2000/svg':'http://www.w3.org/1999/xhtml',tag);probe.append(e);const cs=getComputedStyle(e);defaults[tag]=Object.fromEntries(props.map(p=>[p,cs[p]]));}return defaults[tag];};
const stage=document.getElementById('__stage').getBoundingClientRect();
for(const el of document.querySelectorAll('[data-node-id]')){const r=el.getBoundingClientRect(),id=el.dataset.nodeId||el.getAttribute('data-node-id');out.rects[id]={x:r.left-stage.left,y:r.top-stage.top,width:r.width,height:r.height};
const cs=getComputedStyle(el),d=def(el.tagName.toLowerCase()==='svg'?'svg':'div'),s={};for(const p of props){const v=cs[p];if(v!==d[p]&&v!=='')s[p]=v;}s.width=cs.width;s.height=cs.height;for(const k of ['minWidth','minHeight'])if(s[k]==='auto')delete s[k];if(s.gap!==undefined&&s.rowGap===s.columnGap&&s.rowGap===s.gap.split(' ')[0]){delete s.rowGap;delete s.columnGap;}out.styles[id]=s;}
probe.remove();return JSON.stringify(out);})()`;

class Measurer {
    constructor(store) { this.store = store; this.cache = new Map(); this.pending = new Map(); }
    // {rects: {id: {x, y, width, height}} in page coordinates, styles: {id: computed}} of a page.
    async page(file, pageId = file.activePageId) {
        const key = `${file.id}:${file.revision}:${pageId}`;
        if (this.cache.has(key)) return this.cache.get(key);
        if (!this.pending.has(key)) this.pending.set(key, this.run(file, pageId).then(r => { this.cache.set(key, r); this.pending.delete(key); if (this.cache.size > 40) this.cache.delete(this.cache.keys().next().value); return r; }, e => { this.pending.delete(key); throw e; }));
        return this.pending.get(key);
    }
    async run(file, pageId) {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-design-'));
        try {
            const page = path.join(dir, 'page.html');
            fs.writeFileSync(page, documentOf(file, this.store, { pageId }));
            const out = await withPage(browser(), { flags: FLAGS }, async p => { await p.size(1600, 1200); await p.load('file://' + page); return p.evaluate(MEASURE(PROPS)); });
            if (typeof out !== 'string') throw new Error('The layout measurement did not finish');
            return JSON.parse(out);
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
    async rect(file, nodeId) { const page = M.pageOf(file, nodeId); return (await this.page(file, page.id)).rects[nodeId]; }
    // A PNG (or a PDF) of one node. scale 1 by default; the long side stays at LONG_SIDE or less for a screenshot.
    async shot(file, nodeId, { scale = 1, format = 'png', cap = true } = {}) {
        const n = M.node(file, nodeId); if (n.type === 'Root') throw new Error('Choose a node on the page, not the page root');
        const r = await this.rect(file, nodeId); if (!r || r.width < 1 || r.height < 1) throw new Error(`Node ${nodeId} has no visible size`);
        const s = cap ? Math.min(scale, LONG_SIDE / Math.max(r.width, r.height)) : scale;
        const artboard = M.artboardOf(file, nodeId), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-design-shot-'));
        try {
            const page = path.join(dir, 'shot.html');
            const w = Math.ceil(r.width), h = Math.ceil(r.height), size = format === 'pdf' ? `<style>@page{size:${w}px ${h}px;margin:0}</style>` : '';
            fs.writeFileSync(page, documentOf(file, this.store, { pageId: M.pageOf(file, nodeId).id, artboards: [artboard.id], offset: { x: r.x, y: r.y } }).replace('</head>', size + '</head>'));
            const data = await withPage(browser(), { flags: FLAGS }, async p => { await p.size(w, h, format === 'pdf' ? 1 : s); await p.load('file://' + page); return format === 'pdf' ? p.pdf() : p.png(); });
            return { data, mimeType: format === 'pdf' ? 'application/pdf' : 'image/png', width: Math.round(w * s), height: Math.round(h * s), scale: s };
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
}
module.exports = { Measurer, documentOf, PROPS };
