'use strict';
// The right panel of DSM Design, after Paper's inspector. With no selection: the page and the MCP connection.
// With a selection: Layout (position, rotation, size modes, flips, wrap in flex, absolute position), Blending, Fill,
// the flex layout of a frame, Text, Underline, Stroke, Shadow, Filters, Image, CSS and Export.
// An empty section shows a grey title and +. Each edit is an update_styles call for every selected node.
(function () {
    const D = () => window.Design, $ = id => document.getElementById(id), el = (...a) => D().el(...a), icon = (d, v) => D().svgIcon(d, v || '0 0 16 16');
    const state = { textMore: false, flexMore: false, padSides: false, corners: false };
    const resolve = v => String(v ?? '').replace(/var\(\s*(--[\w-]+)\s*\)/g, (m, name) => D().S.file.tokens.find(t => t.name === name)?.value ?? m);
    const commit = styles => D().tool$('update_styles', { updates: [{ nodeIds: D().selection(), styles }] }).catch(() => {});
    const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? String(+n.toFixed(2)) : ''; };
    const pxValue = v => /^-?[\d.]+$/.test(String(v).trim()) ? String(v).trim() + 'px' : String(v).trim();
    const I = {
        fit: '<path d="M2.5 2.5l3.5 3.5M6 3v3H3M13.5 2.5L10 6M10 3v3h3M2.5 13.5L6 10M3 10h3v3M13.5 13.5L10 10M13 10h-3v3" fill="none"/>',
        fill: '<path d="M6 6L2.5 2.5M2.5 5.5v-3h3M10 6l3.5-3.5M10.5 2.5h3v3M6 10l-3.5 3.5M2.5 10.5v3h3M10 10l3.5 3.5M13.5 10.5v3h-3" fill="none"/>',
        angle: '<path d="M2.5 13.5h11M2.5 13.5L10 4M6.5 13.5a4 4 0 0 0-1.4-3" fill="none"/>',
        rotate: '<rect x="2.5" y="7.5" width="6" height="6" rx="1" fill="none"/><path d="M6 4.5h3a3 3 0 0 1 3 3V9M7.5 3L6 4.5 7.5 6" fill="none"/>',
        flipH: '<path d="M8 2v12M6 4L2.5 12H6zM10 4l3.5 8H10z" fill="none"/>',
        flipV: '<path d="M2 8h12M4 6l8-3.5V6zM4 10l8 3.5V10z" fill="none"/>',
        eye: '<path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2" fill="#2a2a2a"/>',
        eyeOff: '<path d="M2.5 2.5l11 11M6.4 4A6.4 6.4 0 0 1 8 3.5C12.1 3.5 14.5 8 14.5 8a12 12 0 0 1-1.9 2.5M4.3 5.3C2.5 6.5 1.5 8 1.5 8S3.9 12.5 8 12.5c1 0 1.9-.3 2.7-.7" fill="none"/>',
        checker: '<rect x="2.5" y="2.5" width="11" height="11" fill="none" stroke-opacity=".5"/><path d="M2.5 2.5h3v3h-3zM8.5 2.5h3v3h-3zM5.5 5.5h3v3h-3zM11 5.5h2.5v3H11zM2.5 8.5h3v3h-3zM8.5 8.5h3v3h-3zM5.5 11h3v2.5h-3z" stroke="none" opacity=".6"/>',
        drop: '<path d="M8 2.5S4 7 4 9.8A4 4 0 0 0 12 9.8C12 7 8 2.5 8 2.5z" fill="none"/>',
        tokens: '<circle cx="5" cy="5" r="2.2" fill="none"/><circle cx="11" cy="5" r="2.2" fill="none"/><circle cx="5" cy="11" r="2.2" fill="none"/><circle cx="11" cy="11" r="2.2" fill="none"/>',
        picker: '<path d="M9.5 3.5l3 3M11 2a1.4 1.4 0 0 1 2 2l-1.5 1.5-3-3zM9.5 5.5L3.5 11.5 3 13l1.5-.5 6-6" fill="none"/>',
        solid: '<rect x="1.5" y="1.5" width="15" height="10" rx="2" fill="currentColor" fill-opacity=".55"/>',
        gradient: '<defs><linearGradient id="g" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity=".1"/><stop offset="1" stop-color="currentColor" stop-opacity=".6"/></linearGradient></defs><rect x="1.5" y="1.5" width="15" height="10" rx="2" fill="url(#g)"/>',
        image: '<rect x="1.5" y="1.5" width="15" height="10" rx="2" fill="none"/><path d="M2 10l4.5-4 3.5 3 2.5-2 4 3.5" fill="none"/>',
        family: '<path d="M6 13.5L8.5 3h4M5 7.5h5" fill="none"/>',
        weight: '<path d="M4.5 10L8 2.5l3.5 7.5M5.6 7.5h4.8M2.5 13.5h11M4 12l-1.5 1.5L4 15M12 12l1.5 1.5L12 15" fill="none"/>',
        size: '<path d="M3 2.5v11M1.5 4L3 2.5 4.5 4M1.5 12L3 13.5 4.5 12M7 13l3-9 3 9M8 10.5h4" fill="none"/>',
        lineHeight: '<path d="M3 2.5h10M3 13.5h10M5 11.5l3-7 3 7M6 9.5h4" fill="none"/>',
        tracking: '<path d="M2.5 2.5v11M13.5 2.5v11M5.5 11.5l2.5-7 2.5 7M6.3 9.5h3.4" fill="none"/>',
        sliders: '<path d="M5 2v4M5 10v4M11 2v2M11 8v6" fill="none"/><circle cx="5" cy="8" r="1.8" fill="none"/><circle cx="11" cy="6" r="1.8" fill="none"/>',
        left: '<path d="M2.5 4h11M2.5 8h7M2.5 12h9" fill="none"/>', center: '<path d="M2.5 4h11M4.5 8h7M3.5 12h9" fill="none"/>', right: '<path d="M2.5 4h11M6.5 8h7M4.5 12h9" fill="none"/>',
        top: '<path d="M3 2.5h10M8 13.5v-8M5 8.5l3-3 3 3" fill="none"/>', middle: '<path d="M3 8h10M8 2v4M6 4l2 2 2-2M8 14v-4M6 12l2-2 2 2" fill="none"/>', bottom: '<path d="M3 13.5h10M8 2.5v8M5 7.5l3 3 3-3" fill="none"/>',
        radius: '<path d="M2.5 6V4.5a2 2 0 0 1 2-2H6M10 2.5h1.5a2 2 0 0 1 2 2V6M13.5 10v1.5a2 2 0 0 1-2 2H10M6 13.5H4.5a2 2 0 0 1-2-2V10" fill="none"/>',
        chev: '<path d="M2.5 4l2.5 2.5L7.5 4" fill="none"/>', plus: '<path d="M8 3v10M3 8h10" fill="none"/>', minus: '<path d="M3 8h10" fill="none"/>',
        row: '<path d="M2 8h12M10.5 4.5L14 8l-3.5 3.5" fill="none"/>', column: '<path d="M8 2v12M4.5 10.5L8 14l3.5-3.5" fill="none"/>', wrap: '<path d="M2 4h9a3 3 0 0 1 0 6H5M7 8l-2 2 2 2" fill="none"/>'
    };
    const iconButton = (d, title, onclick, cls = '') => el('button', { class: 'icon-button ' + cls, title, 'aria-label': title, onclick }, icon(d));

    // A field: a label (text or icon; drag it to scrub a number), an input, a suffix. onCommit on Enter or blur.
    function field(label, value, onCommit, { suffix, title, disabled, placeholder, step = 1, cls = '' } = {}) {
        const input = el('input', { value: value ?? '', placeholder: placeholder ?? '', 'aria-label': title || (typeof label === 'string' ? label : ''), spellcheck: 'false', disabled });
        let saved = input.value;
        const save = () => { if (input.value === saved) return; saved = input.value; onCommit(input.value.trim()); };
        input.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') { save(); input.blur(); } if (e.key === 'Escape') { input.value = saved; input.blur(); } if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && /^-?[\d.]+/.test(input.value)) { e.preventDefault(); const n = parseFloat(input.value), d = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : step); input.value = input.value.replace(/^-?[\d.]+/, String(Math.round((n + d) * 100) / 100)); save(); } });
        input.addEventListener('blur', save);
        const lab = el('span', { class: 'label', title: title || '' }, typeof label === 'string' ? label : label);
        if (!disabled) lab.addEventListener('pointerdown', e => {
            const n0 = parseFloat(input.value); if (!Number.isFinite(n0)) return; e.preventDefault(); lab.setPointerCapture(e.pointerId); const x0 = e.clientX, unit = input.value.replace(/^-?[\d.]+/, '');
            const move = ev => { input.value = (Math.round((n0 + (ev.clientX - x0) * (ev.shiftKey ? 10 : step)) * 100) / 100) + unit; };
            const up = () => { lab.removeEventListener('pointermove', move); lab.removeEventListener('pointerup', up); save(); };
            lab.addEventListener('pointermove', move); lab.addEventListener('pointerup', up);
        });
        return el('label', { class: 'field ' + cls + (disabled ? ' disabled' : ''), title: title || '' }, [label === '' ? null : lab, input, suffix ? el('span', { class: 'suffix', text: suffix }) : null]);
    }
    // A field with a menu (Paper's "W Fill ⌄"): the input takes a number; the chevron opens the modes.
    function combo(label, value, options, current, onPick, onType, title) {
        const f = field(label, value, onType, { title });
        const sel = el('select', { 'aria-label': title + ' mode' }, options.map(([v, t]) => el('option', { value: v, text: t }))); sel.value = current;
        sel.addEventListener('change', () => onPick(sel.value)); sel.addEventListener('keydown', e => e.stopPropagation());
        const wrap = el('span', { style: 'position:relative;display:grid;place-items:center;width:12px;height:22px;flex:none' }, [icon(I.chev, '0 0 10 10'), sel]);
        wrap.firstChild.classList.add('chev'); Object.assign(sel.style, { position: 'absolute', inset: '0 -4px', opacity: 0, width: '22px' });
        f.classList.add('combo-field'); f.append(wrap); return f;
    }
    const dropdown = (iconD, options, value, onChange, title, cls = '') => {
        const s = el('select', { 'aria-label': title }, options.map(o => el('option', { value: Array.isArray(o) ? o[0] : o, text: Array.isArray(o) ? o[1] : o }))); s.value = value;
        s.addEventListener('change', () => onChange(s.value)); s.addEventListener('keydown', e => e.stopPropagation());
        return el('label', { class: 'field ' + cls, title }, [iconD ? el('span', { class: 'label' }, icon(iconD)) : null, s, Object.assign(icon(I.chev, '0 0 10 10'), { classList: 'chev' })]);
    };
    const seg = (items, value, onChange, cls = '') => el('div', { class: 'seg ' + cls }, items.map(([v, label, d]) => el('button', { class: v === value ? 'on' : '', title: label, 'aria-label': label, 'aria-pressed': String(v === value), onclick: () => onChange(v) }, d ? icon(d) : label)));
    const section = (title, kids, tools = [], { empty = false } = {}) => el('section', { class: 'insp-section' + (empty ? ' empty' : '') }, [el('div', { class: 'insp-title' }, [typeof title === 'string' ? el('span', { text: title }) : title, el('span', { class: 'spacer' }), el('span', { class: 'tools' }, tools)]), ...kids]);
    const emptySection = (title, onAdd) => section(title, [], [iconButton(I.plus, 'Add ' + title.toLowerCase(), onAdd)], { empty: true });
    const grid = (n, ...kids) => el('div', { class: 'grid' + n }, kids);

    // Colours: a value becomes 6 hex digits and an alpha in %, through the parser of the canvas 2D context.
    const ctx2d = document.createElement('canvas').getContext('2d');
    function parseColor(v) {
        const r = resolve(v).trim(); if (!r || r === 'none' || r === 'transparent') return { hex: '', alpha: r === 'transparent' ? 0 : 100 };
        ctx2d.fillStyle = '#000000'; ctx2d.fillStyle = r; const c = ctx2d.fillStyle;
        if (c.startsWith('#')) return { hex: c.slice(1).toUpperCase(), alpha: 100 };
        const m = c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/); if (!m) return { hex: '', alpha: 100 };
        return { hex: [m[1], m[2], m[3]].map(x => (+x).toString(16).padStart(2, '0')).join('').toUpperCase(), alpha: Math.round((m[4] === undefined ? 1 : +m[4]) * 100) };
    }
    function colorOf(hex, alpha) { const h = hex.replace(/^#/, ''); if (!/^[\da-f]{6}$/i.test(h)) return null; if (alpha >= 100) return '#' + h.toUpperCase(); const n = parseInt(h, 16); return `rgba(${n >> 16}, ${n >> 8 & 255}, ${n & 255}, ${Math.max(0, alpha) / 100})`; }
    function tokenPopover(anchor, type, onPick) {
        document.querySelector('.popover')?.remove();
        const list = D().S.file.tokens.filter(t => t.type === type);
        const p = el('div', { class: 'popover', role: 'menu' }, list.length ? list.map(t => el('button', { onclick: () => { p.remove(); onPick(`var(${t.name})`); } }, [type === 'color' ? (() => { const s = el('span', { class: 'swatch' }, [el('i')]); s.firstChild.style.background = resolve(t.value); return s; })() : null, el('span', { text: t.name }), el('span', { class: 'muted', text: String(t.value) })])) : [el('div', { class: 'muted-note', style: 'padding:8px', text: 'This file has no tokens of this type. Add them in the Theme tab.' })]);
        const r = anchor.getBoundingClientRect(); Object.assign(p.style, { top: Math.min(r.bottom + 4, innerHeight - 330) + 'px', left: Math.max(8, r.right - 240) + 'px' });
        document.body.append(p); setTimeout(() => document.addEventListener('pointerdown', function off(e) { if (!p.contains(e.target)) { p.remove(); document.removeEventListener('pointerdown', off); } }), 0);
    }
    // Paper's colour row: swatch, hex, alpha, then the token button and the eyedropper.
    function colorRow(value, onCommit, tokenType = 'color') {
        const isToken = /^var\(/.test(String(value || '').trim()), c = parseColor(value);
        const swatch = el('span', { class: 'swatch' }, [el('i')]); swatch.firstChild.style.background = resolve(value) || 'transparent';
        const picker = el('input', { type: 'color', value: c.hex ? '#' + c.hex.toLowerCase() : '#000000', 'aria-label': 'Choose a colour' }); picker.addEventListener('change', () => onCommit(colorOf(picker.value, c.alpha))); swatch.append(picker);
        let main;
        if (isToken) main = el('label', { class: 'field', title: value }, [swatch, el('span', { class: 'token-pill', text: String(value).replace(/^var\(\s*--|\s*\)$/g, ''), style: 'flex:1;min-width:0' }), el('button', { class: 'icon-button', title: 'Detach the token', text: '×', style: 'width:18px;height:18px;font-size:13px', onclick: e => { e.preventDefault(); onCommit(colorOf(c.hex || '000000', c.alpha)); } })]);
        else {
            main = field('', c.hex, v => { const col = colorOf(v, c.alpha) ?? (v ? v : null); onCommit(col); }, { title: 'Hex colour', placeholder: '—' });
            main.prepend(swatch);
            const alpha = el('input', { value: c.alpha + '%', class: 'alpha', 'aria-label': 'Alpha', style: 'width:38px;flex:none;text-align:right;color:var(--label)' });
            alpha.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') alpha.blur(); });
            alpha.addEventListener('change', () => onCommit(colorOf(c.hex || '000000', parseFloat(alpha.value)))); main.append(alpha);
        }
        const tok = iconButton(I.tokens, 'Use a token', e => tokenPopover(e.currentTarget, tokenType, onCommit));
        const drop = iconButton(I.picker, 'Pick a colour from the screen', async () => { if (!window.EyeDropper) return D().toast('This browser has no eyedropper.'); try { const r = await new EyeDropper().open(); onCommit(colorOf(r.sRGBHex, 100)); } catch {} });
        return el('div', { class: 'fill-row' }, [main, tok, drop]);
    }

    // Transform: rotate(a) scaleX(-1) scaleY(-1), kept apart from other transforms.
    function transformParts(t) { const s = String(t || ''); return { rotate: parseFloat(s.match(/rotate\(\s*(-?[\d.]+)deg\s*\)/)?.[1] || 0), fx: /scaleX\(\s*-1\s*\)/.test(s), fy: /scaleY\(\s*-1\s*\)/.test(s), rest: s.replace(/rotate\([^)]*\)|scaleX\([^)]*\)|scaleY\([^)]*\)/g, '').trim() }; }
    function transformOf(p) { const parts = [p.rest, p.rotate ? `rotate(${+p.rotate.toFixed(2)}deg)` : '', p.fx ? 'scaleX(-1)' : '', p.fy ? 'scaleY(-1)' : ''].filter(Boolean); return parts.length ? parts.join(' ') : null; }

    // Sizing: Fixed (px), Fill (flex-grow on the main axis, stretch on the cross axis, 100% outside flex), Fit (fit-content).
    function sizing(n, axis) {
        const D_ = D(), parent = D_.N(n.parent), flexParent = parent && parent.type !== 'Root' && (parent.styles.display || (D_.isArtboard(parent) ? 'flex' : '')).includes('flex');
        const dir = parent ? (parent.styles.flexDirection || (D_.isArtboard(parent) ? 'column' : 'row')) : 'row', main = flexParent && ((axis === 'width') === dir.startsWith('row'));
        const v = n.styles[axis]; let mode = 'fixed';
        if (main && (String(n.styles.flexGrow) === '1' || /^1( |$)/.test(n.styles.flex || ''))) mode = 'fill';
        else if (!main && flexParent && n.styles.alignSelf === 'stretch') mode = 'fill';
        else if (v === '100%') mode = 'fill';
        else if (!v || /fit-content|max-content|auto/.test(v)) mode = !v && flexParent && !main && !['center', 'flex-start', 'flex-end', 'start', 'end'].includes(parent.styles.alignItems || 'stretch') && !n.styles.alignSelf ? 'fill' : 'fit';
        const styles = m => {
            const r = D_.worldRect(n.id), s = {};
            if (m === 'fixed') { s[axis] = Math.round(axis === 'width' ? r.width : r.height) + 'px'; if (main) Object.assign(s, { flexGrow: null, flex: null, flexBasis: null }); else s.alignSelf = null; }
            if (m === 'fit') { s[axis] = 'fit-content'; if (main) Object.assign(s, { flexGrow: null, flex: null, flexBasis: null }); else if (flexParent) s.alignSelf = 'flex-start'; }
            if (m === 'fill') { if (main) Object.assign(s, { flexGrow: 1, flexBasis: '0px', [axis]: null, flex: null }); else if (flexParent) Object.assign(s, { alignSelf: 'stretch', [axis]: null }); else s[axis] = '100%'; }
            return s;
        };
        return { mode, styles, set: m => commit(styles(m)), options: D_.isArtboard(n) ? [['fixed', 'Fixed'], ['fit', 'Fit']] : [['fixed', 'Fixed'], ['fill', 'Fill'], ['fit', 'Fit']] };
    }

    function render() {
        const host = $('inspector'); if (!D()?.S.file) return;
        const focused = document.activeElement && host.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
        const sel = D().selection(); host.replaceChildren(...(sel.length ? nodeSections(sel) : pageSections()));
        if (focused) host.querySelector(`[aria-label="${CSS.escape(focused)}"]`)?.focus();
    }
    function pageSections() {
        const p = D().page();
        return [
            section('Page', [colorRow(p.background || '#282828', v => D().command({ type: 'set_page_background', pageId: p.id, background: v || '#282828' }).then(() => D().reload()))]),
            section('MCP', [el('button', { class: 'wide', text: 'Connect more agents', onclick: showMcp })])
        ];
    }
    function nodeSections(sel) {
        const D_ = D(), n = D_.N(sel[0]), s = n.styles, art = D_.isArtboard(n), r = D_.worldRect(n.id) || { x: 0, y: 0, width: 0, height: 0 }, parent = D_.N(n.parent);
        const pr = parent && parent.type !== 'Root' ? D_.worldRect(parent.id) || { x: 0, y: 0 } : { x: 0, y: 0 }, free = art || s.position === 'absolute', out = [];
        const t = transformParts(s.transform), w = sizing(n, 'width'), h = sizing(n, 'height');
        const sizeValue = (z, axis) => z.mode === 'fixed' ? num(axis === 'width' ? r.width : r.height) : z.mode === 'fill' ? 'Fill' : 'Fit';
        // Layout
        const layoutTitle = n.type === 'Frame' ? el('label', { class: 'title-menu' }, [el('span', { text: 'Layout' }), Object.assign(icon(I.chev, '0 0 10 10'), { classList: 'chev' }), (() => { const m = el('select', { 'aria-label': 'Layout mode' }, [el('option', { value: 'free', text: 'Freeform' }), el('option', { value: 'flex', text: 'Flex' })]); m.value = isFlex(n) ? 'flex' : 'free'; m.onchange = () => commit(m.value === 'flex' ? { display: 'flex', flexDirection: 'column' } : { display: art ? 'block' : null, flexDirection: null, gap: null, justifyContent: null, alignItems: null, flexWrap: null }); m.addEventListener('keydown', e => e.stopPropagation()); return m; })()]) : 'Layout';
        out.push(section(layoutTitle, [
            grid(3,
                field('X', free ? num(s.left) : num(r.x - pr.x), v => commit({ left: pxValue(v) }), { disabled: !free, title: free ? 'X' : 'X: the flex layout sets it. Choose Absolute position to move it freely.' }),
                field('Y', free ? num(s.top) : num(r.y - pr.y), v => commit({ top: pxValue(v) }), { disabled: !free, title: free ? 'Y' : 'Y: the flex layout sets it.' }),
                field(icon(I.angle), t.rotate + '°', v => commit({ transform: transformOf({ ...t, rotate: parseFloat(v) || 0 }) }), { title: 'Rotation' })),
            grid(3,
                combo('W', sizeValue(w, 'width'), w.options, w.mode, m => w.set(m), v => commit(/^fill$/i.test(v) ? w.styles('fill') : /^fit$/i.test(v) ? w.styles('fit') : { ...w.styles('fixed'), width: pxValue(v) }), 'Width'),
                combo('H', sizeValue(h, 'height'), h.options, h.mode, m => h.set(m), v => commit(/^fill$/i.test(v) ? h.styles('fill') : /^fit$/i.test(v) ? h.styles('fit') : { ...h.styles('fixed'), height: pxValue(v) }), 'Height'),
                el('div', { class: 'btn-group' }, [
                    el('button', { title: 'Rotate 90°', onclick: () => commit({ transform: transformOf({ ...t, rotate: (t.rotate + 90) % 360 }) }) }, icon(I.rotate)),
                    el('button', { title: 'Flip horizontal', onclick: () => commit({ transform: transformOf({ ...t, fx: !t.fx }) }) }, icon(I.flipH)),
                    el('button', { title: 'Flip vertical', onclick: () => commit({ transform: transformOf({ ...t, fy: !t.fy }) }) }, icon(I.flipV))
                ])),
            ...(n.type === 'Frame' && isFlex(n) ? flexPart(n) : art ? [] : [el('button', { class: 'wide', onclick: () => n.type === 'Frame' ? commit({ display: 'flex', flexDirection: 'column' }) : window.DesignTools?.group(false) }, [el('span', { text: n.type === 'Frame' ? 'Add flex' : 'Wrap in flex' }), el('kbd', { text: '⇧A' })])]),
            ...(art ? [] : [el('label', { class: 'check' }, [el('input', { type: 'checkbox', checked: s.position === 'absolute' ? true : undefined, onchange: e => commit(e.target.checked ? { position: 'absolute', left: Math.round(r.x - pr.x) + 'px', top: Math.round(r.y - pr.y) + 'px', ...(w.mode === 'fill' ? { width: Math.round(r.width) + 'px', flexGrow: null, flexBasis: null, alignSelf: null } : {}), ...(h.mode === 'fill' ? { height: Math.round(r.height) + 'px' } : {}) } : { position: null, left: null, top: null, right: null, bottom: null }) }), el('span', { text: 'Absolute position' })])]),
            ...(n.type === 'Frame' ? [el('label', { class: 'check', style: 'margin-top:8px' }, [el('input', { type: 'checkbox', checked: /hidden|clip/.test(s.overflow || '') ? true : undefined, onchange: e => commit({ overflow: e.target.checked ? 'hidden' : null }) }), el('span', { text: 'Clip content' }), el('kbd', { text: '⌥C', style: 'font:inherit;color:var(--muted)' })])] : [])
        ], [n.type === 'Image' ? null : iconButton(I.fit, 'Fit the content (width and height)', () => commit({ ...w.styles('fit'), ...h.styles('fit') })), art ? null : iconButton(I.fill, 'Fill the parent (width and height)', () => commit({ ...w.styles('fill'), ...h.styles('fill') }))]));
        // Radius (a frame or an image)
        if (n.type === 'Frame' || n.type === 'Image') out.push(radiusSection(n));
        // Blending
        const opacity = s.opacity === undefined ? '100%' : String(s.opacity).includes('%') ? s.opacity : Math.round(parseFloat(resolve(s.opacity)) * 100) + '%';
        out.push(section('Blending', [grid(2,
            field(icon(I.checker), opacity, v => commit({ opacity: v === '100%' || v === '100' ? null : /^[\d.]+%?$/.test(v) ? String(Math.min(100, parseFloat(v)) / 100) : v }), { title: 'Opacity' }),
            dropdown(I.drop, [['normal', 'Normal'], ['multiply', 'Multiply'], ['screen', 'Screen'], ['overlay', 'Overlay'], ['darken', 'Darken'], ['lighten', 'Lighten'], ['color-dodge', 'Color dodge'], ['color-burn', 'Color burn'], ['hard-light', 'Hard light'], ['soft-light', 'Soft light'], ['difference', 'Difference'], ['exclusion', 'Exclusion'], ['hue', 'Hue'], ['saturation', 'Saturation'], ['color', 'Color'], ['luminosity', 'Luminosity']], s.mixBlendMode || 'normal', v => commit({ mixBlendMode: v === 'normal' ? null : v }), 'Blend mode'))
        ], [iconButton(n.hidden ? I.eyeOff : I.eye, n.hidden ? 'Show the layer' : 'Hide the layer', () => D_.command({ type: 'set_flags', ids: sel, hidden: !n.hidden }))]));
        // Fill: the text colour of a Text, the background of the other layers
        out.push(fillSection(n));
        if (n.type === 'Text' || (n.type === 'Frame' && Object.keys(s).some(k => /^(font|lineHeight|letterSpacing|textAlign|color)/.test(k)))) out.push(textSection(n));
        if (n.type === 'Text') {
            const u = /underline/.test(s.textDecorationLine || s.textDecoration || '');
            out.push(u ? section('Underline', [grid(3, field('', s.textDecorationThickness ?? 'auto', v => commit({ textDecorationThickness: v === 'auto' ? null : pxValue(v) }), { title: 'Thickness' }), field('', s.textUnderlineOffset ?? 'auto', v => commit({ textUnderlineOffset: v === 'auto' ? null : pxValue(v) }), { title: 'Offset' }), dropdown(null, ['solid', 'dotted', 'dashed', 'wavy', 'double'], s.textDecorationStyle || 'solid', v => commit({ textDecorationStyle: v === 'solid' ? null : v }), 'Underline style')), colorRow(s.textDecorationColor || '', v => commit({ textDecorationColor: v || null }))], [iconButton(I.minus, 'Remove the underline', () => commit({ textDecoration: null, textDecorationLine: null, textDecorationThickness: null, textUnderlineOffset: null, textDecorationStyle: null, textDecorationColor: null }))]) : emptySection('Underline', () => commit({ textDecorationLine: 'underline' })));
        }
        // Paper's lists: a text has Underline, Stroke, Shadow and Filters; another layer has Fill, Outline, Border, Shadow, Inner shadow and Filters.
        if (n.type === 'Text') out.push(textStrokeSection(n), shadowSection(n, false), filterSection(n));
        else out.push(outlineSection(n), borderSection(n), shadowSection(n, false), shadowSection(n, true), filterSection(n));
        out.push(exportSection(sel, n));
        if (sel.every(id => ['Frame', 'Text'].includes(D().N(id)?.type))) out.push(promoteSection(sel, n));
        return out;
    }
    function promoteSection(sel, n) {
        const label = sel.length > 1 ? `Promote ${sel.length} state frames` : 'Promote to DSM Component';
        const btn = el('button', { class: 'wide', text: label, onclick: async () => {
            const r = await D().command({ type: 'promote_to_component', ids: sel, save: true });
            const res = r.result;
            const status = res.check.ok ? `0 errors (${res.check.reachable} states)` : `${res.check.errors.length} error(s) to resolve`;
            D().toast(`Promoted "${res.name}" → components/${res.name}.json (${status}). Open / to inspect.`);
        } });
        return section('DSM Component', [
            el('p', { class: 'muted-note', text: sel.length > 1 ? 'Extract layout, roles and state look diffs into a verified dsm-component-v1 file.' : 'Extract layout, parts and role tokens into a verified dsm-component-v1 file. Select multiple state artboards (e.g. Rest, Hover, Disabled) to infer look rules.' }),
            btn
        ], []);
    }
    function imageFill(n) {
        const s = n.styles, thumb = el('button', { class: 'thumb', title: 'Replace the image', onclick: () => replaceImage(n) }, el('img', { src: n.src, alt: '' }));
        const size = el('span', { class: 'muted-note', text: '' }), name = decodeURIComponent(String(n.src).split('/').pop().split('?')[0]).replace(/^[0-9a-f]{16}(?=\.)/, n.alt || n.name || 'file');
        const probe = new Image(); probe.onload = () => { size.textContent = `${probe.naturalWidth}×${probe.naturalHeight}`; }; probe.src = n.src;
        return section('Fill', [
            el('div', { style: 'display:flex;align-items:center;gap:6px' }, [el('div', { class: 'type-seg' }, [['solid', 'Solid', I.solid], ['gradient', 'Gradient', I.gradient], ['image', 'Image', I.image]].map(([k, label, d]) => el('button', { class: k === 'image' ? 'on' : '', title: k === 'image' ? label : label + ': not available for an image layer', disabled: k !== 'image' }, icon(d, '0 0 18 13')))), el('span', { class: 'spacer' })]),
            el('div', { class: 'image-row' }, [thumb, el('div', { style: 'min-width:0;flex:1' }, [el('div', { class: 'image-name', text: name.length > 28 ? name.slice(0, 26) + '…' : name, title: n.src }), size]),
                dropdown(null, [['fill', 'Stretch'], ['cover', 'Cover'], ['contain', 'Contain'], ['none', 'Original']], s.objectFit || 'fill', v => commit({ objectFit: v === 'fill' ? null : v }), 'Image fit', 'fit-select')])
        ], [iconButton(I.plus, 'Replace the image', () => replaceImage(n))]);
    }
    function fillSection(n) {
        if (n.type === 'Image') return imageFill(n);
        // A text with a gradient or an image fill paints its background through its glyphs (background-clip: text).
        const s = n.styles, text = n.type === 'Text', clipped = text && /text/.test(s.backgroundClip || s.WebkitBackgroundClip || ''), key = text ? 'color' : s.backgroundColor !== undefined || s.background === undefined ? 'backgroundColor' : 'background';
        const value = text ? (clipped ? null : s.color) : s.backgroundColor ?? s.background, image = (!text || clipped) && s.backgroundImage;
        const kind = image ? (/gradient\(/.test(image) ? 'gradient' : 'image') : 'solid';
        if (!value && !image) return emptySection('Fill', () => commit(text ? { color: '#000000' } : { backgroundColor: '#FFFFFF' }));
        const remove = () => commit(text ? { color: null, backgroundImage: null, backgroundClip: null, WebkitBackgroundClip: null, backgroundSize: null, backgroundPosition: null } : { backgroundColor: null, background: null, backgroundImage: null, backgroundSize: null, backgroundPosition: null, backgroundRepeat: null });
        const types = [el('div', { class: 'type-seg' }, [['solid', 'Solid', I.solid], ['gradient', 'Gradient', I.gradient], ['image', 'Image', I.image]].map(([k, label, d]) => el('button', { class: k === kind ? 'on' : '', title: label, 'aria-label': label, onclick: () => setFillKind(n, k) }, icon(d, '0 0 18 13'))))];
        const rows = [];
        if (kind === 'solid') rows.push(colorRow(value, v => commit({ [key]: v || null })));
        if (kind === 'gradient') {
            const m = image.match(/linear-gradient\(\s*(-?[\d.]+deg)?\s*,?\s*(.+)\)$/), stops = m ? m[2].split(/,(?![^(]*\))/).map(x => x.trim()) : [];
            const write = (angle, list) => commit({ backgroundImage: `linear-gradient(${angle}, ${list.join(', ')})` });
            rows.push(grid(3, field(icon(I.angle), (m?.[1] || '180deg').replace('deg', '°'), v => write((parseFloat(v) || 0) + 'deg', stops), { title: 'Angle' })));
            stops.forEach((stop, i) => { const [color, pos = ''] = stop.split(/\s+(?=[\d.]+%$)/); rows.push(colorRow(color, v => { const next = stops.slice(); next[i] = [v, pos].filter(Boolean).join(' '); write(m?.[1] || '180deg', next); })); });
        }
        if (kind === 'image') rows.push(grid(2, dropdown(null, [['cover', 'Cover'], ['contain', 'Contain'], ['auto', 'Original']], s.backgroundSize || 'auto', v => commit({ backgroundSize: v === 'auto' ? null : v, backgroundPosition: 'center', backgroundRepeat: 'no-repeat' }), 'Image fit'), el('button', { class: 'wide', style: 'margin-top:0', text: 'Replace…', onclick: () => replaceImage(n, true) })));
        return section('Fill', [el('div', { style: 'display:flex;align-items:center;gap:6px' }, [...types, el('span', { class: 'spacer' }), iconButton(I.minus, 'Remove the fill', remove)]), ...rows], []);
    }
    function setFillKind(n, k) {
        if (n.type === 'Text') {
            const c = n.styles.color && !/transparent/.test(n.styles.color) ? n.styles.color : '#000000', clip = { backgroundClip: 'text', WebkitBackgroundClip: 'text', color: 'transparent' };
            if (k === 'solid') return commit({ backgroundImage: null, backgroundClip: null, WebkitBackgroundClip: null, backgroundSize: null, backgroundPosition: null, color: c === 'transparent' ? '#000000' : c });
            if (k === 'gradient') return commit({ ...clip, backgroundImage: `linear-gradient(90deg, ${parseColor(c).hex ? '#' + parseColor(c).hex : '#000000'}, #B4532A)` });
            return upload(url => commit({ ...clip, backgroundImage: `url("${url}")`, backgroundSize: 'cover', backgroundPosition: 'center' }));
        }
        const c = n.styles.backgroundColor || n.styles.background || '#FFFFFF';
        if (k === 'solid') return commit({ backgroundImage: null, backgroundSize: null, backgroundPosition: null, backgroundRepeat: null, backgroundColor: c });
        if (k === 'gradient') return commit({ backgroundImage: `linear-gradient(180deg, ${parseColor(c).hex ? '#' + parseColor(c).hex : '#FFFFFF'}, #000000)`, background: null });
        replaceImage(n, true);
    }
    function upload(cb) {
        const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml,image/avif' });
        input.onchange = async () => { const f = input.files[0]; if (!f) return; const data = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(f); }); const up = await fetch('/api/design/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: f.name, data }) }).then(r => r.json()); if (up.error) return D().toast(up.error); cb(up.url); };
        input.click();
    }
    function replaceImage(n, background) {
        upload(async url => {
            if (background) return commit({ backgroundImage: `url("${url}")`, backgroundSize: 'cover', backgroundPosition: 'center', backgroundRepeat: 'no-repeat' });
            const r = await D().tool$('write_html', { targetNodeId: n.id, mode: 'replace', html: `<img layer-name="${n.name.replace(/[<>"&]/g, '')}" src="${url}" style="${Object.entries(n.styles).map(([k, v]) => `${D().kebab(k)}: ${v}`).join('; ')}">` });
            await D().reload(); D().select(r.createdNodeIds);
        });
    }
    function textSection(n) {
        const s = n.styles, families = ['System Sans-Serif', 'Inter', 'Helvetica Neue', 'SF Pro', 'Georgia', 'IBM Plex Sans', 'IBM Plex Mono', 'Space Grotesk', 'DM Sans', 'Manrope', 'Fraunces', 'Playfair Display', 'JetBrains Mono', ...D().S.file.tokens.filter(t => t.type === 'fontFamily').map(t => `var(${t.name})`)];
        const famValue = !s.fontFamily ? 'System Sans-Serif' : /^system-ui/.test(s.fontFamily) ? 'System Sans-Serif' : String(s.fontFamily).replace(/^["']|["']$/g, '');
        const fam = field(icon(I.family), famValue, v => commit({ fontFamily: !v || v === 'System Sans-Serif' ? null : v }), { title: 'Font family' });
        const list = el('datalist', { id: 'families' }, families.map(f => el('option', { value: f }))); fam.querySelector('input').setAttribute('list', 'families'); fam.append(list, Object.assign(icon(I.chev, '0 0 10 10'), { classList: 'chev' }));
        const W = { 100: 'Thin', 200: 'Extra Light', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'Semibold', 700: 'Bold', 800: 'Extra Bold', 900: 'Black' };
        const weight = String(s.fontWeight ?? (/^h\d$/.test(n.tag) ? '' : '400'));
        const lsEm = s.letterSpacing === undefined ? 0 : /em$/.test(s.letterSpacing) ? parseFloat(s.letterSpacing) : /px$/.test(s.letterSpacing) ? parseFloat(s.letterSpacing) / (parseFloat(resolve(s.fontSize)) || 16) : null;
        const va = s.alignContent || 'start';
        const more = state.textMore ? [grid(2,
            dropdown(null, [['none', 'As typed'], ['uppercase', 'UPPER CASE'], ['lowercase', 'lower case'], ['capitalize', 'Title Case']], s.textTransform || 'none', v => commit({ textTransform: v === 'none' ? null : v }), 'Case'),
            dropdown(null, [['normal', 'Wrap'], ['nowrap', 'One line'], ['pre-wrap', 'Keep spaces']], s.whiteSpace || 'normal', v => commit({ whiteSpace: v === 'normal' ? null : v }), 'Wrap'),
            dropdown(null, [['normal', 'Upright'], ['italic', 'Italic']], s.fontStyle || 'normal', v => commit({ fontStyle: v === 'normal' ? null : v }), 'Style'),
            dropdown(null, [['', 'No truncation'], ['ellipsis', 'Truncate …']], s.textOverflow === 'ellipsis' ? 'ellipsis' : '', v => commit(v ? { textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' } : { textOverflow: null }), 'Truncation'))] : [];
        return section('Text', [
            el('div', { class: 'grid3' }, [el('div', { class: 'span3' }, fam)]),
            el('div', { class: 'grid3' }, [el('div', { class: 'span3' }, dropdown(I.weight, [['', 'Inherit'], ...Object.entries(W), ...D().S.file.tokens.filter(t => t.type === 'fontWeight').map(t => [`var(${t.name})`, t.name])], weight, v => commit({ fontWeight: v || null }), 'Font weight'))]),
            grid(3,
                field(icon(I.size), num(resolve(s.fontSize)) || (s.fontSize ?? '16'), v => commit({ fontSize: v ? pxValue(v) : null }), { title: 'Font size' }),
                field(icon(I.lineHeight), s.lineHeight === undefined ? 'Auto' : /px$/.test(s.lineHeight) ? num(s.lineHeight) : s.lineHeight, v => commit({ lineHeight: !v || /^auto$/i.test(v) ? null : pxValue(v) }), { title: 'Line height' }),
                field(icon(I.tracking), lsEm === null ? s.letterSpacing : Math.round(lsEm * 1000) / 10 + '%', v => commit({ letterSpacing: !v || v === '0%' || v === '0' ? null : /%$/.test(v) || /^-?[\d.]+$/.test(v) ? (parseFloat(v) / 100) + 'em' : v }), { title: 'Letter spacing (% of the font size)', step: .1 })),
            el('div', { class: 'grid2' }, [
                seg([['left', 'Align left', I.left], ['center', 'Align centre', I.center], ['right', 'Align right', I.right]], s.textAlign || 'left', v => commit({ textAlign: v === 'left' ? null : v })),
                seg([['start', 'Align top', I.top], ['center', 'Align middle', I.middle], ['end', 'Align bottom', I.bottom]], va === 'flex-start' ? 'start' : va === 'flex-end' ? 'end' : va, v => commit({ alignContent: v === 'start' ? null : v }))
            ]),
            ...more
        ], [iconButton(I.sliders, state.textMore ? 'Fewer text options' : 'More text options', () => { state.textMore = !state.textMore; render(); }, state.textMore ? 'on' : '')]);
    }
    const isFlex = n => (n.styles.display || (D().isArtboard(n) ? 'flex' : '')).includes('flex');
    // Paper's Flex part: the alignment grid; the direction and the gap; wrap and more options; the padding (2 axes, or 4 sides).
    function flexPart(n) {
        const s = n.styles, art = D().isArtboard(n), dir = s.flexDirection || (art ? 'column' : 'row'), isRow = dir.startsWith('row'), reverse = dir.endsWith('reverse'), wrap = s.flexWrap === 'wrap', justify = s.justifyContent || 'flex-start', align = s.alignItems || 'stretch';
        const ALIGN = ['flex-start', 'center', 'flex-end'], g = el('div', { class: 'align-grid', role: 'group', 'aria-label': 'Alignment' });
        const set = justify !== 'flex-start' && justify !== 'normal' || align !== 'stretch';
        for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) {
            const main = isRow ? x : y, cross = isRow ? y : x;
            const onMain = ['space-between', 'space-around', 'space-evenly'].includes(justify) ? true : justify === ALIGN[main] || (main === 0 && ['start', 'normal'].includes(justify));
            const on = set && onMain && (align === ALIGN[cross] || (cross === 0 && ['start', 'stretch', 'normal'].includes(align)));
            g.append(el('button', { class: on ? 'on' : '', title: `${['Top', 'Middle', 'Bottom'][y]} ${['left', 'centre', 'right'][x]}`, onclick: () => commit({ justifyContent: ['space-between', 'space-around', 'space-evenly'].includes(justify) ? justify : ALIGN[main] === 'flex-start' ? null : ALIGN[main], alignItems: ALIGN[cross] }) }));
        }
        const pad = paddings(s), between = justify === 'space-between', gapIcon = isRow ? '<rect x="2.5" y="2.5" width="4" height="11" rx="1" fill="none"/><rect x="9.5" y="2.5" width="4" height="11" rx="1" fill="none"/>' : '<rect x="2.5" y="2.5" width="11" height="4" rx="1" fill="none"/><rect x="2.5" y="9.5" width="11" height="4" rx="1" fill="none"/>';
        const more = state.flexMore ? [grid(2,
            dropdown(null, [['flex-start', 'Packed'], ['space-between', 'Space between'], ['space-around', 'Space around'], ['space-evenly', 'Space evenly']], ['space-between', 'space-around', 'space-evenly'].includes(justify) ? justify : 'flex-start', v => commit({ justifyContent: v === 'flex-start' ? null : v }), 'Distribution'),
            dropdown(null, [['stretch', 'Stretch'], ['flex-start', 'Start'], ['center', 'Centre'], ['flex-end', 'End'], ['baseline', 'Baseline']], ['stretch', 'flex-start', 'center', 'flex-end', 'baseline'].includes(align) ? align : 'stretch', v => commit({ alignItems: v === 'stretch' ? null : v }), 'Cross-axis alignment'),
            el('label', { class: 'check', style: 'margin:0' }, [el('input', { type: 'checkbox', checked: reverse ? true : undefined, onchange: e => commit({ flexDirection: (isRow ? 'row' : 'column') + (e.target.checked ? '-reverse' : '') }) }), el('span', { text: 'Reverse' })]))] : [];
        const sides = state.padSides ? [grid(2, ...[['Top', 't'], ['Right', 'r'], ['Bottom', 'b'], ['Left', 'l']].map(([side, k]) => field(side[0], num(pad[k]) || pad[k], v => commit({ ...pad.longhands, ['padding' + side]: pxValue(v), padding: null }), { title: side + ' padding' })))]
            : [el('div', { class: 'flex3' }, [field(icon('<rect x="2.5" y="2.5" width="11" height="11" rx="2" fill="none"/><path d="M6 5.5v5M10 5.5v5" fill="none"/>'), pad.l === pad.r ? num(pad.l) || pad.l : 'Mixed', v => commit({ ...pad.longhands, paddingLeft: pxValue(v), paddingRight: pxValue(v), padding: null }), { title: 'Horizontal padding' }), field(icon('<rect x="2.5" y="2.5" width="11" height="11" rx="2" fill="none"/><path d="M5.5 6h5M5.5 10h5" fill="none"/>'), pad.t === pad.b ? num(pad.t) || pad.t : 'Mixed', v => commit({ ...pad.longhands, paddingTop: pxValue(v), paddingBottom: pxValue(v), padding: null }), { title: 'Vertical padding' }), iconButton('<rect x="2.5" y="2.5" width="11" height="11" rx="2.5" fill="none"/><path d="M5 5.5v5M11 5.5v5M5.5 5h5M5.5 11h5" fill="none" stroke-width="1"/>', 'Padding for each side', () => { state.padSides = true; render(); })])];
        return [
            el('div', { class: 'insp-sub' }, [el('span', { text: 'Flex' }), el('span', { class: 'spacer' }), iconButton(I.minus, 'Remove flex', () => commit({ display: art ? 'block' : null, flexDirection: null, gap: null, justifyContent: null, alignItems: null, flexWrap: null }))]),
            el('div', { class: 'flex3' }, [g, el('div', { style: 'display:flex;flex-direction:column;gap:8px;min-width:0' }, [
                seg([['column', 'Vertical', '<path d="M8 3v10M4.5 9.5L8 13l3.5-3.5" fill="none"/>'], ['row', 'Horizontal', '<path d="M3 8h10M9.5 4.5L13 8l-3.5 3.5" fill="none"/>']], isRow ? 'row' : 'column', v => commit({ flexDirection: v + (reverse ? '-reverse' : '') })),
                field(icon(gapIcon), between ? 'Auto' : num(s.gap) || (s.gap ?? '0'), v => commit(/^auto$/i.test(v) ? { justifyContent: 'space-between', gap: null } : { gap: pxValue(v), ...(between ? { justifyContent: null } : {}) }), { title: 'Gap (Auto: space between)' })
            ]), el('div', { style: 'display:flex;flex-direction:column;gap:8px' }, [iconButton(I.wrap, wrap ? 'No wrap' : 'Wrap', () => commit({ flexWrap: wrap ? null : 'wrap' }), wrap ? 'on' : ''), iconButton(I.sliders, state.flexMore ? 'Fewer flex options' : 'More flex options', () => { state.flexMore = !state.flexMore; render(); }, state.flexMore ? 'on' : '')])]),
            ...more, ...sides
        ];
    }
    // Radius: a slider and a number, or the 4 corners.
    function radiusSection(n) {
        const s = n.styles, r = s.borderRadius ?? '0', corners = String(r).trim().split(/\s+/), uniform = corners.length === 1 && !['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'].some(k => s[k] !== undefined);
        const value = parseFloat(resolve(r)) || 0;
        if (!uniform || state.corners) {
            const [tl, tr = tl, br = tl, bl = tr] = corners, keys = [['borderTopLeftRadius', '↖', tl], ['borderTopRightRadius', '↗', tr], ['borderBottomRightRadius', '↘', br], ['borderBottomLeftRadius', '↙', bl]];
            return section('Radius', [grid(2, ...keys.map(([k, label, v0]) => field(label, num(s[k] ?? v0) || (s[k] ?? v0), v => commit({ borderRadius: null, ...Object.fromEntries(keys.map(([kk, , vv]) => [kk, s[kk] ?? vv])), [k]: pxValue(v) }), { title: k.replace('border', '').replace('Radius', ' radius') })))], [iconButton(I.radius, 'One radius for all corners', () => { state.corners = false; commit({ borderRadius: (s.borderTopLeftRadius ?? tl) || null, borderTopLeftRadius: null, borderTopRightRadius: null, borderBottomRightRadius: null, borderBottomLeftRadius: null }); }, 'on')]);
        }
        const slider = el('input', { type: 'range', min: 0, max: 100, step: 1, value: Math.min(100, value), 'aria-label': 'Corner radius', class: 'slider' });
        slider.addEventListener('input', () => { const e = D().elementOf(n.id); if (e) e.style.borderRadius = slider.value + 'px'; D().drawOverlay(); });
        slider.addEventListener('change', () => commit({ borderRadius: slider.value === '0' ? null : slider.value + 'px' }));
        return section('Radius', [el('div', { class: 'flex2' }, [slider, field('', /^var\(/.test(String(r)) ? r : num(r) || '0', v => commit({ borderRadius: v === '0' ? null : pxValue(v) }), { title: 'Corner radius' })])], [iconButton(I.radius, 'Radius for each corner', () => { state.corners = true; render(); })]);
    }
    function paddings(s) {
        const [t, r = t, b = t, l = r] = String(s.padding || '0px').trim().split(/\s+(?![^(]*\))/);
        const v = { t: s.paddingTop ?? t, r: s.paddingRight ?? r, b: s.paddingBottom ?? b, l: s.paddingLeft ?? l };
        v.longhands = s.padding === undefined ? {} : { paddingTop: v.t, paddingRight: v.r, paddingBottom: v.b, paddingLeft: v.l };
        return v;
    }
    function borderSection(n) {
        const s = n.styles, b = s.border ? String(s.border).match(/^(\S+)\s+(\S+)\s+(.+)$/) : null, bw = s.borderWidth ?? b?.[1], bs = s.borderStyle ?? b?.[2] ?? 'solid', bc = s.borderColor ?? b?.[3];
        if (!bw && !bc) return emptySection('Border', () => commit({ borderWidth: '1px', borderStyle: 'solid', borderColor: '#000000' }));
        const set = patch => commit({ border: null, borderWidth: bw || '1px', borderStyle: bs, borderColor: bc || '#000000', ...patch });
        return section('Border', [colorRow(bc || '#000000', v => set({ borderColor: v || '#000000' })), grid(3, field('W', num(bw) || bw || '1', v => set({ borderWidth: pxValue(v) }), { title: 'Border width' }), dropdown(null, [['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted'], ['double', 'Double']], bs, v => set({ borderStyle: v }), 'Border style', 'span2'))], [iconButton(I.minus, 'Remove the border', () => commit({ border: null, borderWidth: null, borderStyle: null, borderColor: null }))]);
    }
    function outlineSection(n) {
        const s = n.styles, o = s.outline ? String(s.outline).match(/^(\S+)\s+(\S+)\s+(.+)$/) : null, ow = s.outlineWidth ?? o?.[1], os = s.outlineStyle ?? o?.[2] ?? 'solid', oc = s.outlineColor ?? o?.[3];
        if (!ow && !oc) return emptySection('Outline', () => commit({ outlineWidth: '1px', outlineStyle: 'solid', outlineColor: '#000000' }));
        const set = patch => commit({ outline: null, outlineWidth: ow || '1px', outlineStyle: os, outlineColor: oc || '#000000', ...patch });
        return section('Outline', [colorRow(oc || '#000000', v => set({ outlineColor: v || '#000000' })), grid(3, field('W', num(ow) || ow || '1', v => set({ outlineWidth: pxValue(v) }), { title: 'Outline width' }), field('O', num(s.outlineOffset) || (s.outlineOffset ?? '0'), v => commit({ outlineOffset: v === '0' ? null : pxValue(v) }), { title: 'Outline offset' }), dropdown(null, [['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted']], os, v => set({ outlineStyle: v }), 'Outline style'))], [iconButton(I.minus, 'Remove the outline', () => commit({ outline: null, outlineWidth: null, outlineStyle: null, outlineColor: null, outlineOffset: null }))]);
    }
    function textStrokeSection(n) {
        const s = n.styles, v = s.WebkitTextStroke ?? s.webkitTextStroke; if (!v) return emptySection('Stroke', () => commit({ WebkitTextStroke: '1px #000000' }));
        const m = String(v).match(/^(\S+)\s+(.+)$/) || [, '1px', '#000000'], write = p => commit({ WebkitTextStroke: `${pxValue(p.w ?? m[1])} ${p.c ?? m[2]}` });
        return section('Stroke', [colorRow(m[2], c => write({ c: c || '#000000' })), grid(3, field('W', num(m[1]), w => write({ w }), { title: 'Stroke width' }))], [iconButton(I.minus, 'Remove the stroke', () => commit({ WebkitTextStroke: null, webkitTextStroke: null }))]);
    }
    // Shadow: the first drop shadow of box-shadow (text-shadow for a text). Inner shadow: the first inset shadow. Other shadows stay in the CSS.
    function shadowSection(n, inner) {
        const s = n.styles, key = n.type === 'Text' ? 'textShadow' : 'boxShadow', title = inner ? 'Inner shadow' : 'Shadow';
        const all = s[key] ? String(s[key]).split(/,(?![^(]*\))/).map(x => x.trim()) : [], i = all.findIndex(x => /\binset\b/.test(x) === !!inner);
        const preset = inner ? 'inset 0px 2px 4px 0px rgba(0, 0, 0, 0.12)' : key === 'textShadow' ? '0px 1px 2px rgba(0, 0, 0, 0.25)' : '0px 4px 16px 0px rgba(0, 0, 0, 0.12)';
        if (i < 0) return emptySection(title, () => commit({ [key]: [...all, preset].join(', ') }));
        const one = all[i], color = (one.match(/(rgba?\([^)]*\)|hsla?\([^)]*\)|#[\da-f]{3,8}|var\([^)]*\))/i) || ['rgba(0, 0, 0, 0.25)'])[0];
        const [x = '0px', y = '0px', blur = '0px', spread = '0px'] = one.replace(color, '').replace('inset', '').trim().split(/\s+/).filter(Boolean);
        const write = p => { const q = { x, y, blur, spread, color, ...p }, next = all.slice(); next[i] = [inner ? 'inset' : '', pxValue(q.x), pxValue(q.y), pxValue(q.blur), key === 'boxShadow' ? pxValue(q.spread) : '', q.color].filter(Boolean).join(' '); commit({ [key]: next.join(', ') }); };
        return section(title, [
            grid(key === 'boxShadow' ? 2 : 3, field('X', num(x), v => write({ x: v })), field('Y', num(y), v => write({ y: v })), field('B', num(blur), v => write({ blur: v }), { title: 'Blur' }), ...(key === 'boxShadow' ? [field('S', num(spread), v => write({ spread: v }), { title: 'Spread' })] : [])),
            colorRow(color, c => write({ color: c || 'rgba(0, 0, 0, 0.25)' }))
        ], [iconButton(I.minus, 'Remove the ' + title.toLowerCase(), () => commit({ [key]: all.filter((_, j) => j !== i).join(', ') || null }))]);
    }
    const FILTERS = [['blur', 'Blur', 'px', 4], ['brightness', 'Brightness', '%', 100], ['contrast', 'Contrast', '%', 100], ['saturate', 'Saturation', '%', 100], ['grayscale', 'Greyscale', '%', 100], ['hue-rotate', 'Hue', 'deg', 0], ['invert', 'Invert', '%', 100], ['sepia', 'Sepia', '%', 100], ['backdrop-blur', 'Background blur', 'px', 8]];
    function filterSection(n) {
        const s = n.styles, list = [...String(s.filter || '').matchAll(/([\w-]+)\(([^)]*)\)/g)].map(m => ({ fn: m[1], value: m[2] })).concat([...String(s.backdropFilter || '').matchAll(/blur\(([^)]*)\)/g)].map(m => ({ fn: 'backdrop-blur', value: m[1] })));
        const write = items => commit({ filter: items.filter(i => i.fn !== 'backdrop-blur').map(i => `${i.fn}(${i.value})`).join(' ') || null, backdropFilter: items.filter(i => i.fn === 'backdrop-blur').map(i => `blur(${i.value})`).join(' ') || null });
        const add = () => write([...list, { fn: 'blur', value: '4px' }]);
        if (!list.length) return emptySection('Filters', add);
        return section('Filters', list.map((f, i) => el('div', { style: 'display:flex;gap:6px;margin-top:8px;align-items:center' }, [
            dropdown(null, FILTERS.map(([k, label]) => [k, label]), f.fn, v => { const d = FILTERS.find(x => x[0] === v); const next = list.slice(); next[i] = { fn: v, value: d[3] + d[2] }; write(next); }, 'Filter', ''),
            field('', f.value, v => { const d = FILTERS.find(x => x[0] === f.fn); const next = list.slice(); next[i] = { fn: f.fn, value: /^-?[\d.]+$/.test(v) ? v + (d?.[2] || '') : v }; write(next); }, { title: 'Amount' }),
            iconButton(I.minus, 'Remove the filter', () => write(list.filter((_, j) => j !== i)))
        ])), [iconButton(I.plus, 'Add a filter', add)]);
    }
    // Export: the settings stay on the layer (export with nodes "nodes-with-exports-only" uses them). The copy menu gives the code of the layer.
    function exportSection(sel, n) {
        const list = n.exports || [], save = next => D().command({ type: 'set_exports', ids: sel, exports: next });
        const copyMenu = el('button', { class: 'icon-button', title: 'Copy as', 'aria-label': 'Copy as', style: 'width:auto;padding:0 4px;gap:2px;display:flex', onclick: e => copyPopover(e.currentTarget, n) }, [icon('<rect x="5.5" y="5.5" width="8" height="8" rx="1.5" fill="none"/><path d="M10.5 5.5V4a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5" fill="none"/>'), Object.assign(icon(I.chev, '0 0 10 10'), { classList: 'chev' })]);
        const add = iconButton(I.plus, 'Add an export setting', () => save([...list, { scale: list.length ? `${list.length + 1}x` : '1x', format: 'png' }]));
        if (!list.length) return section('Export', [], [copyMenu, add], { empty: true });
        const rows = list.map((x, i) => el('div', { class: 'export-row' }, [
            dropdown(null, ['0.5x', '1x', '2x', '3x', '4x', '512w', '1080w', '1440w', '720p'], x.scale, v => { const next = list.slice(); next[i] = { ...x, scale: v }; save(next); }, 'Export scale'),
            dropdown(null, [['png', 'PNG'], ['jpg', 'JPG'], ['pdf', 'PDF'], ...(n.type === 'SVG' ? [['svg', 'SVG']] : [])], x.format, v => { const next = list.slice(); next[i] = { ...x, format: v }; save(next); }, 'Export format'),
            iconButton(I.minus, 'Remove this export setting', () => save(list.filter((_, j) => j !== i)))
        ]));
        return section('Export', [...rows, el('button', { class: 'wide', text: `Export ${sel.length > 1 ? sel.length + ' layers' : n.name.slice(0, 30)}`, onclick: async () => { const r = await D().tool$('export', { nodes: Object.fromEntries(sel.map(id => [id, D().N(id).exports?.length ? D().N(id).exports : list])) }); D().toast('Exported to .dsm/design/exports: ' + r.exported.map(f => f.split('/').pop()).join(', ')); } })], [copyMenu, add]);
    }
    function copyPopover(anchor, n) {
        document.querySelector('.popover')?.remove();
        const copy = async (what) => {
            p.remove();
            try {
                if (what === 'png') { const r = await fetch('/api/design/tool', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'get_screenshot', editor: true, arguments: { fileId: D().S.file.id, nodeId: n.id, scale: 2 } }) }).then(r => r.json()); const blob = await (await fetch('data:image/png;base64,' + r.image.data)).blob(); await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); return D().toast('Copied as PNG.'); }
                if (what === 'css') { await navigator.clipboard.writeText(Object.entries(n.styles).map(([k, v]) => `${D().kebab(k)}: ${v};`).join('\n')); return D().toast('Copied the CSS.'); }
                if (what === 'html') { const r = await D().command({ type: 'get_html', ids: [n.id] }); await navigator.clipboard.writeText(r.result.html); return D().toast('Copied as HTML.'); }
                const r = await D().tool$('get_jsx', { nodeId: n.id, includeNodeIds: false, format: what === 'tailwind' ? 'tailwind' : 'inline-styles' }); await navigator.clipboard.writeText(r.jsx); D().toast(what === 'tailwind' ? 'Copied as JSX with Tailwind.' : 'Copied as JSX.');
            } catch (e) { D().toast('The copy did not work: ' + e.message); }
        };
        const p = el('div', { class: 'popover', role: 'menu' }, [['png', 'Copy as PNG'], ['jsx', 'Copy as JSX'], ['tailwind', 'Copy as JSX (Tailwind)'], ['html', 'Copy as HTML'], ['css', 'Copy CSS']].map(([k, t]) => el('button', { onclick: () => copy(k) }, t)));
        const r = anchor.getBoundingClientRect(); Object.assign(p.style, { top: Math.min(r.bottom + 4, innerHeight - 200) + 'px', left: Math.max(8, r.right - 220) + 'px' });
        document.body.append(p); setTimeout(() => document.addEventListener('pointerdown', function off(e) { if (!p.contains(e.target)) { p.remove(); document.removeEventListener('pointerdown', off); } }), 0);
    }
    function showMcp() {
        const http = location.origin + '/design/mcp';
        $('mcp-http').textContent = JSON.stringify({ mcpServers: { 'dsm-design': { type: 'http', url: http } } }, null, 2);
        $('mcp-claude').textContent = `claude mcp add --transport http dsm-design ${http}`;
        $('mcp-stdio').textContent = JSON.stringify({ mcpServers: { 'dsm-design': { command: 'node', args: ['<DSM>/adapters/design/mcp.js', '--url', location.origin] } } }, null, 2);
        $('mcp-dialog').showModal();
    }
    $('mcp-close').onclick = () => $('mcp-dialog').close();
    window.DesignInspector = { render };
})();
