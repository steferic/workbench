// Shared web preview hosts. Each mount supplies its own clock and DOM controls.
// The stage and canvas use the same engines, widget wiring and demo input.
DSM.createPreviewEnvironment = function ({ h, $, now, getMode, setMode, getSpeed }) {
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    // ------------------------------------------------------------ hosts
    //
    // A host turns what a person does (typing, pointing, dragging) into events, and
    // what the outside world does (a server answers, a clock ticks) into events.
    // The machines and the motion do not change: only this file knows about the DOM.

    // The hosts of the devices are one file each (adapters/web/stage/hosts/), and they register themselves here.
    const HOSTS = { ...DSM.stageHosts };

    // The pointer, the focus and the keys of one part, sent to a component. `to(event)` sends to it.
    function wireHit(c, el, to, matches, keys, opts) {
        const o = opts || {};
        el.dataset.hit = '1';
        el.style.pointerEvents = 'all';
        el.style.cursor = o.cursor || 'pointer';
        el.setAttribute('tabindex', '0');
        el.style.outline = 'none';
        c.listen(el, 'pointerenter', () => to('POINTER_ENTER'));
        c.listen(el, 'pointerleave', () => to('POINTER_LEAVE'));
        const active = () => matches('interaction.drag') || matches('interaction.pressed') || matches('interaction.editing');
        c.listen(el, 'pointerdown', ev => {
            ev.preventDefault();
            el.focus({ preventScroll: true });
            if (o.intercept && o.intercept(ev)) { return; }     // a shift-click is not a press
            if (ev.button !== undefined && ev.button !== 0) return;
            to('POINTER_ENTER');
            to('POINTER_DOWN');
            if (o.down) { o.down(ev); }
        });
        c.listen(window, 'pointermove', ev => { if (o.move && active()) { o.move(ev); } });
        c.listen(window, 'pointerup', ev => {
            if (active()) {
                const over = el.matches(':hover');
                to('POINTER_UP');
                if (o.up) { o.up(ev, over); }
            }
        });
        c.listen(el, 'dblclick', () => { if (o.dblclick) { o.dblclick(); } });
        // A focus ring is for the keyboard: a click focuses the part, but it does not show a ring.
        c.listen(el, 'focus', () => { if (el.matches(':focus-visible')) { to('FOCUS'); } });
        c.listen(el, 'blur', () => {to('BLUR');if(o.blur)o.blur();});
        c.listen(el, 'keydown', ev => {
            to('FOCUS');
            if (o.interceptKey && o.interceptKey(ev)) return;
            const key = ev.key.length === 1 && ev.key !== ' ' ? 'Character' : ev.key;
            for (const k of keys || []) {
                if (k.key !== key && k.key !== ev.key) { continue; }
                if (k.when !== undefined && ![].concat(k.when).every(p => matches(p))) { continue; }
                ev.preventDefault();
                to(k.event);
                if (o.key) { o.key(ev, k); }
                return;
            }
        });
    }

    // One component on its own: pointer over the boundary part, focus on the frame, keys from `keys`.
    function wireSingle(c, api) {
        const boundary = Object.entries(c.component.parts).find(([, p]) => p.boundary);
        const known = e => c.machine.events.includes(e);
        const el = boundary && c.els[boundary[0]];
        const to = e => { if (known(e) && c.actor.can(e)) { api.send(e); } };
        if (el) {
            el.style.pointerEvents = 'all'; el.style.cursor = 'pointer';
            for (const [dom, e] of [['pointerenter', 'POINTER_ENTER'], ['pointerleave', 'POINTER_LEAVE'], ['pointerdown', 'POINTER_DOWN']]) { c.listen(el, dom, () => to(e)); }
        }
        c.listen(window, 'pointerup', () => { if (c.actor.matches('interaction.pressed') || c.actor.matches('interaction.drag')) { to('POINTER_UP'); } });
        c.listen(c.hostEl, 'focus', () => to('FOCUS'));
        c.listen(c.hostEl, 'blur', () => to('BLUR'));
        c.listen(c.hostEl, 'keydown', ev => {
            const key = ev.key.length === 1 && ev.key !== ' ' ? 'Character' : ev.key;
            for (const k of c.component.keys || []) {
                if (k.key !== key && k.key !== ev.key) { continue; }
                if (k.when !== undefined && ![].concat(k.when).every(p => c.actor.matches(p))) { continue; }
                if (!c.actor.can(k.event)) { continue; }
                ev.preventDefault();
                api.send(k.event);
                return;
            }
        });
    }

    // The widgets of a device: each child gets the pointer, the focus and its keys. A child that is
    // itself a row of widgets is not wired; its widgets are (their names are paths: "slot1/map").
    function wireChildren(c, api, options, compDef, prefix) {
        const o = options || {};
        if(!prefix && c.component.parts.visualMotion){
            if(c.inst.child('visualMotion').component.machine.states?.popup){
                const menu=menuKit(c,api,{visualMotion:{list:()=>['Full','Reduced','Static'],get:()=>['full','reduced','static'].indexOf(getMode()),set:i=>{setMode(['full','reduced','static'][i]);}}},()=>api.redraw());
                o.visualMotion=menu.opts('visualMotion');menu.mount();
            }else{
                const cycle=()=>{const modes=['full','reduced','static'];setMode(modes[(modes.indexOf(getMode())+1)%modes.length]);api.redraw();};
                o.visualMotion={up(ev,over){if(over)cycle();},key(ev,k){if(k.event==='KEY_ACTIVATE')cycle();}};
            }
        }
        const def0 = compDef || c.component;
        for (const [id, def] of Object.entries(def0.parts)) {
            if (def.kind !== 'child') { continue; }
            const path = (prefix || '') + id;
            const cc = c.inst.child(path).component;
            if (Object.values(cc.parts).some(p => p.kind === 'child')) { wireChildren(c, api, o, cc, path + '/'); continue; }
            if (cc.machine.states?.popup && !c.popupMenus?.has(path)) {
                const menu = demoMenu(c, api, path); o[path] = menu.opts(path); menu.mount();
            }
            const boundary = cc.hit || Object.keys(cc.parts).find(key => cc.parts[key].boundary) || 'hit';
            const el = c.els[path + '/' + boundary];
            if (!el) { continue; }
            wireHit(c, el, e => api.sendChild(path, e), p => c.inst.child(path).matches(p), cc.keys, Object.assign({ cursor: 'pointer' }, o[path] || {}));
        }
    }

    // A camera node with no host of its own: the generic host of the camera-node kit drives it from its definition.
    function cameraNodeHost(c, api, K) {
        return DSM.stageCameraNode.make(c, api, K, DSM.cameraEffects[c.name], {});
    }

    function genericHost(c, api) {
        if (c.component.machine.states?.popup) {
            const menu = demoMenu(c, api, '');
            return { hint: 'Demo choices · click to open, use arrows to browse, Enter to choose, and Escape to close.', mount() {
                const cc=c.component, hit=cc.hit||Object.keys(cc.parts).find(key=>cc.parts[key].boundary);
                wireHit(c,c.els[hit],e=>api.send(e),p=>c.inst.matches(p),cc.keys,menu.opts(''));menu.mount();
            } };
        }
        if (Object.values(c.component.parts).some(p => p.kind === 'child')) {
            return { hint: 'Point at a widget, click it, drag it, or tab to it. The buttons below send events to the device.', mount() { wireChildren(c, api); } };
        }
        return { hint: 'Point at it, click it, or use the keyboard. The buttons below send events.', mount() { wireSingle(c, api); } };
    }

    HOSTS.lfo = function (c, api) {
        const L = DSM.lfo;
        const DIVS = L.DIVISIONS;
        const S = { waveform: 'sine', rate: 1, x10: false, division: '1bar', depth: 1, offset: 0, phase: 0, shape: 0, steps: 0, jitter: 0, smooth: 0, origin: 0, originBeat: 0 };
        const M = { amount: 0.42, min: 0, max: 1 };
        const BPM = 120;
        let frozenAt = null, heldValue = 0, clockT0 = 0;
        const round2 = v => Math.round(v * 100) / 100;
        const pct = v => `${Math.round(v * 100)} %`;
        const isSync = () => c.inst.matches('rate.sync');
        const divIndex = () => Math.max(0, DIVS.findIndex(d => d.value === S.division));
        const settings = () => L.settings({ waveform: S.waveform, rate: S.rate, x10: S.x10, rateMode: isSync() ? 'sync' : 'hz', sync: S.division, depth: S.depth, offset: S.offset, phase: S.phase,
            shape: S.shape, steps: S.steps, jitter: S.jitter, smooth: S.smooth, bipolar: c.inst.matches('polarity.bipolar'), origin: S.origin, originBeat: S.originBeat });
        const clockAt = t => ({ running: c.inst.matches('clock.running'), beat: (t - clockT0) * BPM / 60000, bpm: BPM, beatsPerBar: 4 });
        const wave = () => L.WAVEFORMS.find(w => w.value === S.waveform).label;

        // The controls that the pointer drags. norm() is 0..1, set() takes 0..1.
        const P = {
            rate: { norm: () => (isSync() ? divIndex() / (DIVS.length - 1) : L.hzToKnob(S.rate)), set: n => { if (isSync()) { S.division = DIVS[Math.round(n * (DIVS.length - 1))].value; } else { S.rate = L.knobToHz(n); } }, reset: () => { if (isSync()) { S.division = '1bar'; } else { S.rate = 1; } } },
            depth: { norm: () => S.depth, set: n => { S.depth = round2(n); }, reset: () => { S.depth = 1; } },
            offset: { norm: () => (S.offset + 1) / 2, set: n => { S.offset = round2(n * 2 - 1); }, reset: () => { S.offset = 0; } },
            shape: { norm: () => S.shape, set: n => { S.shape = round2(n); }, reset: () => { S.shape = 0; } },
            jitter: { norm: () => S.jitter, set: n => { S.jitter = round2(n); }, reset: () => { S.jitter = 0; } },
            smooth: { norm: () => S.smooth, set: n => { S.smooth = round2(n); }, reset: () => { S.smooth = 0; } },
            steps: { norm: () => S.steps / 32, set: n => { S.steps = Math.round(n * 32); }, reset: () => { S.steps = 0; } },
            phase: { norm: () => S.phase / 360, set: n => { S.phase = Math.round(n * 100) * 3.6; }, reset: () => { S.phase = 0; } },
            amount: { norm: () => M.amount, set: n => { M.amount = round2(n); }, reset: () => { M.amount = 0.42; } },
            amountMin: { norm: () => M.min, set: n => { M.min = round2(Math.min(n, M.max)); }, reset: () => { M.min = 0; } },
            amountMax: { norm: () => M.max, set: n => { M.max = round2(Math.max(n, M.min)); }, reset: () => { M.max = 1; } }
        };

        // What the widgets show: text, and the position of the knobs.
        function texts() {
            c.slots = {
                rate: { value: isSync() ? DIVS[divIndex()].label : `${(S.rate * (S.x10 ? 10 : 1)).toFixed(2)} Hz` },
                depth: { value: pct(S.depth) }, offset: { value: pct(S.offset) },
                waveform: { value: wave() + ' ▾' }, shape: { value: pct(S.shape) }, steps: { value: S.steps < 2 ? 'Off' : String(S.steps) },
                jitter: { value: pct(S.jitter) }, smooth: { value: pct(S.smooth) }, phase: { value: `${Math.round(S.phase / 3.6)} %` },
                amount: { value: pct(M.amount) }, amountMin: { value: pct(M.min) }, amountMax: { value: pct(M.max) }
            };
            c.values = { rate: { value: P.rate.norm() }, depth: { value: S.depth }, offset: { value: S.offset }, shape: { value: S.shape }, steps: { value: S.steps / 32 }, jitter: { value: S.jitter }, smooth: { value: S.smooth } };
            const lit = c.actor.matches('maps.some'), strip = c.inst.child('strip');
            if (strip.matches('light.lit') !== lit) { api.sendChild('strip', lit ? 'LIGHT_ON' : 'LIGHT_OFF'); }
        }

        // A drag: 150 pixels for the whole range, Shift for one tenth of that, as in Live.
        let drag = null;
        const dragOf = id => ({
            down(ev) {
                if (c.actor.matches('learn.learning') && P[id] || id === 'waveform') { drag = { id, y: ev.clientY, moved: false, map: c.actor.matches('learn.learning') }; return; }
                if (!P[id]) { return; }
                drag = { id, y: ev.clientY, n: P[id].norm(), moved: false };
            },
            move(ev) {
                if (!drag || drag.id !== id || !P[id] || drag.map) { return; }
                if (Math.abs(ev.clientY - drag.y) > 2) { drag.moved = true; }
                const per = 150 * c.zoom / (ev.shiftKey ? 0.1 : 1);
                P[id].set(clamp(drag.n + (drag.y - ev.clientY) / per, 0, 1));
                texts(); api.redraw();
            },
            up() {
                const d = drag; drag = null;
                if (!d || d.id !== id) { return; }
                if (d.map && !d.moved) { api.send('MAP.DONE'); return; }
                if (id === 'waveform' && !d.moved) { const i = L.WAVEFORMS.findIndex(w => w.value === S.waveform); S.waveform = L.WAVEFORMS[(i + 1) % L.WAVEFORMS.length].value; texts(); api.redraw(); }
            },
            dblclick() { if (P[id]) { P[id].reset(); texts(); api.redraw(); } }
        });
        const chip = (id, action) => ({ up(ev, over) { if (over) { action(); } } });

        const opts = {};
        for (const id of ['rate', 'depth', 'offset', 'shape', 'steps', 'jitter', 'smooth', 'phase', 'amount', 'amountMin', 'amountMax']) {
            const d = dragOf(id);
            opts[id] = { cursor: 'ns-resize', down: d.down, move: d.move, up: d.up, dblclick: d.dblclick, key: (ev, k) => {
                if (!P[id]) { return; }
                const dir = ev.key === 'ArrowUp' || ev.key === 'ArrowRight' ? 1 : (ev.key === 'ArrowDown' || ev.key === 'ArrowLeft' ? -1 : 0);
                if (ev.key === 'Home') { P[id].set(0); } else if (ev.key === 'End') { P[id].set(1); } else if (dir) { P[id].set(clamp(P[id].norm() + dir * (ev.shiftKey ? 0.1 : 0.01), 0, 1)); }
                texts(); api.redraw();
            } };
        }
        opts.map = chip('map', () => api.send('MAP.TOGGLE'));
        opts.mode = chip('mode', () => api.send('MODE.TOGGLE'));
        opts.polar = chip('polar', () => api.send('POLARITY.TOGGLE'));
        opts.strip = chip('strip', () => api.send('PANEL.TOGGLE'));
        opts.power = chip('power', () => api.send(c.actor.matches('power.on') ? 'BYPASS' : 'ENABLE'));
        // The waveform menu shows a picture of each wave (a noise wave is drawn over several steps).
        const waveIcon = (value, w, h, role) => {
            const span = value === 'random' || value === 'binary' ? 6 : 1, pts = [];
            for (let k = 0; k <= 60; k++) { const t = span * Math.min(k / 60, 0.9999); pts.push([1.5 + k / 60 * (w - 3), h / 2 - L.waveAt(value, t) * (h / 2 - 1.5)]); }
            return [{ t: 'line', points: pts, role: role || 'signal.primary', alpha: 1, width: 1.4 }];
        };
        const MENUS = { waveform: { list: () => L.WAVEFORMS.map(w => w.label), get: () => L.WAVEFORMS.findIndex(w => w.value === S.waveform), set: i => { S.waveform = L.WAVEFORMS[i].value; }, icon: i => waveIcon(L.WAVEFORMS[i].value, 30, 12) } };
        const menu = menuKit(c, api, MENUS, () => { texts(); api.redraw(); });
        opts.waveform = menu.opts('waveform');
        opts.hz = chip('hz', () => api.send('RATE.HZ'));
        opts.sync = chip('sync', () => api.send('RATE.SYNC'));
        opts.hold = chip('hold', () => { if (!c.inst.matches('hold.held')) { heldValue = L.outputAt(settings(), frozenAt === null ? now() : frozenAt, clockAt(frozenAt === null ? now() : frozenAt)).value; } api.send('HOLD.TOGGLE'); });
        opts.x10 = chip('x10', () => { if (!c.inst.child('x10').can('DISABLE')) { return; } S.x10 = !S.x10; api.sendChild('x10', S.x10 ? 'VALUE_ON' : 'VALUE_OFF'); texts(); api.redraw(); });
        opts.retrig = chip('retrig', () => { S.origin = now(); S.originBeat = clockAt(now()).beat; });

        return {
            live: true,
            hint: 'Drag a knob or a value (Shift for fine, double-click for the default). Click the buttons. Press Map, then click a parameter.',
            mount() {
                texts();
                wireChildren(c, api, opts);
                menu.mount();
                c.listen(window, 'keydown', ev => { if (ev.key === 'Escape' && c.actor.can('MAP.CANCEL')) { api.send('MAP.CANCEL'); } });
                c.inst.settle();
                api.redraw();
            },
            reset() { for (const k of Object.keys(P)) { P[k].reset(); } S.x10 = false; texts(); },
            after(event) {
                if (event === 'CLOCK.START') { clockT0 = now(); }
                if (event === 'MAP.DONE') { c.slots.rows = true; }
                texts();
            },
            // Each frame: the scope shows what the LFO does now, as the engine would apply it. Off, it stops where it was.
            tick(t) {
                const off = c.actor.matches('power.bypassed');
                if (off && frozenAt === null) { frozenAt = t; }
                if (!off) { frozenAt = null; }
                const at = frozenAt === null ? t : frozenAt;
                const s = settings();
                let samples;
                if (c.actor.matches('hold.held')) { const y = s.bipolar ? heldValue : heldValue * 2 - 1; samples = new Array(130).fill(y); }
                else { samples = L.scopeSamples(s, at, clockAt(at), 130); }
                c.data = { scope: { wave: samples }, waveform: { icon: { marks: waveIcon(S.waveform, 36, 11, off ? 'state.inactive' : 'signal.primary') } } };
                menu.sync();
                c.inst.motionFor();
                c.anim.go(c.sceneNow(), [], t);
            }
        };
    };

    // The menus of a device (the kit widget `menu`). Live draws the list of choices over the device, so the stage draws it here.
    // MENUS[id] = { list(), get(), set(i), icon?(i) }; icon(i) gives the marks of a picture for choice i. chosen() runs after a choice. opts(id) is for wireChildren, mount() adds the
    // listeners that close a list, sync() (every frame) opens and closes the lists to follow the state of the widgets.
    // A small picture from marks (lines only), as an SVG string: the lists of the menus that show pictures use it.
    function iconSvg(marks, w, h, color) {
        const lines = marks.filter(m => m.t === 'line').map(m => `<polyline fill="none" stroke="${color}" stroke-width="${m.width}" stroke-linecap="round" stroke-linejoin="round" points="${m.points.map(p => p.map(v => v.toFixed(1)).join(',')).join(' ')}"/>`).join('');
        return `<svg width="${w * 1.4}" height="${h * 1.4}" viewBox="0 0 ${w} ${h}" style="display:block">${lines}</svg>`;
    }
    // Standalone widgets and generic compositions use demo data; device hosts supply their real choices.
    function demoMenu(c, api, id) {
        const inst=id?c.inst.child(id):c.inst,cc=inst.component;
        const at=(object)=>id.split('/').filter(Boolean).reduce((at,key)=>at[key]||(at[key]={}),object);
        const slots=at(c.slots),wave=!!cc.parts.icon,select=inst.machine.events.includes('ITEM_CLICK');
        const names=wave?DSM.lfo.WAVEFORMS.map(w=>w.label):select?[cc.slots.itemA,cc.slots.itemB]:[...new Set([slots.value||cc.slots.value,'12-TET','5-limit','7-limit'])];
        let index=Math.max(0,names.indexOf(slots.value||cc.slots.value));
        const icon=i=>{const points=[];for(let k=0;k<=40;k++)points.push([1+k/40*28,6-DSM.lfo.waveAt(DSM.lfo.WAVEFORMS[i].value,k/40)*4.5]);return [{t:'line',points,width:1.4,role:'signal.primary'}];};
        const update=()=>{at(c.slots).value=names[index];if(wave)at(c.data).icon={marks:icon(index)};};
        update();
        if(select){
            // The component keeps its checked anatomy; the host presents the list above the canvas.
            const previous=c.sceneNow.bind(c),hidden=new Set(['list','highlight','itemA','itemB'].map(p=>(id?id+'/':'')+p));
            c.sceneNow=()=>{const scene=previous();return {...scene,items:scene.items.map(item=>hidden.has(item.part)?{...item,hidden:true,alpha:0}:item)};};
        }
        return menuKit(c,api,{[id]:{list:()=>names,get:()=>index,set:i=>{index=i;update();if(select)(id?api.sendChild(id,'VALUE_SET'):api.send('VALUE_SET'));},...(wave?{icon}:{} )}},()=>api.redraw());
    }
    let popupSequence=0;
    function menuKit(c, api, MENUS, chosen) {
        const open = {},highlight={},positions={};
        const actor=id=>id?c.inst.child(id):c.inst;
        const send=(id,event)=>id?api.sendChild(id,event):api.send(event);
        const hit=id=>{const cc=actor(id).component;return c.els[(id?id+'/':'')+(cc.hit||Object.keys(cc.parts).find(key=>cc.parts[key].boundary)||'hit')];};
        const isSelect=id=>actor(id).machine.events.includes('ITEM_CLICK');
        const close=id=>{if(open[id]){open[id].remove();delete open[id];delete positions[id];}hit(id)?.setAttribute('aria-expanded','false');hit(id)?.removeAttribute?.('aria-activedescendant');};
        const dismiss=(id,focus=false)=>{send(id,'POINTER_OUTSIDE');close(id);if(focus)hit(id)?.focus?.({preventScroll:true});};
        const choose=(id,i)=>{if(!actor(id).matches('availability.disabled')){MENUS[id].set(i);chosen();}};
        const commit=(id,i)=>{choose(id,i);if(isSelect(id))send(id,'ITEM_ENTER');send(id,isSelect(id)?'ITEM_CLICK':'CHOOSE');close(id);hit(id)?.focus?.({preventScroll:true});};
        const paint=id=>{if(open[id])hit(id)?.setAttribute('aria-activedescendant',open[id].id+'-'+highlight[id]);for(const [i,b]of [...(open[id]?.children||[])].entries()){b.setAttribute('aria-selected',String(i===MENUS[id].get()));b.style.background=i===highlight[id]?'var(--popup-hover)':'transparent';b.style.color=i===MENUS[id].get()?'var(--popup-accent)':'var(--popup-text)';}};
        const key=(id,ev)=>{
            const n=MENUS[id].list().length;if(!n||actor(id).matches('availability.disabled'))return false;
            const shown=actor(id).matches('popup.open');
            if(['ArrowDown','ArrowUp','Home','End','Enter',' ','Escape','Tab'].includes(ev.key)){
                if(ev.key==='Tab'){if(shown)dismiss(id,true);return false;}
                ev.preventDefault();ev.stopPropagation?.();
                if(ev.key==='Escape'){dismiss(id,true);return true;}
                if(ev.key==='Enter'||ev.key===' '){if(shown)commit(id,highlight[id]??MENUS[id].get());else {send(id,'FOCUS');send(id,isSelect(id)?'KEY_OPEN':'KEY_ACTIVATE');sync();}return true;}
                if(!shown&&!isSelect(id)){choose(id,(MENUS[id].get()+(ev.key==='ArrowUp'?-1:1)+n)%n);return true;}
                if(!shown){send(id,'FOCUS');send(id,'KEY_OPEN');sync();}
                highlight[id]=ev.key==='Home'?0:ev.key==='End'?n-1:((highlight[id]??MENUS[id].get())+(ev.key==='ArrowUp'?-1:1)+n)%n;
                if(isSelect(id))send(id,'ITEM_ENTER');paint(id);open[id]?.children[highlight[id]]?.scrollIntoView?.({block:'nearest'});return true;
            }
            return false;
        };
        const position=id=>{
            const box=open[id],trigger=hit(id);if(!box||!trigger)return;
            const r=trigger.getBoundingClientRect(),pad=DSM.tokens.scale.space.inset,gap=DSM.tokens.scale.space.unit;
            const vw=window.innerWidth||1200,vh=window.innerHeight||800;
            const key=[r.left,r.top,r.bottom,r.width,vw,vh,box.scrollHeight].join('|');if(positions[id]===key)return;positions[id]=key;
            const desired=Math.min(box.scrollHeight||300,vh-pad*2),below=vh-r.bottom-pad,above=(r.top||0)-pad,up=below<desired&&above>below;
            const height=Math.max(40,Math.min(desired,up?above:below));
            Object.assign(box.style,{maxWidth:Math.max(40,vw-pad*2)+'px',minWidth:Math.min(r.width||100,vw-pad*2)+'px',maxHeight:height+'px'});
            const width=box.getBoundingClientRect().width||r.width||100;
            box.style.left=Math.max(pad,Math.min(r.left,vw-width-pad))+'px';
            box.style.top=Math.max(pad,up?(r.top||0)-height-gap:Math.min(r.bottom+gap,vh-height-pad))+'px';
        };
        function sync(){
            for(const id of Object.keys(MENUS)){
                const trigger=hit(id),visible=trigger&&trigger.style.opacity!=='0';
                if(!actor(id).matches('popup.open')||!visible||c.popupsSuspended){close(id);continue;}
                if(!open[id]){
                    highlight[id]=Math.max(0,MENUS[id].get());
                    const theme=c.system?.roles||c.theme||DSM.tokens.themes[c.component.theme]?.roles||Object.fromEntries(Object.entries(DSM.tokens.roles.roles).map(([k,v])=>[k,v.fallback]));
                    const label=c.els[(id?id+'/':'')+'label']?.textContent||actor(id).component.slots.label||id||c.name;
                    const box=h('div',{id:'dsm-popup-'+(++popupSequence),class:'menulist',role:'listbox','aria-label':label+' choices'});trigger.setAttribute('aria-controls',box.id);
                    Object.assign(box.style,{position:'fixed',zIndex:1000,display:'flex',flexDirection:'column',overflowY:'auto',overscrollBehavior:'contain',background:theme['surface.raised'],border:'1px solid '+theme['line.control'],borderRadius:DSM.tokens.scale.radius.panel+'px',padding:DSM.tokens.scale.space.unit+'px',font:'12px '+(c.system?.font||c.font||'ui-monospace, monospace'),'--popup-text':theme['text.surface'],'--popup-accent':theme['signal.primary'],'--popup-hover':theme['surface.section']});
                    MENUS[id].list().forEach((name,i)=>{
                        const b=h('button',{id:box.id+'-'+i,role:'option',tabindex:'-1','aria-label':String(name),title:String(name),onclick:()=>commit(id,i)});
                        Object.assign(b.style,{all:'unset',boxSizing:'border-box',cursor:'pointer',padding:DSM.tokens.scale.space.unit+'px '+DSM.tokens.scale.space.inset+'px',borderRadius:DSM.tokens.scale.radius.control+'px',whiteSpace:'nowrap'});
                        if(MENUS[id].icon)b.innerHTML=iconSvg(MENUS[id].icon(i),30,12,'currentColor');else b.textContent=name;
                        // Keep focus on the trigger until the selection is committed (select closes on blur).
                        b.addEventListener('pointerdown',ev=>ev.preventDefault());
                        b.addEventListener('pointerenter',()=>{highlight[id]=i;paint(id);});
                        box.append(b);
                    });
                    box.addEventListener('keydown',ev=>key(id,ev));
                    document.body.append(box);open[id]=box;trigger.setAttribute('aria-expanded','true');paint(id);
                }
                position(id);
            }
            return Object.keys(open).length>0;
        }
        c.popupMenus=c.popupMenus||new Set();for(const id of Object.keys(MENUS))c.popupMenus.add(id);
        c.popupSyncs=c.popupSyncs||[];c.popupSyncs.push(sync);
        c.syncPopups=()=>{c.popupOpen=false;for(const fn of c.popupSyncs)if(fn())c.popupOpen=true;};
        c.cleanups.push(()=>{for(const id of Object.keys(open))close(id);c.popupSyncs=c.popupSyncs.filter(fn=>fn!==sync);});
        return {
            opts:id=>({cursor:'pointer',blur(){if(actor(id).matches('popup.open'))dismiss(id);},up(ev,over){if(over&&!isSelect(id)){send(id,actor(id).matches('popup.open')?'CLOSE':'OPEN');sync();}},interceptKey:ev=>key(id,ev)}),
            mount(){
                for(const id of Object.keys(MENUS)){hit(id)?.setAttribute('role','combobox');hit(id)?.setAttribute('aria-label',c.els[(id?id+'/':'')+'label']?.textContent||actor(id).component.slots.label||id||c.name);hit(id)?.setAttribute('aria-haspopup','listbox');hit(id)?.setAttribute('aria-expanded','false');}
                c.listen(window,'keydown',ev=>{if(ev.key==='Escape')for(const id of Object.keys(open))dismiss(id,true);});
                c.listen(window,'pointerdown',ev=>{for(const id of Object.keys(open))if(!open[id].contains(ev.target)&&!hit(id)?.contains(ev.target))dismiss(id);});
                c.listen(window,'resize',sync);c.listen(window,'scroll',sync);sync();
            },sync
        };
    }

    // Just: the engine of the device (DSM.just) fed by a piano and chord buttons that play as Live's MPE input does (one
    // channel for each note, its bend first), the display drawn every frame, the menus (Live draws the list; the stage
    // draws it here), and, if you want it, the sound: one oscillator for each channel, bent by the bends that the engine sends.
    HOSTS.just = function (c, api) {
        const J = DSM.just;
        const E = J.createEngine();
        const TUNINGS = J.JUST_TUNINGS, ANCHORS = J.JUST_ANCHORS, RETUNES = J.JUST_RETUNE;
        const clamp01 = v => clamp(v, 0, 1);
        const pitchName = n => `${J.JUST_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;
        const SHORT = { 'least beating': 'least beat.', 'werckmeister III': 'Werckm. III', 'melody gentle': 'melody soft' };
        const short = s => SHORT[s] || s;
        const kindOf = { tuning: i => (i === 0 ? 'EQUAL' : TUNINGS[i] === 'scala' ? 'SCALA' : J.JUST_FIXED.includes(TUNINGS[i]) ? 'FIXED' : 'ADAPTIVE'), anchor: i => ['CHORD', 'CHORD', 'KEY', 'HELD'][i], retune: i => ['PLAIN', 'PLAIN', 'SPLIT', 'MELODY'][i] };
        const firstOf = { 'TUNING.EQUAL': ['tuning', 0], 'TUNING.ADAPTIVE': ['tuning', 1], 'TUNING.FIXED': ['tuning', 8], 'TUNING.SCALA': ['tuning', 11],
            'ANCHOR.CHORD': ['anchor', 0], 'ANCHOR.KEY': ['anchor', 2], 'ANCHOR.HELD': ['anchor', 3], 'RETUNE.PLAIN': ['retunemode', 0], 'RETUNE.SPLIT': ['retunemode', 2], 'RETUNE.MELODY': ['retunemode', 3] };
        const SAMPLE_SCL = ['Just 12 (5-limit)', '12', '16/15', '9/8', '6/5', '5/4', '4/3', '45/32', '3/2', '8/5', '5/3', '9/5', '15/8', '2/1'].join('\n');
        const CHORDS = [['C', [60, 64, 67]], ['Dm', [62, 65, 69]], ['Em', [64, 67, 71]], ['F', [65, 69, 72]], ['G', [67, 71, 74]], ['Am', [69, 72, 76]], ['G7', [55, 59, 62, 65]], ['Cmaj7', [60, 64, 67, 71]]];
        const DEMO = [60, 64, 67];

        let lastT = null, drag = null, notice = '', noticeAt = -1e9, soundingAt = null, forceFast = false, dirtyKeys = true, next = 1, pedal = false;
        const playing = {};                 // pitch -> channel
        const phases = {};                  // channel -> phase of its axis
        const sent = {};                    // channel -> { pitch, bend } as the engine sent it
        let heldShown = [], lastFast = false;

        // ---- sound

        let ac = null, master = null, soundOn = false;
        const voices = {};
        const freqOf = s => 440 * Math.pow(2, (s.pitch - 69) / 12 + s.bend / 12);
        function voiceStop(ch) {
            const v = voices[ch];
            if (!v) { return; }
            delete voices[ch];
            v.g.gain.setTargetAtTime(0, ac.currentTime, 0.03);
            v.o.stop(ac.currentTime + 0.25);
        }
        function voiceStart(ch) {
            if (!ac || !soundOn || !sent[ch] || voices[ch]) { return; }
            const o = ac.createOscillator(), g = ac.createGain();
            o.type = 'triangle'; o.frequency.value = freqOf(sent[ch]); g.gain.value = 0;
            o.connect(g); g.connect(master); o.start();
            g.gain.setTargetAtTime(0.5, ac.currentTime, 0.01);
            voices[ch] = { o, g };
        }
        c.cleanups.push(() => { for (const ch of Object.keys(voices)) { voiceStop(ch); } if (ac) { ac.close(); ac = null; } });

        // ---- the engine

        function emit(list) {
            for (const m of list) {
                const type = m[0] & 0xF0, ch = m[0] & 15;
                if (type === 0xE0) { sent[ch] = Object.assign(sent[ch] || { pitch: 60 }, { bend: ((m[1] + (m[2] << 7)) - 8192) / 8192 * 48 }); if (voices[ch]) { voices[ch].o.frequency.setTargetAtTime(freqOf(sent[ch]), ac.currentTime, 0.008); } }
                else if (type === 0x90 && m[2] > 0) { sent[ch] = Object.assign(sent[ch] || { bend: 0 }, { pitch: m[1] }); voiceStart(ch); }
                else if (type === 0x80 || (type === 0x90 && m[2] === 0)) { voiceStop(ch); }
            }
        }
        const feed = bytes => { emit(E.midi(bytes, now())); };
        const bypassed = () => c.actor.matches('power.bypassed');
        const active = () => Object.values(E.notes).some(n => n.held || n.sustained);

        function down(pitch) {
            if (playing[pitch] !== undefined) { return; }
            const used = Object.values(playing);
            let ch = null;
            for (let i = 0; i < 15 && ch === null; i++) { const k = 1 + (next - 1 + i) % 15; if (!used.includes(k)) { ch = k; } }
            if (ch === null) { return; }
            next = 1 + ch % 15;
            playing[pitch] = ch; dirtyKeys = true;
            // As Live sends an MPE note: the bend, the pressure and CC 74 at rest, then the note.
            feed([0xE0 + ch, 0, 64]); feed([0xD0 + ch, 0]); feed([0xB0 + ch, 74, 0]); feed([0x90 + ch, pitch, 100]);
        }
        function up(pitch) {
            const ch = playing[pitch];
            if (ch === undefined) { return; }
            delete playing[pitch]; dirtyKeys = true;
            feed([0x80 + ch, pitch, 0]);
        }
        const releaseAll = () => { for (const p of Object.keys(playing)) { up(Number(p)); } };
        function chord(pitches) { releaseAll(); forceFast = false; for (const p of pitches) { down(p); } }
        function setPedal(on) {
            pedal = on; dirtyKeys = true;
            for (const ch of [1]) { feed([0xB0 + ch, 64, on ? 127 : 0]); }
        }

        // The class of a setting decides which widgets apply: the parent machine follows the engine.
        function syncClasses() {
            for (const [region, key, name] of [['tuning', 'tuning', 'TUNING'], ['anchor', 'anchor', 'ANCHOR'], ['retune', 'retune', 'RETUNE']]) {
                const want = kindOf[region](E.P[key]);
                if (!c.actor.matches(`${region}.${want.toLowerCase()}`)) { api.send(`${name}.${want}`); }
            }
        }

        // ---- the numbers

        const P = {
            amount: { norm: () => E.P.amount / 100, set: n => emit(E.set('amount', Math.round(n * 100), now())), reset: () => emit(E.set('amount', 100, now())) },
            glide: { norm: () => E.P.glide / 500, set: n => emit(E.set('glide', Math.round(n * 100) * 5, now())), reset: () => emit(E.set('glide', 20, now())) },
            split: { norm: () => E.P.split / 127, set: n => emit(E.set('split', Math.round(n * 127), now())), reset: () => emit(E.set('split', 60, now())) },
            melody: { norm: () => E.P.melody / 100, set: n => emit(E.set('melody', Math.round(n * 100), now())), reset: () => emit(E.set('melody', 50, now())) },
            window: { norm: () => E.P.window / 40, set: n => emit(E.set('window', Math.round(n * 40), now())), reset: () => emit(E.set('window', 8, now())) },
            return: { norm: () => (E.P.ret - 0.5) / 29.5, set: n => emit(E.set('ret', Math.round((0.5 + n * 29.5) * 10) / 10, now())), reset: () => emit(E.set('ret', 4, now())) }
        };
        const MENUS = {
            tuning: { label: 'Tuning', list: () => TUNINGS, get: () => E.P.tuning, set: i => emit(E.set('tuning', i, now())), text: () => (TUNINGS[E.P.tuning] === 'scala' && E.scala ? 'scala' : short(TUNINGS[E.P.tuning])) },
            anchor: { label: 'Anchor', list: () => ANCHORS, get: () => E.P.anchor, set: i => emit(E.set('anchor', i, now())), text: () => ANCHORS[E.P.anchor] },
            key: { label: 'Key', list: () => J.JUST_NAMES, get: () => E.P.key, set: i => emit(E.set('key', i, now())), text: () => J.JUST_NAMES[E.P.key] },
            retune: { label: 'Retune', list: () => RETUNES, get: () => E.P.retune, set: i => emit(E.set('retunemode', i, now())), text: () => short(RETUNES[E.P.retune]) }
        };

        function texts() {
            const s = {};
            for (const id of Object.keys(MENUS)) { s[id] = { value: MENUS[id].text() }; }
            s.amount = { value: E.P.amount + ' %' }; s.glide = { value: E.P.glide + ' ms' };
            s.split = { value: pitchName(E.P.split) }; s.melody = { value: E.P.melody + ' %' };
            s.window = { value: E.P.window + ' ms' }; s.return = { value: E.P.ret + ' s' };
            s.scalaLabel = E.scala ? E.scala.name.slice(0, 22) : 'no Scala file';
            c.slots = s;
            c.values = { amount: { value: P.amount.norm() }, glide: { value: P.glide.norm() }, return: { value: P.return.norm() } };
            const lit = E.P.retune !== 0 || !!E.scala, strip = c.inst.child('stripR');
            if (strip.matches('light.lit') !== lit) { api.sendChild('stripR', lit ? 'LIGHT_ON' : 'LIGHT_OFF'); }
        }

        const menu = menuKit(c, api, MENUS, () => { syncClasses(); texts(); });

        const numberOpts = id => ({
            cursor: 'ns-resize',
            down(ev) { drag = { id, y: ev.clientY, n: P[id].norm() }; },
            move(ev) { if (drag && drag.id === id) { P[id].set(clamp01(drag.n + (drag.y - ev.clientY) / (150 * c.zoom / (ev.shiftKey ? 0.1 : 1)))); texts(); } },
            up() { drag = null; },
            dblclick() { P[id].reset(); texts(); },
            key(ev) {
                const dir = ev.key === 'ArrowUp' || ev.key === 'ArrowRight' ? 1 : (ev.key === 'ArrowDown' || ev.key === 'ArrowLeft' ? -1 : 0);
                if (dir) { P[id].set(clamp01(P[id].norm() + dir * (ev.shiftKey ? 0.1 : 0.02))); texts(); }
            }
        });
        const click = fn => ({ up(ev, over) { if (over) { fn(); } } });
        const opts = {};
        for (const id of Object.keys(P)) { opts[id] = numberOpts(id); }
        for (const id of Object.keys(MENUS)) { opts[id] = menu.opts(id); }
        opts.stripR = click(() => api.send('PANEL.TOGGLE'));
        opts.power = click(() => api.send(c.actor.matches('power.on') ? 'BYPASS' : 'ENABLE'));
        const file = h('input', { type: 'file', accept: '.scl,.txt', style: 'display:none' });
        const loaded = (text, name) => {
            const r = E.loadScala(text, now());
            notice = r.notice; noticeAt = now();
            emit(E.set('tuning', 11, now()));
            syncClasses(); texts();
        };
        file.addEventListener('change', () => { const f = file.files[0]; if (f) { f.text().then(t => loaded(t, f.name)); } file.value = ''; });
        opts.load = click(() => file.click());

        // ---- the piano and the buttons of the page

        function bar() {
            const b = $('hostbar');
            const white = [], black = [];
            for (let p = 48; p <= 72; p++) { ([1, 3, 6, 8, 10].includes(p % 12) ? black : white).push(p); }
            const piano = h('span', { class: 'piano' });
            Object.assign(piano.style, { position: 'relative', display: 'inline-block', width: white.length * 15 + 'px', height: '44px', marginRight: '10px' });
            const keyEls = {};
            const mk = (p, x, w, hh, fill) => {
                const k = h('span', { title: pitchName(p) });
                Object.assign(k.style, { position: 'absolute', left: x + 'px', top: 0, width: w + 'px', height: hh + 'px', background: fill, border: '1px solid #888', borderRadius: '0 0 3px 3px', boxSizing: 'border-box', cursor: 'pointer', zIndex: fill === '#222' ? 2 : 1, touchAction: 'none' });
                k.addEventListener('pointerdown', ev => { ev.preventDefault(); down(p); k.dataset.held = '1'; });
                keyEls[p] = { el: k, fill };
                piano.append(k);
            };
            white.forEach((p, i) => mk(p, i * 15, 15, 44, '#fff'));
            for (const p of black) { mk(p, white.indexOf(p - 1) * 15 + 10, 10, 27, '#222'); }
            const release = () => { for (const p of Object.keys(keyEls)) { if (keyEls[p].el.dataset.held) { delete keyEls[p].el.dataset.held; up(Number(p)); } } };
            c.listen(window, 'pointerup', release);
            const paint = () => { for (const [p, k] of Object.entries(keyEls)) { k.el.style.background = playing[p] !== undefined ? '#ffb020' : k.fill; } dirtyKeys = false; };
            c.paintKeys = paint;
            b.append(piano);
            for (const [name, pitches] of CHORDS) { b.append(h('button', { text: name, onclick: () => chord(pitches) })); }
            b.append(h('button', { text: 'release', onclick: () => { releaseAll(); } }));
            const ped = h('button', { text: 'sustain', onclick: () => { setPedal(!pedal); ped.style.background = pedal ? 'rgba(255,176,32,.35)' : ''; } });
            const snd = h('button', { text: 'sound', onclick: () => {
                soundOn = !soundOn;
                if (soundOn) {
                    if (!ac) { ac = new (window.AudioContext || window.webkitAudioContext)(); master = ac.createGain(); master.gain.value = 0.1; master.connect(ac.destination); }
                    ac.resume(); for (const ch of Object.keys(sent)) { if (active()) { voiceStart(Number(ch)); } }
                } else { for (const ch of Object.keys(voices)) { voiceStop(ch); } }
                snd.style.background = soundOn ? 'rgba(255,176,32,.35)' : '';
            } });
            b.append(ped, snd);
            const sample = h('button', { text: 'load a sample .scl', onclick: () => loaded(SAMPLE_SCL, 'sample.scl') });
            c.sampleBtn = sample;
            b.append(sample, file);
        }

        return {
            live: true,
            hint: 'Play a chord with the buttons or the piano: each note is bent to a pure interval before it sounds. Open TUNE or NOTES; press a menu for its list.',
            mount() {
                texts();
                bar();
                wireChildren(c, api, opts);
                menu.mount();
                $('hostbar').append(h('span', { class: 'readout' }));
                c.inst.settle();
            },
            reset() { drag = null; },
            after(event) {
                const f = firstOf[event];
                if (f) {
                    const key = f[0] === 'retunemode' ? 'retune' : f[0];
                    if (kindOf[key](E.P[key]) !== event.split('.')[1]) { emit(E.set(f[0], f[1], now())); }
                }
                if (event === 'SOUND.ON' && !active()) { chord(DEMO); }
                if (event === 'SOUND.OFF') { releaseAll(); forceFast = false; }
                if (event === 'BEATING.FAST' && !lastFast) { forceFast = true; }
                if (event === 'BEATING.OK') { forceFast = false; }
                if (event === 'BYPASS') { releaseAll(); }
                texts();
            },
            tick(t) {
                if (lastT === null) { lastT = t; }
                const dt = Math.min(0.1, (t - lastT) / 1000); lastT = t;
                emit(E.step(t));
                menu.sync();
                if (dirtyKeys && c.paintKeys) { c.paintKeys(); }
                const snap = E.snapshot();
                const has = active();
                if (has && soundingAt === null) { soundingAt = t; }
                if (!has) { soundingAt = null; }
                heldShown = snap.held.map((n, i) => {
                    const base = phases[n.channel] || 0;
                    const shown = forceFast && i === snap.held.length - 1 ? { ...n, cents: n.cents + 60 } : n;
                    return { ...shown, phase: base };
                });
                for (const n of heldShown) { phases[n.channel] = (phases[n.channel] || 0) + 2 * Math.PI * clamp(J.driftHz(n, heldShown), -J.FAST, J.FAST) * dt; }
                lastFast = heldShown.length > 0 && J.axes(heldShown).some(v => Math.abs(v.drift) > J.FAST);
                if (!c.walking) {
                    const sounding = c.actor.matches('sound.sounding');
                    if (has && !sounding) { api.send('SOUND.ON'); } else if (!has && sounding) { api.send('SOUND.OFF'); }
                    if (lastFast && c.actor.matches('sound.sounding') && c.actor.matches('beating.ok')) { api.send('BEATING.FAST'); }
                    else if (!lastFast && c.actor.matches('beating.fast')) { api.send('BEATING.OK'); }
                }
                if (c.sampleBtn) { c.sampleBtn.style.display = c.actor.matches('tuning.scala') ? '' : 'none'; }
                const secs = t / 1000;
                const marks = J.displayMarks({
                    w: 172, h: 112, held: heldShown, sounding: heldShown.length > 0, chordName: snap.chord, tuningName: snap.tuning,
                    whereName: snap.where === '-' ? '' : snap.where, frameCents: snap.frame, roughPct: snap.rough,
                    notice: t - noticeAt < 4000 ? notice : '', appear: soundingAt === null ? 1 : clamp01((t - soundingAt) / 500), t: secs, inactive: bypassed()
                });
                c.data = { display: { marks }, pitch: { marks: J.pitchMarks({ w: 172, h: 38, held: heldShown, sounding: heldShown.length > 0, inactive: bypassed() }) } };
                const r = $('hostbar').querySelector('.readout');
                if (r && Math.floor(t / 150) !== c.readoutTick) { c.readoutTick = Math.floor(t / 150); r.textContent = snap.held.map(n => `${pitchName(n.pitch)} ${n.cents >= 0 ? '+' : ''}${n.cents.toFixed(1)}c`).join('  '); }
                c.inst.motionFor();
                c.anim.go(c.sceneNow(), [], t);
            }
        };
    };

    // What a host file needs from the stage (see adapters/web/stage/hosts/). A host is `function (c, api, K) { ... }`.
    //   c    the mounted component: c.actor, c.inst, c.slots, c.values, c.data (set them, then call c.inst.motionFor() and c.anim.go in tick),
    //        c.els, c.zoom, c.listen(target, type, fn), c.walking, c.sceneNow()
    //   api  { send(event), sendChild(path, event), redraw(), child(path) }
    //   K    the helpers below
    // controls(c, P, after): P[id] = { norm(), set(n), reset() } with n in 0..1. Gives number(id) (a drag of 150 units: Shift for fine,
    // a double-click for the default, the arrows for the keyboard) and click(fn), as options for wireChildren.
    function controls(c, P, after) {
        let drag = null;
        const done = () => { if (after) { after(); } };
        return {
            number: id => ({
                cursor: 'ns-resize',
                down(ev) { if (P[id]) { drag = { id, y: ev.clientY, n: P[id].norm() }; } },
                move(ev) { if (drag && drag.id === id) { P[id].set(clamp(drag.n + (drag.y - ev.clientY) / (150 * c.zoom / (ev.shiftKey ? 0.1 : 1)), 0, 1)); done(); } },
                up() { drag = null; },
                dblclick() { if (P[id]) { P[id].reset(); done(); } },
                key(ev) {
                    const dir = ev.key === 'ArrowUp' || ev.key === 'ArrowRight' ? 1 : (ev.key === 'ArrowDown' || ev.key === 'ArrowLeft' ? -1 : 0);
                    if (P[id] && dir) { P[id].set(clamp(P[id].norm() + dir * (ev.shiftKey ? 0.1 : 0.02), 0, 1)); done(); }
                }
            }),
            click: fn => ({ up(ev, over) { if (over) { fn(); } } }),
            reset() { drag = null; }
        };
    }
    return { hosts: HOSTS, genericHost, cameraNodeHost, kit: { h, $, clamp, now, sleep, wireHit, wireChildren, menuKit, iconSvg, controls, mode: getMode, speed: getSpeed } };

};
