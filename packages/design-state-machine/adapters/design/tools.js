'use strict';
// The MCP tools of DSM Design: the names, the schemas and the behaviour of the Paper desktop MCP server (paper-tools.json).
// call(ctx, name, args) returns { result } (JSON for a text reply) and, for an image, { image: { mimeType, data } }.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const M = require('./model.js');
const H = require('./html.js');

const tools = require('./paper-tools.json');
const known = name => tools.some(t => t.name === name);
const assert = (ok, message) => { if (!ok) throw new Error(message); };
const ICONS = ['arrow','padlock','check','cross','info','question','design','vector','images','table','presentation','blueprint','swatches','bar-chart','line-chart','pie-chart','paper'];
const glob = (pattern, s) => new RegExp('^' + String(pattern).split('*').map(p => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$', 'i').test(String(s));
const round = v => v == null ? null : Math.round(v * 100) / 100;

// The world rect of each node of a page, or {} when no browser can measure it (then sizes and positions are null, as in Paper for an inactive page).
async function rects(ctx, file, pageId) { try { return (await ctx.measure.page(file, pageId)).rects; } catch (e) { ctx.log?.('design layout: ' + e.message); return {}; } }
async function styles(ctx, file, pageId) { return (await ctx.measure.page(file, pageId)).styles; }
const pageOfId = (file, pageId) => { const p = pageId ? file.pages.find(p => p.id === pageId) : file.pages.find(p => p.id === file.activePageId); assert(p && p.type === 'page', `Page ${pageId} does not exist. Call get_basic_info to list the pages.`); return p; };
function position(file, n, r) {
    const parent = file.nodes[n.parent], pr = parent && parent.type !== 'Root' ? r[parent.id] : { x: 0, y: 0 };
    const me = r[n.id];
    return { worldX: me ? round(me.x) : null, worldY: me ? round(me.y) : null, x: me && pr ? round(me.x - pr.x) : null, y: me && pr ? round(me.y - pr.y) : null, width: me ? round(me.width) : null, height: me ? round(me.height) : null };
}
const brief = (file, n, r) => ({ id: n.id, name: n.name, component: M.isArtboard(file, n) ? 'Artboard' : n.type, childCount: n.children.length, ...position(file, n, r) });

// Mark the artboards that a write touches: the canvas shows a working indicator on them until finish_working_on_nodes.
function working(file, ids) { for (const id of ids) { const a = file.nodes[id] && (M.isArtboard(file, file.nodes[id]) ? file.nodes[id] : M.artboardOf(file, id)); if (a && !file.working.includes(a.id)) file.working.push(a.id); } }

function validStyles(input) {
    assert(input && typeof input === 'object' && !Array.isArray(input), 'styles must be an object of camelCase CSS properties');
    const out = {};
    for (const [k, v] of Object.entries(input)) {
        assert(/^(--)?[a-zA-Z][\w-]*$/.test(k) && !['__proto__', 'constructor', 'prototype'].includes(k), `Invalid style name: ${k}`);
        assert(v === null || typeof v === 'string' || typeof v === 'number', `Style ${k} must be a string or a number`);
        if (v !== null) assert(H.safeValue(v), `Style ${k} has a value that is not allowed`);
        out[k.includes('-') && !k.startsWith('--') ? H.camel(k) : k] = v;
    }
    return out;
}
const UNITLESS = new Set(['opacity','zIndex','fontWeight','flexGrow','flexShrink','flex','order','lineHeight','aspectRatio','zoom']);
const cssValue = (k, v) => typeof v === 'number' && !UNITLESS.has(k) ? v + 'px' : String(v);

// The best empty spot for a new artboard: to the right of the others, 80 px apart, on the top line.
function placement(file, pageId, r, skip) {
    const page = pageOfId(file, pageId), boards = file.nodes[page.rootId].children.filter(id => id !== skip).map(id => file.nodes[id]);
    if (!boards.length) return { left: 0, top: 0 };
    const box = b => r[b.id] || { x: parseFloat(b.styles.left) || 0, y: parseFloat(b.styles.top) || 0, width: parseFloat(b.styles.width) || 0, height: parseFloat(b.styles.height) || 0 };
    const right = Math.max(...boards.map(b => box(b).x + box(b).width)), top = Math.min(...boards.map(b => box(b).y));
    return { left: Math.round(right + 80), top: Math.round(top) };
}

// Colours as rgba numbers, so that "#ccc" matches "rgb(204, 204, 204)".
function rgba(c) {
    const s = String(c).trim().toLowerCase(); let m;
    if ((m = s.match(/^#([\da-f]{3,8})$/))) { let h = m[1]; if (h.length <= 4) h = [...h].map(x => x + x).join(''); const n = parseInt(h.slice(0, 6), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255, h.length === 8 ? Math.round(parseInt(h.slice(6), 16) / 2.55) / 100 : 1].join(','); }
    if ((m = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/))) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4]].map((v, i) => i < 3 ? Math.round(v) : Math.round(v * 100) / 100).join(',');
    if (s === 'white') return '255,255,255,1'; if (s === 'black') return '0,0,0,1'; if (s === 'transparent') return '0,0,0,0';
    return null;
}
function valueMatches(pattern, value, file) {
    const p = String(pattern).trim(), v = String(value);
    const token = p.match(/^(?:var\()?\s*(--[\w*-]+)\s*\)?$/);
    if (token) return [...v.matchAll(/var\(\s*(--[\w-]+)/g)].map(m => m[1]).find(name => glob(token[1], name)) ? `var(${token[1].includes('*') ? v.match(/var\(\s*(--[\w-]+)/)[1] : token[1]})` : null;
    if (p.includes('*')) return glob(p, v) ? v : null;
    if (v.trim() === p) return v;
    const want = rgba(p);
    if (want) {
        for (const frag of v.match(/#[\da-f]{3,8}\b|rgba?\([^)]*\)|var\(\s*--[\w-]+\s*\)/gi) || []) {
            const resolved = frag.startsWith('var(') ? M.resolveVars(file, frag) : frag;
            if (rgba(resolved) === want) return frag;
        }
    }
    return null;
}

function fontInfo(names) {
    const dirs = ['/System/Library/Fonts', '/System/Library/Fonts/Supplemental', '/Library/Fonts', path.join(os.homedir(), 'Library/Fonts'), '/usr/share/fonts', path.join(os.homedir(), '.fonts')];
    const local = []; for (const d of dirs) { try { local.push(...fs.readdirSync(d, { recursive: true }).map(String)); } catch {} }
    const GENERIC = ['system-ui','sans-serif','serif','monospace','cursive','fantasy','ui-sans-serif','ui-serif','ui-monospace','ui-rounded','-apple-system'];
    const WEBSAFE = ['Arial','Helvetica','Helvetica Neue','Times New Roman','Times','Georgia','Courier New','Courier','Verdana','Tahoma','Trebuchet MS','Impact','Menlo','Monaco','SF Pro','SF Mono','Avenir','Avenir Next','Futura','Gill Sans','Optima','Palatino','Baskerville','Didot','American Typewriter'];
    return Promise.all(names.map(async name => {
        const key = String(name).toLowerCase().replace(/\s+/g, '');
        if (GENERIC.includes(String(name).toLowerCase())) return { familyName: name, available: true, sources: ['css-generic'], weights: { normal: [400, 700] } };
        const files = local.filter(f => path.basename(f).toLowerCase().replace(/[\s_-]+/g, '').startsWith(key));
        let google = null;
        try {
            const r = await fetch(`https://fonts.googleapis.com/css?family=${encodeURIComponent(name).replace(/%20/g, '+')}:100,100i,200,200i,300,300i,400,400i,500,500i,600,600i,700,700i,800,800i,900,900i`, { headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/130 Safari/537.36' }, signal: AbortSignal.timeout(6000) });
            if (r.ok) { const css = await r.text(); const faces = [...css.matchAll(/@font-face\s*{([^}]*)}/g)].map(m => ({ weight: Number(m[1].match(/font-weight:\s*(\d+)/)?.[1] || 400), style: m[1].match(/font-style:\s*(\w+)/)?.[1] || 'normal' })); google = [...new Map(faces.map(f => [f.weight + f.style, f])).values()].sort((a, b) => a.weight - b.weight || a.style.localeCompare(b.style)); }
        } catch {}
        const websafe = WEBSAFE.some(w => w.toLowerCase() === String(name).toLowerCase());
        const available = !!(files.length || google?.length || websafe);
        const grouped = list => list.reduce((o, f) => ((o[f.style] ||= []).push(f.weight), o), {});
        return { familyName: name, available, sources: [...(files.length ? ['local'] : []), ...(google?.length ? ['google-fonts'] : []), ...(websafe && !files.length ? ['system'] : [])], weights: grouped(google?.length ? google : files.length || websafe ? [{ weight: 400, style: 'normal' }, { weight: 700, style: 'normal' }] : []), ...(files.length ? { localFiles: files.slice(0, 12).map(f => path.basename(f)) } : {}), ...(available ? {} : { note: 'Not found on this machine or on Google Fonts. Choose another family.' }) };
    }));
}

const GUIDES = (() => { try { return fs.readFileSync(path.join(__dirname, 'guide.md'), 'utf8'); } catch { return ''; } })();
function guide(topic) {
    const sections = Object.fromEntries(GUIDES.split(/^<!-- topic: ([\w-]+) -->$/m).slice(1).reduce((a, x, i, all) => i % 2 ? a : [...a, [x, all[i + 1].trim()]], []));
    assert(sections[topic], `Unknown guide topic. Topics: ${Object.keys(sections).join(', ')}`);
    return sections[topic];
}

async function call(ctx, name, a = {}) {
    const store = ctx.store;
    assert(known(name), `Unknown tool: ${name}`);
    if (name === 'get_guide') return { text: guide(a.topic) };
    if (name === 'list_resources') { const all = store.list(), limit = Math.max(1, Math.min(200, a.limit || 50)); return { result: { items: all.slice(0, limit), ...(all.length > limit ? { truncated: true } : {}) } }; }
    if (name === 'create_file') { const f = store.create({ name: a.name, cloneFileId: a.cloneFileId }); return { result: { fileId: f.id, name: f.name } }; }
    if (name === 'rename_resource') return { result: store.rename(a.resourceId, a.name) };
    if (name === 'open_file') { const f = store.openFile(a.fileId, a.pageId); return call(ctx, 'get_basic_info', { fileId: f.id }); }

    const file = store.file(a.fileId), header = store.header(file), reply = result => ({ result: { file: header, ...result } });
    const mutate = (fn, ids = []) => store.mutate(file.id, f => { const r = fn(f); if (!ctx.editor) working(f, ids.concat(r?.__touched || [])); if (r && r.__touched) delete r.__touched; return r; });

    switch (name) {
    case 'get_basic_info': {
        const page = pageOfId(file, a.pageId), r = await rects(ctx, file, page.id), root = file.nodes[page.rootId];
        const nodeCount = M.descendants(file, page.rootId).length;
        return reply({ page: { id: page.id, name: page.name, rootNodeId: page.rootId, isActive: page.id === file.activePageId }, pages: file.pages.map(p => p.type === 'divider' ? { type: 'divider', id: p.id } : { type: 'page', id: p.id, name: p.name, ...(p.icon ? { icon: p.icon } : {}), rootNodeId: p.rootId, ...(p.id === file.activePageId ? { isActive: true } : {}) }), nodeCount,
            artboards: root.children.map(id => { const n = file.nodes[id], p = position(file, n, r); return { id, name: n.name, worldX: p.worldX ?? (parseFloat(n.styles.left) || 0), worldY: p.worldY ?? (parseFloat(n.styles.top) || 0), width: p.width, height: p.height, childCount: n.children.length }; }),
            fontFamilies: M.fontsUsed(file), tokens: file.tokens.map(t => `${t.name}: ${t.value}`) });
    }
    case 'get_selection': {
        const r = file.selection.length ? await rects(ctx, file, M.pageOf(file, file.selection[0])?.id) : {};
        return reply({ selection: file.selection.filter(id => file.nodes[id]).map(id => { const n = file.nodes[id], ab = M.artboardOf(file, id); return { ...brief(file, n, r), artboardId: ab?.id ?? null, artboardName: ab?.name ?? null }; }) });
    }
    case 'get_node_info': {
        const n = M.node(file, a.nodeId), r = await rects(ctx, file, M.pageOf(file, n.id).id), ab = M.artboardOf(file, n.id);
        return reply({ id: n.id, name: n.name, component: n.type === 'Root' ? 'Page' : M.isArtboard(file, n) ? 'Artboard' : n.type, tag: n.tag, visible: !n.hidden, locked: !!n.locked, parentId: n.parent, artboardId: ab?.id ?? null, childIds: n.children, ...(n.type === 'Text' ? { textContent: n.text } : {}), ...(n.type === 'Image' ? { src: n.src } : {}), ...position(file, n, r) });
    }
    case 'get_children': { const n = M.node(file, a.nodeId), r = await rects(ctx, file, M.pageOf(file, n.id).id); return reply({ nodeId: n.id, children: n.children.map(id => brief(file, file.nodes[id], r)) }); }
    case 'get_tree_summary': { const n = M.node(file, a.nodeId), r = await rects(ctx, file, M.pageOf(file, n.id).id); return reply({ summary: M.summary(file, n.id, Math.max(0, Math.min(10, a.depth ?? 3)), r) }); }
    case 'get_jsx': { M.node(file, a.nodeId); return reply({ jsx: M.jsx(file, a.nodeId, { format: a.format || 'inline-styles', includeNodeIds: a.includeNodeIds !== false, includeRootPositioning: !!a.includeRootPositioning }) }); }
    case 'get_computed_styles': {
        assert(Array.isArray(a.nodeIds) && a.nodeIds.length, 'Pass nodeIds');
        const out = {};
        for (const id of a.nodeIds) { const n = M.node(file, id); out[id] = n.type === 'Root' ? {} : (await styles(ctx, file, M.pageOf(file, id).id))[id] || {}; }
        return reply({ styles: out });
    }
    case 'get_screenshot': {
        const shot = await ctx.measure.shot(file, a.nodeId, { scale: a.scale || 1 });
        return { result: { file: header, nodeId: a.nodeId, width: shot.width, height: shot.height }, image: { mimeType: shot.mimeType, data: shot.data.toString('base64') } };
    }
    case 'get_fill_image': {
        const n = M.node(file, a.nodeId);
        if (n.type === 'SVG') return reply({ message: 'This node is an SVG. Read it with get_jsx.' });
        const url = n.type === 'Image' ? n.src : (String(n.styles.backgroundImage || '').match(/url\(\s*['"]?([^'")]+)/) || [])[1];
        if (!url) return reply({ message: 'This node has no image fill.' });
        let data = null; const local = store.assetPath(url);
        if (local) data = fs.readFileSync(local);
        else if (/^data:image\/[\w+]+;base64,/.test(url)) data = Buffer.from(url.split(',')[1], 'base64');
        else if (/^https?:/.test(url)) { const res = await fetch(url, { signal: AbortSignal.timeout(15000) }); assert(res.ok, `The image did not load (${res.status})`); data = Buffer.from(await res.arrayBuffer()); }
        assert(data, 'The image did not load');
        return { result: { file: header, nodeId: n.id, url }, image: { mimeType: 'image/jpeg', data: jpeg(data).toString('base64') } };
    }
    case 'find_nodes': {
        assert(a.textValue !== undefined || a.filters, 'Pass filters, textValue or both');
        const scope = a.nodeId ? [M.node(file, a.nodeId).id, ...M.descendants(file, a.nodeId)] : (a.pageId ? [pageOfId(file, a.pageId)] : file.pages.filter(p => p.type === 'page')).flatMap(p => M.descendants(file, p.rootId));
        const computed = {};
        if (a.filters) for (const p of new Set(scope.map(id => M.pageOf(file, id).id))) Object.assign(computed, await styles(ctx, file, p).catch(() => ({})));
        const results = [];
        for (const id of scope) {
            const n = file.nodes[id], matched = [];
            if (a.textValue !== undefined) { if (n.type !== 'Text' || !glob(a.textValue, n.text)) continue; matched.push({ textValue: n.text }); }
            let ok = true;
            for (const f of a.filters || []) {
                // The authored styles first: a token-bound value is reported as its var() reference.
                const hit = [...Object.entries(n.styles), ...Object.entries(computed[id] || {})].find(([k, v]) => (!f.styleName || glob(f.styleName, k) || glob(f.styleName, H.kebab(k))) && (f.styleValue === undefined || valueMatches(f.styleValue, v, file)));
                if (!hit) { ok = false; break; }
                matched.push({ styleName: hit[0], styleValue: f.styleValue === undefined ? String(hit[1]) : valueMatches(f.styleValue, hit[1], file) });
            }
            if (ok) results.push({ id, name: n.name, component: M.isArtboard(file, n) ? 'Artboard' : n.type, matched });
        }
        return reply({ results });
    }
    case 'list_comment_threads': return reply({ threads: [], total: 0, note: 'DSM Design has no comments yet.' });
    case 'list_comment_thread_authors': return reply({ authors: [] });
    case 'get_comment_thread': case 'set_comment_thread_status': throw new Error(`Comment thread ${a.commentThreadId} does not exist. DSM Design has no comments yet.`);
    case 'get_font_family_info': assert(Array.isArray(a.familyNames) && a.familyNames.length, 'Pass familyNames'); return reply({ families: await fontInfo(a.familyNames) });
    case 'export': return reply(await exportNodes(ctx, file, a));
    case 'export_combined_pdf': return reply(await combinedPdf(ctx, file, a.nodeIds));

    case 'create_page': {
        if (a.icon !== undefined) assert(ICONS.includes(a.icon), 'Unknown icon');
        const page = mutate(f => M.addPage(f, a.name, a.icon));
        return reply({ pageId: page.id, rootNodeId: page.rootId, name: page.name });
    }
    case 'update_pages': {
        assert(Array.isArray(a.updates), 'Pass updates');
        mutate(f => { for (const u of a.updates) { const p = f.pages.find(p => p.id === u.pageId && p.type === 'page'); assert(p, `Page ${u.pageId} does not exist`); if (u.name !== undefined) { assert(String(u.name).trim(), 'A page name cannot be empty'); p.name = String(u.name).trim().slice(0, 200); f.nodes[p.rootId].name = p.name; } if (u.icon === null) delete p.icon; else if (u.icon !== undefined) { assert(ICONS.includes(u.icon), 'Unknown icon'); p.icon = u.icon; } } });
        return reply({ pages: store.file(file.id).pages });
    }
    case 'arrange_pages': {
        assert(Array.isArray(a.order), 'Pass order');
        const pages = mutate(f => {
            const remove = new Set(a.removeDividerIds || []), byId = new Map(f.pages.map(p => [p.id, p])), seen = new Set(), next = [];
            for (const item of a.order) {
                if (item && typeof item === 'object') { assert(item.type === 'divider', 'An object in order must be { "type": "divider" }'); next.push({ type: 'divider', id: 'D' + (f.counter += 1).toString(36).toUpperCase() }); continue; }
                assert(byId.has(item), `Unknown page or divider: ${item}`); assert(!seen.has(item), `Repeated ID: ${item}`); assert(!remove.has(item), `Divider ${item} is in order and in removeDividerIds`); seen.add(item); next.push(byId.get(item));
            }
            for (const p of f.pages) assert(seen.has(p.id) || (p.type === 'divider' && remove.has(p.id)), `The order misses ${p.id}. Read the list again with get_basic_info.`);
            f.pages = next; return next;
        });
        return reply({ pages });
    }
    case 'create_artboard': {
        assert(typeof a.name === 'string' && a.name.trim(), 'Pass a name');
        const s = validStyles(a.styles || {}); assert(s.width && s.height, 'styles.width and styles.height are required');
        const page = pageOfId(file, a.pageId), r = await rects(ctx, file, page.id);
        for (const [k, v] of Object.entries(s)) if (/url\(\s*['"]?paper-gen:/i.test(String(v))) throw new Error('AI image generation (paper-gen://) is not available in DSM Design');
        const id = mutate(f => {
            const id = M.newId(f), spot = s.left !== undefined || s.top !== undefined ? {} : placement(f, page.id, r);
            const styles = Object.fromEntries(Object.entries({ ...M.ARTBOARD_DEFAULTS, ...s, ...(spot.left !== undefined ? { left: spot.left + 'px', top: spot.top + 'px' } : {}) }).filter(([, v]) => v !== null).map(([k, v]) => [k, cssValue(k, v)]));
            f.nodes[id] = { id, type: 'Frame', tag: 'div', name: a.name.trim().slice(0, 200), parent: page.rootId, children: [], styles };
            M.attach(f, id, page.rootId); return { id, __touched: [id] };
        }).id;
        return reply({ nodeId: id, pageId: page.id });
    }
    case 'write_html': {
        assert(typeof a.html === 'string' && a.html.trim(), 'Pass html'); assert(['insert-children', 'replace'].includes(a.mode), 'mode must be "insert-children" or "replace"');
        if (/paper-gen:\/\//i.test(a.html)) throw new Error('AI image generation (paper-gen://) is not available in DSM Design. Use solid fills, SVG shapes or a local image.');
        const parsed = H.parse(a.html);
        const ids = mutate(f => {
            const target = M.node(f, a.targetNodeId);
            const cloneNode = (source, parent, override, layerName) => { const id = M.copy(f, source, parent); Object.assign(f.nodes[id].styles, override); if (layerName) f.nodes[id].name = layerName; return id; };
            if (a.mode === 'insert-children') {
                assert(['Frame', 'Root'].includes(target.type), `Node ${target.id} (${target.type}) cannot have children. Use mode "replace", or write into its parent.`);
                const ids = M.build(f, parsed, target.id, { importAsset: u => store.importAsset(u), cloneNode });
                // A new child of a page root is an artboard: a Frame (a Text, an Image or an SVG gets a frame around it) at a free place.
                for (const [i, id] of ids.entries()) {
                    M.attach(f, id, target.id);
                    if (target.type !== 'Root') continue;
                    let a = f.nodes[id];
                    if (a.type !== 'Frame') { const w = M.newId(f); f.nodes[w] = { id: w, type: 'Frame', tag: 'div', name: a.name, parent: target.id, children: [], styles: { width: 'fit-content', height: 'fit-content' } }; M.detach(f, id); M.attach(f, w, target.id); M.attach(f, id, w); ids[i] = w; a = f.nodes[w]; }
                    a.styles = { ...M.ARTBOARD_DEFAULTS, ...a.styles }; delete a.styles.position;
                    if (a.styles.left === undefined || a.styles.top === undefined) { const spot = placement(f, M.pageOf(f, a.id).id, {}, a.id); a.styles.left = spot.left + 'px'; a.styles.top = spot.top + 'px'; }
                }
                return { ids, __touched: ids };
            }
            assert(target.type !== 'Root', 'Cannot replace a page root');
            const parent = f.nodes[target.parent], index = parent.children.indexOf(target.id);
            const ids = M.build(f, parsed, parent.id, { importAsset: u => store.importAsset(u), cloneNode });
            if (M.isArtboard(f, target) && ids.length && f.nodes[ids[0]].type === 'Frame') { const n = f.nodes[ids[0]]; n.styles = { ...M.ARTBOARD_DEFAULTS, left: target.styles.left, top: target.styles.top, ...n.styles }; }
            M.remove(f, target.id);
            ids.forEach((id, i) => M.attach(f, id, parent.id, index + i));
            return { ids, __touched: parent.type === 'Root' ? ids : [parent.id] };
        }, [a.targetNodeId]).ids;
        const f2 = store.file(file.id);
        return reply({ createdNodeIds: ids, nodes: ids.map(id => ({ id, name: f2.nodes[id].name, component: M.isArtboard(f2, f2.nodes[id]) ? 'Artboard' : f2.nodes[id].type, descendantCount: M.descendants(f2, id).length })) });
    }
    case 'delete_nodes': {
        assert(Array.isArray(a.nodeIds) && a.nodeIds.length, 'Pass nodeIds');
        mutate(f => { for (const id of a.nodeIds) { if (!f.nodes[id]) continue; if (!ctx.editor) working(f, [f.nodes[id].parent]); M.remove(f, id); } });
        return reply({ deleted: a.nodeIds });
    }
    case 'set_text_content': {
        assert(Array.isArray(a.updates) && a.updates.length, 'Pass updates');
        mutate(f => { for (const u of a.updates) { const n = M.node(f, u.nodeId); assert(n.type === 'Text', `Node ${n.id} is a ${n.type}, not a Text`); const autoName = n.name === n.text.trim().split('\n')[0].slice(0, 50); n.text = String(u.textContent); if (autoName) n.name = n.text.trim().split('\n')[0].slice(0, 50) || 'Text'; } return { __touched: a.updates.map(u => u.nodeId) }; });
        return reply({ updated: a.updates.map(u => u.nodeId) });
    }
    case 'rename_nodes': {
        assert(Array.isArray(a.updates) && a.updates.length, 'Pass updates');
        mutate(f => { for (const u of a.updates) { const n = M.node(f, u.nodeId); n.name = String(u.name).slice(0, 50) || n.name; } });
        return reply({ renamed: a.updates.map(u => ({ nodeId: u.nodeId, name: String(u.name).slice(0, 50) })) });
    }
    case 'update_styles': {
        assert(Array.isArray(a.updates) && a.updates.length, 'Pass updates');
        const ignored = {};
        mutate(f => {
            for (const u of a.updates) {
                const s = validStyles(u.styles);
                for (const id of u.nodeIds || []) {
                    const n = M.node(f, id); assert(n.type !== 'Root', 'A page root has no styles. Use update_pages.');
                    for (const [k, v] of Object.entries(s)) {
                        if (/paper-gen:/i.test(String(v))) throw new Error('AI image generation (paper-gen://) is not available in DSM Design');
                        // top/left/right/bottom do nothing on a node that is not positioned (an artboard is always positioned)
                        if (['top', 'left', 'right', 'bottom'].includes(k) && !M.isArtboard(f, n) && !['absolute', 'relative', 'fixed', 'sticky'].includes(s.position || n.styles.position)) { (ignored[id] ||= []).push(k); continue; }
                        if (v === null || v === '') delete n.styles[k]; else n.styles[k] = cssValue(k, k === 'backgroundImage' ? String(v).replace(/url\(\s*(['"]?)(paper-asset:\/\/[^'")]+|\/[^'")]+)\1\s*\)/g, (m, q, src) => `url("${store.importAsset(src)}")`) : v);
                    }
                }
            }
            return { __touched: a.updates.flatMap(u => u.nodeIds || []) };
        });
        return reply({ updated: a.updates.flatMap(u => u.nodeIds || []), ...(Object.keys(ignored).length ? { ignoredStyles: ignored } : {}) });
    }
    case 'duplicate_nodes': {
        assert(Array.isArray(a.nodes) && a.nodes.length, 'Pass nodes');
        const r = await rects(ctx, file, file.activePageId);
        const results = mutate(f => a.nodes.map(item => {
            const src = M.node(f, item.id); assert(src.type !== 'Root', 'Cannot duplicate a page root');
            const parent = item.parentId ? M.node(f, item.parentId) : f.nodes[src.parent], map = {};
            const id = M.copy(f, src.id, parent.id, map), at = item.parentId ? undefined : parent.children.indexOf(src.id) + 1;
            M.attach(f, id, parent.id, at);
            if (M.isArtboard(f, f.nodes[id])) { const pageId = M.pageOf(f, id).id, spot = placement(f, pageId, r, id); Object.assign(f.nodes[id].styles, { left: spot.left + 'px', top: spot.top + 'px' }); }
            delete map[src.id];
            return { sourceId: src.id, newId: id, descendantIdMap: map };
        }).map(x => (ctx.editor || working(f, [x.newId]), x)));
        return reply({ results });
    }
    case 'move_nodes': {
        assert(Array.isArray(a.moves) && a.moves.length, 'Pass moves');
        const out = mutate(f => {
            const results = [], parents = new Set();
            for (const m of a.moves) {
                const n = M.node(f, m.nodeId); assert(n.type !== 'Root', 'Cannot move a page root');
                let parentId, index;
                if (m.before !== undefined || m.after !== undefined) {
                    const sib = M.node(f, m.before ?? m.after); assert(sib.id !== n.id, 'The sibling cannot be the moved node'); parentId = sib.parent;
                    const kids = f.nodes[parentId].children.filter(c => c !== n.id); index = kids.indexOf(sib.id) + (m.after !== undefined ? 1 : 0);
                } else { parentId = m.parentId === 'root' ? M.pageOf(f, n.id).rootId : m.parentId; M.node(f, parentId); index = m.index; }
                assert(parentId !== n.id && !M.descendants(f, n.id).includes(parentId), 'Cannot move a node under itself or its descendants');
                parents.add(n.parent); parents.add(parentId);
                const wasArtboard = M.isArtboard(f, n);
                M.detach(f, n.id); const i = M.attach(f, n.id, parentId, index);
                const now = M.isArtboard(f, n);
                if (now && !wasArtboard) n.styles = { ...M.ARTBOARD_DEFAULTS, left: '0px', top: '0px', ...n.styles };
                if (!now && wasArtboard) { delete n.styles.left; delete n.styles.top; }
                results.push({ nodeId: n.id, parentId, index: i });
            }
            return { results, affectedParents: [...parents].filter(p => f.nodes[p]).map(p => ({ parentId: p, children: f.nodes[p].children })), __touched: a.moves.map(m => m.nodeId) };
        });
        return reply(out);
    }
    case 'finish_working_on_nodes': {
        store.touch(file.id, f => { f.working = a.nodeIds ? f.working.filter(id => !a.nodeIds.includes(id)) : []; });
        return reply({ released: a.nodeIds || 'all' });
    }
    case 'get_tokens': {
        let list = file.tokens.filter(t => (!a.types || a.types.includes(t.type)) && (!a.namePattern || glob(a.namePattern, t.name)));
        if (a.format === 'css') return reply({ css: `:root {\n${list.map(t => `  ${t.name}: ${t.value};`).join('\n')}\n}` });
        if (a.format === 'tailwind') return reply({ css: `@theme {\n${list.map(t => `  ${t.name}: ${t.value};`).join('\n')}\n}` });
        return reply({ tokens: list });
    }
    case 'create_tokens': {
        assert(Array.isArray(a.tokens) && a.tokens.length, 'Pass tokens');
        const results = mutate(f => a.tokens.map(t => {
            try { assert(M.TOKEN_TYPES.includes(t.type), `Unknown token type ${t.type}`); assert(/^--[a-zA-Z0-9_-]+$/.test(t.name), 'A token name is a CSS custom property: --name'); assert(['string', 'number'].includes(typeof t.value) && H.safeValue(t.value), 'Invalid value'); f.tokens.push({ type: t.type, name: t.name, value: t.value, ...(t.description ? { description: String(t.description).slice(0, 1024) } : {}) }); return { name: t.name, result: 'created' }; }
            catch (e) { return { name: t.name, result: 'error', message: e.message }; }
        }));
        return { result: { file: store.header(store.file(file.id)), results } };
    }
    case 'set_tokens': {
        assert(Array.isArray(a.tokens) && a.tokens.length, 'Pass tokens');
        const results = mutate(f => a.tokens.map(t => {
            const i = f.tokens.findIndex(x => x.name === t.name);
            if (i < 0) return { name: t.name, result: 'error', message: 'No token with this name' };
            if (t.delete) { f.tokens.splice(i, 1); return { name: t.name, result: 'deleted' }; }
            if (t.newName !== undefined) { if (!/^--[a-zA-Z0-9_-]+$/.test(t.newName)) return { name: t.name, result: 'error', message: 'Invalid newName' }; f.tokens[i].name = t.newName; }
            if (t.value !== undefined) { if (!H.safeValue(t.value)) return { name: t.name, result: 'error', message: 'Invalid value' }; f.tokens[i].value = t.value; }
            if (t.description !== undefined) { if (t.description) f.tokens[i].description = String(t.description).slice(0, 1024); else delete f.tokens[i].description; }
            return { name: t.name, result: 'updated', ...(t.newName ? { newName: t.newName } : {}) };
        }));
        return { result: { file: store.header(store.file(file.id)), results } };
    }
    }
    throw new Error(`${name} is not available in DSM Design yet`);
}

// A JPEG for get_fill_image (sips on macOS); the original bytes if no converter is present.
function jpeg(data) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-fill-'));
    try { const src = path.join(dir, 'in'), out = path.join(dir, 'out.jpg'); fs.writeFileSync(src, data); execFileSync('sips', ['-s', 'format', 'jpeg', '-Z', '1568', src, '--out', out], { stdio: 'ignore' }); return fs.readFileSync(out); }
    catch { return data; } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
function convert(png, format) {
    if (format === 'png') return png;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-export-'));
    try { const src = path.join(dir, 'in.png'), out = path.join(dir, 'out.' + format); fs.writeFileSync(src, png); execFileSync('sips', ['-s', 'format', format === 'jpg' ? 'jpeg' : format, src, '--out', out], { stdio: 'ignore' }); return fs.readFileSync(out); }
    catch { throw new Error(`This machine cannot write ${format}. Use png or jpg.`); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
async function exportNodes(ctx, file, a) {
    if (a.type === 'video') throw new Error('Video export is not available in DSM Design');
    let jobs = a.nodes;
    if (jobs === 'nodes-with-exports-only') { const page = pageOfId(file, a.pageId); jobs = Object.fromEntries(M.descendants(file, page.rootId).filter(id => file.nodes[id].exports?.length).map(id => [id, file.nodes[id].exports])); }
    assert(jobs && typeof jobs === 'object', 'Pass nodes: { nodeId: [{ format, scale }] }');
    const dir = path.join(ctx.store.root, '.dsm/design/exports'); fs.mkdirSync(dir, { recursive: true });
    const files = [];
    for (const [id, settings] of Object.entries(jobs)) {
        const n = M.node(file, id);
        for (const s of (settings && settings.length ? settings : [{ format: 'png', scale: '1x' }])) {
            const format = s.format || 'png'; assert(!['mp4', 'webm'].includes(format), 'Video export is not available in DSM Design');
            const base = path.join(dir, `${n.name.replace(/[^\w.-]+/g, '-').slice(0, 60) || id}-${id}`);
            if (format === 'svg') { assert(n.type === 'SVG', 'SVG export works only for SVG nodes'); fs.writeFileSync(base + '.svg', n.svg); files.push(base + '.svg'); continue; }
            const r = await ctx.measure.rect(file, id), m = String(s.scale || '1x').match(/^(\d+(?:\.\d+)?)(x|w|h|p)$/); assert(m, 'Invalid scale');
            const k = Number(m[1]), scale = m[2] === 'x' ? k : m[2] === 'w' ? k / r.width : m[2] === 'h' ? k / r.height : k / Math.min(r.width, r.height);
            if (format === 'pdf') { const pdf = await ctx.measure.shot(file, id, { format: 'pdf', cap: false }); fs.writeFileSync(base + '.pdf', pdf.data); files.push(base + '.pdf'); continue; }
            const shot = await ctx.measure.shot(file, id, { scale, cap: false });
            const out = `${base}@${s.scale || '1x'}.${format}`; fs.writeFileSync(out, convert(shot.data, format)); files.push(out);
        }
    }
    return { exported: files };
}
async function combinedPdf(ctx, file, nodeIds) {
    assert(Array.isArray(nodeIds) && nodeIds.length, 'Pass nodeIds');
    const pages = [];
    for (const id of nodeIds) pages.push((await ctx.measure.shot(file, id, { format: 'pdf', cap: false })).data);
    const dir = path.join(ctx.store.root, '.dsm/design/exports'); fs.mkdirSync(dir, { recursive: true });
    if (pages.length === 1) { const out = path.join(dir, `${file.name.replace(/[^\w.-]+/g, '-')}.pdf`); fs.writeFileSync(out, pages[0]); return { exported: out }; }
    // Without a PDF library, each node is a PDF of its own, in order.
    const outs = pages.map((p, i) => { const out = path.join(dir, `${file.name.replace(/[^\w.-]+/g, '-')}-${String(i + 1).padStart(2, '0')}.pdf`); fs.writeFileSync(out, p); return out; });
    return { exported: outs, note: 'DSM Design writes one PDF file for each node, in the order of nodeIds.' };
}

const INSTRUCTIONS = 'DSM Design is the pure design section of the DSM: HTML and CSS on a 2D canvas, with the tools of the Paper MCP server. A person works on the same canvas at the same time.\nYou MUST load the guide before other tools: get_guide({ topic: "paper-mcp-instructions" }).\n- Call get_basic_info first: pages, artboards, sizes, fonts and design tokens. Use get_selection to see what the person selected. Omit fileId to use the file that the person looks at.\n- Write in small steps: one visual group per write_html call. Use design tokens as CSS variables when the file has them.\n- Call get_font_family_info before your first typographic style.\n- Review with get_screenshot after each section. When content clips, set the artboard height to "fit-content" with update_styles.\n- When you finish, call finish_working_on_nodes.\n- Do not show node IDs to the person.\n- To build code from a design, use get_jsx and get_computed_styles. Do not read sizes or colours from a screenshot.';

module.exports = { tools, known, call, INSTRUCTIONS, guide, valueMatches, rgba };
