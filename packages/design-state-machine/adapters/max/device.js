// Shared bridge from a DSM device to native Max parameters. No audio clock.
// The host supplies bindings, parameter metadata, telemetry and patch-cord writes.
var DSM = (function (DSM) {
    'use strict';
    function device(name, specs, bindings, write, contract) {
        const component = DSM.components[name], inst = DSM.instance(component);
        // The animator is DOM-free. Max keeps interpolated colours as RGBA arrays.
        DSM.web.css = DSM.web.css || (c => c);
        let animated = [], started = false, motionMode = 'full';
        const animator = DSM.web.animator({rgba: DSM.max.color, mode: () => motionMode, draw: (part, item, extra) => {
            item.opacity = extra.opacity;
            if (extra.text !== undefined) item.text = extra.text;
            if (extra.shakeX) item.dx = (item.dx || 0) + extra.shakeX;
            if (extra.angle) item.start = (item.start || 0) + extra.angle;
            animated.push(item);
        }});
        const values = {}, slots = {}, norms = {};
        let lastScene = null, drag = null, pressed = null, hovered = null, focused = null, entry = null, origin = 0;
        for (const panel of (contract && contract.panels) || []) {
            bindings[panel.path] = { action: () => inst.send(panel.toggle || (inst.matches(panel.state) ? panel.close : panel.open)) };
        }
        for (const [key, spec] of Object.entries(specs)) { values[key] = spec.initial; }
        // The Random button of every device: each visible parameter (not hidden, not an action: spec.norandom) takes a
        // random value, evenly over its knob (a log knob in log steps); a menu or a switch takes a random entry.
        function randomize(random) {
            const r = random || Math.random;
            for (const [key, s] of Object.entries(specs)) {
                if (s.hidden || s.norandom) { continue; }
                edit(key, s.enum || s.integer ? s.min + Math.min(s.max - s.min, Math.floor(r() * (s.max - s.min + 1))) : fromNorm(s, r()));
            }
        }
        if (component.parts.randomize && !bindings.randomize) { bindings.randomize = { action: () => randomize() }; }
        const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
        const put = (tree, path, value) => {
            const keys = path.split('/'); let target = tree;
            for (const k of keys.slice(0, -1)) { target = target[k] || (target[k] = {}); }
            target[keys[keys.length - 1]] = Object.assign(target[keys[keys.length - 1]] || {}, value);
        };
        const binding = path => typeof bindings[path] === 'function' ? bindings[path](values) : bindings[path];
        const norm = (s, v) => s.log ? Math.log(Math.max(s.min, v) / s.min) / Math.log(s.max / s.min) : (v - s.min) / (s.max - s.min);
        const fromNorm = (s, n) => s.log ? s.min * Math.pow(s.max / s.min, n) : s.min + n * (s.max - s.min);
        function format(s, v) {
            if (s.enum) { return s.enum[Math.round(v)] || String(v); }
            if (s.unit === 'Hz') { return v >= 1000 ? (v / 1000).toFixed(1) + ' kHz' : Math.round(v) + ' Hz'; }
            return (s.unit === 'dB' ? v.toFixed(1) : s.integer ? String(Math.round(v)) : String(Number(v.toFixed(s.precision === undefined ? 2 : s.precision)))) + (s.unit ? ' ' + s.unit : '');
        }
        function set(key, v) {
            const s = specs[key]; if (!s || !Number.isFinite(Number(v))) { return; }
            values[key] = clamp(Number(v), s.min, s.max);
        }
        function edit(key, v) {
            const s = specs[key]; if (!s) { return; }
            set(key, s.integer ? Math.round(v) : v); write(key, values[key]);
        }
        function scene(data) {
            for (const path of Object.keys(bindings)) {
                const b = binding(path), s = b && specs[b.param];
                if (!s) { continue; }
                put(slots, path, { value: entry && focused === path ? entry.text + '|' : b.format ? b.format(values[b.param], s) : format(s, values[b.param]) });
                const n = clamp(norm(s, values[b.param]), 0, 1);
                put(norms, path, { value: b.bipolar ? 2 * n - 1 : n });
            }
            lastScene = inst.scene({ slots, values: norms, data: data || {} });
            origin = lastScene.items.find(p => p.part === 'body').rect[0];
            // Live owns the title and power switch. Its device body starts at y=0.
            lastScene.items = lastScene.items.filter(p => p.part !== 'title' && !p.part.startsWith('power/'));
            return lastScene;
        }
        function hit(x, y) {
            if (!lastScene) { scene(); }
            const paths = Object.keys(bindings).sort((a, b) => b.length - a.length);
            for (const path of paths) {
                let child; try { child = inst.child(path); } catch (_) { continue; }
                if (child && child.matches('availability.disabled')) { continue; }
                // The part that takes the pointer: the component's own `hit` (a numbox: its body), else hit or bg.
                const own = child && child.component && typeof child.component.hit === 'string' ? path + '/' + child.component.hit : null;
                const items = lastScene.items.filter(p => !p.hidden && (p.part === path + '/hit' || p.part === path + '/bg' || p.part === own));
                for (const p of items) {
                    const r = p.rect, px = x + origin - (p.dx || 0), py = y + 22 - (p.dy || 0);
                    if (r && px >= r[0] && px <= r[0] + r[2] && py >= r[1] && py <= r[1] + r[3]) { return { path, b: binding(path), child }; }
                }
            }
            return null;
        }
        function hover(x,y) {
            const h=hit(x,y), next=h && h.path;
            if(next!==hovered){if(hovered)inst.sendTo(hovered,'POINTER_LEAVE');hovered=next;if(hovered)inst.sendTo(hovered,'POINTER_ENTER');}
        }
        function focus(path) {
            if(focused!==path){if(focused)inst.sendTo(focused,'BLUR');focused=path;entry=null;if(focused)inst.sendTo(focused,'FOCUS');}
        }
        function activate(b) {
            if(b.action)b.action();
            else if(specs[b.param]){const s=specs[b.param];edit(b.param,b.value!==undefined?b.value:values[b.param]>=s.max?s.min:values[b.param]+1);}
        }
        function key(code,text,shift) {
            if(code===9 || text==='Tab'){
                scene();const paths=Object.keys(bindings).filter(path=>{try{return rect(path)&&!inst.child(path).matches('availability.disabled');}catch(_){return false;}});
                if(!paths.length)return false;const i=paths.indexOf(focused);focus(paths[(i+(shift?-1:1)+paths.length)%paths.length]);return true;
            }
            if(!focused)return false;
            const child=inst.child(focused),b=binding(focused),s=specs[b.param];
            if(child.matches('availability.disabled')){focus(null);return false;}
            if(code===27){entry=null;return true;}
            if(code===13 || text==='Enter'){
                if(entry){const v=Number(entry.text);if(Number.isFinite(v))edit(b.param,v);entry=null;}
                else if(b.action||b.cycle||b.value!==undefined)activate(b);return true;
            }
            if(text===' ' && (b.action||b.cycle||b.value!==undefined)){activate(b);return true;}
            const direction=({28:-1,29:1,30:1,31:-1,37:-1,38:1,39:1,40:-1})[code];
            if(s && direction){entry=null;edit(b.param,values[b.param]+direction*(s.integer?1:(s.max-s.min)/(shift?1000:100)));return true;}
            if(s&&!s.enum&&!b.cycle){
                if(code===8||code===127){entry={text:entry?entry.text.slice(0,-1):''};return true;}
                if(typeof text==='string' && /^[0-9.+-]$/.test(text)){entry={text:(entry?entry.text:'')+text};return true;}
            }
            return false;
        }
        function down(x, y, shift) {
            const h = hit(x, y); if (!h) { return false; }
            const b = h.b; hover(x,y); focus(h.path); entry=null;
            pressed=h.path;inst.sendTo(h.path,'POINTER_DOWN');
            if (b.action) { b.action(); return true; }
            const s = specs[b.param]; if (!s) { return false; }
            if (b.value !== undefined) { edit(b.param, b.value); }
            else if (b.cycle) { edit(b.param, values[b.param] >= s.max ? s.min : values[b.param] + 1); }
            else { drag = { ...h, y, start: norm(s, values[b.param]), shift }; inst.sendTo(h.path, 'POINTER_ENTER'); inst.sendTo(h.path, 'POINTER_DOWN'); }
            return true;
        }
        function move(x, y, button, shift) {
            if (!button && pressed){inst.sendTo(pressed,'POINTER_UP');pressed=null;}
            if (!drag) { hover(x,y);return; }
            if (!button) { inst.sendTo(drag.path, 'POINTER_UP'); drag = null; hover(x,y); return; }
            const s = specs[drag.b.param], n = clamp(drag.start + (drag.y - y) / (shift ? 1200 : 150), 0, 1);
            edit(drag.b.param, fromNorm(s, n));
        }
        function reset(x, y) { const h = hit(x, y); if (h && specs[h.b.param]) { edit(h.b.param, specs[h.b.param].initial); } }
        function rect(path, part) {
            if (!lastScene) scene();
            let own = 'hit'; try { const c = inst.child(path); if (!part && c && c.component && typeof c.component.hit === 'string') own = c.component.hit; } catch (_) {}
            const item = lastScene.items.find(p => p.part === path + '/' + (part || own) && !p.hidden);
            return item && item.rect ? [item.rect[0] + (item.dx || 0) - origin, item.rect[1] + (item.dy || 0) - 22, item.rect[2], item.rect[3]] : null;
        }
        return { inst, values, slots, set, edit, randomize, scene, hit, down, move, reset, put, rect, hover, key, blur:()=>{focus(null);if(hovered)inst.sendTo(hovered,'POINTER_LEAVE');hovered=null;},
            draw(g, data, now, mode) {
                const s = scene(data);
                if (now === undefined) { DSM.max.drawScene(g, s, { x: -origin, y: -22 }); return s; }
                motionMode = mode || 'full';
                if (!started) { animator.snap(s, now); inst.settle(); started = true; }
                else animator.go(s, inst.motionFor(), now);
                animated = []; animator.step(now);
                const frame = {items:animated}, body = animated.find(p => p.part === 'body');
                DSM.max.drawScene(g, frame, {x: -(body ? body.rect[0] : origin), y:-22});
                return frame;
            } };
    }
    DSM.max.device = device;
    // The hosts of the devices register here (adapters/max/hosts/, and the hosts of a project).
    DSM.max.hosts = DSM.max.hosts || {};
    return DSM;
})(DSM);
