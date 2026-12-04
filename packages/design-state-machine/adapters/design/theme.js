'use strict';
// The Theme tab: the design tokens of the file, by type, as CSS variables. Edit a value in place, add a token, delete one,
// or take the colours of a DSM design system (its roles become --color-* tokens).
(function () {
    const D = () => window.Design, $ = id => document.getElementById(id);
    const GROUPS = [['color', 'Colours', '--color-'], ['fontFamily', 'Fonts', '--font-'], ['fontSize', 'Text sizes', '--text-'], ['fontWeight', 'Font weights', '--font-weight-'], ['lineHeight', 'Line heights', '--leading-'], ['letterSpacing', 'Letter spacing', '--tracking-'], ['spacing', 'Spacing', '--spacing-'], ['radius', 'Radius', '--radius-'], ['opacity', 'Opacity', '--opacity-'], ['container', 'Containers', '--container-'], ['breakpoint', 'Breakpoints', '--breakpoint-']];
    const DEFAULT_VALUE = { color: '#000000', fontFamily: 'Inter', fontSize: '16px', fontWeight: 400, lineHeight: '24px', letterSpacing: '0em', spacing: '8px', radius: '8px', opacity: '50%', container: '640px', breakpoint: '768px' };
    function render() {
        const el = D().el, file = D().S.file, host = $('theme-panel');
        const groups = GROUPS.map(([type, title, prefix]) => {
            const list = file.tokens.filter(t => t.type === type);
            return el('div', { class: 'token-group' }, [
                el('div', { class: 'section-head' }, [el('span', { text: title, style: 'padding-left:8px' }), el('button', { class: 'icon-button', title: 'Add a token', 'aria-label': `Add a ${title.toLowerCase()} token`, text: '+', onclick: () => add(type, prefix) })]),
                ...list.map(t => {
                    const value = el('input', { value: String(t.value), 'aria-label': t.name, spellcheck: 'false' }); let saved = value.value;
                    const save = () => { if (value.value === saved) return; saved = value.value; D().tool$('set_tokens', { tokens: [{ name: t.name, value: type === 'fontWeight' && /^\d+$/.test(value.value) ? Number(value.value) : value.value }] }); };
                    value.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') value.blur(); }); value.addEventListener('blur', save);
                    const name = el('span', { class: 'tname', text: t.name.startsWith(prefix) ? t.name.slice(prefix.length) : t.name.slice(2), title: t.name + (t.description ? '\n' + t.description : '') + '\nDouble-click to rename' });
                    name.addEventListener('dblclick', () => D().renameInline(name, t.name, v => D().tool$('set_tokens', { tokens: [{ name: t.name, newName: v.startsWith('--') ? v : '--' + v }] })));
                    const swatch = type === 'color' ? (() => { const s = el('span', { class: 'swatch' }, [el('i')]); s.firstChild.style.background = String(t.value).replace(/var\(\s*(--[\w-]+)\s*\)/g, (m, n) => file.tokens.find(x => x.name === n)?.value ?? m); return s; })() : null;
                    return el('div', { class: 'token-row' }, [swatch, name, value, el('button', { class: 'icon-button', title: 'Delete', 'aria-label': `Delete ${t.name}`, text: '×', onclick: () => D().tool$('set_tokens', { tokens: [{ name: t.name, delete: true }] }) })]);
                })
            ]);
        });
        const fromSystem = el('button', { class: 'wide-button', text: 'Use colours of a DSM design system', onclick: importSystem });
        host.replaceChildren(el('p', { class: 'muted-note', style: 'padding:4px 10px 0', text: 'Tokens are CSS variables. Use them in a style: var(--color-primary).' }), ...groups, el('div', { style: 'padding:12px 8px' }, fromSystem));
    }
    async function add(type, prefix) {
        const file = D().S.file; let i = 1; while (file.tokens.some(t => t.name === `${prefix}new-${i}`)) i++;
        await D().tool$('create_tokens', { tokens: [{ type, name: `${prefix}new-${i}`, value: DEFAULT_VALUE[type] }] });
    }
    // The roles of a design system of the DSM canvas (/api/state) become colour tokens: signal.primary → --color-signal-primary.
    async function importSystem() {
        let state; try { state = await fetch('/api/state').then(r => r.json()); } catch { return D().toast('The DSM canvas state did not load.'); }
        const systems = Object.values(state.systems || {}); if (!systems.length) return D().toast('This project has no DSM design system.');
        const choice = systems.length === 1 ? systems[0] : systems.find(s => s.id === state.document?.activeSystem) || systems[0];
        const have = new Set(D().S.file.tokens.map(t => t.name)), tokens = Object.entries(choice.roles).map(([role, hex]) => ({ type: 'color', name: '--color-' + role.replace(/[^a-z0-9]+/gi, '-').toLowerCase(), value: hex, description: `DSM role ${role} of ${choice.name}` })).filter(t => !have.has(t.name));
        if (!tokens.length) return D().toast(`The colours of ${choice.name} are already tokens.`);
        await D().tool$('create_tokens', { tokens }); D().toast(`${tokens.length} colour tokens from ${choice.name}.`);
    }
    window.DesignTheme = { render };
})();
