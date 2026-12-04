'use strict';
// DSM Design: the editor. The server owns the files; this page shows them as DOM (a shadow root per artboard) and sends
// every edit as a tool call (the same tools as the agents) or as a command (selection, page, undo).
const $ = id => document.getElementById(id);
function el(tag, attrs = {}, kids = []) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) { if (v === undefined || v === null || v === false) continue; if (k === 'text') e.textContent = v; else if (k === 'html') e.innerHTML = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'class') e.className = v; else e.setAttribute(k, v === true ? '' : v); }
    for (const k of [].concat(kids)) if (k !== null && k !== undefined && k !== false) e.append(k);
    return e;
}
const svgIcon = (d, view = '0 0 16 16') => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', view); s.innerHTML = d; return s; };
const kebab = k => k.startsWith('--') ? k : k.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
const camel = k => k.startsWith('--') ? k : k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const px = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
function toast(message) { $('toast').textContent = message; $('toast').hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => $('toast').hidden = true, 5000); }

let S = { files: [], open: [], activeFileId: null, file: null, header: null, reset: '', baseFont: '' };
const camera = { x: 80, y: 80, zoom: 1 };
let tool = 'select', hoverId = null, space = false;
const hosts = new Map(); // artboard id → { host, label, root (shadow), signature }
const loadedFonts = new Set();

async function api(path, body) {
    const res = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({})); if (!res.ok) throw new Error(data.error || res.statusText); return data;
}
// A tool call on the open file. It returns the result; the event stream brings the new state.
async function tool$(name, args = {}) { try { const r = await api('/api/design/tool', { name, editor: true, arguments: { fileId: S.file.id, ...args } }); return r.result ?? r; } catch (e) { toast(e.message); throw e; } }
async function command(c) { try { return await api('/api/design/command', { fileId: S.file.id, ...c }); } catch (e) { toast(e.message); throw e; } }
let loading = null;
async function load(fileId) {
    const data = await api('/api/design/state' + (fileId ? '?fileId=' + encodeURIComponent(fileId) : ''));
    const switched = S.file?.id !== data.file.id || S.file?.activePageId !== data.file.activePageId;
    // The selection belongs to this page (agents only read it): a reload that started before a click must not undo the click.
    if (!switched) data.file.selection = S.file.selection.filter(id => data.file.nodes[id]);
    S = data; render();
    if (switched) restoreCamera();
}
function reload() { if (!loading) loading = Promise.resolve().then(() => load(S.file?.id)).finally(() => loading = null); return loading; }

// ── Model helpers
const N = id => S.file.nodes[id];
const page = () => S.file.pages.find(p => p.id === S.file.activePageId);
const isArtboard = n => n && n.type === 'Frame' && N(n.parent)?.type === 'Root';
const artboardOf = id => { let n = N(id); while (n && !isArtboard(n)) n = N(n.parent); return n; };
const chain = id => { const out = []; let n = N(id); while (n && n.type !== 'Root') { out.unshift(n.id); n = N(n.parent); } return out; };
const selection = () => (S.file?.selection || []).filter(id => N(id));
const kindOf = n => n.type === 'Root' ? 'Page' : isArtboard(n) ? 'Artboard' : n.type;

// ── Rendering of the artboards (real DOM in a shadow root, so the styles of the editor do not leak in)
const SAFE_TAGS = new Set(['div','span','p','h1','h2','h3','h4','h5','h6','button','a','section','header','footer','nav','main','article','aside','ul','ol','li','label','strong','em','b','i','small','code','pre','blockquote','figure','figcaption']);
function nodeElement(n) {
    let e;
    if (n.type === 'SVG') { const doc = new DOMParser().parseFromString(n.svg, 'image/svg+xml'); e = doc.documentElement.nodeName === 'svg' ? document.importNode(doc.documentElement, true) : document.createElementNS('http://www.w3.org/2000/svg', 'svg'); }
    else if (n.type === 'Image') { e = document.createElement('img'); e.src = n.src; e.alt = n.alt || ''; e.draggable = false; }
    else e = document.createElement(SAFE_TAGS.has(n.tag) ? n.tag : 'div');
    e.setAttribute('data-node-id', n.id);
    const styles = isArtboard(n) ? { display: 'flex', flexDirection: 'column', ...n.styles } : n.styles;
    for (const [k, v] of Object.entries(styles)) { if (isArtboard(n) && ['left', 'top', 'right', 'bottom', 'position'].includes(k)) continue; try { e.style.setProperty(kebab(k), String(v)); } catch {} }
    if (isArtboard(n)) e.style.setProperty('position', 'relative');
    if (n.hidden) e.style.setProperty('display', 'none', 'important');
    if (n.type === 'Text') n.text.split('\n').forEach((line, i) => { if (i) e.append(document.createElement('br')); e.append(line); });
    else if (n.type === 'Frame') for (const c of n.children) e.append(nodeElement(N(c)));
    return e;
}
const subtreeSignature = id => { const parts = []; const walk = i => { const n = N(i); parts.push(n); n.children.forEach(walk); }; walk(id); return JSON.stringify(parts) + JSON.stringify(S.file.tokens); };
function tokenCss() { return S.file.tokens.map(t => `${t.name}: ${typeof t.value === 'number' && ['fontSize','spacing','radius','container','breakpoint'].includes(t.type) ? t.value + 'px' : t.value};`).join(' '); }
function ensureFonts() {
    const fams = new Set(), resolve = v => String(v).replace(/var\(\s*(--[\w-]+)\s*\)/g, (m, name) => S.file.tokens.find(t => t.name === name)?.value ?? m);
    for (const n of Object.values(S.file.nodes)) if (n.styles?.fontFamily) for (const part of resolve(n.styles.fontFamily).split(',')) { const f = part.trim().replace(/^["']|["']$/g, ''); if (f && !/^(system-ui|sans-serif|serif|monospace|cursive|fantasy|ui-\w+|inherit|-apple-system|BlinkMacSystemFont)$/i.test(f)) fams.add(f); }
    for (const f of fams) if (!loadedFonts.has(f)) { loadedFonts.add(f); document.head.append(el('link', { rel: 'stylesheet', href: `https://fonts.googleapis.com/css?family=${encodeURIComponent(f).replace(/%20/g, '+')}:100,100i,200,200i,300,300i,400,400i,500,500i,600,600i,700,700i,800,800i,900,900i&display=swap` })); }
    document.fonts?.ready.then(() => requestAnimationFrame(drawOverlay));
}
function renderCanvas() {
    const root = N(page().rootId), alive = new Set(root.children);
    for (const [id, h] of hosts) if (!alive.has(id)) { h.host.remove(); hosts.delete(id); }
    ensureFonts();
    root.children.forEach((id, index) => {
        const n = N(id); let h = hosts.get(id);
        if (!h) {
            const host = el('div', { class: 'artboard-host', 'data-artboard': id }), label = el('div', { class: 'artboard-label' }), body = el('div', { class: 'artboard-body' });
            host.append(label, body); const shadow = body.attachShadow({ mode: 'open' });
            h = { host, label, shadow, signature: null }; hosts.set(id, h);
        }
        if ($('world').children[index] !== h.host) $('world').insertBefore(h.host, $('world').children[index] || null);
        h.host.style.left = px(n.styles.left) + 'px'; h.host.style.top = px(n.styles.top) + 'px';
        h.host.hidden = !!n.hidden;
        h.label.textContent = n.name; h.label.title = n.name;
        h.host.classList.toggle('selected', selection().includes(id));
        h.host.classList.toggle('working', S.file.working.includes(id));
        const sig = subtreeSignature(id);
        if (h.signature !== sig) {
            h.signature = sig;
            h.shadow.replaceChildren(el('style', { text: `:host{all:initial;display:block;${tokenCss()}} .stage{${S.baseFont};user-select:none;-webkit-user-select:none} [contenteditable]{user-select:text;-webkit-user-select:text} ${S.reset}` }), el('div', { class: 'stage' }, nodeElement(n)));
            h.shadow.querySelectorAll('a').forEach(a => a.removeAttribute('href'));
        }
    });
    $('empty').hidden = root.children.length > 0;
    $('viewport').style.background = page().background || '#282828';
    transform();
}
function transform() {
    $('world').style.transform = `translate(${camera.x}px,${camera.y}px) scale(${camera.zoom})`;
    for (const h of hosts.values()) { h.label.style.transform = `scale(${1 / camera.zoom})`; h.label.style.maxWidth = (h.host.offsetWidth * camera.zoom) + 'px'; }
    $('zoom-value').textContent = Math.round(camera.zoom * 100) + '%';
    drawOverlay(); saveCamera();
}
const elementOf = id => { const a = artboardOf(id); const h = a && hosts.get(a.id); return h && (id === a.id ? h.shadow.querySelector(`[data-node-id="${id}"]`) : h.shadow.querySelector(`[data-node-id="${CSS.escape(id)}"]`)); };
// The rect of a node in the coordinates of the viewport (screen pixels).
function screenRect(id) { const e = elementOf(id); if (!e) return null; const r = e.getBoundingClientRect(), v = $('viewport').getBoundingClientRect(); return { x: r.left - v.left, y: r.top - v.top, width: r.width, height: r.height }; }
// The rect of a node in world (page) coordinates.
function worldRect(id) { const r = screenRect(id); return r && { x: (r.x - camera.x) / camera.zoom, y: (r.y - camera.y) / camera.zoom, width: r.width / camera.zoom, height: r.height / camera.zoom }; }

// ── Overlay: hover, selection, handles, working indicators
function box(r, cls) { const b = el('div', { class: 'box ' + cls }); Object.assign(b.style, { left: r.x + 'px', top: r.y + 'px', width: r.width + 'px', height: r.height + 'px' }); return b; }
function drawOverlay() {
    const o = $('overlay'); if (!S.file) return; o.replaceChildren();
    for (const id of S.file.working) { const r = screenRect(id); if (r) { o.append(box({ x: r.x - 2, y: r.y - 2, width: r.width + 4, height: r.height + 4 }, 'working')); const tag = el('div', { class: 'working-tag', text: 'Agent working' }); Object.assign(tag.style, { left: r.x + 'px', top: (r.y + r.height + 8) + 'px' }); o.append(tag); } }
    const sel = selection();
    if (hoverId && !sel.includes(hoverId)) { const r = screenRect(hoverId); if (r) o.append(box(r, 'hover')); }
    if (sel.length === 1 && !isArtboard(N(sel[0]))) { const p = N(N(sel[0]).parent); if (p && p.type !== 'Root') { const r = screenRect(p.id); if (r) o.append(box(r, 'parent')); } }
    const rects = sel.map(screenRect).filter(Boolean);
    for (const r of rects) o.append(box(r, 'selected'));
    if (rects.length) {
        const all = { x: Math.min(...rects.map(r => r.x)), y: Math.min(...rects.map(r => r.y)) }; all.width = Math.max(...rects.map(r => r.x + r.width)) - all.x; all.height = Math.max(...rects.map(r => r.y + r.height)) - all.y;
        if (rects.length > 1) o.append(box(all, 'selected'));
        if (rects.length === 1 && canResize(sel[0])) for (const [k, fx, fy] of [['nw',0,0],['n',.5,0],['ne',1,0],['e',1,.5],['se',1,1],['s',.5,1],['sw',0,1],['w',0,.5]]) { const hd = el('div', { class: 'handle ' + k, 'data-handle': k }); Object.assign(hd.style, { left: (all.x + all.width * fx) + 'px', top: (all.y + all.height * fy) + 'px' }); o.append(hd); }
        const w = rects.length === 1 ? worldRect(sel[0]) : { width: all.width / camera.zoom, height: all.height / camera.zoom };
        // Paper's tag names a size that the layout sets: "1440 × Fit 4782".
        // Fill: 100%, flex-grow on the main axis of a flex parent, or stretch on its cross axis. Fit: fit-content, or no size on a frame or a text.
        const mode = axis => {
            if (rects.length !== 1) return '';
            const n = N(sel[0]), v = n.styles[axis], p = N(n.parent), flex = !!p && p.type !== 'Root' && (p.styles.display || (isArtboard(p) ? 'flex' : '')).includes('flex');
            const main = flex && ((axis === 'width') === (p.styles.flexDirection || (isArtboard(p) ? 'column' : 'row')).startsWith('row'));
            if (v === '100%' || (main && String(n.styles.flexGrow) === '1') || (flex && !main && (n.styles.alignSelf === 'stretch' || (!v && !n.styles.alignSelf && (p.styles.alignItems || 'stretch') === 'stretch')))) return 'Fill ';
            if (/fit-content|max-content/.test(v || '') || (!v && ['Frame', 'Text'].includes(n.type))) return 'Fit ';
            return '';
        };
        const tag = el('div', { class: 'size-tag', text: `${mode('width')}${Math.round(w.width)} × ${mode('height')}${Math.round(w.height)}` }); Object.assign(tag.style, { left: (all.x + all.width / 2) + 'px', top: (all.y + all.height + 8) + 'px' }); o.append(tag);
    }
}
const canResize = id => { const n = N(id); return n && !n.locked && n.type !== 'Root'; };

// ── Camera
const camKey = () => `dsm.design.camera.${S.file.id}.${S.file.activePageId}`;
function saveCamera() { try { if (S.file) localStorage.setItem(camKey(), JSON.stringify(camera)); } catch {} }
function restoreCamera() { let c = null; try { c = JSON.parse(localStorage.getItem(camKey())); } catch {} if (c && Number.isFinite(c.zoom)) { Object.assign(camera, c); transform(); } else fit(); }
function zoomTo(z, sx = $('viewport').clientWidth / 2, sy = $('viewport').clientHeight / 2) { z = Math.max(.02, Math.min(64, z)); const wx = (sx - camera.x) / camera.zoom, wy = (sy - camera.y) / camera.zoom; camera.zoom = z; camera.x = sx - wx * z; camera.y = sy - wy * z; transform(); }
function fitRects(rects, max = 1) {
    if (!rects.length) { camera.x = 80; camera.y = 80; camera.zoom = 1; return transform(); }
    const x = Math.min(...rects.map(r => r.x)), y = Math.min(...rects.map(r => r.y)), w = Math.max(...rects.map(r => r.x + r.width)) - x, h = Math.max(...rects.map(r => r.y + r.height)) - y, v = $('viewport');
    camera.zoom = Math.max(.02, Math.min(max, (v.clientWidth - 120) / w, (v.clientHeight - 120) / h)); camera.x = (v.clientWidth - w * camera.zoom) / 2 - x * camera.zoom; camera.y = (v.clientHeight - h * camera.zoom) / 2 - y * camera.zoom; transform();
}
function fit() { fitRects(N(page().rootId).children.map(worldRect).filter(Boolean)); }
function fitSelection() { const r = selection().map(worldRect).filter(Boolean); if (r.length) fitRects(r, 4); }

// ── Hit testing and selection (Paper and Figma rules: a click selects at the level of the current selection; ⌘-click selects the deepest node; a double-click goes 1 level deeper)
function hit(e) {
    const label = e.target.closest?.('.artboard-label'); if (label) return { chain: [label.parentElement.dataset.artboard], label: true };
    for (const t of e.composedPath()) if (t.nodeType === 1 && t.getAttribute?.('data-node-id')) { const id = t.getAttribute('data-node-id'); if (N(id)) return { chain: chain(id) }; }
    return null;
}
function pick(c, deep) {
    if (!c) return null;
    const locked = id => N(id).locked;
    if (deep) { for (let i = c.length - 1; i >= 0; i--) if (!locked(c[i])) return c[i]; return null; }
    const sel = selection();
    // the level of the current selection: a node in the chain whose parent is the parent of a selected node, or a selected node itself
    for (const s of sel) { const i = c.indexOf(s); if (i >= 0) return c[i]; const p = N(s)?.parent, j = c.indexOf(p); if (j >= 0 && c[j + 1]) return c[j + 1]; }
    return c.length > 1 && !locked(c[1]) ? c[1] : c[0];
}
async function select(ids, { add = false } = {}) {
    const next = add ? [...new Set(selection().filter(id => !ids.includes(id)).concat(ids.filter(id => !selection().includes(id))))] : ids;
    S.file.selection = next; renderSelection();
    await command({ type: 'select', ids: next });
}
function renderSelection() { for (const [id, h] of hosts) h.host.classList.toggle('selected', selection().includes(id)); drawOverlay(); renderLayers(); renderInspector(); }

// ── Pointer: pan, select, move, resize, marquee
const viewportPoint = e => { const v = $('viewport').getBoundingClientRect(); return { x: e.clientX - v.left, y: e.clientY - v.top }; };
const toWorld = p => ({ x: (p.x - camera.x) / camera.zoom, y: (p.y - camera.y) / camera.zoom });
function startPan(e) {
    const start = { x: e.clientX, y: e.clientY, cx: camera.x, cy: camera.y }, v = $('viewport'); v.classList.add('panning'); v.setPointerCapture(e.pointerId);
    const move = ev => { camera.x = start.cx + ev.clientX - start.x; camera.y = start.cy + ev.clientY - start.y; transform(); };
    const end = () => { v.classList.remove('panning'); v.removeEventListener('pointermove', move); v.removeEventListener('pointerup', end); };
    v.addEventListener('pointermove', move); v.addEventListener('pointerup', end);
}
$('viewport').addEventListener('pointerdown', async e => {
    if (e.button === 1 || space || tool === 'hand') { e.preventDefault(); return startPan(e); }
    if (e.button !== 0) return;
    $('viewport').focus({ preventScroll: true });
    const handle = e.target.closest?.('[data-handle]');
    if (handle) return startResize(e, selection()[0], handle.dataset.handle);
    if (['frame', 'rectangle', 'text', 'artboard'].includes(tool)) return window.DesignTools?.startDraw(e, tool);
    const h = hit(e);
    // A double press (400 ms, 5 px). The dblclick event is not used: a render between the 2 clicks moves its target to the viewport.
    const now = performance.now(), last = lastPress; lastPress = { t: now, x: e.clientX, y: e.clientY };
    if (h && last && now - last.t < 400 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 5) { lastPress = null; return doublePress(h); }
    if (!h) { if (!e.shiftKey) select([]); return startMarquee(e); }
    const id = pick(h.chain, e.metaKey || e.ctrlKey);
    if (!id) return;
    if (e.shiftKey) return select([id], { add: true });
    // The drag starts now: an await here would miss a quick pointerup.
    if (!selection().includes(id)) select([id]);
    startMove(e, selection());
});
let lastPress = null;
function doublePress(h) {
    const sel = selection()[0], i = h.chain.indexOf(sel);
    if (sel && N(sel)?.type === 'Text' && i >= 0) return window.DesignTools?.editText(sel);
    if (h.label) return window.DesignTools?.renameArtboard?.(h.chain[0]);
    const next = i >= 0 ? h.chain[i + 1] : pick(h.chain, false);
    if (next) select([next]);
}
$('viewport').addEventListener('pointermove', e => {
    if (e.buttons) return;
    const h = hit(e), id = h ? pick(h.chain, e.metaKey || e.ctrlKey) : null;
    if (id !== hoverId) { hoverId = id; drawOverlay(); markLayerHover(); }
});
$('viewport').addEventListener('pointerleave', () => { if (hoverId) { hoverId = null; drawOverlay(); markLayerHover(); } });
function startMarquee(e) {
    const v = $('viewport'), start = viewportPoint(e), m = $('marquee'); let moved = false; v.setPointerCapture(e.pointerId);
    const move = ev => { const p = viewportPoint(ev); if (!moved && Math.hypot(p.x - start.x, p.y - start.y) < 3) return; moved = true; const r = { x: Math.min(p.x, start.x), y: Math.min(p.y, start.y), width: Math.abs(p.x - start.x), height: Math.abs(p.y - start.y) }; Object.assign(m.style, { left: r.x + 'px', top: r.y + 'px', width: r.width + 'px', height: r.height + 'px' }); m.hidden = false; m.rect = r; };
    const end = () => { v.removeEventListener('pointermove', move); v.removeEventListener('pointerup', end); m.hidden = true; if (!moved || !m.rect) return; const r = m.rect; m.rect = null;
        const ids = N(page().rootId).children.filter(id => { const a = screenRect(id); return a && a.x < r.x + r.width && a.x + a.width > r.x && a.y < r.y + r.height && a.y + a.height > r.y; }); select(ids, { add: e.shiftKey }); };
    v.addEventListener('pointermove', move); v.addEventListener('pointerup', end);
}
// Move: an artboard or a node with position absolute moves by left/top. A node in a flex parent changes its place among its siblings.
function startMove(e, ids) {
    const movable = ids.filter(id => !N(id).locked), v = $('viewport'), start = viewportPoint(e);
    if (!movable.length) return;
    const free = movable.filter(id => isArtboard(N(id)) || N(id).styles.position === 'absolute');
    const origin = Object.fromEntries(free.map(id => [id, { left: px(N(id).styles.left), top: px(N(id).styles.top) }]));
    const flow = movable.length === 1 && !free.length ? movable[0] : null;
    let moved = false, dropAt = null; v.setPointerCapture(e.pointerId);
    const move = ev => {
        const p = viewportPoint(ev), dx = (p.x - start.x) / camera.zoom, dy = (p.y - start.y) / camera.zoom;
        if (!moved && Math.hypot(p.x - start.x, p.y - start.y) < 4) return; moved = true;
        for (const id of free) { const n = N(id); n.styles.left = Math.round(origin[id].left + dx) + 'px'; n.styles.top = Math.round(origin[id].top + dy) + 'px'; if (isArtboard(n)) { const h = hosts.get(id); h.host.style.left = n.styles.left; h.host.style.top = n.styles.top; } else { const el = elementOf(id); if (el) { el.style.left = n.styles.left; el.style.top = n.styles.top; } } }
        if (flow) dropAt = reorderPreview(flow, p);
        drawOverlay();
    };
    const end = async () => {
        v.removeEventListener('pointermove', move); v.removeEventListener('pointerup', end); clearDropLine();
        if (!moved) return;
        if (free.length) await tool$('update_styles', { updates: free.map(id => ({ nodeIds: [id], styles: { left: N(id).styles.left, top: N(id).styles.top } })) });
        if (flow && dropAt) await tool$('move_nodes', { moves: [dropAt.before ? { nodeId: flow, before: dropAt.before } : { nodeId: flow, parentId: dropAt.parent }] });
    };
    v.addEventListener('pointermove', move); v.addEventListener('pointerup', end);
}
// The place among the siblings in a flex parent that is nearest to the pointer, shown as a line.
function reorderPreview(id, p) {
    const n = N(id), parent = N(n.parent); if (!parent || parent.type === 'Root') return null;
    const dirRow = /^row/.test(parent.styles.flexDirection || (isArtboard(parent) ? 'column' : 'row')) && (parent.styles.display || (isArtboard(parent) ? 'flex' : 'block')).includes('flex');
    const sibs = parent.children.filter(c => c !== id).map(c => ({ id: c, r: screenRect(c) })).filter(s => s.r);
    let before = null; for (const s of sibs) { const mid = dirRow ? s.r.x + s.r.width / 2 : s.r.y + s.r.height / 2; if ((dirRow ? p.x : p.y) < mid) { before = s.id; break; } }
    const pr = screenRect(parent.id), ref = before ? screenRect(before) : sibs.length ? sibs[sibs.length - 1].r : pr;
    let line = $('drop-line'); if (!line) { line = el('div', { id: 'drop-line' }); line.style.cssText = 'position:absolute;background:var(--accent);pointer-events:none;z-index:4'; $('overlay').parentElement.append(line); }
    if (dirRow) Object.assign(line.style, { left: (before ? ref.x - 1 : ref.x + ref.width) + 'px', top: pr.y + 'px', width: '2px', height: pr.height + 'px' });
    else Object.assign(line.style, { left: pr.x + 'px', top: (before ? ref.y - 1 : ref.y + ref.height) + 'px', width: pr.width + 'px', height: '2px' });
    return { before, parent: parent.id };
}
function clearDropLine() { $('drop-line')?.remove(); }
// Resize from a handle: width and height in px (and left/top for the handles on the left and top edges of a free node).
function startResize(e, id, k) {
    e.stopPropagation(); const n = N(id), v = $('viewport'), start = viewportPoint(e), r0 = worldRect(id), free = isArtboard(n) || n.styles.position === 'absolute';
    const o = { left: px(n.styles.left), top: px(n.styles.top) }; v.setPointerCapture(e.pointerId); let changed = null;
    const move = ev => {
        const p = viewportPoint(ev), dx = (p.x - start.x) / camera.zoom, dy = (p.y - start.y) / camera.zoom, s = {};
        let w = r0.width, h = r0.height;
        if (k.includes('e')) w = r0.width + dx; if (k.includes('w')) w = r0.width - dx;
        if (k.includes('s')) h = r0.height + dy; if (k.includes('n')) h = r0.height - dy;
        if (ev.shiftKey && k.length === 2) { const ratio = r0.width / r0.height; if (Math.abs(w / r0.width) > Math.abs(h / r0.height)) h = w / ratio; else w = h * ratio; }
        w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
        if (k.includes('e') || k.includes('w')) s.width = w + 'px'; if (k.includes('n') || k.includes('s')) s.height = h + 'px';
        if (free && k.includes('w')) s.left = Math.round(o.left + r0.width - w) + 'px'; if (free && k.includes('n')) s.top = Math.round(o.top + r0.height - h) + 'px';
        Object.assign(n.styles, s); changed = s;
        const target = elementOf(id); for (const [kk, vv] of Object.entries(s)) { if (isArtboard(n) && (kk === 'left' || kk === 'top')) hosts.get(id).host.style[kk] = vv; else target?.style.setProperty(kebab(kk), vv); }
        drawOverlay();
    };
    const end = async () => { v.removeEventListener('pointermove', move); v.removeEventListener('pointerup', end); if (changed) await tool$('update_styles', { updates: [{ nodeIds: [id], styles: changed }] }); };
    v.addEventListener('pointermove', move); v.addEventListener('pointerup', end);
}

// Wheel: pinch (ctrlKey) or ⌘ + wheel zooms; a plain scroll pans.
$('viewport').addEventListener('wheel', e => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? $('viewport').clientHeight : 1, dx = e.deltaX * unit, dy = e.deltaY * unit;
    if (e.ctrlKey || e.metaKey) { const p = viewportPoint(e); zoomTo(camera.zoom * Math.exp(-Math.max(-50, Math.min(50, dy)) * .01), p.x, p.y); return; }
    const [x, y] = e.shiftKey && !dx ? [dy, 0] : [dx, dy]; camera.x -= x; camera.y -= y; transform();
}, { passive: false });
new ResizeObserver(() => drawOverlay()).observe($('viewport'));

// ── Layers panel
const expanded = (() => { try { return new Set(JSON.parse(localStorage.getItem('dsm.design.layers') || '[]')); } catch { return new Set(); } })();
const saveExpanded = () => { try { localStorage.setItem('dsm.design.layers', JSON.stringify([...expanded].slice(-500))); } catch {} };
const ICONS = {
    Artboard: '<path d="M5.5 2v12M10.5 2v12M2 5.5h12M2 10.5h12" fill="none"/>',
    Frame: '<rect x="2.5" y="2.5" width="11" height="11" rx="1.5" fill="none"/>',
    row: '<rect x="2.5" y="3" width="4.5" height="10" rx="1" fill="none"/><rect x="9" y="3" width="4.5" height="10" rx="1" fill="none"/>',
    column: '<rect x="2.5" y="3" width="11" height="4.25" rx="1" fill="none"/><rect x="2.5" y="8.75" width="11" height="4.25" rx="1" fill="none"/>',
    Text: '<path d="M3.5 4V3h9v1M8 3v10M6 13h4" fill="none"/>',
    Image: '<rect x="2.5" y="3" width="11" height="10" rx="1.5" fill="none"/><circle cx="6" cy="6.5" r="1.1"/><path d="M3 12l3.5-3.5 2.5 2.5 1.5-1.5 2.5 2.5" fill="none"/>',
    SVG: '<path d="M3 13c2-7 8-7 10-10" fill="none"/><rect x="1.8" y="11.8" width="2.4" height="2.4" rx=".5"/><rect x="11.8" y="1.8" width="2.4" height="2.4" rx=".5"/>',
    eye: '<path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" fill="none"/><circle cx="8" cy="8" r="2" fill="none"/>',
    eyeOff: '<path d="M2.5 2.5l11 11M6.4 4A6.4 6.4 0 0 1 8 3.5C12.1 3.5 14.5 8 14.5 8a12 12 0 0 1-1.9 2.5M4.3 5.3C2.5 6.5 1.5 8 1.5 8S3.9 12.5 8 12.5c1 0 1.9-.3 2.7-.7" fill="none"/>',
    lock: '<rect x="3.5" y="7" width="9" height="6.5" rx="1.5" fill="none"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" fill="none"/>',
    unlock: '<rect x="3.5" y="7" width="9" height="6.5" rx="1.5" fill="none"/><path d="M5.5 7V5a2.5 2.5 0 0 1 4.8-1" fill="none"/>',
    page: '<path d="M3 13l2.6-.6 7-7a1.4 1.4 0 0 0-2-2l-7 7z" fill="none"/><path d="M2.5 2.5h4M2.5 2.5v4" fill="none"/>',
    check: '<path d="M3 8.5l3 3 7-7" fill="none"/>'
};
// Paper's layer icons: "Aa" for a text, 2 bars for a flex frame (stacked for a column, side by side for a row), also for an artboard.
const layerIcon = n => {
    if (n.type === 'Text') return el('span', { class: 'aa', text: 'Aa' });
    const flex = n.type === 'Frame' && (n.styles.display || (isArtboard(n) ? 'flex' : '')).includes('flex'), dir = n.styles.flexDirection || (isArtboard(n) ? 'column' : 'row');
    const k = flex ? (/^column/.test(dir) ? 'column' : 'row') : n.type; const s = svgIcon(ICONS[k] || ICONS.Frame); s.classList.add('layer-icon'); return s;
};
function renderLayers() {
    if (!S.file) return;
    const host = $('layers'), sel = new Set(selection()), rows = [], scrollTop = host.scrollTop;
    for (const id of sel) for (const a of chain(id).slice(0, -1)) expanded.add(a);
    const walk = (id, depth) => {
        const n = N(id), open = expanded.has(id), kids = n.type === 'Frame' ? n.children : [];
        const row = el('div', { class: 'layer' + (isArtboard(n) ? ' artboard' : '') + (sel.has(id) ? ' selected' : '') + (n.hidden ? ' hidden-layer' : '') + (S.file.working.includes(id) ? ' working' : ''), role: 'treeitem', 'aria-level': depth + 1, 'aria-selected': String(sel.has(id)), 'data-id': id, ...(kids.length ? { 'aria-expanded': String(open) } : {}) });
        row.style.paddingLeft = (4 + depth * 14) + 'px';
        const chev = el('button', { class: 'chevron' + (kids.length ? open ? ' open' : '' : ' none'), 'aria-label': open ? 'Collapse' : 'Expand', tabindex: -1, onclick: ev => { ev.stopPropagation(); open ? expanded.delete(id) : expanded.add(id); saveExpanded(); renderLayers(); } });
        const name = el('span', { class: 'name', text: n.name });
        const flags = el('span', { class: 'flags' }, [
            el('button', { class: n.locked ? 'on' : '', title: n.locked ? 'Unlock' : 'Lock', onclick: ev => { ev.stopPropagation(); command({ type: 'set_flags', ids: [id], locked: !n.locked }); } }, svgIcon(n.locked ? ICONS.lock : ICONS.unlock)),
            el('button', { class: n.hidden ? 'on' : '', title: n.hidden ? 'Show' : 'Hide', onclick: ev => { ev.stopPropagation(); command({ type: 'set_flags', ids: [id], hidden: !n.hidden }); } }, svgIcon(n.hidden ? ICONS.eyeOff : ICONS.eye))
        ]);
        row.append(chev, layerIcon(n), name, flags);
        row.addEventListener('click', ev => select([id], { add: ev.shiftKey || ev.metaKey }));
        row.addEventListener('dblclick', ev => { ev.stopPropagation(); renameInline(name, n.name, value => tool$('rename_nodes', { updates: [{ nodeId: id, name: value }] })); });
        row.addEventListener('pointerenter', () => { hoverId = id; drawOverlay(); });
        row.addEventListener('pointerleave', () => { if (hoverId === id) { hoverId = null; drawOverlay(); } });
        rows.push(row);
        if (open) for (const c of kids) walk(c, depth + 1);
    };
    for (const id of N(page().rootId).children) walk(id, 0);
    host.replaceChildren(...rows); host.scrollTop = scrollTop;
    const first = host.querySelector('.layer.selected'); if (first && renderLayers.scrollTo !== selection().join()) { first.scrollIntoView({ block: 'nearest' }); renderLayers.scrollTo = selection().join(); }
}
function markLayerHover() { for (const r of $('layers').children) r.style.boxShadow = r.dataset.id === hoverId ? 'inset 0 0 0 1px var(--accent)' : ''; }
function renameInline(span, value, save) {
    const input = el('input', { value }); span.replaceChildren(input); input.focus(); input.select();
    let done = false; const finish = ok => { if (done) return; done = true; const v = input.value.trim(); if (ok && v && v !== value) save(v); else span.textContent = value; };
    input.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', e => e.stopPropagation()); input.addEventListener('dblclick', e => e.stopPropagation());
}
$('layers').addEventListener('keydown', e => {
    const sel = selection()[0]; if (!sel) return;
    const rows = [...$('layers').children], i = rows.findIndex(r => r.dataset.id === sel);
    if (e.key === 'ArrowDown' && rows[i + 1]) { e.preventDefault(); select([rows[i + 1].dataset.id]); }
    if (e.key === 'ArrowUp' && rows[i - 1]) { e.preventDefault(); select([rows[i - 1].dataset.id]); }
    if (e.key === 'ArrowRight' && N(sel).children.length) { e.preventDefault(); expanded.add(sel); saveExpanded(); renderLayers(); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); if (expanded.has(sel)) { expanded.delete(sel); saveExpanded(); renderLayers(); } else if (N(N(sel).parent)?.type !== 'Root') select([N(sel).parent]); }
});

// ── Pages, tabs, file name
function renderPages() {
    $('pages').replaceChildren(...S.file.pages.map(p => p.type === 'divider' ? el('li', { class: 'divider-item' }) : (() => {
        const name = el('span', { class: 'name', text: p.name }), active = p.id === S.file.activePageId;
        const li = el('li', { class: active ? 'active' : '', role: 'option', 'aria-selected': String(active) }, [Object.assign(svgIcon(ICONS.page), { classList: 'page-icon' }), name, active ? Object.assign(svgIcon(ICONS.check), { classList: 'check' }) : null]);
        li.querySelector('svg').classList.add('page-icon');
        li.addEventListener('click', () => { if (!active) command({ type: 'set_active_page', pageId: p.id }).then(() => load(S.file.id)); });
        li.addEventListener('dblclick', () => renameInline(name, p.name, v => tool$('update_pages', { updates: [{ pageId: p.id, name: v }] })));
        return li;
    })()));
}
function renderTabs() {
    $('file-tabs').replaceChildren(...S.open.map(id => S.files.find(f => f.id === id)).filter(Boolean).map(f => {
        const close = el('span', { class: 'close', title: 'Close', text: '×', onclick: async ev => { ev.stopPropagation(); await command({ type: 'close_file', fileId: f.id }); load(); } });
        return el('button', { class: 'tab file' + (f.id === S.file.id ? ' active' : ''), role: 'tab', 'aria-selected': String(f.id === S.file.id), title: f.name, onclick: async () => { if (f.id !== S.file.id) { await command({ type: 'open_file', fileId: f.id }); load(f.id); } } }, [svgIcon('<path d="M3 2.5h6.5L13 6v7.5H3z" fill="none"/><path d="M9.5 2.5V6H13" fill="none"/>'), el('span', { text: f.name }), close]);
    }));
    $('file-name').textContent = S.file.name; document.title = S.file.name + ' — DSM Design';
}
$('file-name').addEventListener('dblclick', () => renameInline($('file-name'), S.file.name, v => tool$('rename_resource', { resourceId: S.file.id, name: v })));
$('new-file').onclick = async () => { const r = await tool$('create_file', { name: 'Untitled' }); await command({ type: 'open_file', fileId: r.fileId }); load(r.fileId); };
$('add-page').onclick = async () => { const r = await tool$('create_page', {}); await command({ type: 'set_active_page', pageId: r.pageId }); load(S.file.id); };
$('pages-toggle').onclick = () => { $('pages').hidden = !$('pages').hidden; $('pages-toggle').classList.toggle('open', !$('pages').hidden); };
$('toggle-left').onclick = () => { $('app').classList.toggle('panels-hidden'); setTimeout(drawOverlay, 0); };
$('tab-design').onclick = () => showLeft('design'); $('tab-theme').onclick = () => showLeft('theme');
function showLeft(which) { $('design-panel').hidden = which !== 'design'; $('theme-panel').hidden = which !== 'theme'; $('tab-design').classList.toggle('active', which === 'design'); $('tab-theme').classList.toggle('active', which === 'theme'); $('tab-design').setAttribute('aria-selected', String(which === 'design')); $('tab-theme').setAttribute('aria-selected', String(which === 'theme')); if (which === 'theme') window.DesignTheme?.render(); }

// ── Toolbar, zoom menu, keys
function setTool(t) { tool = t; for (const b of $('toolbar').querySelectorAll('button')) b.classList.toggle('active', b.dataset.tool === t); $('viewport').classList.toggle('hand', t === 'hand'); $('viewport').classList.toggle('drawing', ['frame', 'rectangle', 'text', 'artboard'].includes(t)); }
$('toolbar').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const t = b.dataset.tool; if (t === 'image') return window.DesignTools?.pickImage(); if (['pen', 'component', 'insert'].includes(t)) return toast(t === 'pen' ? 'The pen tool is not in DSM Design yet.' : t === 'component' ? 'Components are not in DSM Design yet.' : 'Insert is not in DSM Design yet.'); setTool(t); });
$('zoom-menu').onclick = e => { const p = $('zoom-popup'), r = e.currentTarget.getBoundingClientRect(); p.hidden = !p.hidden; Object.assign(p.style, { top: (r.bottom + 4) + 'px', left: Math.max(8, r.right - 200) + 'px' }); };
$('zoom-popup').onclick = e => { const z = e.target.closest('button')?.dataset.zoom; if (!z) return; $('zoom-popup').hidden = true; ({ in: () => zoomTo(camera.zoom * 1.25), out: () => zoomTo(camera.zoom / 1.25), fit, selection: fitSelection, 100: () => zoomTo(1) })[z](); };
document.addEventListener('pointerdown', e => { if (!e.target.closest('#zoom-popup,#zoom-menu')) $('zoom-popup').hidden = true; });
$('share').onclick = () => toast('DSM Design is local. Commit the files in .dsm/design/ to share them.');
const editable = t => t.closest?.('input,textarea,select,[contenteditable=true]');
window.addEventListener('keydown', async e => {
    if (editable(e.target) || document.querySelector('dialog[open]')) return;
    const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
    if (e.code === 'Space') { space = true; $('viewport').classList.add('hand'); e.preventDefault(); return; }
    if (mod && k === 'z') { e.preventDefault(); await command({ type: e.shiftKey ? 'redo' : 'undo' }).catch(() => {}); return; }
    if (mod && k === 'y') { e.preventDefault(); await command({ type: 'redo' }).catch(() => {}); return; }
    if (mod && k === '\\') { e.preventDefault(); $('toggle-left').click(); return; }
    if (mod && (k === '=' || k === '+')) { e.preventDefault(); zoomTo(camera.zoom * 1.25); return; }
    if (mod && k === '-') { e.preventDefault(); zoomTo(camera.zoom / 1.25); return; }
    if (mod && k === '0') { e.preventDefault(); zoomTo(1); return; }
    if (mod && k === 'a') { e.preventDefault(); const s = selection()[0]; select(s && N(N(s).parent)?.type !== 'Root' ? N(N(s).parent).children : N(page().rootId).children); return; }
    if (mod && k === 'd') { e.preventDefault(); if (selection().length) { const r = await tool$('duplicate_nodes', { nodes: selection().map(id => ({ id })) }); select(r.results.map(x => x.newId)); } return; }
    if (mod && k === 'g') { e.preventDefault(); window.DesignTools?.group(e.shiftKey); return; }
    if (mod && (k === 'c' || k === 'x' || k === 'v')) return window.DesignTools?.clipboard(k, e);
    if (e.shiftKey && e.code === 'Digit1') { e.preventDefault(); fit(); return; }
    if (e.shiftKey && e.code === 'Digit2') { e.preventDefault(); fitSelection(); return; }
    if (e.shiftKey && e.code === 'Digit0') { e.preventDefault(); zoomTo(1); return; }
    if (k === 'backspace' || k === 'delete') { if (selection().length) { e.preventDefault(); const ids = selection(); S.file.selection = []; await tool$('delete_nodes', { nodeIds: ids }); } return; }
    if (k === 'escape') { if (tool !== 'select') setTool('select'); else { const s = selection()[0]; select(s && N(N(s).parent)?.type !== 'Root' ? [N(s).parent] : []); } return; }
    if (k === 'enter' && selection().length === 1) { const n = N(selection()[0]); e.preventDefault(); if (n.type === 'Text') window.DesignTools?.editText(n.id); else if (n.children.length) select(e.shiftKey ? [n.parent] : [n.children[0]]); return; }
    if (k.startsWith('arrow') && selection().length && !mod) { e.preventDefault(); return window.DesignTools?.nudge(k, e.shiftKey ? 10 : 1); }
    if (e.shiftKey && !mod && k === 'a') { e.preventDefault(); window.DesignTools?.group(false); return; }
    if (!mod && !e.altKey) { const t = { v: 'select', h: 'hand', f: 'frame', r: 'rectangle', t: 'text', a: 'artboard' }[k]; if (t) setTool(t); }
});
window.addEventListener('keyup', e => { if (e.code === 'Space') { space = false; $('viewport').classList.toggle('hand', tool === 'hand'); } });
window.addEventListener('blur', () => { space = false; });

function render() { renderTabs(); renderPages(); renderCanvas(); renderLayers(); renderInspector(); if (!$('theme-panel').hidden) window.DesignTheme?.render(); }
function renderInspector() { window.DesignInspector?.render(); }

// ── Live updates: the server sends an event for each revision; a change of this file reloads the state.
function connect() {
    const events = new EventSource('/api/design/events');
    events.onmessage = e => { const m = JSON.parse(e.data); if (m.kind === 'files' || (S.file && m.fileId === S.file.id && m.revision !== S.file.revision)) reload(); };
    events.onerror = () => {}; events.onopen = () => reload();
    // The state of the server (adapters/canvas/server.js): old server code, or browser code that changed after this page loaded.
    let loaded = null; const server = new EventSource('/api/events');
    server.addEventListener('server', e => {
        const s = JSON.parse(e.data); loaded ??= s.version;
        const notes = [...(s.version !== loaded ? [['The editor code changed after this page loaded.', el('button', { class: 'pill', text: 'Reload page', onclick: () => location.reload() })]] : []), ...(s.stale.length ? [[`The server runs old code: restart it to load ${s.stale.slice(0, 3).join(', ')}${s.stale.length > 3 ? ' and more' : ''}.`]] : [])];
        $('server-note').replaceChildren(...notes.map(([text, ...actions]) => el('p', {}, [el('span', { text }), ...actions]))); $('server-note').hidden = !notes.length;
    });
}
window.Design = { get S() { return S; }, N, page, isArtboard, artboardOf, chain, selection, select, tool$, command, load, reload, toast, el, svgIcon, kebab, camel, px, screenRect, worldRect, elementOf, camera, transform, drawOverlay, setTool, hosts, toWorld, viewportPoint, ICONS, renameInline, fit };
load().then(connect).catch(e => toast(e.message));
