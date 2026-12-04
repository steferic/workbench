// The host of a camera node: it drives any component that the camera-node kit builds (kits/camera-node/nodekit.js).
// It holds the values of the params, turns a drag on a knob, a choice in a menu, a click on a chip or a colour into a value,
// tells the machine about the params that other params read (the controllers), and gives the card its life: the cost badge,
// the info, reset and dice buttons, and a display that the node draws (options.display).
//
//   DSM.stageCameraNode.make(c, api, K, effect, options)  ->  the host object of the stage
//   options: { display: ({ w, h, t, params, off }) => marks, hint, onChange(key, value, params), onAction(key),
//              controllers: [{ key, values }] (the same list as the kit option), extraSlots(params, t): slots to add each frame, extraData(t, params): data to add each frame (marks of the parts that the node adds) }
(function () {
    'use strict';
    DSM.stageHosts = DSM.stageHosts || {};

    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

    // A range param as the Ableton devices print it: 0..1 as percent, angles in degrees, whole numbers as they are.
    function formatValue(p, v) {
        const min = p.min === undefined ? 0 : p.min, max = p.max === undefined ? 1 : p.max;
        if (min >= -1 && max <= 1 && (p.step === undefined || p.step < 1)) { return `${Math.round(v * 100)} %`; }
        if ((max === 360 || (min === -180 && max === 180)) && /angle|rot|phase|hue|deg/i.test(`${p.key} ${p.label}`)) { return `${Math.round(v)}°`; }
        if (p.step !== undefined && p.step >= 1) { return String(Math.round(v)); }
        const a = Math.abs(v);
        return a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : v.toFixed(2);
    }
    const snap = (p, v) => {
        const step = p.step || 0.01;
        return clamp(Math.round((v - (p.min || 0)) / step) * step + (p.min || 0), p.min, p.max);
    };

    function make(c, api, K, effect, options) {
        const o = options || {};
        const N = DSM.nodekit;
        const info = c.component._kit || {};
        const params = N.sortParams(N.withMix(effect.params || []));
        const byKey = new Map(params.map(p => [p.key, p]));
        const idOf = key => N.idOf(key);
        const P = Object.assign({}, effect.defaultParams || {});
        for (const p of params) { if (P[p.key] === undefined) { P[p.key] = p.defaultValue; } }
        // A select that the card draws as a group of keys (nodekit option widgets.menu = 'keys'): the card has a key for each option, and the select is a controller
        const keyedParams = params.filter(p => p.type === 'select' && (p.options || []).length && c.component.parts[N.keyId(idOf(p.key), p.options[0].value)]);
        const ctrls = new Map(N.controllersOf(params, (o.controllers || []).concat(keyedParams.map(p => ({ key: p.key, values: p.options.map(x => x.value) })))).map(x => [x.key, x]));   // options.controllers: the same as the kit's option, so a choice reaches the machine
        let dragKey = null, lastFrame = 0, timeMs = 0, pickTarget = null, lastT = 0;

        const stateOf = (ctrl, v) => {
            const s = ctrl.param.type === 'toggle' ? (v ? 'on' : 'off') : N.slug(v);
            return ctrl.states.includes(s) ? s : (ctrl.states.includes('other') ? 'other' : ctrl.states[0]);
        };
        // The machine follows the params that other params read
        function syncCtrl(key) {
            const ctrl = ctrls.get(key);
            if (!ctrl) { return; }
            const s = stateOf(ctrl, P[key]);
            if (!c.actor.matches(`${ctrl.region}.${s}`)) { api.send(`${N.upper(key)}.${N.upper(s)}`); }
        }
        const syncAll = () => { for (const k of ctrls.keys()) { syncCtrl(k); } };

        function changed(key) {
            if (o.onChange) { o.onChange(key, P[key], P); }
            syncCtrl(key);
            texts();
        }

        // ---- what the controls show
        const norm = p => (p.max === p.min ? 0 : (P[p.key] - p.min) / (p.max - p.min));
        function texts() {
            const slots = {}, values = {}, data = {};
            for (const p of params) {
                const id = idOf(p.key);
                if (p.type === 'range') {
                    slots[id] = { value: formatValue(p, P[p.key]) };
                    const bip = p.min < 0 && p.max > 0;
                    values[id] = { value: bip ? clamp(P[p.key] / Math.max(Math.abs(p.min), Math.abs(p.max)), -1, 1) : clamp(norm(p), 0, 1) };
                } else if (p.type === 'select') {
                    const opt = (p.options || []).find(x => x.value === P[p.key]);
                    // the card's short text for the value (nodekit option valueLabels), cut to the width of the menu
                    const short = ((c.component.valueLabels || {})[p.key] || {})[P[p.key]];
                    const mw = c.component.parts[id] && c.component.parts[id].size ? c.component.parts[id].size[0] : 106;
                    slots[id] = { value: clipText(short || (opt ? opt.label : String(P[p.key])), Math.max(8, Math.floor((mw - 14) / 6.2))) };
                } else if (p.type === 'color') {
                    const w = c.component.parts[id] && c.component.parts[id].size ? c.component.parts[id].size[0] : 106;
                    data[id] = { color: { marks: [{ t: 'rect', rect: [0, 0, w - 8, 11], radius: 2, fill: String(P[p.key]), stroke: 'line.control', width: 0.5 }] } };
                } else if (p.type === 'file' || p.type === 'text') {
                    slots[id] = { label: clipText(P[p.key] ? String(P[p.key]) : p.label, 16) };
                }
            }
            slots.time = timeText();
            if (o.extraSlots) { Object.assign(slots, o.extraSlots(P, lastT)); }
            c.slots = slots;
            c.values = values;
            c.dataParams = data;
        }
        const clipText = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
        const timeText = () => (c.actor.matches('power.bypassed') ? '' : `${timeMs.toFixed(1)} ms`);

        // ---- the controls
        const ptr = {};
        const ctl = K.controls(c, ptr, () => {});
        const opts = {};
        const menus = {};
        for (const p of params) {
            const id = idOf(p.key);
            if (p.type === 'range') {
                ptr[id] = {
                    norm: () => clamp(norm(p), 0, 1),
                    set: n => { P[p.key] = snap(p, p.min + n * (p.max - p.min)); changed(p.key); },
                    reset: () => { P[p.key] = p.defaultValue; changed(p.key); }
                };
                opts[id] = ctl.number(id);
            } else if (p.type === 'select' && keyedParams.includes(p)) {
                // A press on a key chooses its option; the machine follows (MODE.WARP), and the keys are bound to the machine
                for (const opt of p.options) { opts[N.keyId(id, opt.value)] = ctl.click(() => { P[p.key] = opt.value; changed(p.key); }); }
            } else if (p.type === 'select') {
                menus[id] = {
                    list: () => (p.options || []).map(x => x.label),
                    get: () => Math.max(0, (p.options || []).findIndex(x => x.value === P[p.key])),
                    set: i => { P[p.key] = p.options[i].value; changed(p.key); }
                };
            } else if (p.type === 'toggle') {
                opts[id] = ctl.click(() => { P[p.key] = !P[p.key]; api.sendChild(id, P[p.key] ? 'VALUE_ON' : 'VALUE_OFF'); changed(p.key); });
            } else if (p.type === 'button' || p.type === 'button-hold') {
                opts[id] = ctl.click(() => { if (o.onAction) { o.onAction(p.key, P); } });
            } else if (p.type === 'color') {
                opts[id] = ctl.click(() => pickColor(p));
            } else if (p.type === 'file' || p.type === 'text') {
                opts[id] = ctl.click(() => { P[p.key] = P[p.key] ? '' : (p.type === 'file' ? 'demo.png' : 'text'); changed(p.key); });
            }
        }
        const menu = Object.keys(menus).length ? K.menuKit(c, api, menus, () => { texts(); }) : null;
        for (const id of Object.keys(menus)) { opts[id] = menu.opts(id); }

        function pickColor(p) {
            let inp = document.getElementById('dsm-color-input');
            if (!inp) { inp = K.h('input', { type: 'color', id: 'dsm-color-input' }); Object.assign(inp.style, { position: 'fixed', left: '-100px', top: '0', opacity: '0' }); document.body.append(inp); }
            pickTarget = p;
            inp.value = /^#[0-9a-fA-F]{6}$/.test(P[p.key]) ? P[p.key] : '#888888';
            inp.oninput = () => { if (pickTarget) { P[pickTarget.key] = inp.value; changed(pickTarget.key); } };
            inp.click();
        }

        // ---- the header
        const randomize = () => {
            for (const p of params) {
                if (p.noRandom || p.key.charAt(0) === '_') { continue; }
                if (p.type === 'range') { const lo = p.randomMin !== undefined ? p.randomMin : p.min, hi = p.randomMax !== undefined ? p.randomMax : p.max; P[p.key] = snap(p, lo + Math.random() * (hi - lo)); }
                else if (p.type === 'select' && p.options && p.options.length) { P[p.key] = p.options[Math.floor(Math.random() * p.options.length)].value; }
                else if (p.type === 'toggle') { P[p.key] = Math.random() < 0.5; }
            }
            for (const p of params) { if (p.type === 'toggle') { api.sendChild(idOf(p.key), P[p.key] ? 'VALUE_ON' : 'VALUE_OFF'); } }
            if (o.onChange) { o.onChange(null, null, P); }
            syncAll(); texts();
        };
        const reset = () => {
            for (const p of params) { P[p.key] = p.key === '_mix' ? 1 : (effect.defaultParams || {})[p.key] !== undefined ? effect.defaultParams[p.key] : p.defaultValue; }
            for (const p of params) { if (p.type === 'toggle') { api.sendChild(idOf(p.key), P[p.key] ? 'VALUE_ON' : 'VALUE_OFF'); } }
            if (o.onChange) { o.onChange(null, null, P); }
            syncAll(); texts();
        };
        opts.power = ctl.click(() => api.send(c.actor.matches('power.on') ? 'BYPASS' : 'ENABLE'));
        opts.info = ctl.click(() => api.send('INFO.TOGGLE'));
        opts.reset = ctl.click(reset);
        opts.dice = ctl.click(randomize);

        return {
            live: true,
            hint: o.hint || 'Drag a knob (Shift for fine, double-click for the default), press a menu, click a chip or a colour. The header has info and randomize.',
            mount() {
                texts();
                for (const p of params) { if (p.type === 'toggle' && P[p.key]) { api.sendChild(idOf(p.key), 'VALUE_ON'); } }
                K.wireChildren(c, api, opts);
                if (menu) { menu.mount(); }
                if (o.mount) { o.mount(c, api, P, K); }
                c.inst.settle();
            },
            reset() { ctl.reset(); },
            after(event) { if (o.after) { o.after(event, P); } texts(); },
            tick(t) {
                lastT = t / 1000;
                if (t - lastFrame > 250 || o.extraSlots) {
                    lastFrame = t;
                    const base = effect.perfCost === 'heavy' ? 6.5 : effect.perfCost === 'moderate' ? 2.4 : 0.6;
                    timeMs = base * (0.85 + 0.3 * (0.5 + 0.5 * Math.sin(t / 900)));
                    const tier = timeMs >= 5 ? 'HEAVY' : timeMs >= 1.5 ? 'MODERATE' : 'CHEAP';
                    if (!c.actor.matches(`load.${tier.toLowerCase()}`)) { api.send(`LOAD.${tier}`); }
                    texts();
                }
                if (menu) { menu.sync(); }
                const off = c.actor.matches('power.bypassed');
                const data = Object.assign({}, c.dataParams || {});
                if (o.display && c.component.parts.display) {
                    const r = c.component.parts.display.rect;
                    data.display = { marks: o.display({ w: r[2], h: r[3], t: t / 1000, params: P, off, ctx: o }) };
                }
                if (o.extraData) { Object.assign(data, o.extraData(t / 1000, P)); }
                c.data = data;
                c.inst.motionFor();
                c.anim.go(c.sceneNow(), [], t);
            }
        };
    }

    DSM.stageCameraNode = { make, formatValue };
})();
