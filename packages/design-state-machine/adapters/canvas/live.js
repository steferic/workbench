/* global DSM, CanvasProfile */
// One preview host per board. DOM, clock, input and cleanup stay local to it.
(function(root) {
    'use strict';
    // Composite hosts may need siblings before any sibling board has mounted.
    function cameraEffects(entries, projectEffects = {}) {
        const effects = {};
        for (const entry of entries || []) {
            if (!entry.node) continue;
            effects[entry.node.id] = entry.node;
            if (entry.component) effects[entry.component] = entry.node;
        }
        return { ...effects, ...projectEffects };
    }
    function attach(m, { scope, send, redraw, h, speed, active }) {
        m.name = m.component.name;
        m.slots = {}; m.values = {}; m.data = {}; m.els = {}; m.cleanups = [];
        m.motionMode = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'full';
        Object.defineProperties(m, {
            actor: { get: () => m.inst.actor }, machine: { get: () => m.inst.machine },
            zoom: { get: () => Math.max(.05, m.svg ? m.svg.getBoundingClientRect().width / (m.component.size.w + 8) : 1) }
        });
        m.listen = (target, type, fn) => {
            const listener = event => { if (active() && !m.panning?.()) {
                if(target!==window&&(type==='pointerdown'||type==='keydown')){m.walk=(m.walk||0)+1;m.walking=false;}
                scope(() => fn(event));
            } };
            target.addEventListener(type, listener);
            m.cleanups.push(() => target.removeEventListener(type, listener));
        };
        m.sceneNow = () => {
            if (m.component.parts.visualMotion) m.slots.visualMotion = { value: { full:'Full', reduced:'Reduced', static:'Static' }[m.motionMode], ...(m.component.parts.visualMotion.component==='chip-panel'?{label:'Motion: '+{full:'Full', reduced:'Reduced', static:'Static'}[m.motionMode]}:{}) };
            // The host owns live values. The profile fixes only the identity of an FX board.
            return m.inst.scene({ ...m.previewOptions, slots: { ...m.previewOptions?.slots, ...m.device?.slots, ...m.slots, ...(m.device?.effect ? {title:m.device.name,effect:m.device.slots.effect} : {}) }, values:{...m.previewOptions?.values,...m.values}, data:m.data });
        };
        m.hostbar = h('div', { class:'preview-controls' });
        const environment = DSM.createPreviewEnvironment({ h, $: id => id === 'hostbar' ? m.hostbar : null,
            now: () => m.clock, getMode: () => m.motionMode, setMode: value => {m.motionMode=value;}, getSpeed:speed });
        const api = { send: event => {
            if (m.device?.effect && event.startsWith('EFFECT.') && event !== 'EFFECT.' + m.device.effect.toUpperCase()) return false;
            return send(event);
        }, sendChild:(id,event) => send(event,id), redraw, child:id=>m.inst.child(id) };
        // A node of the camera app: the camera host drives the card from the node's definition (a tuned node has its own host).
        if (m.device?.node) { DSM.cameraEffects = DSM.cameraEffects || {}; const effect = DSM.projectCameraEffects?.[m.device.node.id] || m.device.node; DSM.cameraEffects[m.name] = DSM.cameraEffects[m.device.node.id] = effect; }
        const camera = m.component.category === 'camera-node' && DSM.cameraEffects?.[m.name] && DSM.stageCameraNode;
        m.host = (environment.hosts[m.name] || environment.hosts[m.component.variantOf] || (camera ? environment.cameraNodeHost : environment.genericHost))(m,api,environment.kit);
        if(m.device?.effect)m.host.hint='Turn a knob to update its CC meter, or open the CC map. This board keeps its own effect type.';
        return m.host;
    }
    // The canvas makes every part selectable (style.css), so a label or an icon on a control would take its click: give it to the
    // control. Only a part that the page draws after the control lies on top of it. Call this when the pointer enters the card: the host wired the controls (data-hit) at mount, and the card has its layout then.
    function freeLabels(m) {
        const els = Object.values(m.els || {}).filter(el => el.getBBox);
        const hits = els.filter(el => el.dataset?.hit).map(el => ({ el, box: el.getBBox() }));
        const over = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
        const after = (el, hit) => hit.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING;
        for (const el of els) {
            if (el.dataset?.hit) continue;
            const box = el.getBBox();
            if (hits.some(h => after(el, h.el) && over(box, h.box))) el.dataset.over = '1';   // style.css: it gives up the pointer
        }
    }
    root.CanvasLive = { attach, freeLabels, cameraEffects };
})(typeof window === 'object' ? window : this);
