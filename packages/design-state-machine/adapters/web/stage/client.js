// The state stage. It runs in the browser, after the core files.
(function () {
    'use strict';

    const PAD = DSM.web.PAD;
    const $ = id => document.getElementById(id);
    const h = (tag, attrs, ...kids) => {
        const el = document.createElement(tag);
        for (const k of Object.keys(attrs || {})) {
            if (k === 'class') { el.className = attrs[k]; } else if (k === 'text') { el.textContent = attrs[k]; } else if (k.slice(0, 2) === 'on') { el.addEventListener(k.slice(2), attrs[k]); } else { el.setAttribute(k, attrs[k]); }
        }
        for (const kid of kids.flat()) { if (kid !== null && kid !== undefined) { el.append(kid); } }
        return el;
    };
    const last = p => p.split('.').pop();
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

    let mode = 'full';
    let speed = 1;
    let debugOpen = false;
    let compareMode = false;
    let pinnedPart = null;
    let cur = null;         // the mounted component
    let syncPicks = () => {};
    let walkId = 0;         // a new click cancels the walk that is playing
    const childResults = {};

    // ------------------------------------------------------------ clock

    // The animation clock runs at `speed`, so slow motion slows the springs, the LFO and the mock server.
    const clock = { t: 0, real: performance.now() };
    function now() { const r = performance.now(); clock.t += (r - clock.real) * speed; clock.real = r; return clock.t; }

    // ------------------------------------------------------------ mount

    // The colour theme: one for every component, chosen in the top bar ('' keeps the theme of each component; 'dark' is the audio dark palette).
    let themeChoice = '';
    try { themeChoice = localStorage.getItem('dsm-theme') || ''; } catch (e) { themeChoice = ''; }
    const themeName = component => (themeChoice === 'dark' ? null : (themeChoice || component.theme || null));
    // The colours that the Tune panel changes in the neumorphic theme (role -> colour); empty until a colour differs from the theme file.
    let tuned = {};
    function themeOf(component) {
        const name = themeName(component);
        if (name && DSM.tokens.themes[name]) { return name === 'neumorphic' && Object.keys(tuned).length ? Object.assign({}, DSM.tokens.themes[name].roles, tuned) : DSM.tokens.themes[name].roles; }
        const out = {};
        for (const [r, v] of Object.entries(DSM.tokens.roles.roles)) { out[r] = v.fallback; }
        return out;
    }

    // A theme may name a font for the text of the drawing, and a colour for the side panel.
    const themeFile = component => { const name = themeName(component); return (name && DSM.tokens.themes[name]) || null; };
    let mountSeq = 0;

    // A component is shown about 520 units wide when it can be, and never smaller than 1.4 times or larger than 3.2 times.
    // A device with a frame (a body that grows when a panel opens) is zoomed so that it still fits when it is open.
    const zoomOf = component => {
        const closed = component.frame ? component.parts[component.frame].rect[2] : component.size.w;
        return clamp(Math.min(520 / closed, 900 / component.size.w), Math.min(1.4, 1000 / component.size.w), 3.2);
    };

    function mount(name) {
        $('shapeFrame').hidden = true;
        $('shapeFrame').removeAttribute('src');
        $('componentMain').hidden = false;
        $('stateDetails').hidden = false;
        walkId++;
        syncPicks(name);
        if (cur) { for (const off of cur.cleanups) { off(); } }
        const component = DSM.components[name];
        const variantSel = component.variants ? Object.assign({}, component.defaultVariants || Object.fromEntries(Object.entries(component.variants).map(([a, o]) => [a, Object.keys(o)[0]]))) : null;
        const inst = DSM.instance(component, variantSel ? { variant: variantSel } : undefined);
        const result = (DSM.stageExplorations || {})[name] || DSM.explore(inst.machine);
        const theme = themeOf(component);
        const root = document.documentElement.style;
        root.setProperty('--bg', theme['surface.device']);
        root.setProperty('--ink', theme['text.surface']);
        root.setProperty('--quiet', theme['text.surface-quiet']);
        root.setProperty('--rule', theme['line.surface']);
        root.setProperty('--accent', theme['line.focus']);
        root.setProperty('--side', themeFile(component) && themeFile(component).side ? themeFile(component).side : (themeName(component) ? '#faf9f6' : theme['surface.display']));
        const font = themeFile(component) && themeFile(component).font || undefined;
        cur = {
            name, component, variantSel, inst, result, theme, font, slots: {}, values: {}, data: {}, els: {}, compare: null, running: false, host: null, cleanups: [], zoom: zoomOf(component),
            get actor() { return this.inst.actor; }, get machine() { return this.inst.machine; },
            sceneNow() { if(this.component.parts.visualMotion)this.slots.visualMotion={value:{full:'Full',reduced:'Reduced',static:'Static'}[mode],...(this.component.parts.visualMotion.component==='chip-panel'?{label:'Motion: '+{full:'Full',reduced:'Reduced',static:'Static'}[mode]}:{})}; return this.inst.scene({ slots: this.slots, values: this.values, data: this.data }); },
            listen(target, type, fn) { target.addEventListener(type, fn); this.cleanups.push(() => target.removeEventListener(type, fn)); }
        };
        pinnedPart = null;
        renderVariantBar();
        cur.host = (HOSTS[name] || HOSTS[component.variantOf] || (component.category === 'camera-node' && DSM.stageCameraNode && DSM.cameraEffects ? cameraNodeHost : genericHost))(cur, { send, sendChild, redraw, child: p => cur.inst.child(p) }, DSM.stageKit);

        $('hostbar').replaceChildren();
        const box = $('box');
        box.replaceChildren();
        box.removeAttribute('style');
        if (compareMode) {
            mountCompare(box);
        } else {
            const wrap = h('div');
            wrap.innerHTML = DSM.web.svg(cur.sceneNow(), { color: role => theme[role], font, idPrefix: `st${++mountSeq}` });
            const svg = wrap.firstChild;
            svg.setAttribute('role','group');
            svg.setAttribute('width', (component.size.w + 2 * PAD) * cur.zoom);
            svg.setAttribute('height', (component.size.h + 2 * PAD) * cur.zoom);
            const single = !Object.values(component.parts).some(p => p.kind === 'child');
            cur.hostEl = h('div', { class: 'stagehost', tabindex: single && name !== 'email-signup' ? '0' : '-1' }, svg);
            box.append(cur.hostEl);
            for (const el of svg.querySelectorAll('[data-part]')) { cur.els[el.dataset.part] = el; }
            cur.svg = svg;
            cur.anim = DSM.web.animator({
                rgba: DSM.web.rgbaFrom(theme), mode: () => mode, font,
                draw: (part, item, extra, color) => { if (cur.els[part]) { DSM.web.apply(cur.els[part], item, color, extra); } }
            });
            // A device with a `frame` is as wide as that part: the drawing follows it, so a closed device is narrow and stays centred.
            cur.fit = () => {
                const scene = cur.sceneNow(), v = DSM.web.viewport(scene);
                if (component.frame) {
                    for (const [key, channel] of Object.entries({ x: 'x', y: 'y', w: 'w', h: 'h' })) {
                        const value = cur.anim.value(component.frame, channel);
                        if (Number.isFinite(value) && (key === 'x' || key === 'y' || value > 0)) { v[key] = value; }
                    }
                }
                DSM.web.fit(svg, scene, { viewport: v, scale: cur.zoom });
            };
            cur.inst.settle();
            cur.anim.snap(cur.sceneNow(), now());
            cur.fit();
            if (cur.host.mount) { cur.host.mount(); }
        }
        buildSidebar();
        if (debugOpen) { renderDebugger(); }
        refresh();
        $('caption').textContent = cur.host.hint || '';
        if (cur.host.live) { kick(); }
    }

    // ------------------------------------------------------------ moving

    function kick() {
        if (cur.running) { return; }
        cur.running = true;
        const c = cur;
        (function frame() {
            if (c !== cur) { return; }
            const t = now();
            if (c.host && c.host.tick) { c.host.tick(t); }
            c.syncPopups?.();
            const busy = c.compare
                ? c.compare.reduce((acc, cell) => cell.anim.step(t) || acc, false)
                : c.anim.step(t);
            if (c.fit) { c.fit(); }
            if (busy || c.popupOpen || (c.host && c.host.live)) { requestAnimationFrame(frame); } else { c.running = false; }
        })();
    }

    function send(event) {
        cur.inst.send(event);
        cur.lastEvent = event;
        const rules = cur.inst.motionFor();
        cur.lastMotion = rules;
        const sc = cur.sceneNow();
        if (cur.compare) {
            for (const cell of cur.compare) {
                cell.anim.go(sc, rules, now());
                drawMotionCurve(cell.curveEl, rules[0] && rules[0].token, cell.mode);
            }
        } else {
            cur.anim.go(sc, rules, now());
        }
        kick();
        if (cur.host && cur.host.after) { cur.host.after(event); }
        cur.syncPopups?.();
        refresh();
    }

    // An event for a child of a device: a knob under the pointer, a chip that is pressed.
    function sendChild(id, event) {
        if (!cur.inst.child(id) || !cur.inst.child(id).can(event)) { return false; }
        cur.inst.sendTo(id, event);
        cur.syncPopups?.();
        cur.anim.go(cur.sceneNow(), cur.inst.motionFor(), now());
        kick();
        return true;
    }

    // The scene changed without a machine event (a value moved, a slot changed): nothing animates.
    function redraw() {
        cur.inst.motionFor();
        const sc = cur.sceneNow();
        if (cur.compare) { for (const cell of cur.compare) { cell.anim.go(sc, [], now()); } }
        else { cur.anim.go(sc, [], now()); }
        kick();
    }

    // ------------------------------------------------------------ 3-up motion comparison & variants

    function renderVariantBar() {
        const bar = $('variantBar');
        if (!cur || !cur.component.variants) { bar.hidden = true; bar.replaceChildren(); return; }
        bar.hidden = false;
        const items = Object.entries(cur.component.variants).map(([axis, opts]) => {
            const sel = h('select', { 'aria-label': 'Variant ' + axis, onchange: e => {
                cur.variantSel[axis] = e.target.value;
                cur.inst = DSM.instance(cur.component, { actor: cur.actor, variant: cur.variantSel });
                redraw();
            } }, ...Object.keys(opts).map(o => h('option', { value: o, text: o, ...(cur.variantSel[axis] === o ? { selected: '' } : {}) })));
            return h('label', { style: 'display:inline-flex;gap:4px;align-items:center;margin-right:8px' }, axis + ' ', sel);
        });
        bar.replaceChildren(...items);
    }

    function drawMotionCurve(svgEl, tokenName, mMode) {
        if (!svgEl) { return; }
        const tok = tokenName && DSM.tokens && DSM.tokens.motion && DSM.tokens.motion.tokens[tokenName];
        if (!tok) { svgEl.innerHTML = '<text x="4" y="26" fill="currentColor" font-size="9" opacity="0.6">No motion token</text>'; return; }
        const pts = [];
        const W = 200, H = 40;
        if (DSM.motion.isSpring(tok)) {
            const s = new DSM.motion.Spring(0);
            s.set(1, tok, mMode);
            const steps = 60, dt = 12;
            for (let i = 0; i <= steps; i++) {
                const x = (i / steps) * (W - 10) + 5;
                const y = H - 6 - clamp(s.value, -0.2, 1.4) * (H - 14);
                pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
                s.step(dt);
            }
        } else {
            const r = DSM.motion.resolve(tok, mMode);
            const dur = r.duration || 1;
            for (let i = 0; i <= 40; i++) {
                const p = i / 40;
                const v = r.unit === 'ms' ? DSM.motion.progress(tok, p * dur, mMode) : DSM.motion.phase(tok, p * (r.period || 1), mMode);
                const x = p * (W - 10) + 5;
                const y = H - 6 - clamp(v, -0.2, 1.4) * (H - 14);
                pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
            }
        }
        svgEl.innerHTML = `<line x1="5" y1="${H - 6}" x2="${W - 5}" y2="${H - 6}" stroke="currentColor" opacity="0.2"/><line x1="5" y1="8" x2="${W - 5}" y2="8" stroke="currentColor" stroke-dasharray="2 2" opacity="0.2"/><polyline fill="none" stroke="var(--accent)" stroke-width="1.8" points="${pts.join(' ')}"/><text x="5" y="10" fill="currentColor" font-size="8.5" opacity="0.7">${tokenName}</text>`;
    }

    function mountCompare(box) {
        const { component, theme, font } = cur;
        const z = Math.min(cur.zoom, 1.6);
        const grid = h('div', { class: 'compare-grid' });
        cur.compare = ['full', 'reduced', 'static'].map(mMode => {
            const wrap = h('div');
            wrap.innerHTML = DSM.web.svg(cur.sceneNow(), { color: role => theme[role], font, idPrefix: `cmp_${mMode}_${++mountSeq}` });
            const svg = wrap.firstChild;
            svg.setAttribute('width', (component.size.w + 2 * PAD) * z);
            svg.setAttribute('height', (component.size.h + 2 * PAD) * z);
            const els = Object.fromEntries([...svg.querySelectorAll('[data-part]')].map(e => [e.dataset.part, e]));
            const anim = DSM.web.animator({ rgba: DSM.web.rgbaFrom(theme), mode: () => mMode, font, draw: (part, item, extra, color) => { if (els[part]) { DSM.web.apply(els[part], item, color, extra); } } });
            anim.snap(cur.sceneNow(), now());
            const curveEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            curveEl.setAttribute('viewBox', '0 0 200 44');
            curveEl.setAttribute('class', 'curve-box');
            drawMotionCurve(curveEl, null, mMode);
            grid.append(h('div', { class: 'compare-cell' }, h('h4', { text: mMode }), svg, curveEl));
            return { mode: mMode, svg, els, anim, curveEl };
        });
        cur.svg = cur.compare[0].svg;
        cur.els = cur.compare[0].els;
        cur.inst.settle();
        box.append(grid);
    }

    // ------------------------------------------------------------ interactive statechart debugger

    function pinPart(partName) {
        for (const el of Object.values(cur.els || {})) { el.classList.remove('part-pin'); }
        pinnedPart = partName || null;
        if (pinnedPart && cur.els && cur.els[pinnedPart]) { cur.els[pinnedPart].classList.add('part-pin'); }
    }

    async function replayEdge(edge) {
        const cfg = cur.result.reachable.find(c => c.key === edge.from);
        if (!cfg) { return; }
        await goTo(cfg);
        await sleep(240 / speed);
        send(edge.event);
    }

    function renderDebugger() {
        if (!cur || !debugOpen) { return; }
        const wrap = $('graphWrap'), list = $('findingsList');
        const g = DSM.explore.graph(cur.component, { theme: cur.theme });
        const curKey = keyOf(cur.actor);
        $('graphMeta').textContent = `${g.nodes.length} states · ${g.edges.length} edges · ${g.unreachableCount} impossible`;
        const maxNodes = 48;
        const shown = g.nodes.slice(0, maxNodes);
        const byDepth = new Map();
        for (const n of shown) {
            if (!byDepth.has(n.depth)) { byDepth.set(n.depth, []); }
            byDepth.get(n.depth).push(n);
        }
        const pos = new Map();
        const colW = 164, rowH = 40;
        let maxRows = 1;
        const depths = [...byDepth.keys()].sort((a, b) => a - b);
        depths.forEach((d, ci) => {
            const col = byDepth.get(d);
            maxRows = Math.max(maxRows, col.length);
            col.forEach((n, ri) => { pos.set(n.key, { x: 12 + ci * colW, y: 12 + ri * rowH, w: 132, h: 26 }); });
        });
        const W = Math.max(320, depths.length * colW + 24), H = Math.max(120, maxRows * rowH + 24);
        const NS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('width', W); svg.setAttribute('height', H); svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
        const defs = document.createElementNS(NS, 'defs');
        defs.innerHTML = '<marker id="sg-arr" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,1 L7,4 L0,7 Z" fill="currentColor" opacity="0.6"/></marker>';
        svg.append(defs);
        for (const e of g.edges) {
            if (e.selfLoop) { continue; }
            const a = pos.get(e.from), b = pos.get(e.to);
            if (!a || !b) { continue; }
            const gEl = document.createElementNS(NS, 'g');
            gEl.setAttribute('class', 'g-edge' + (e.from === curKey ? ' active' : ''));
            const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x, y2 = b.y + b.h / 2;
            const mx = (x1 + x2) / 2, cy = (y1 + y2) / 2 + (x2 < x1 ? 18 : 0);
            const path = document.createElementNS(NS, 'path');
            path.setAttribute('d', `M${x1},${y1} Q${mx},${cy} ${x2},${y2}`);
            path.setAttribute('marker-end', 'url(#sg-arr)');
            const title = document.createElementNS(NS, 'title');
            title.textContent = `${e.event}${e.motionTokens.length ? ' (' + e.motionTokens.join(', ') + ')' : ''}: click to replay`;
            gEl.append(title, path);
            gEl.addEventListener('click', () => replayEdge(e));
            svg.append(gEl);
        }
        for (const n of shown) {
            const p = pos.get(n.key);
            const gEl = document.createElementNS(NS, 'g');
            gEl.setAttribute('class', 'g-node' + (n.key === curKey ? ' active' : '') + (n.twinGroup !== null ? ' twin' : ''));
            gEl.dataset.key = n.key;
            const rect = document.createElementNS(NS, 'rect');
            rect.setAttribute('x', p.x); rect.setAttribute('y', p.y); rect.setAttribute('width', p.w); rect.setAttribute('height', p.h);
            const txt = document.createElementNS(NS, 'text');
            txt.setAttribute('x', p.x + 7); txt.setAttribute('y', p.y + 16);
            txt.textContent = (n.stories.length ? '★ ' + n.stories[0] : n.label).slice(0, 19);
            const title = document.createElementNS(NS, 'title');
            title.textContent = `${n.key}${n.stories.length ? '\nStories: ' + n.stories.join(', ') : ''}${n.twinGroup !== null ? '\nTwin visual look' : ''}`;
            gEl.append(title, rect, txt);
            gEl.addEventListener('click', () => { const cfg = cur.result.reachable.find(c => c.key === n.key); if (cfg) { goTo(cfg); } });
            svg.append(gEl);
        }
        wrap.replaceChildren(svg);

        // Check findings with click-to-reproduce
        const r = DSM.explore.check(cur.component, { theme: cur.theme });
        $('checkMeta').textContent = `${r.errors.length} err · ${r.warnings.length} warn`;
        const allFindings = [...r.errors.map(e => ({ ...e, sev: 'err' })), ...r.warnings.map(w => ({ ...w, sev: 'warn' }))];
        if (!allFindings.length) {
            list.replaceChildren(h('div', { style: 'font-size:12px;color:var(--quiet);padding:4px 0', text: '0 errors, 0 warnings in this theme.' }));
            return;
        }
        list.replaceChildren(...allFindings.map(item => h('button', {
            class: 'finding-card ' + item.sev,
            onclick: async () => {
                if (item.state) {
                    const cfg = cur.result.reachable.find(c => c.key === item.state);
                    if (cfg) { await goTo(cfg); }
                }
                pinPart(item.part || null);
            }
        }, h('code', { text: item.code + (item.part ? ' · ' + item.part : '') + (item.variant ? ' [' + item.variant + ']' : '') }),
            h('div', { text: item.message }),
            h('small', { text: 'Fix: ' + item.fix }))));
    }

    const keyOf = actor => actor.atomics().map(n => n.path.join('.')).sort().join('|');

    function childResult(componentName) {
        if (!childResults[componentName]) { childResults[componentName] = DSM.explore(DSM.createMachine(DSM.components[componentName].machine)); }
        return childResults[componentName];
    }

    async function walk(events, id, sendFn) {
        for (let i = 0; i < events.length; i++) {
            if (id !== walkId) { return false; }
            if (i > 0) { await sleep(720 / speed); if (id !== walkId) { return false; } }
            sendFn(events[i]);
        }
        return true;
    }

    // Play the events that lead to a state (and to the states of children). If no route exists, morph straight there.
    async function goTo(cfg, story) {
        const id = ++walkId;
        cur.walking = true;
        if (cur.host && cur.host.reset) { cur.host.reset(); }
        const events = DSM.explore.route(cur.result, keyOf(cur.actor), cfg.key);
        if (events === null) {
            cur.inst = DSM.instance(cur.component, { actor: DSM.explore.actorAt(cur.machine, cfg) });
            cur.anim.go(cur.sceneNow(), [{ token: 'spring-morph', part: 'root' }], now());
            kick();
            cur.lastEvent = null;
            refresh();
        } else if (!(await walk(events, id, send))) { return; }
        for (const [childId, paths] of Object.entries((story && story.children) || {})) {
            if (id !== walkId) { return; }
            const child = cur.inst.child(childId);
            const sub = childResult(cur.component.parts[childId].component);
            const target = DSM.explore.resolveStory(sub, { state: paths });
            const route = target && DSM.explore.route(sub, keyOf(child.actor), target.key);
            if (route && !(await walk(route, id, e => { sendChild(childId, e); refresh(); }))) { return; }
        }
        if (id === walkId) { cur.walking = false; }
    }

    // ------------------------------------------------------------ sidebar and captions

    function storyOn(entry, key) {
        if (entry.cfg.key !== key) { return false; }
        return Object.entries(entry.story.children || {}).every(([id, paths]) => paths.every(p => cur.inst.child(id).matches(p)));
    }

    function buildSidebar() {
        const { component, machine, result } = cur;
        cur.stories = (component.stories || []).map(story => ({ story, cfg: DSM.explore.resolveStory(result, story) })).filter(x => x.cfg);
        cur.storyEls = cur.stories.map(entry => h('button', { class: 'story', onclick: () => goTo(entry.cfg, entry.story) }, h('b', { text: entry.story.name }), h('span', { text: entry.story.why || '' })));
        $('stories').replaceChildren(...cur.storyEls);
        cur.miniEls = result.reachable.map(cfg => {
            const el = h('button', { class: 'mini', onclick: () => goTo(cfg), title: cfg.key.split('|').join('\n') }, cfg.key.split('|').map(last).join(' · '));
            el.dataset.key = cfg.key;
            return el;
        });
        $('alllist').replaceChildren(...cur.miniEls);
        $('allsum').textContent = `${result.reachable.length} reachable states, ${result.product.length - result.reachable.length} impossible`;
        const ev = machine.events.map(e => { const b = h('button', { text: e, onclick: () => { walkId++; send(e); } }); b.dataset.event = e; return b; });
        $('events').replaceChildren(...ev);
    }

    // The stories that fit the state now. A story that also sets a child's state is more specific: it wins.
    function storiesNow(key) {
        const fit = cur.stories.filter(entry => storyOn(entry, key));
        const specific = fit.filter(entry => entry.story.children);
        return specific.length ? specific : fit;
    }

    function refresh() {
        const key = keyOf(cur.actor);
        const fit = storiesNow(key);
        cur.stories.forEach((entry, i) => cur.storyEls[i].classList.toggle('on', fit.includes(entry)));
        for (const el of cur.miniEls) { el.classList.toggle('on', el.dataset.key === key); }
        if (debugOpen) {
            for (const gEl of $('graphWrap').querySelectorAll('.g-node')) { gEl.classList.toggle('active', gEl.dataset.key === key); }
        }
        for (const b of $('events').children) { b.disabled = !cur.actor.can(b.dataset.event); }
        const a = cur.actor;
        const story = fit[0];
        if (cur.host && cur.host.hint && !cur.lastEvent) { $('caption').textContent = cur.host.hint; }
        else if (cur.lastEvent) {
            const to = a.lastChange.entered.map(id => a.machine._byId[id].path.join('.')).filter(p => a.machine.node(p).type === 'atomic');
            $('caption').replaceChildren(h('code', { text: cur.lastEvent }), ' → ' + (to.join(', ') || 'no state change') + (story ? '  ·  ' + story.story.name : ''));
        }
    }

    const previewEnvironment = DSM.createPreviewEnvironment({ h, $, now, getMode: () => mode, setMode: value => { mode = value; $('mode').value = value; }, getSpeed: () => speed });
    const { hosts: HOSTS, genericHost, cameraNodeHost, kit } = previewEnvironment;
    DSM.stageKit = kit;
    HOSTS['email-signup'] = function (c, api) {
        const sample = c.component.slots.value;
        const part = c.component.parts.value.rect;
        const input = h('input', { class: 'field-input', type: 'email', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Email address', placeholder: '' });
        const can = e => c.actor.can(e);
        const valid = v => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
        let typed = '';
        function classify() {
            typed = input.value.trim();
            c.slots.value = typed || sample;
            api.send(!typed ? 'INPUT_EMPTY' : (valid(typed) ? 'INPUT_VALID' : 'INPUT_INVALID'));
            if (typed) { api.redraw(); }
        }
        function syncInput() {
            const busy = c.actor.matches('submission.submitting') || c.actor.matches('submission.success');
            input.disabled = busy;
            if (busy && document.activeElement === input) { input.blur(); }
        }
        return {
            hint: 'Type an address and press Subscribe (or Enter). An address with “fail” in it shows the error.',
            mount() {
                Object.assign(input.style, {
                    left: (part[0] + PAD) * c.zoom + 'px', top: (part[1] + PAD) * c.zoom + 'px',
                    width: part[2] * c.zoom + 'px', height: part[3] * c.zoom + 'px', fontSize: 15 * c.zoom + 'px'
                });
                c.hostEl.after(input);
                c.hostEl.style.position = 'absolute'; c.hostEl.style.inset = '0';
                $('box').style.width = (c.component.size.w + 2 * PAD) * c.zoom + 'px';
                $('box').style.height = (c.component.size.h + 2 * PAD) * c.zoom + 'px';
                c.listen(input, 'input', () => { if (!c.walking) { classify(); } });
                c.listen(input, 'focus', () => { if (!c.walking && can('FOCUS')) { api.send('FOCUS'); } });
                c.listen(input, 'blur', () => { if (!c.walking && can('BLUR')) { api.send('BLUR'); } });
                c.listen(input, 'keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); if (can('KEY_SUBMIT')) { api.send('KEY_SUBMIT'); } } });
                // The button is a part of the drawing, so it follows the morph.
                const button = c.els.button;
                button.style.cursor = 'pointer'; button.style.pointerEvents = 'all';
                c.listen(button, 'pointerenter', () => can('POINTER_ENTER') && api.send('POINTER_ENTER'));
                c.listen(button, 'pointerleave', () => can('POINTER_LEAVE') && api.send('POINTER_LEAVE'));
                c.listen(button, 'pointerdown', () => can('POINTER_DOWN') && api.send('POINTER_DOWN'));
                c.listen(button, 'pointerup', () => { if (!c.actor.matches('button.pressed')) { return; } api.send('POINTER_UP'); if (can('SUBMIT')) { api.send('SUBMIT'); } });
                c.listen(window, 'pointerup', () => { if (c.actor.matches('button.pressed') && !button.matches(':hover')) { api.send('POINTER_LEAVE'); } });
                c.cleanups.push(() => input.remove());
            },
            reset() { input.value = ''; typed = ''; delete c.slots.value; delete c.slots.subtitleDone; input.disabled = false; },
            after(event) {
                syncInput();
                if (c.walking) { return; }
                if (c.actor.matches('submission.rejected') && can('FOCUS')) { input.focus(); }
                if ((event === 'SUBMIT' || event === 'KEY_SUBMIT') && c.actor.matches('submission.submitting')) {
                    c.slots.subtitleDone = `We sent a link to ${typed}.`;
                    const id = (c.serverId = (c.serverId || 0) + 1);
                    setTimeout(() => {
                        if (c !== cur || id !== c.serverId || !c.actor.matches('submission.submitting')) { return; }
                        api.send(/fail/i.test(typed) ? 'SUBMIT_FAIL' : 'SUBMIT_OK');
                    }, 1700 / speed);
                }
                if (event === 'RESET') { input.value = ''; typed = ''; delete c.slots.value; api.redraw(); input.disabled = false; }
            }
        };
    };

    // The LFO: real maths (DSM.lfo), a clock, and every control that Ableton's LFO has.
    // ------------------------------------------------------------ page

    // The Ableton devices, the camera nodes and the other components each have a select box of their own. The camera effects that
    // have no tuned node are built here from their definition, by the camera-node kit.
    const DEVICE_ORDER = ['lfo', 'lfoseq', 'lfocluster', 'just'];
    const kindOf = n => (DSM.components[n] ? DSM.components[n].category : undefined);
    const rank = n => (n === 'email-signup' ? 0 : 1);
    const all = Object.keys(DSM.components);
    const devices = all.filter(n => kindOf(n) === 'device').sort((a, b) => (DEVICE_ORDER.indexOf(a) + 1 || 99) - (DEVICE_ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b));
    const nodes = all.filter(n => kindOf(n) === 'camera-node').sort();
    const others = all.filter(n => kindOf(n) !== 'device' && kindOf(n) !== 'camera-node' && kindOf(n) !== 'rack-member').sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    const generated = Object.keys(DSM.cameraEffects || {}).filter(id => !DSM.components[id]).sort();
    const names = devices.concat(nodes, others);
    const fill = (id, list, blank) => $(id).replaceChildren(h('option', { value: '', text: blank }), ...list.map(n => h('option', { value: n, text: n.replace(/-/g, ' ') })));
    fill('pickDevice', devices, 'Choose a device');
    fill('pickNode', nodes, 'Choose a camera node');
    fill('pickMore', generated, 'Choose an effect');
    fill('pick', others, 'Choose a component');
    const shapes = DSM.shapeCatalog || [];
    $('pickShape').replaceChildren(h('option', {value:'',text:shapes.length ? 'Choose a shape (' + shapes.length + ')' : 'Run npm run shapes:import'}), ...Array.from(new Set(shapes.map(p=>p.family||'Shapes'))).map(family=>h('optgroup',{label:family},...shapes.filter(p=>(p.family||'Shapes')===family).map(p=>h('option',{value:p.id,text:p.name})))));
    $('pickShape').disabled = !shapes.length;
    window.addEventListener('message', e => {
        if (e.source === $('shapeFrame').contentWindow && e.data?.type === 'dsm-shape' && shapes.some(p => p.id === e.data.id)) $('pickShape').value = e.data.id;
    });
    $('pickShape').addEventListener('change', e => {
        if (!e.target.value) return;
        walkId++;
        if (cur) for (const off of cur.cleanups) off();
        cur = null;
        for (const id of ['pickDevice','pickNode','pickMore','pick']) $(id).value = '';
        $('componentMain').hidden = true;
        $('stateDetails').hidden = true;
        $('shapeFrame').hidden = false;
        $('shapeFrame').src = 'shapes.html?embed#' + encodeURIComponent(e.target.value);
    });
    // Choosing in one box leaves the others at their blank.
    syncPicks = n => {
        $('pickShape').value = '';
        const k = kindOf(n);
        $('pickDevice').value = k === 'device' ? n : '';
        $('pickNode').value = k === 'camera-node' ? n : '';
        $('pickMore').value = generated.includes(n) ? n : '';
        $('pick').value = k === undefined && !generated.includes(n) ? n : (k === 'device' || k === 'camera-node' ? '' : n);
    };
    $('pickDevice').addEventListener('change', e => { if (e.target.value) { mount(e.target.value); } });
    $('pickNode').addEventListener('change', e => { if (e.target.value) { mount(e.target.value); } });
    $('pickMore').addEventListener('change', e => {
        const id = e.target.value;
        if (!id) { return; }
        // The plain card of the effect, with a display well for the nodes that draw one
        DSM.components[id] = DSM.nodekit.build(DSM.cameraEffects[id], { display: { mode: DSM.cameraEffects[id].params.length > 12 ? 'center' : 'side', w: 168 } });
        delete DSM.components[id]._kit;
        mount(id);
    });
    $('pick').addEventListener('change', e => { if (e.target.value) { mount(e.target.value); } });
    // The theme box: each component's own, the dark default, and every theme of tokens/themes
    $('theme').replaceChildren(h('option', { value: '', text: "Each component's own" }), h('option', { value: 'dark', text: 'Dark (audio default)' }), ...Object.keys(DSM.tokens.themes).map(n => h('option', { value: n, text: n })));
    $('theme').value = themeChoice;
    $('theme').addEventListener('change', e => {
        themeChoice = e.target.value;
        try { localStorage.setItem('dsm-theme', themeChoice); } catch (err) { /* private window */ }
        if (cur) { mount(cur.name); }
    });
    $('speed').addEventListener('change', e => { speed = Number(e.target.value); });
    $('mode').addEventListener('change', e => { mode = e.target.value; });
    $('toggleDebug').addEventListener('click', e => {
        debugOpen = !debugOpen;
        e.currentTarget.setAttribute('aria-pressed', String(debugOpen));
        $('debugDrawer').hidden = !debugOpen;
        if (debugOpen) { renderDebugger(); } else { pinPart(null); }
    });
    $('toggleCompare').addEventListener('click', e => {
        compareMode = !compareMode;
        e.currentTarget.setAttribute('aria-pressed', String(compareMode));
        if (cur) { mount(cur.name); }
    });
    window.addEventListener('keydown', ev => {
        if (!cur || !['ArrowDown', 'ArrowUp'].includes(ev.key) || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName) || (cur && cur.svg && cur.svg.contains(document.activeElement)) || document.activeElement === (cur && cur.hostEl)) { return; }
        const i = cur.storyEls.findIndex(el => el.classList.contains('on'));
        const next = cur.storyEls[clamp(i + (ev.key === 'ArrowDown' ? 1 : -1), 0, cur.storyEls.length - 1)];
        if (next) { ev.preventDefault(); next.click(); next.focus(); }
    });

    // The Tune panel (DialKit, vendor/dialkit.js): sliders and colours for the values that a person judges by eye. Each change is drawn at once. Copy in
    // the panel puts the values on the clipboard; to keep them, put them in the files (the theme, tokens/motion.json, tools/devgen/neu_widgets.py,
    // adapters/web/svg.js). A mistake in the panel never stops the stage.
    (function tunePanel() {
        if (typeof DialKit === 'undefined') { return; }
        try {
            const T = DSM.web.tune, MT = DSM.tokens.motion.tokens, N = DSM.tokens.themes.neumorphic.roles;
            const KEYS = ['neu-key', 'neu-chip', 'neu-swatch'];
            const config = {
                shadows: {
                    keyDepth: [T.button.depth, 0.2, 2.5, 0.05], keyShadow: [T.button.shadow, 0, 2.5, 0.05], keyEdge: [T.button.edge, 0, 4, 0.05], keyPressed: [T.button.pressed, 0, 3, 0.05],
                    bodyDepth: [T.soft.depth, 0.2, 2.5, 0.05], bodyBlur: [T.soft.ratio, 0.5, 5, 0.1]
                },
                shape: { keyRadius: [DSM.components['neu-key'].parts.hit.radius, 0, 10, 1] },
                colors: { key: N['surface.raised'], body: N['surface.device'], well: N['surface.display'], accent: N['signal.primary'] },
                motion: {
                    pressTime: [MT.press.time, 0.01, 0.4, 0.005], pressBounce: [MT.press.bounce, 0, 0.7, 0.01],
                    morphTime: [MT['spring-morph'].time, 0.03, 0.6, 0.01], morphBounce: [MT['spring-morph'].bounce, 0, 0.7, 0.01],
                    hoverMs: [MT.hover.duration, 0, 400, 5]
                },
                reset: { type: 'action' }
            };
            DialKit.createDialRoot({ position: 'bottom-right' });
            let kit = null, pending = false;
            const redrawAll = () => { if (!cur || pending) { return; } pending = true; requestAnimationFrame(() => { pending = false; mount(cur.name); }); };
            kit = DialKit.createDialKit('Tune', config, { id: 'dsm-tune', persist: true, defaultCollapsed: true, onAction: path => { if (path === 'reset' && kit) { kit.resetValues(); } } });
            let first = true, last = '';
            kit.subscribe(v => {
                T.button.depth = v.shadows.keyDepth; T.button.shadow = v.shadows.keyShadow; T.button.edge = v.shadows.keyEdge; T.button.pressed = v.shadows.keyPressed;
                T.soft.depth = v.shadows.bodyDepth; T.soft.ratio = v.shadows.bodyBlur;
                for (const n of KEYS) { const hit = DSM.components[n].parts.hit; hit.radius = Math.min(v.shape.keyRadius, hit.rect[3] / 2); }
                MT.press.time = v.motion.pressTime; MT.press.bounce = v.motion.pressBounce;
                MT['spring-morph'].time = v.motion.morphTime; MT['spring-morph'].bounce = v.motion.morphBounce;
                MT.hover.duration = v.motion.hoverMs;
                const next = {};
                for (const [role, c] of [['surface.raised', v.colors.key], ['surface.device', v.colors.body], ['surface.display', v.colors.well], ['signal.primary', v.colors.accent], ['state.on', v.colors.accent]]) {
                    if (String(c).toLowerCase() !== String(N[role]).toLowerCase()) { next[role] = c; }
                }
                tuned = next;
                // The motion needs no new drawing; the others do
                const drawn = JSON.stringify([v.shadows, v.shape, v.colors]);
                if (drawn !== last) { last = drawn; if (!first) { redrawAll(); } }
                first = false;
            });
        } catch (err) { console.warn('The Tune panel did not start:', err); }
    })();
    mount(others[0]);
    window.__stage = { get cur() { return cur; }, goTo, send, sendChild, mount, get names() { return names; } };
})();
