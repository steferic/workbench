// The state lab page: device and scenario lists, the lab clock, the panels.
//
// A scenario stands in for a device's engine. It is a script in the
// consumer repo that calls DSMLab.scenario({...}):
//
//   DSMLab.scenario({
//     id: 'euclid-120', device: 'Euclid', title: 'Euclid at 120 BPM',
//     about: 'A 5-of-16 pattern; the engine is replaced by step messages.',
//     setup(d) { d.send('pat', 16, 1, 0, 0, 1 /* ... */); },
//     tick(d, now, dt) { /* send what the engine would send at this time */ },
//     buffer(channel, index, now, name) { return 0; },   // for buffer~ reads
//     actions: [{ label: 'Stop', run(d) { d.send('activity', 0); } }]
//   });
//
// `d` is the device: d.send(...msg) to its display, d.to(varname).send(...),
// d.control(varname, value) moves a native control as a user would,
// d.enable(v), d.fold(v), d.preview(v), d.global(name), d.after(ms, fn) on
// the lab clock, d.now.
(async function () {
    'use strict';
    const $ = id => document.getElementById(id);
    const logEl = $('log');

    function log(kind, text) {
        const line = document.createElement('div');
        line.className = kind;
        line.textContent = `${(clock.now / 1000).toFixed(3).padStart(8)}  ${kind.padEnd(5)} ${text}`;
        logEl.appendChild(line);
        while (logEl.childNodes.length > 400) { logEl.removeChild(logEl.firstChild); }
        logEl.scrollTop = logEl.scrollHeight;
    }

    // ---- config, fonts, themes, scenarios

    const cfg = await (await fetch('/api/config')).json();
    $('consumer').textContent = `· ${cfg.name}`;
    for (const [key, url] of Object.entries(cfg.fonts || {})) {
        try {
            const face = new FontFace(key === 'mono' ? 'IBM Plex Mono' : 'DSM Lab Sans', `url(${url})`);
            document.fonts.add(await face.load());
        } catch (e) { log('warn', `font ${key}: ${e.message}`); }
    }

    const themes = {};
    for (const t of cfg.themes) {
        try { themes[t.name] = await (await fetch(`/themes/${t.file}`)).json(); } catch (e) { log('warn', `theme ${t.name}: ${e.message}`); }
    }
    try {
        const r = await fetch('/api/theme/max-defaults');
        if (r.ok) { themes['max-defaults'] = await r.json(); }
    } catch (e) { /* no Live install */ }
    const themeSel = $('theme');
    for (const [name, t] of Object.entries(themes)) {
        const o = document.createElement('option');
        o.value = name; o.textContent = `Theme: ${t.label || t.theme || name}`;
        themeSel.appendChild(o);
    }
    const preferred = ['riparian', 'default-dark-neutral-medium'].find(n => themes[n]) || Object.keys(themes)[0];
    if (preferred) { themeSel.value = preferred; }
    const currentTheme = () => (themes[themeSel.value] || { roles: {} }).roles;

    window.DSMLab = { scenarios: [], scenario(def) { this.scenarios.push(def); } };
    for (const f of cfg.scenarios) {
        await new Promise((resolve) => {
            const s = document.createElement('script');
            s.src = `/scenarios/${f}`;
            s.onload = resolve;
            s.onerror = () => { log('error', `scenario ${f} failed to load`); resolve(); };
            document.head.appendChild(s);
        });
    }

    // ---- lists

    const clock = new DSMHost.Clock();
    let device = null, scenario = null, openName = null;

    function renderLists() {
        const sc = $('scenarios');
        sc.innerHTML = '';
        if (!DSMLab.scenarios.length) { sc.innerHTML = '<span class="empty">None</span>'; }
        for (const s of DSMLab.scenarios) {
            const b = document.createElement('button');
            b.innerHTML = `${s.title}<span class="about">${s.device}</span>`;
            b.className = scenario === s ? 'sel' : '';
            b.onclick = () => open(s.device, s);
            sc.appendChild(b);
        }
        const dv = $('devices');
        dv.innerHTML = '';
        const q = $('filter').value.trim().toLowerCase();
        for (const d of cfg.devices.filter(d => !q || d.name.toLowerCase().includes(q))) {
            const b = document.createElement('button');
            b.textContent = d.name;
            b.className = !scenario && openName === d.name ? 'sel' : '';
            b.onclick = () => open(d.name, null);
            dv.appendChild(b);
        }
    }
    $('filter').oninput = renderLists;

    // ---- opening a device

    async function open(name, sc) {
        if (device) { device.dispose(); device = null; }
        clock.now = 0; clock.timers = [];
        scenario = sc; openName = name;
        history.replaceState(null, '', `#${new URLSearchParams(sc ? { scenario: sc.id } : { device: name })}`);
        renderLists();
        const meta = cfg.devices.find(d => d.name === name);
        if (!meta) { log('error', `no device ${name}`); return; }
        const patcher = DSMPatch.readAmxd(await (await fetch(`/build/${encodeURIComponent(meta.file)}`)).arrayBuffer());
        const files = [...new Set(patcher.boxes.map(b => b.box).filter(b => (b.maxclass === 'v8ui' || b.maxclass === 'jsui') && b.filename).map(b => b.filename))];
        const scripts = {};
        for (const f of files) {
            const r = await fetch(`/build/${encodeURIComponent(f)}`);
            if (r.ok) { scripts[f] = await r.text(); } else { log('error', `missing build/${f}`); }
        }
        device = new DSMHost.Device({
            name, patcher, scripts, clock, canvas: $('canvas'), zoom: zoomFor(patcher.devicewidth),
            fit: $('zoom').value === 'fit' ? (w) => zoomFor(w) : null,
            theme: currentTheme(), log, scenario: sc, onChange: () => { stateDirty = true; }
        });
        device.traceOn = $('trace').checked;
        device.onFile = (path, text) => {
            const a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
            a.download = path.split('/').pop();
            a.textContent = `Download ${a.download}`;
            $('files').replaceChildren(a);
        };
        log('info', `open ${name}${sc ? ` · scenario ${sc.title}` : ''} · ${files.join(', ') || 'no display script'}`);
        await device.load();
        syncHostButtons();
        applyMotion();
        $('scenario-about').textContent = sc ? (sc.about || sc.title) : 'No scenario: the display shows its state after load.';
        $('scenario-about').className = sc ? '' : 'empty';
        const acts = $('actions');
        acts.innerHTML = '';
        for (const a of (sc && sc.actions) || []) {
            const b = document.createElement('button');
            b.textContent = a.label;
            b.onclick = () => { try { a.run(api()); } catch (e) { log('error', `action ${a.label}: ${e.message}`); } };
            acts.appendChild(b);
        }
        if (sc && sc.setup) { clock.after(120, () => { try { sc.setup(api()); } catch (e) { log('error', `setup: ${e.message}`); } }); }
        renderHandlers();
    }

    // Fit: the largest quarter step from 1× to 3× that shows the whole device.
    function zoomFor(width) {
        const pick = $('zoom').value;
        if (pick !== 'fit') { return Number(pick); }
        const room = document.querySelector('.stage').clientWidth - 72;
        return Math.max(1, Math.min(3, Math.floor(room / (width || 300) * 4) / 4));
    }

    function api() {
        return {
            send: (...m) => device.send(...m),
            to: (v) => device.to(v),
            call: (n, ...a) => device.call(n, ...a),
            global: (n) => device.global(n),
            control: (varname, value) => {
                const b = device.patch.byName[varname];
                if (b) { device.patch.setValue(b, value, true); } else { log('warn', `no control ${varname}`); }
            },
            enable: (v) => { device.setEnabled(v); syncHostButtons(); },
            fold: (v) => { device.setFold(v); syncHostButtons(); },
            preview: (v) => { device.setPreview(v); syncHostButtons(); },
            log: (t) => log('post', t),
            after: (ms, fn) => clock.after(ms, () => { try { fn(); } catch (e) { log('error', `scenario: ${e.message}`); } }),
            get now() { return clock.now; }
        };
    }

    // ---- controls

    function toggle(btn, on, onText, offText) { btn.classList.toggle('on', !!on); if (onText) { btn.textContent = on ? onText : offText; } }
    function syncHostButtons() {
        if (!device) { return; }
        toggle($('enable'), device.enabled, 'Device on', 'Device off');
        toggle($('fold'), device.folded, 'Folded', 'Fold');
        toggle($('preview'), device.preview, 'Preview on', 'Preview');
    }
    $('enable').onclick = () => { if (device) { device.setEnabled(!device.enabled); syncHostButtons(); } };
    $('fold').onclick = () => { if (device) { device.setFold(!device.folded); syncHostButtons(); } };
    $('preview').onclick = () => { if (device) { device.setPreview(!device.preview); syncHostButtons(); } };
    $('reload').onclick = () => { if (openName) { open(openName, scenario); } };
    $('play').onclick = () => { clock.playing = !clock.playing; toggle($('play'), clock.playing, 'Pause', 'Play'); };
    $('step').onclick = () => { clock.playing = false; toggle($('play'), false, 'Pause', 'Play'); pendingStep += 1000 / 60; };
    $('speed').onchange = () => { clock.speed = Number($('speed').value); };
    $('audio').onclick = () => {
        clock.audio = !clock.audio;
        toggle($('audio'), clock.audio, 'Audio engine on', 'Audio engine off');
        log('host', clock.audio ? 'audio engine on: Tasks run' : 'audio engine off: no Task runs (as in Live)');
    };
    themeSel.onchange = () => { if (device) { device.setTheme(currentTheme()); } };
    function applyMotion() {
        if (!device) { return; }
        const r = device.realms[0];
        if (r && typeof r.win.motion === 'function') { device.send('motion', Number($('motion').value)); }
    }
    $('motion').onchange = applyMotion;
    $('zoom').onchange = () => { if (openName) { open(openName, scenario); } };
    $('trace').onchange = () => { if (device) { device.traceOn = $('trace').checked; } };
    $('clear').onclick = () => { logEl.innerHTML = ''; };
    function sendTyped() {
        const text = $('msg').value.trim();
        if (!text || !device) { return; }
        const msg = DSMPatch.parseMessage(text, [])[0];
        log('host', `→ display: ${msg.join(' ')}`);
        device.send(...msg);
    }
    $('send').onclick = sendTyped;
    $('msg').onkeydown = (e) => { if (e.key === 'Enter') { sendTyped(); } };
    document.addEventListener('keydown', (e) => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') { return; }
        if (e.key === ' ') { e.preventDefault(); $('play').click(); }
        if (e.key === '.') { $('step').click(); }
    });

    // Pointer input in device coordinates.
    const canvas = $('canvas');
    const at = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) / device.zoom, (e.clientY - r.top) / device.zoom]; };
    const mods = (e) => ({ shift: e.shiftKey, meta: e.metaKey, alt: e.altKey, ctrl: e.ctrlKey });
    canvas.addEventListener('pointerdown', (e) => { if (!device) { return; } canvas.setPointerCapture(e.pointerId); device.pointer('down', ...at(e), mods(e)); });
    canvas.addEventListener('pointermove', (e) => { if (device) { device.pointer('move', ...at(e), mods(e)); } });
    canvas.addEventListener('pointerup', (e) => { if (device) { device.pointer('up', ...at(e), mods(e)); } });

    // Recording: the one device canvas, as Live would show it.
    let recorder = null;
    $('record').onclick = () => {
        if (recorder) { recorder.stop(); return; }
        const chunks = [];
        recorder = new MediaRecorder(canvas.captureStream(60), { mimeType: 'video/webm' });
        recorder.ondataavailable = (e) => chunks.push(e.data);
        recorder.onstop = () => {
            const a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' }));
            a.download = `${(openName || 'device').replace(/\W+/g, '-')}-${Date.now()}.webm`;
            a.textContent = `Download ${a.download}`;
            $('files').replaceChildren(a);
            recorder = null;
            toggle($('record'), false, 'Record', 'Record');
        };
        recorder.start();
        toggle($('record'), true, 'Stop recording', 'Record');
    };

    // ---- panels

    let stateDirty = true, lastPanel = 0;

    function realmActor() {
        const r = device && device.realms[0];
        if (!r) { return null; }
        try { return r.win.eval('typeof actor !== "undefined" && actor && actor.machine ? actor : null'); } catch (e) { return null; }
    }

    function renderState() {
        const el = $('state'), ev = $('events');
        const actor = realmActor();
        if (!actor) {
            el.className = 'empty';
            el.textContent = device ? 'This display has no DSM machine yet. Use the messages below.' : 'No device';
            ev.innerHTML = '';
            return;
        }
        el.className = 'paths';
        const snap = actor.snapshot();
        const leaves = new Set(snap.active.filter(p => !snap.active.some(q => q.startsWith(p + '.'))));
        el.innerHTML = '';
        for (const p of snap.active) {
            const d = document.createElement('div');
            d.textContent = `${'  '.repeat(p.split('.').length - 1)}${p.split('.').pop()}`;
            if (leaves.has(p)) { d.className = 'leaf'; }
            el.appendChild(d);
        }
        if (ev.childNodes.length !== actor.machine.events.length) {
            ev.innerHTML = '';
            for (const name of actor.machine.events) {
                const b = document.createElement('button');
                b.textContent = name;
                b.onclick = () => {
                    const r = device.realms[0];
                    // The device's own wrapper, when it has one, also applies
                    // the side effects (width, redraw) of a state change.
                    if (typeof r.win.send === 'function') { r.win.send(name); } else { actor.send(name); r.mg.redraw(); }
                    log('host', `event ${name}`);
                    stateDirty = true;
                };
                ev.appendChild(b);
            }
        }
        for (const b of ev.childNodes) { b.disabled = !actor.can(b.textContent); }
    }

    function renderHandlers() {
        const el = $('handlers');
        el.innerHTML = '';
        const r = device && device.realms[0];
        if (!r) { return; }
        const skip = new Set(['paint', 'loadbang', 'notifydeleted', 'step_anim', 'onclick', 'ondrag', 'ondblclick', 'onidle', 'onidleout', 'onresize']);
        const names = Object.getOwnPropertyNames(r.win).filter(n => {
            if (r.baseline && r.baseline.has(n)) { return false; }
            let v; try { v = r.win[n]; } catch (e) { return false; }
            return typeof v === 'function' && !v.local && !skip.has(n) && !/^[A-Z]/.test(n);
        }).sort().slice(0, 48);
        for (const n of names) {
            const b = document.createElement('button');
            b.textContent = n;
            b.title = `Put "${n}" in the message box`;
            b.onclick = () => { $('msg').value = `${n} `; $('msg').focus(); };
            el.appendChild(b);
        }
    }

    let fpsFrames = 0, fpsAt = performance.now(), fps = 0, lastTicks = 0, ticksPerS = 0, lastPaints = 0, paintsPerS = 0;
    function renderStats() {
        const s = device ? device.stats : { paints: 0, paintMs: 0, ticks: 0 };
        const rows = [
            ['device', openName || '—'], ['width', device ? `${device.width} px` : '—'],
            ['frame rate', `${fps.toFixed(0)} fps`], ['paints/s', paintsPerS.toFixed(0)],
            ['last paint', `${s.paintMs.toFixed(2)} ms`], ['task ticks/s', ticksPerS.toFixed(0)],
            ['tasks', device ? `${device.tasks.filter(t => t.running).length} running / ${device.tasks.length}` : '—'],
            ['audio engine', clock.audio ? 'on' : 'off'], ['clock', `${clock.playing ? 'playing' : 'paused'} · ${clock.speed}×`]
        ];
        $('stats').innerHTML = rows.map(([k, v]) => `<span>${k}</span><span>${v}</span>`).join('');
    }

    // ---- the frame loop

    let last = performance.now(), pendingStep = 0;
    function frame(t) {
        const real = Math.min(100, t - last);
        last = t;
        let dt = clock.playing ? real * clock.speed : pendingStep;
        pendingStep = 0;
        if (dt > 0) {
            clock.advance(dt);
            if (device && scenario && scenario.tick) {
                try { scenario.tick(api(), clock.now, dt); } catch (e) { log('error', `scenario tick: ${e.message}`); scenario = Object.assign({}, scenario, { tick: null }); }
            }
        }
        if (device) { device.tick(); }
        $('clock').textContent = `${(clock.now / 1000).toFixed(3)} s`;
        fpsFrames++;
        if (t - fpsAt >= 1000) {
            fps = fpsFrames * 1000 / (t - fpsAt); fpsFrames = 0; fpsAt = t;
            const s = device ? device.stats : { ticks: 0, paints: 0 };
            ticksPerS = s.ticks - lastTicks; lastTicks = s.ticks;
            paintsPerS = s.paints - lastPaints; lastPaints = s.paints;
        }
        if (t - lastPanel > 200 || stateDirty) {
            lastPanel = t; stateDirty = false;
            renderState(); renderStats();
        }
        requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);

    // ---- start

    renderLists();
    function fromHash() {
        const hash = new URLSearchParams(location.hash.slice(1));
        const want = DSMLab.scenarios.find(s => s.id === hash.get('scenario'));
        if (want) { open(want.device, want); return true; }
        if (hash.get('device')) { open(hash.get('device'), null); return true; }
        return false;
    }
    window.addEventListener('hashchange', fromHash);
    if (!fromHash() && DSMLab.scenarios[0]) { open(DSMLab.scenarios[0].device, DSMLab.scenarios[0]); }
})();
