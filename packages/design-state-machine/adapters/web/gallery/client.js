// The gallery page. It runs in the browser, after the core files.
(function () {
    'use strict';

    const CSS_EASE = {
        linear: 'linear', 'out-quad': 'cubic-bezier(0.5, 1, 0.89, 1)', 'out-cubic': 'cubic-bezier(0.33, 1, 0.68, 1)',
        'in-out-cubic': 'cubic-bezier(0.65, 0, 0.35, 1)', 'out-expo': 'cubic-bezier(0.16, 1, 0.3, 1)'
    };
    const POINTER = { pointerenter: 'POINTER_ENTER', pointerleave: 'POINTER_LEAVE', pointerdown: 'POINTER_DOWN' };
    const VOCAB = { roles: DSM.tokens.roles.roles, motion: DSM.tokens.motion.tokens };
    let mode = 'full';

    const h = (tag, attrs, ...kids) => {
        const el = document.createElement(tag);
        for (const k of Object.keys(attrs || {})) {
            if (k === 'class') { el.className = attrs[k]; } else if (k === 'text') { el.textContent = attrs[k]; } else if (k.slice(0, 2) === 'on') { el.addEventListener(k.slice(2), attrs[k]); } else { el.setAttribute(k, attrs[k]); }
        }
        for (const kid of kids.flat()) { if (kid !== null && kid !== undefined) { el.append(kid); } }
        return el;
    };
    const last = p => p.split('.').pop();
    const themed = { color: role => `var(--dsm-color-${role.replace(/\./g, '-')})` };

    // ---------------------------------------------------------------- drawing

    // A component is an SVG that DSM.web.svg makes from the scene of its state.
    // A component that names a theme is drawn in that theme, on that theme's surface.
    // Each SVG of the page gets its own idPrefix, so that the filters of the elevation (an id in a document) do not meet.
    let svgSeq = 0;
    const colorsOf = component => Object.assign({ idPrefix: `g${++svgSeq}` }, component.theme ? { color: role => DSM.tokens.themes[component.theme].roles[role], font: DSM.tokens.themes[component.theme].font } : themed);
    const surfaceOf = component => (component.theme ? DSM.tokens.themes[component.theme].roles['surface.device'] : '');

    function makeCmp(component, actor) {
        const wrap = h('div');
        wrap.innerHTML = DSM.web.svg(DSM.instance(component, { actor }).scene(), colorsOf(component));
        const el = wrap.firstChild;
        el.classList.add('cmp');
        return el;
    }

    const PROPS = 'fill, stroke, stroke-width, opacity';
    // Plays the motion rules of the last change. A part with no rule snaps.
    function motion(svgEl, rules) {
        const by = new Map();
        for (const r of rules) {
            const token = DSM.tokens.motion.tokens[r.token];
            const t = DSM.motion.resolve(token, mode);
            const ms = token.kind === 'spring' ? (t.time || 0) * 1000 : t.duration || 0;
            const parts = r.part === 'root' ? Array.from(svgEl.querySelectorAll('[data-part]')).map(e => e.dataset.part) : [r.part];
            for (const p of parts) { by.set(p, { token: r.token, t, ms }); }
        }
        for (const el of svgEl.querySelectorAll('[data-part]')) {
            const m = by.get(el.dataset.part);
            el.getAnimations().forEach(a => a.cancel());
            if (!m || !m.ms || m.t.curve === 'step') { el.style.transition = 'none'; continue; }
            if (m.t.curve === 'decay') {
                el.style.transition = 'none';
                const f = DSM.motion.curve('decay');
                el.animate(Array.from({ length: 13 }, (_, i) => ({ offset: i / 12, filter: `brightness(${1 + 0.9 * f(i / 12)})` })), { duration: m.ms });
                continue;
            }
            el.style.transition = PROPS.split(', ').map(prop => `${prop} ${m.ms}ms ${CSS_EASE[m.t.curve] || 'ease-out'}`).join(', ');
        }
    }

    function describe(component, actor) {
        const c = actor.lastChange;
        if (c.event.type === 'xstate.init') { return 'Start.'; }
        const rules = DSM.component.motionFor(component, actor);
        const still = (component.still || []).filter(r => DSM.component.changeMatches(r, actor));
        const m = rules.length
            ? rules.map(r => { const t = DSM.motion.resolve(DSM.tokens.motion.tokens[r.token], mode); return `<em>${r.token}</em> on ${r.part} (${t.kind === 'spring' ? Math.round((t.time || 0) * 1000) : t.duration || 0} ms)`; }).join(', ')
            : (still.length ? 'still: ' + still[0].why : 'no motion rule, so the change snaps');
        const to = c.entered.map(id => actor.machine._byId[id].path.join('.')).filter(p => actor.machine.node(p).type === 'atomic');
        return `<em>${c.event.type}</em> → ${to.join(', ') || '(no state change)'}<br>${m}`;
    }

    // ---------------------------------------------------------------- one component

    function section(name, component) {
        const problems = DSM.component.validate(component, VOCAB);
        const checked = DSM.explore.check(component);
        const audit = checked.audit;
        const machine = audit.machine;
        const list = v => (v === undefined ? [] : [].concat(v));
        const setOf = key => { const o = new Set(); for (const p of key.split('|')) { o.add(p); for (const a of machine.node(p).ancestors()) { if (a.parent) { o.add(a.path.join('.')); } } } return o; };
        const nth = new Map(audit.reachable.map((c, i) => [c.key, i + 1]));
        const short = key => key.split('|').map(last).join(' · ');
        let actor = machine.start();

        // ---- live stage
        const live = makeCmp(component, actor);
        live.classList.add('live-el');
        const host = h('div', { tabindex: '0', style: 'outline:none' }, live);
        const stage = h('div', { class: 'stage', style: surfaceOf(component) ? `background:${surfaceOf(component)}` : '' }, host);
        const eventBox = h('div', { class: 'events' });
        const chips = h('div', { class: 'chips' });
        const change = h('div', { class: 'change' });
        const tilesEl = [];

        const refresh = (animate) => {
            motion(live, animate ? DSM.component.motionFor(component, actor) : []);
            DSM.web.patch(live, DSM.instance(component, { actor }).scene(), colorsOf(component));
            host.classList.toggle('focused-host', actor.hasTag('focused'));
            chips.replaceChildren(...actor.snapshot().active.filter(p => machine.node(p).type === 'atomic').map(p => h('span', { class: 'chip' }, p.split('.')[0] + ' ', h('b', { text: last(p) }))));
            change.innerHTML = animate ? describe(component, actor) : 'Set from a tile.';
            for (const b of eventBox.children) { b.disabled = !actor.can(b.dataset.event); }
            const key = actor.atomics().map(n => n.path.join('.')).sort().join('|');
            tilesEl.forEach(t => t.el.classList.toggle('now', t.key === key));
        };
        const send = e => {
            const before = actor.snapshot().active.slice();
            actor.send(e);
            // The parameter owns a toggle's value; a click on the toggle is a gesture to it.
            if (name === 'toggle' && ((e === 'POINTER_UP' && before.includes('interaction.pressed') && actor.matches('interaction.hover')) || (e === 'KEY_ACTIVATE' && before.includes('focus.focused')))) {
                actor.send(actor.matches('value.on') ? 'VALUE_OFF' : 'VALUE_ON');
            }
            refresh(true);
        };
        const known = e => machine.events.includes(e);
        const boundary = Object.entries(component.parts || {}).find(([, p]) => p.boundary);
        const body = boundary && live.querySelector(`[data-part="${boundary[0]}"]`);
        for (const [dom, e] of Object.entries(POINTER)) { if (body && known(e)) { body.addEventListener(dom, () => send(e)); } }
        window.addEventListener('pointerup', () => { if (known('POINTER_UP') && (actor.matches('interaction.pressed') || actor.matches('interaction.drag'))) { send('POINTER_UP'); } });
        host.addEventListener('focus', () => known('FOCUS') && send('FOCUS'));
        host.addEventListener('blur', () => known('BLUR') && send('BLUR'));
        // Key bindings are data (component.keys): the first binding that fits and that the machine accepts is sent.
        host.addEventListener('keydown', ev => {
            const key = ev.key.length === 1 && ev.key !== ' ' ? 'Character' : ev.key;
            for (const k of component.keys || []) {
                if (k.key !== key && k.key !== ev.key) { continue; }
                if (k.when !== undefined && ![].concat(k.when).every(p => actor.matches(p))) { continue; }
                if (!actor.can(k.event)) { continue; }
                ev.preventDefault();
                send(k.event);
                return;
            }
        });
        for (const e of machine.events) { eventBox.append(h('button', { 'data-event': e, text: e, onclick: () => send(e) })); }

        // ---- state tiles
        const tile = (cfg, i) => {
            const a = DSM.explore.actorAt(machine, cfg);
            const el = h('button', { class: 'tile', title: cfg.key.split('|').join('\n'), onclick: () => { actor = DSM.explore.actorAt(machine, cfg); refresh(false); stage.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } },
                h('div', { class: 'art', style: surfaceOf(component) ? `background:${surfaceOf(component)};border-radius:6px` : '' }, makeCmp(component, a)), h('div', { class: 'name' }, h('i', { text: '#' + i }), short(cfg.key)));
            tilesEl.push({ key: cfg.key, el });
            return el;
        };
        const tiles = h('div', { class: 'tiles', style: `grid-template-columns:repeat(auto-fill,minmax(${Math.max(230, component.size.w + 60)}px,1fr))` }, audit.reachable.slice(0, 120).map((c, i) => tile(c, i + 1)));
        const dead = audit.unreachable.length
            ? h('details', { style: 'margin-top:12px' }, h('summary', { style: 'cursor:pointer;color:var(--dim)', text: `${audit.unreachable.length} combinations that no event can reach` }),
                h('div', { class: 'tiles', style: 'margin-top:10px' }, audit.unreachable.map(k => (() => { const inv = (component.invariants || []).find(i => list(i.never).every(p => setOf(k).has(p))); return h('div', { class: 'tile no', title: k.split('|').join('\n') }, h('div', { class: 'art', text: inv ? 'impossible' : 'unexplained' }), h('div', { class: 'name' }, short(k)), h('div', { class: 'name', text: inv ? inv.why : 'No invariant explains this combination.' })); })())))
            : null;

        // ---- transition table
        const edge = new Map(audit.edges.map(e => [e.from + '>' + e.event, e.to]));
        const table = h('table', {},
            h('thead', {}, h('tr', {}, h('th', { text: 'from \\ event' }), audit.events.map(e => h('th', { text: e })))),
            h('tbody', {}, audit.reachable.map((c, i) => h('tr', {}, h('td', { title: c.key.split('|').join('\n') }, `#${i + 1} ${short(c.key)}`),
                audit.events.map(e => {
                    const to = edge.get(c.key + '>' + e);
                    if (to === undefined) { const ig = (component.ignore || []).find(r => list(r.event).includes(e) && list(r.when).every(p => new Set(c.active).has(p))); return h('td', { class: 'ig', title: ig ? ig.why : 'Not declared', text: ig ? '·' : '?' }); }
                    return to === c.key ? h('td', { class: 'self', text: '↺' }) : h('td', { class: 'go', text: '#' + nth.get(to) });
                })))));

        // ---- findings: the same result as `npm run check`
        const finding = (f, cls) => h('li', { class: cls }, h('code', { text: f.code }), ' ' + f.message, h('br'), h('span', { text: 'Fix: ' + f.fix }));
        const notes = h('ul', { class: 'notes' },
            problems.map(p => h('li', {}, 'Invalid: ' + p)),
            checked.errors.map(f => finding(f, 'err')),
            checked.warnings.map(f => finding(f, 'warn')),
            !problems.length && !checked.errors.length ? h('li', { class: 'ok', text: 'Complete. Every combination, event and transition is accounted for.' }) : null);
        const decl = (title, items, fmt) => items.length ? h('details', { style: 'margin-top:8px' }, h('summary', { style: 'cursor:pointer;color:var(--dim)', text: `${title} (${items.length})` }),
            h('ul', { class: 'notes' }, items.map(i => h('li', {}, h('code', { text: fmt(i) }), ' ' + i.why)))) : null;
        const declared = h('div', {},
            decl('Invariants: combinations that cannot happen', component.invariants || [], i => 'never ' + list(i.never).join(' + ')),
            decl('Ignored events: on purpose', component.ignore || [], i => `${list(i.event).join(', ')}${i.when ? ' in ' + list(i.when).join(' + ') : ''}`),
            decl('Still transitions: snap on purpose', component.still || [], i => [i.event, i.from && 'from ' + i.from, i.to && 'to ' + i.to].filter(Boolean).join(' ')));

        const badge = (n, label, gap) => h('div', { class: 'badge' + (gap ? ' gap' : '') }, h('b', { text: String(n) }), h('span', { text: label }));
        const badges = h('div', { class: 'badges' },
            badge(`${audit.reachable.length} / ${audit.product.length}`, 'combinations reachable'),
            badge(audit.events.length, 'events'),
            badge(audit.ignored.length, 'event × state pairs ignored'),
            badge(checked.errors.length, 'errors: not accounted for', checked.errors.length > 0),
            badge(checked.warnings.length, 'warnings', checked.warnings.length > 0));

        refresh(false);
        change.textContent = 'Use the pointer or the keyboard on the component, or press an event.';
        return h('section', { class: 'comp', id: name },
            h('h2', { text: name }), h('p', { class: 'lede', text: component.description || '' }),
            h('div', { class: 'live' + (component.category === 'device' ? ' device' : '') }, stage, h('div', { class: 'side' }, chips, eventBox, change)),
            h('h3', { text: 'Coverage' }), badges,
            h('h3', { text: 'Every reachable state (click one to load it)' }), tiles, dead,
            h('h3', { text: 'Transition table' }), h('div', { class: 'tablewrap' }, table),
            h('h3', { text: 'Findings' }), notes, declared);
    }

    // ---------------------------------------------------------------- page

    const main = document.getElementById('main');
    // The Ableton devices come first, and the other components after them.
    const all = Object.keys(DSM.components);
    const devices = all.filter(n => DSM.components[n].category === 'device');
    const nodes = all.filter(n => DSM.components[n].category === 'camera-node');
    const others = all.filter(n => DSM.components[n].category !== 'device' && DSM.components[n].category !== 'camera-node' && DSM.components[n].category !== 'rack-member');
    const names = devices.concat(nodes, others);
    // A device can have thousands of states. Build only the selected section;
    // all devices remain available in the navigation.
    const show = () => {
        const requested = decodeURIComponent(location.hash.slice(1));
        const name = names.includes(requested) ? requested : names[0];
        main.replaceChildren(section(name, DSM.components[name]));
    };
    window.addEventListener('hashchange', show);
    const link = n => h('a', { href: '#' + n, text: n });
    document.getElementById('nav').append(h('b', { text: 'Ableton devices' }), ...devices.map(link), h('b', { text: 'Camera nodes' }), ...nodes.map(link), h('b', { text: 'Components' }), ...others.map(link));
    show();
    document.getElementById('motion').addEventListener('change', e => {
        mode = e.target.value;
        document.documentElement.setAttribute('data-dsm-motion', mode);
    });
})();
