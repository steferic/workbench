// A Max for Live device in the browser: its display scripts, on a lab clock.
//
// Each v8ui box runs in its own iframe, so a script's globals are its own,
// as they are in Max. The iframe gets the Max globals the scripts use:
// mgraphics (a Canvas2D stand-in), box, jsarguments, outlet, post, Task,
// max.getcolor, LiveAPI, Dict and Buffer. Date.now() and every Task follow
// the lab clock, so the lab can pause, step and slow time. As in Live, no
// Task runs while the audio engine is off.
//
// The whole device (background panel, every display, the native controls)
// is drawn on ONE canvas, in Max's order, so a recording shows what Live
// would show.
(function (root) {
    'use strict';

    const { Patch, CONTROLS } = root.DSMPatch;

    function rgbaCss(c, a) {
        if (!c) { return 'transparent'; }
        const k = v => Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * 255);
        return `rgba(${k(c[0])},${k(c[1])},${k(c[2])},${a === undefined ? (c[3] === undefined ? 1 : c[3]) : a})`;
    }

    // ------------------------------------------------------------ clock

    class Clock {
        constructor() {
            this.now = 0;
            this.speed = 1;
            this.playing = true;
            this.audio = true;
            this.epoch = Date.now();
            this.timers = [];
        }
        after(ms, fn) { this.timers.push({ at: this.now + Math.max(0, ms), fn }); }
        advance(dt) {
            this.now += dt;
            const due = this.timers.filter(t => t.at <= this.now);
            this.timers = this.timers.filter(t => t.at > this.now);
            for (const t of due) { t.fn(); }
        }
    }

    // ------------------------------------------------------------ Max stubs

    function makeTask(device) {
        return class Task {
            constructor(fn, obj, args) {
                this.fn = fn; this.obj = obj; this.args = args || [];
                this.interval = 0; this.running = false; this.iterations = 0; this.count = -1; this.next = 0;
                device.tasks.push(this);
            }
            repeat(count, initialdelay) {
                this.count = count === undefined ? -1 : count;
                this.running = true;
                this.next = device.clock.now + (initialdelay || 0);
            }
            schedule(delay) { this.count = 1; this.running = true; this.next = device.clock.now + (delay || 0); }
            cancel() { this.running = false; }
            execute() { this.fire(); }
            fire() {
                this.iterations++;
                try { this.fn.apply(this.obj, this.args); } catch (e) { device.error(e, 'Task'); }
            }
            freepeer() { this.cancel(); }
        };
    }

    // ------------------------------------------------------------ the device

    class Device {
        constructor(opts) {
            this.name = opts.name;
            this.patcher = opts.patcher;
            this.scripts = opts.scripts;          // filename -> source text
            this.clock = opts.clock;
            this.canvas = opts.canvas;
            this.zoom = opts.zoom || 2;
            this.theme = opts.theme || {};        // live_* role -> [r,g,b,a]
            this.log = opts.log || (() => {});
            this.onChange = opts.onChange || (() => {});
            this.scenario = opts.scenario || null;
            this.fit = opts.fit || null;
            this.tasks = [];
            this.realms = [];
            this.hidden = new Set();
            this.width = this.patcher.devicewidth || 300;
            this.height = 169;
            this.enabled = 1;
            this.preview = 0;
            this.folded = 0;
            this.observers = [];
            this.stats = { paints: 0, paintMs: 0, ticks: 0 };
            this.unknownSeen = new Set();
            this.traceOn = false;
            this.patch = new Patch(this.patcher, this);
            this.Task = makeTask(this);
        }

        // ---- the Patch host interface

        trace(b, inlet, msg) {
            if (this.traceOn) { this.log('trace', `→ ${b.varname || b.text || b.maxclass}[${inlet}] ${msg.join(' ')}`); }
        }
        after(ms, fn) { this.clock.after(ms, fn); }
        changed() { this.dirty = true; this.onChange(); }
        // Objects the lab does not run (DSP, the engine script, externals):
        // collected, and reported once per second in one line.
        unknown(cls) {
            if (this.unknownSeen.has(cls)) { return; }
            this.unknownSeen.add(cls);
            if (!this.unknownTimer) {
                this.unknownTimer = true;
                this.after(1000, () => {
                    this.unknownTimer = false;
                    const fresh = [...this.unknownSeen].filter(c => !(this.unknownLogged || new Set()).has(c));
                    this.unknownLogged = new Set(this.unknownSeen);
                    if (fresh.length) { this.log('info', `not simulated (messages stop there): ${fresh.join(' ')}`); }
                });
            }
        }
        thisdevice(b, msg) {
            if (msg[0] === 'setwidth') {
                const w = Number(msg[1]) || 0;
                this.width = w > 0 ? w : (this.patcher.devicewidth || 300);
                this.log('host', `setwidth ${w} → device width ${this.width}`);
                this.layout();
            } else if (msg[0] === 'bang') {
                this.patch.send(b.id, 0, ['bang']);
            } else if (msg[0] === 'getstate') {
                this.patch.send(b.id, 2, [this.preview]);
            }
        }
        thispatcher(msg) {
            if (msg[0] !== 'script') { return; }
            const [, verb, name] = msg;
            if (verb === 'hide') { this.hidden.add(name); }
            if (verb === 'show') { this.hidden.delete(name); }
            if (verb === 'ignoreclick') { this.noclick = this.noclick || new Set(); this.noclick.add(name); }
            if (verb === 'respondtoclick' && this.noclick) { this.noclick.delete(name); }
            this.changed();
        }
        toScript(b, msg) {
            const realm = this.realms.find(r => r.box === b);
            if (realm) { this.dispatch(realm, msg); }
        }

        // ---- realms

        async load() {
            const boxes = this.patch.find(b => (b.maxclass === 'v8ui' || b.maxclass === 'jsui') && b.presentation);
            for (const b of boxes) { this.realms.push(await this.makeRealm(b)); }
            // The main display first: the full-panel Backdrop, else the largest.
            const area = r => r.box.presentation_rect[2] * r.box.presentation_rect[3];
            this.realms.sort((a, b) => (b.box.varname === 'Backdrop') - (a.box.varname === 'Backdrop') || area(b) - area(a));
            this.layout();
            this.start();
        }

        makeRealm(b) {
            return new Promise((resolve) => {
                const frame = document.createElement('iframe');
                frame.style.display = 'none';
                frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
                document.body.appendChild(frame);
                const win = frame.contentWindow;
                const rect = b.presentation_rect;
                const surface = document.createElement('canvas');
                const mg = new root.MGCanvas(surface, rect[2], rect[3], this.zoom * (window.devicePixelRatio || 1));
                const realm = { box: b, frame, win, mg, surface, outlets: [] };
                this.installGlobals(realm);
                // What the window had before the script ran: the rest are its handlers.
                realm.baseline = new Set(Object.getOwnPropertyNames(win));
                const src = this.scripts[b.filename];
                if (src === undefined) {
                    this.log('error', `${this.name}: no script ${b.filename}`);
                } else {
                    // A <script> element, not eval: in eval code a top-level
                    // const or let stays local to the eval, but in Max (and in
                    // a classic script) it is global to the script's realm.
                    win.onerror = (message, source, line, col, err) => { this.error(err || message, `${b.filename}:${line}`); return true; };
                    const tag = win.document.createElement('script');
                    tag.textContent = `${src}\n//# sourceURL=${b.filename}`;
                    win.document.head.appendChild(tag);
                }
                resolve(realm);
            });
        }

        installGlobals(realm) {
            const dev = this, win = realm.win, b = realm.box;
            const rect = b.presentation_rect;
            win.mgraphics = realm.mg;
            win.box = { rect: [rect[0], rect[1], rect[0] + rect[2], rect[1] + rect[3]], varname: b.varname, message: (...a) => dev.log('box', `${b.varname}: ${a.join(' ')}`) };
            win.jsarguments = [b.filename].concat(b.jsarguments || []);
            win.inlet = 0;
            win.messagename = '';
            win.post = (...a) => dev.log('post', a.join(' ').replace(/\n$/, ''));
            win.error = (...a) => dev.log('error', a.join(' '));
            win.cpost = win.post;
            win.outlet = (i, ...a) => {
                const msg = a.length === 1 && Array.isArray(a[0]) ? a[0] : a;
                dev.patch.send(b.id, i, msg.map(v => (typeof v === 'number' || typeof v === 'string') ? v : String(v)));
                dev.onOutlet && dev.onOutlet(b, i, msg);
            };
            win.arrayfromargs = (args) => Array.prototype.slice.call(args);
            win.Task = this.Task;
            const epoch = this.clock.epoch;
            win.Date.now = () => Math.round(epoch + dev.clock.now);
            win.max = {
                getcolor: role => (dev.theme[role] ? dev.theme[role].slice() : null),
                version: 'lab'
            };
            win.LiveAPI = function (cb, path) {
                if (typeof cb === 'string') { path = cb; cb = null; }
                this.path = path;
                this.id = path && String(path).indexOf('this_device') === 0 ? 7 : 0;
                this.cb = cb;
                let prop = '';
                Object.defineProperty(this, 'property', {
                    get: () => prop,
                    set: (v) => { prop = v; if (v) { dev.observers.push(this); } else { dev.observers = dev.observers.filter(o => o !== this); } }
                });
                this.get = (name) => (name === 'is_collapsed' ? [dev.folded] : [0]);
                this.set = () => {};
                this.call = () => {};
                this.getcount = () => 0;
            };
            win.Dict = function () {
                let data = {};
                this.parse = (s) => { data = JSON.parse(s); };
                this.get = (k) => data[k];
                this.set = (k, v) => { data[k] = v; };
                this.export_json = (path) => { dev.log('file', `Dict.export_json ${path}`); dev.onFile && dev.onFile(path, JSON.stringify(data, null, 2)); };
                this.stringify = () => JSON.stringify(data);
            };
            win.Buffer = function (name) {
                this.name = name;
                this.peek = (ch, start, n) => {
                    const a = new Array(n);
                    const src = dev.scenario && dev.scenario.buffer;
                    for (let i = 0; i < n; i++) { a[i] = src ? src(ch, start + i, dev.clock.now, name) : 0; }
                    return a;
                };
                this.framecount = () => (dev.scenario && dev.scenario.frames) || 1024;
                this.length = () => this.framecount() / 44.1;
                this.channelcount = () => 8;
                this.poke = () => {};
                this.send = () => {};
            };
        }

        // Max's rules for a message into a js object.
        dispatch(realm, msg) {
            const win = realm.win;
            let [sel, ...args] = msg;
            let fn = null;
            if (typeof sel === 'number') {
                if (args.length) { fn = win.list; args = [sel].concat(args); sel = 'list'; }
                else if (Number.isInteger(sel) && typeof win.msg_int === 'function') { fn = win.msg_int; args = [sel]; sel = 'int'; }
                else { fn = win.msg_float || win.msg_int; args = [sel]; sel = 'float'; }
            } else if (typeof win[sel] === 'function' && !win[sel].local) {
                fn = win[sel];
            } else if (typeof win.anything === 'function') {
                fn = win.anything;
            }
            if (typeof fn !== 'function') {
                this.log('warn', `${realm.box.filename}: no function "${sel}"`);
                return;
            }
            win.messagename = sel;
            try { fn.apply(win, args); } catch (e) { this.error(e, `${realm.box.filename} ${sel}`); }
            this.changed();
        }

        // A message from the lab (a scenario, the message box) to a display.
        send(...msg) { return this.to(null).send(...msg); }
        to(varname) {
            const realm = varname ? this.realms.find(r => r.box.varname === varname) : this.realms[0];
            return { send: (...msg) => { if (realm) { this.dispatch(realm, msg); } }, realm };
        }
        call(name, ...args) {
            const realm = this.realms[0];
            if (!realm || typeof realm.win[name] !== 'function') { return undefined; }
            try { return realm.win[name](...args); } catch (e) { this.error(e, name); return undefined; }
        }
        global(name) { const realm = this.realms[0]; return realm ? realm.win.eval(`typeof ${name} === 'undefined' ? undefined : ${name}`) : undefined; }

        error(e, where) { this.log('error', `${where}: ${e && e.message ? e.message : e}${e && e.stack ? '\n' + String(e.stack).split('\n').slice(1, 3).join('\n') : ''}`); }

        // ---- load, the host switch, fold

        start() {
            // As a saved device loads: loadbang, parameters restore, then
            // live.thisdevice reports preview, enabled, and bangs last.
            for (const b of this.patch.find(b => b.maxclass === 'newobj' && /^loadbang\b/.test(b.text || ''))) { this.patch.send(b.id, 0, ['bang']); }
            for (const b of this.patch.find(b => b.maxclass === 'newobj' && /^loadmess\b/.test(b.text || ''))) {
                this.patch.send(b.id, 0, (b.text || '').split(/\s+/).slice(1).map(t => (isNaN(Number(t)) ? t : Number(t))));
            }
            for (const r of this.realms) { if (typeof r.win.loadbang === 'function') { this.dispatch(r, ['loadbang']); } }
            for (const b of this.patch.find(b => CONTROLS.has(b.maxclass) && b.parameter_enable)) {
                if (!(b.maxclass === 'live.text' && b.mode === 0) && b.maxclass !== 'live.button') { this.patch.output(b); }
            }
            this.after(50, () => {
                for (const td of this.thisdevices()) {
                    this.patch.send(td.id, 2, [this.preview]);
                    this.patch.send(td.id, 1, [this.enabled]);
                    this.patch.send(td.id, 0, ['bang']);
                }
            });
        }
        thisdevices() { return this.patch.find(b => b.maxclass === 'newobj' && /^live\.thisdevice\b/.test(b.text || '')); }
        setEnabled(v) {
            this.enabled = v ? 1 : 0;
            for (const td of this.thisdevices()) { this.patch.send(td.id, 1, [this.enabled]); }
        }
        setPreview(v) {
            this.preview = v ? 1 : 0;
            for (const td of this.thisdevices()) { this.patch.send(td.id, 2, [this.preview]); }
        }
        setFold(v) {
            this.folded = v ? 1 : 0;
            for (const o of this.observers.slice()) {
                if (o.property === 'is_collapsed' && o.cb) {
                    try { o.cb.call(o, ['is_collapsed', this.folded]); } catch (e) { this.error(e, 'LiveAPI observer'); }
                }
            }
            this.changed();
        }
        setTheme(theme) { this.theme = theme || {}; for (const r of this.realms) { r.mg.redraw(); } this.changed(); }

        // ---- time and drawing

        tick() {
            if (this.clock.audio) {
                for (const t of this.tasks) {
                    let guard = 0;
                    while (t.running && t.next <= this.clock.now && guard < 4) {
                        t.next += Math.max(1, Number(t.interval) || 0);
                        t.fire();
                        this.stats.ticks++;
                        guard++;
                        if (t.count > 0 && t.iterations >= t.count) { t.running = false; }
                    }
                    if (t.running && t.next < this.clock.now) { t.next = this.clock.now; }
                }
            }
            for (const r of this.realms) {
                if (!r.mg.dirty) { continue; }
                r.mg.dirty = false;
                if (typeof r.win.paint !== 'function') { continue; }
                const t0 = performance.now();
                r.mg.begin();
                try { r.win.paint(); } catch (e) { this.error(e, `${r.box.filename} paint`); }
                this.stats.paintMs = performance.now() - t0;
                this.stats.paints++;
                this.dirty = true;
            }
            if (this.dirty) { this.draw(); this.dirty = false; }
        }

        layout() {
            // Fit zoom follows the width, so an opened panel stays in view.
            if (this.fit) {
                const z = this.fit(this.width);
                if (z !== this.zoom) {
                    this.zoom = z;
                    for (const r of this.realms) {
                        const [, , w, h] = r.box.presentation_rect;
                        r.mg.resize(w, h, z * (window.devicePixelRatio || 1));
                    }
                }
            }
            const s = this.zoom * (window.devicePixelRatio || 1);
            this.canvas.width = Math.round(this.width * s);
            this.canvas.height = Math.round(this.height * s);
            this.canvas.style.width = `${this.width * this.zoom}px`;
            this.canvas.style.height = `${this.height * this.zoom}px`;
            this.dirty = true;
            this.onChange();
        }

        visible(b) { return b.presentation && !(b.varname && this.hidden.has(b.varname)); }

        // Max draws boxes in reverse order: a later box is behind an earlier one.
        draw() {
            const c = this.canvas.getContext('2d');
            const s = this.zoom * (window.devicePixelRatio || 1);
            c.setTransform(s, 0, 0, s, 0, 0);
            c.clearRect(0, 0, this.width, this.height);
            c.save();
            c.beginPath(); c.rect(0, 0, this.width, this.height); c.clip();
            for (const b of this.patch.boxes.slice().reverse()) {
                if (!this.visible(b)) { continue; }
                const [x, y, w, h] = b.presentation_rect || [0, 0, 0, 0];
                if (b.maxclass === 'panel') {
                    c.fillStyle = rgbaCss(this.colorOf(b, 'bgcolor'));
                    c.strokeStyle = rgbaCss(this.colorOf(b, 'bordercolor'));
                    c.beginPath(); c.roundRect(x, y, w, h, (b.rounded || 0) / 2); c.fill();
                    if (b.border) { c.lineWidth = b.border; c.stroke(); }
                } else if (b.maxclass === 'v8ui' || b.maxclass === 'jsui') {
                    const r = this.realms.find(q => q.box === b);
                    if (r) { c.drawImage(r.surface, x, y, w, h); }
                } else {
                    root.DSMNatives.draw(c, b, this);
                }
            }
            c.restore();
        }

        // A colour attribute: the Live theme when the box binds a theme role
        // (saved_attribute_attributes.<attr>.expression = themecolor.<role>),
        // otherwise the literal, which is what Live shows for a fixed colour.
        colorOf(b, attr) {
            const sa = b.saved_attribute_attributes && b.saved_attribute_attributes[attr];
            const m = sa && /^themecolor\.(\w+)/.exec(sa.expression || '');
            if (m && this.theme[m[1]]) { return this.theme[m[1]]; }
            return b[attr];
        }

        // ---- pointer input, in device coordinates

        hit(x, y) {
            for (const b of this.patch.boxes) {
                if (!this.visible(b)) { continue; }
                const [bx, by, bw, bh] = b.presentation_rect || [0, 0, 0, 0];
                if (x < bx || y < by || x > bx + bw || y > by + bh) { continue; }
                if (CONTROLS.has(b.maxclass)) { return { box: b, kind: 'control' }; }
                if ((b.maxclass === 'v8ui' || b.maxclass === 'jsui') && !(this.noclick && this.noclick.has(b.varname))) {
                    return { box: b, kind: 'script', x: x - bx, y: y - by };
                }
            }
            return null;
        }
        pointer(type, x, y, mods) {
            if (type === 'down') {
                const h = this.hit(x, y);
                this.grab = h ? Object.assign({ y0: y, moved: 0 }, h) : null;
                if (h && h.kind === 'script') { this.scriptMouse(h, 'onclick', x, y, mods); }
                return;
            }
            const g = this.grab;
            if (!g) {
                const h = this.hit(x, y);
                if (h && h.kind === 'script') { this.scriptMouse(h, 'onidle', x, y, mods); }
                return;
            }
            if (type === 'move') {
                if (g.kind === 'control') {
                    const dy = Math.round(g.y0 - y);
                    if (dy) { this.patch.gesture(g.box, 'drag', dy * (mods.shift ? 0.1 : 1)); g.y0 = y; g.moved += Math.abs(dy); }
                } else { this.scriptMouse(g, 'ondrag', x, y, Object.assign({ down: 1 }, mods)); }
            } else if (type === 'up') {
                if (g.kind === 'control' && g.moved < 2) { this.patch.gesture(g.box, 'click'); }
                if (g.kind === 'script') { this.scriptMouse(g, 'ondrag', x, y, Object.assign({ down: 0 }, mods)); }
                this.grab = null;
            }
        }
        scriptMouse(h, name, x, y, mods) {
            const r = this.realms.find(q => q.box === h.box);
            if (!r || typeof r.win[name] !== 'function') { return; }
            const [bx, by] = h.box.presentation_rect;
            const but = mods.down === undefined ? 1 : mods.down;
            try { r.win[name](x - bx, y - by, but, mods.meta ? 1 : 0, mods.shift ? 1 : 0, 0, mods.alt ? 1 : 0, mods.ctrl ? 1 : 0); } catch (e) { this.error(e, name); }
            this.changed();
        }

        dispose() {
            for (const r of this.realms) { r.frame.remove(); }
            this.realms = [];
            this.tasks = [];
        }
    }

    root.DSMHost = { Clock, Device, rgbaCss };
})(window);
