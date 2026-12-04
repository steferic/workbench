'use strict';
// A small HTML parser for the subset that write_html accepts: elements, inline styles, text, <svg> and the <x-paper-clone> tag.
// It does not run scripts or load URLs. An <svg> stays as markup (after sanitizeSvg); every other element becomes a node.
const VOID = new Set(['area','base','br','col','embed','hr','img','input','link','meta','source','track','wbr','x-paper-clone']);
const DROP = new Set(['script','style','iframe','object','embed','template','noscript','link','meta','head','title','base','frame','frameset']);
const ENTITIES = { amp:'&', lt:'<', gt:'>', quot:'"', apos:"'", nbsp:' ', copy:'©', reg:'®', trade:'™', hellip:'…', mdash:'—', ndash:'–', lsquo:'‘', rsquo:'’', ldquo:'“', rdquo:'”', middot:'·', bull:'•', times:'×', rarr:'→', larr:'←', uarr:'↑', darr:'↓', deg:'°', euro:'€', pound:'£', yen:'¥', laquo:'«', raquo:'»', check:'✓' };
const decode = s => s.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e.toLowerCase()] ?? m);
const escapeText = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = s => escapeText(s).replace(/"/g, '&quot;');

function parseAttrs(src) {
    const attrs = {}, re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    for (let m; (m = re.exec(src));) attrs[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? '');
    return attrs;
}
// It returns a list of nodes: { tag, attrs, children } or { text } or { tag: 'svg', attrs, markup }.
function parse(html) {
    const root = { tag: '#root', children: [] }, stack = [root], re = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>|<\/\s*([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/g;
    let at = 0, m;
    const top = () => stack[stack.length - 1];
    const text = t => { if (t) top().children.push({ text: decode(t) }); };
    while ((m = re.exec(html))) {
        text(html.slice(at, m.index)); at = re.lastIndex;
        if (m[1]) { // a closing tag closes the nearest open element with that name
            const name = m[1].toLowerCase(), i = stack.map(n => n.tag).lastIndexOf(name);
            if (i > 0) stack.length = i;
            continue;
        }
        if (!m[2]) continue; // a comment, a doctype or CDATA
        const tag = m[2].toLowerCase(), attrs = parseAttrs(m[3] || '');
        if (tag === 'svg') { // keep the whole <svg>…</svg> as markup
            let depth = 1; const inner = /<(\/?)svg\b[^>]*?(\/?)>/gi; inner.lastIndex = at;
            let end = html.length, close = html.length;
            if (!m[4]) for (let n; (n = inner.exec(html));) { if (n[1]) depth--; else if (!n[2]) depth++; if (!depth) { end = inner.lastIndex; close = n.index; break; } }
            else { end = close = at; }
            top().children.push({ tag: 'svg', attrs, markup: sanitizeSvg(html.slice(m.index, end)) });
            at = re.lastIndex = end; continue;
        }
        if (DROP.has(tag)) { // skip the element and its content
            if (!m[4] && !VOID.has(tag)) { const close = new RegExp(`</\\s*${tag}\\s*>`, 'ig'); close.lastIndex = at; const c = close.exec(html); at = re.lastIndex = c ? close.lastIndex : html.length; }
            continue;
        }
        const node = { tag, attrs, children: [] };
        top().children.push(node);
        if (!m[4] && !VOID.has(tag)) stack.push(node);
    }
    text(html.slice(at));
    return root.children;
}

// An <svg> may hold only drawing elements. It loses scripts, event attributes, foreignObject and links to other documents.
const SVG_TAGS = new Set(['svg','g','path','rect','circle','ellipse','line','polyline','polygon','text','tspan','defs','lineargradient','radialgradient','stop','clippath','mask','pattern','use','symbol','title','desc','filter','fegaussianblur','feoffset','feblend','fecolormatrix','feflood','fecomposite','femerge','femergenode','fedropshadow','femorphology','image','marker']);
function sanitizeSvg(markup) {
    return markup
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<(script|foreignObject|style|iframe)\b[\s\S]*?<\/\1\s*>/gi, '')
        .replace(/<\/?([a-zA-Z][\w:-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>/g, (tag, name, attrs) => {
            if (!SVG_TAGS.has(name.toLowerCase())) return '';
            const clean = attrs.replace(/\s+([^\s=/>]+)(\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/g, (a, key, value = '') => {
                const k = key.toLowerCase(), v = value.replace(/^\s*=\s*/, '').replace(/^["']|["']$/g, '');
                if (k.startsWith('on')) return '';
                if ((k === 'href' || k === 'xlink:href') && !/^(#|data:image\/(png|jpe?g|gif|webp);)/i.test(v.trim())) return '';
                if (k === 'style' && /url\s*\(\s*['"]?\s*(javascript|https?):/i.test(v)) return '';
                return a;
            });
            return tag.replace(attrs, clean);
        });
}

const camel = k => k.startsWith('--') ? k : k.toLowerCase().replace(/^-ms-/, 'ms-').replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const kebab = k => k.startsWith('--') ? k : k.replace(/[A-Z]/g, c => '-' + c.toLowerCase()).replace(/^ms-/, '-ms-');
// "color: red; padding: 4px 8px" → { color: 'red', padding: '4px 8px' }. A url() that runs code is dropped.
function parseStyle(src) {
    const out = {};
    for (const part of String(src || '').split(/;(?![^(]*\))/)) {
        const i = part.indexOf(':'); if (i < 0) continue;
        const key = part.slice(0, i).trim(), value = part.slice(i + 1).trim().replace(/\s*!important$/i, '');
        if (!key || !value || !/^-{0,2}[a-zA-Z][\w-]*$/.test(key)) continue;
        if (!safeValue(value)) continue;
        out[camel(key)] = value;
    }
    return out;
}
const safeValue = v => !/javascript:|expression\s*\(|@import|<\/?script/i.test(String(v));
const styleText = styles => Object.entries(styles || {}).map(([k, v]) => `${kebab(k)}: ${v}`).join('; ');

module.exports = { parse, parseStyle, styleText, sanitizeSvg, camel, kebab, decode, escapeText, escapeAttr, safeValue, VOID };
