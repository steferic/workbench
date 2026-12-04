'use strict';
// Tailwind v4 classes for camelCase styles. A style with no class stays in `rest` (an inline style).
// A token value var(--color-x) becomes the class of the token's namespace (bg-x, text-x); another value becomes an arbitrary value: p-[13px].
const arb = v => String(v).replace(/\s+/g, '_');
const tokenName = (v, prefix) => { const m = String(v).match(/^var\(\s*--([\w-]+)\s*\)$/); return m && m[1].startsWith(prefix + '-') ? m[1].slice(prefix.length + 1) : null; };
const value = (v, ns) => { const t = ns && tokenName(v, ns); return t ? t : `[${arb(v)}]`; };
const SIMPLE = {
    display: { flex: 'flex', block: 'block', none: 'hidden', 'inline-flex': 'inline-flex', 'inline-block': 'inline-block', grid: 'grid' },
    flexDirection: { row: 'flex-row', column: 'flex-col', 'row-reverse': 'flex-row-reverse', 'column-reverse': 'flex-col-reverse' },
    flexWrap: { wrap: 'flex-wrap', nowrap: 'flex-nowrap' },
    alignItems: { 'flex-start': 'items-start', start: 'items-start', center: 'items-center', 'flex-end': 'items-end', end: 'items-end', stretch: 'items-stretch', baseline: 'items-baseline' },
    justifyContent: { 'flex-start': 'justify-start', start: 'justify-start', center: 'justify-center', 'flex-end': 'justify-end', end: 'justify-end', 'space-between': 'justify-between', 'space-around': 'justify-around', 'space-evenly': 'justify-evenly' },
    alignSelf: { 'flex-start': 'self-start', center: 'self-center', 'flex-end': 'self-end', stretch: 'self-stretch' },
    position: { absolute: 'absolute', relative: 'relative', fixed: 'fixed', sticky: 'sticky' },
    overflow: { hidden: 'overflow-hidden', auto: 'overflow-auto', scroll: 'overflow-scroll', visible: 'overflow-visible', clip: 'overflow-clip' },
    textAlign: { left: 'text-left', center: 'text-center', right: 'text-right', justify: 'text-justify' },
    whiteSpace: { pre: 'whitespace-pre', 'pre-wrap': 'whitespace-pre-wrap', nowrap: 'whitespace-nowrap', normal: 'whitespace-normal' },
    textTransform: { uppercase: 'uppercase', lowercase: 'lowercase', capitalize: 'capitalize', none: 'normal-case' },
    fontStyle: { italic: 'italic', normal: 'not-italic' },
    boxSizing: { 'border-box': 'box-border', 'content-box': 'box-content' },
    objectFit: { cover: 'object-cover', contain: 'object-contain', fill: 'object-fill' }
};
const SIZED = { padding: 'p', paddingTop: 'pt', paddingRight: 'pr', paddingBottom: 'pb', paddingLeft: 'pl', gap: 'gap', rowGap: 'gap-y', columnGap: 'gap-x', width: 'w', height: 'h', minWidth: 'min-w', maxWidth: 'max-w', minHeight: 'min-h', maxHeight: 'max-h', top: 'top', left: 'left', right: 'right', bottom: 'bottom' };
const COLOR = { backgroundColor: 'bg', color: 'text', borderColor: 'border' };
function classes(styles) {
    const out = [], rest = {};
    for (const [k, v] of Object.entries(styles)) {
        const s = String(v).trim();
        if (SIMPLE[k] && SIMPLE[k][s]) out.push(SIMPLE[k][s]);
        else if (k === 'flexGrow' && s === '1') out.push('grow');
        else if (k === 'flexShrink' && s === '0') out.push('shrink-0');
        else if (k === 'flex' && s === '1') out.push('flex-1');
        else if (SIZED[k] && /^(\d+(\.\d+)?(px|%|rem|em|vh|vw)?|fit-content|auto|var\(--[\w-]+\))$/.test(s)) out.push(s === 'fit-content' ? `${SIZED[k]}-fit` : s === 'auto' ? `${SIZED[k]}-auto` : s === '100%' && /^[wh]$/.test(SIZED[k]) ? `${SIZED[k]}-full` : `${SIZED[k]}-${value(s, 'spacing')}`);
        else if (COLOR[k]) out.push(`${COLOR[k]}-${value(s, 'color')}`);
        else if (k === 'borderRadius') out.push(`rounded-${value(s, 'radius')}`);
        else if (k === 'fontSize') out.push(`text-${value(s, 'text')}`);
        else if (k === 'fontWeight') out.push(`font-${value(s, 'font-weight')}`);
        else if (k === 'fontFamily') out.push(`font-${value(s, 'font')}`);
        else if (k === 'lineHeight') out.push(`leading-${value(s, 'leading')}`);
        else if (k === 'letterSpacing') out.push(`tracking-${value(s, 'tracking')}`);
        else if (k === 'opacity') out.push(`opacity-${value(s, 'opacity')}`);
        else if (k === 'zIndex' && /^-?\d+$/.test(s)) out.push(`z-${s}`);
        else rest[k] = v;
    }
    return { classes: out, rest };
}
module.exports = { classes };
