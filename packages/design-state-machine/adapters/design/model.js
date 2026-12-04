'use strict';
// The node model of a design file. A file has pages; a page has a root node; the children of a root are the artboards.
// A node is a Frame (an element that holds other nodes), a Text (an element that holds only text), an Image or an SVG.
// Styles are CSS in camelCase, as React.CSSProperties. A design token is a CSS variable that the file defines.
const H = require('./html.js');

const TYPES = ['Frame', 'Text', 'Image', 'SVG'];
// The tags that a node keeps (for its JSX and its semantics). Any other tag becomes a div.
const TAGS = new Set(['div','span','p','h1','h2','h3','h4','h5','h6','button','a','section','header','footer','nav','main','article','aside','ul','ol','li','label','strong','em','b','i','small','code','pre','blockquote','figure','figcaption','img','svg']);
const INLINE = new Set(['span','strong','em','b','i','small','code','a','br','sup','sub','mark','u','s','abbr','time','label']);
const TOKEN_TYPES = ['breakpoint','color','container','fontFamily','fontSize','fontWeight','letterSpacing','lineHeight','opacity','radius','spacing'];
const ARTBOARD_DEFAULTS = { display: 'flex', flexDirection: 'column' };
// A node has no browser default style: a <p> has no margin, an <h1> has the size and weight of its styles, a <button> has no frame.
const RESET_CSS = '[data-node-id]{margin:0;box-sizing:border-box} h1[data-node-id],h2[data-node-id],h3[data-node-id],h4[data-node-id],h5[data-node-id],h6[data-node-id]{font-size:inherit;font-weight:inherit} button[data-node-id]{font:inherit;color:inherit;background:none;border:0;padding:0;text-align:inherit;cursor:inherit} a[data-node-id]{color:inherit;text-decoration:inherit} ul[data-node-id],ol[data-node-id]{list-style:none;padding:0} img[data-node-id]{display:block} svg[data-node-id]{display:block;overflow:visible}';
const BASE_FONT = 'font-family:system-ui,-apple-system,sans-serif;font-size:16px;line-height:normal;color:#000';
const clone = v => structuredClone(v);

function emptyFile(id, name) {
    const file = { schema: 'dsm-design-file-v1', id, name, revision: 0, counter: 0, pages: [], activePageId: null, nodes: {}, tokens: [], working: [], selection: [] };
    addPage(file, 'Page 1');
    return file;
}
function newId(file) { file.counter += 1; return 'N' + file.counter.toString(36).toUpperCase(); }
function addPage(file, name, icon) {
    const rootId = newId(file), id = 'P' + file.counter.toString(36).toUpperCase();
    file.nodes[rootId] = { id: rootId, type: 'Root', name: name || 'Page', parent: null, children: [], styles: {}, pageId: id };
    const page = { type: 'page', id, name: name || `Page ${file.pages.filter(p => p.type === 'page').length + 1}`, rootId, background: '#282828' };
    if (icon) page.icon = icon;
    const at = file.pages.findIndex(p => p.id === file.activePageId);
    file.pages.splice(at < 0 ? file.pages.length : at + 1, 0, page);
    if (!file.activePageId) file.activePageId = id;
    return page;
}
const pageOf = (file, nodeId) => { let n = file.nodes[nodeId]; while (n && n.parent) n = file.nodes[n.parent]; return n && file.pages.find(p => p.rootId === n.id); };
const isArtboard = (file, n) => !!n && n.type === 'Frame' && file.nodes[n.parent]?.type === 'Root';
const artboardOf = (file, nodeId) => { let n = file.nodes[nodeId]; while (n && !isArtboard(file, n)) n = file.nodes[n.parent]; return n || null; };
function node(file, id) { const n = file.nodes[id]; if (!n) throw new Error(`Node ${id} does not exist`); return n; }
const descendants = (file, id) => { const out = []; const walk = i => { for (const c of file.nodes[i].children || []) { out.push(c); walk(c); } }; walk(id); return out; };

// Text of an element whose children are text and inline elements only. A <br> is a line break.
function flatText(children) {
    let s = '';
    for (const c of children) s += c.text !== undefined ? c.text : c.tag === 'br' ? '\u2028' : flatText(c.children || []);
    return s;
}
const textOnly = children => children.every(c => c.text !== undefined || (INLINE.has(c.tag) && textOnly(c.children || [])));
// A <br> arrives as U+2028: it stays a line break when the other whitespace collapses.
const collapse = (s, pre) => (pre ? s.replace(/^\n/, '') : s.replace(/[ \t\r\n\f]+/g, ' ').replace(/ ?\u2028 ?/g, '\u2028').trim()).replace(/\u2028/g, '\n');
const preformatted = (tag, styles) => tag === 'pre' || /^pre/.test(styles.whiteSpace || '');
const layerName = (type, n, text) => type === 'Text' ? (text.trim().split('\n')[0].slice(0, 50) || 'Text') : type === 'Frame' && n.tag && !['div','span'].includes(n.tag) ? n.tag[0].toUpperCase() + n.tag.slice(1) : type;

// The parsed HTML (html.parse) as new nodes under parentId. It returns the ids of the new top nodes.
// importAsset(url) turns a local path into a URL that the canvas can load; cloneNode(id, styles) copies an existing node.
function build(file, parsed, parentId, { importAsset = u => u, cloneNode } = {}) {
    const ids = [];
    const make = (p, parent, inheritedPre) => {
        if (p.text !== undefined) {
            if (!p.text.trim() && !inheritedPre) return null;
            const id = newId(file), text = collapse(p.text, inheritedPre);
            file.nodes[id] = { id, type: 'Text', tag: 'span', name: layerName('Text', {}, text), parent, children: [], styles: {}, text };
            return id;
        }
        if (p.tag === 'x-paper-clone') {
            if (!cloneNode) throw new Error('<x-paper-clone> is not available here');
            const source = p.attrs['node-id']; if (!source || !file.nodes[source]) throw new Error(`<x-paper-clone>: node ${source} does not exist`);
            return cloneNode(source, parent, H.parseStyle(p.attrs.style), p.attrs['layer-name']);
        }
        if (p.tag === 'br') return null;
        const styles = H.parseStyle(p.attrs.style), tag = TAGS.has(p.tag) ? p.tag : 'div', id = newId(file);
        if (p.tag === 'svg') {
            for (const k of ['width', 'height']) if (p.attrs[k] && !styles[k] && /^\d+(\.\d+)?$/.test(p.attrs[k])) styles[k] = p.attrs[k] + 'px';
            file.nodes[id] = { id, type: 'SVG', tag: 'svg', name: p.attrs['layer-name'] || 'SVG', parent, children: [], styles, svg: p.markup.replace(/\s(layer-name|style)="[^"]*"/g, '') };
            return id;
        }
        if (p.tag === 'img') {
            const src = importAsset(p.attrs.src || '');
            for (const k of ['width', 'height']) if (p.attrs[k] && !styles[k] && /^\d+(\.\d+)?$/.test(p.attrs[k])) styles[k] = p.attrs[k] + 'px';
            file.nodes[id] = { id, type: 'Image', tag: 'img', name: p.attrs['layer-name'] || p.attrs.alt || 'Image', parent, children: [], styles, src, alt: p.attrs.alt || '' };
            return id;
        }
        const pre = inheritedPre || preformatted(p.tag, styles);
        if (p.children.length && textOnly(p.children) && p.children.some(c => c.text === undefined ? flatText([c]).trim() : c.text.trim())) {
            const text = collapse(flatText(p.children), pre);
            file.nodes[id] = { id, type: 'Text', tag, name: p.attrs['layer-name'] || layerName('Text', p, text), parent, children: [], styles, text };
            if (p.tag === 'a' && p.attrs.href) file.nodes[id].href = p.attrs.href;
            return id;
        }
        file.nodes[id] = { id, type: 'Frame', tag, name: p.attrs['layer-name'] || layerName('Frame', { tag }, ''), parent, children: [], styles };
        for (const c of p.children) { const k = make(c, id, pre); if (k) file.nodes[id].children.push(k); }
        return id;
    };
    for (const p of parsed) { const id = make(p, parentId, false); if (id) ids.push(id); }
    return ids;
}

// A deep copy of a node under parent. It returns the new id and fills map (old id → new id) for every copied node.
function copy(file, sourceId, parent, map = {}) {
    const src = node(file, sourceId), id = newId(file); map[sourceId] = id;
    file.nodes[id] = { ...clone(src), id, parent, children: [] };
    for (const c of src.children) file.nodes[id].children.push(copy(file, c, id, map));
    return id;
}
function remove(file, id) {
    const n = node(file, id); if (n.type === 'Root') throw new Error('Cannot delete a page root');
    for (const d of [id, ...descendants(file, id)]) delete file.nodes[d];
    const parent = file.nodes[n.parent]; if (parent) parent.children = parent.children.filter(c => c !== id);
    file.selection = file.selection.filter(s => file.nodes[s]); file.working = file.working.filter(s => file.nodes[s]);
}
function detach(file, id) { const n = file.nodes[id], p = file.nodes[n.parent]; if (p) p.children = p.children.filter(c => c !== id); }
function attach(file, id, parentId, index) {
    const p = node(file, parentId); if (!['Frame', 'Root'].includes(p.type)) throw new Error(`Node ${parentId} cannot have children`);
    const i = index === undefined ? p.children.length : Math.max(0, Math.min(p.children.length, index));
    p.children.splice(i, 0, id); file.nodes[id].parent = parentId; return i;
}

// The file's tokens as CSS declarations: "--color-primary: #fff; ...".
const tokenCss = file => file.tokens.map(t => `${t.name}: ${typeof t.value === 'number' && ['fontSize','spacing','radius','container','breakpoint'].includes(t.type) ? t.value + 'px' : t.value};`).join(' ');
function fontsUsed(file, ids) {
    const fams = new Set();
    for (const id of ids || Object.keys(file.nodes)) { const f = file.nodes[id]?.styles?.fontFamily; if (f) for (const part of resolveVars(file, f).split(',')) { const name = part.trim().replace(/^["']|["']$/g, ''); if (name && !/^(system-ui|sans-serif|serif|monospace|cursive|fantasy|ui-\w+|inherit|initial|-apple-system|BlinkMacSystemFont)$/i.test(name)) fams.add(name); } }
    return [...fams];
}
function resolveVars(file, value, depth = 0) {
    return String(value).replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^)]*))?\)/g, (m, name, fallback) => { const t = file.tokens.find(t => t.name === name); return depth > 8 ? m : t ? resolveVars(file, String(t.value), depth + 1) : fallback ?? m; });
}

// HTML of a node and its descendants, with a data-node-id on each element. Used for measurement, screenshots and export.
function html(file, id, { ids = true, root = false } = {}) {
    const n = node(file, id), attr = ids ? ` data-node-id="${n.id}"` : '';
    const styles = { ...(isArtboard(file, n) ? ARTBOARD_DEFAULTS : {}), ...n.styles };
    if (isArtboard(file, n) && !root) { styles.position = 'absolute'; styles.left ??= '0px'; styles.top ??= '0px'; }
    if (root) { delete styles.left; delete styles.top; delete styles.right; delete styles.bottom; if (styles.position === 'absolute' || styles.position === 'fixed') delete styles.position; }
    const style = Object.keys(styles).length ? ` style="${H.escapeAttr(H.styleText(styles))}"` : '';
    if (n.type === 'SVG') return n.svg.replace(/^<svg\b/i, `<svg${attr}${style}`);
    if (n.type === 'Image') return `<img${attr}${style} src="${H.escapeAttr(n.src)}" alt="${H.escapeAttr(n.alt || '')}">`;
    if (n.type === 'Text') return `<${n.tag}${attr}${style}>${H.escapeText(n.text).replace(/\n/g, '<br>')}</${n.tag}>`;
    if (n.type === 'Root') return n.children.map(c => html(file, c, { ids })).join('');
    return `<${n.tag}${attr}${style}>${n.children.map(c => html(file, c, { ids })).join('')}</${n.tag}>`;
}

// JSX of a node. format "inline-styles" (default) or "tailwind" (classes, with inline styles for what has no class).
const SVG_ATTRS = { class: 'className', 'fill-rule': 'fillRule', 'clip-rule': 'clipRule', 'stroke-width': 'strokeWidth', 'stroke-linecap': 'strokeLinecap', 'stroke-linejoin': 'strokeLinejoin', 'stroke-miterlimit': 'strokeMiterlimit', 'stroke-dasharray': 'strokeDasharray', 'stroke-dashoffset': 'strokeDashoffset', 'stroke-opacity': 'strokeOpacity', 'fill-opacity': 'fillOpacity', 'stop-color': 'stopColor', 'stop-opacity': 'stopOpacity', 'clip-path': 'clipPath', 'font-family': 'fontFamily', 'font-size': 'fontSize', 'font-weight': 'fontWeight', 'text-anchor': 'textAnchor', 'xlink:href': 'xlinkHref', 'xml:space': 'xmlSpace', 'xmlns:xlink': 'xmlnsXlink' };
const jsString = v => typeof v === 'number' ? String(v) : `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const styleObject = styles => `{{ ${Object.entries(styles).map(([k, v]) => `${/^[a-zA-Z_$][\w$]*$/.test(k) ? k : jsString(k)}: ${jsString(v)}`).join(', ')} }}`;
const jsxText = s => String(s).replace(/[{}<>]/g, c => `{'${c}'}`);
function svgJsx(markup) {
    return markup.replace(/\s([a-zA-Z][\w:-]*)=("[^"]*"|'[^']*')/g, (m, k, v) => {
        if (k === 'style') return ` style=${styleObject(H.parseStyle(v.slice(1, -1)))}`;
        return ` ${SVG_ATTRS[k] || (k.includes('-') && !k.startsWith('data-') && !k.startsWith('aria-') ? H.camel(k) : k)}=${v}`;
    });
}
function jsx(file, id, { format = 'inline-styles', includeNodeIds = true, includeRootPositioning = false } = {}, depth = 0, top = true) {
    const n = node(file, id), pad = '  '.repeat(depth), idAttr = includeNodeIds ? ` id="${n.id}"` : '';
    let styles = { ...(isArtboard(file, n) ? ARTBOARD_DEFAULTS : {}), ...n.styles };
    if (top && !includeRootPositioning) { styles = { ...styles }; for (const k of ['position', 'top', 'left', 'right', 'bottom']) delete styles[k]; }
    let cls = '';
    if (format === 'tailwind') { const t = require('./tailwind.js').classes(styles, file); cls = t.classes.length ? ` className="${t.classes.join(' ')}"` : ''; styles = t.rest; }
    const style = Object.keys(styles).length ? ` style=${styleObject(styles)}` : '';
    if (n.type === 'Root') return n.children.map(c => jsx(file, c, { format, includeNodeIds, includeRootPositioning }, depth, true)).join('\n');
    if (n.type === 'SVG') return pad + svgJsx(n.svg).replace(/^<svg\b/i, `<svg${idAttr}${cls}${style}`).replace(/\n\s*/g, ' ');
    if (n.type === 'Image') return `${pad}<img${idAttr}${cls}${style} src="${n.src}" alt="${(n.alt || '').replace(/"/g, '&quot;')}" />`;
    if (n.type === 'Text') {
        const lines = n.text.split('\n').map(jsxText);
        return `${pad}<${n.tag}${idAttr}${cls}${style}>${lines.join('<br />')}</${n.tag}>`;
    }
    if (!n.children.length) return `${pad}<${n.tag}${idAttr}${cls}${style} />`;
    return `${pad}<${n.tag}${idAttr}${cls}${style}>\n${n.children.map(c => jsx(file, c, { format, includeNodeIds }, depth + 1, false)).join('\n')}\n${pad}</${n.tag}>`;
}

// An indented outline: type, name, id and size. A size that depends on layout and is not measured shows "?".
function summary(file, id, depth = 3, rects = {}) {
    const lines = [];
    const size = n => { const r = rects[n.id]; const w = r ? Math.round(r.width) : parseFloat(n.styles.width) || '?', h = r ? Math.round(r.height) : parseFloat(n.styles.height) || '?'; return `${w}×${h}`; };
    const walk = (nid, d) => {
        const n = node(file, nid), label = n.type === 'Root' ? 'Page' : isArtboard(file, n) ? 'Artboard' : n.type;
        const text = n.type === 'Text' && n.name !== n.text.slice(0, 50) ? ` "${n.text.slice(0, 40).replace(/\n/g, ' ')}${n.text.length > 40 ? '…' : ''}"` : '';
        lines.push(`${'  '.repeat(d)}${label} "${n.name}" (${n.id}) ${n.type === 'Root' ? '' : size(n)}${text}`.trimEnd());
        if (d >= depth) { if (n.children.length) lines.push(`${'  '.repeat(d + 1)}… ${n.children.length} children (raise depth to see them)`); return; }
        for (const c of n.children) walk(c, d + 1);
    };
    walk(id, 0);
    return lines.join('\n');
}

module.exports = { TYPES, TOKEN_TYPES, ARTBOARD_DEFAULTS, RESET_CSS, BASE_FONT, emptyFile, newId, addPage, pageOf, isArtboard, artboardOf, node, descendants, build, copy, remove, detach, attach, tokenCss, fontsUsed, resolveVars, html, jsx, summary, clone };
