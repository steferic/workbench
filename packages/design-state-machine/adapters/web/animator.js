// design-state-machine / web adapter: the animator.
//
// A scene says how a component looks in ONE state. The animator moves the
// painted component from the scene that it shows to the scene that the machine
// now asks for, and reads how to move from the motion rules of the component.
// It has no DOM code: the page gives it a `draw(part, item, extra)` function
// (DSM.web.apply does it for SVG).
//
//   const anim = DSM.web.animator({ rgba, mode: () => 'full', draw });
//   anim.snap(scene, now);                                  show a scene at once
//   anim.go(scene, DSM.component.motionFor(c, actor), now);  move to a scene
//   requestAnimationFrame(function frame(t) { if (anim.step(t)) { requestAnimationFrame(frame); } });
//
// Every number of a part is a channel: the rect, the radius, the width of a
// stroke, the opacity, the four numbers of each colour, how much of a path is
// drawn. Each channel follows the token of the motion rule for its part:
//   a spring token   a spring, so a change in mid-move keeps its speed
//   a duration token a tween along the curve
//   no rule          the change snaps
// A token whose curve is a trace (decay, shake) is not a move: it is an
// effect that plays on top (a flash, a shake) for the length of the token.
// Text that changes fades out, is replaced, and fades in. An arc with `spin`
// turns for as long as it shows. The elevation of a box or an arc is a channel too: a hover can raise a key and a press can sink it.
// In Static mode everything arrives at once. The option `font` gives the text its font family (a theme's `font`).
//
// A classic script with no imports, like the core files.
var DSM = (function (DSM) {
    'use strict';

    const TRACES = ['decay', 'shake'];
    const clamp01 = v => Math.max(0, Math.min(1, v));

    function tokens() { return (DSM.tokens && DSM.tokens.motion && DSM.tokens.motion.tokens) || {}; }

    // The numbers of an item, by name. Colours are 4 numbers each.
    function flatten(item, rgba, prev) {
        const n = {};
        const colour = (name, role) => {
            let c;
            if (role) { c = rgba(role); }
            else { const p = prev && prev.nums; c = p && p[name + '.r'] !== undefined ? [p[name + '.r'], p[name + '.g'], p[name + '.b'], 0] : [0, 0, 0, 0]; }
            n[name + '.r'] = c[0]; n[name + '.g'] = c[1]; n[name + '.b'] = c[2]; n[name + '.a'] = c[3];
        };
        n.dy = item.dy || 0;
        n.dx = item.dx || 0;
        n.strokeWidth = item.strokeWidth || 0;
        if (item.rect) { n.x = item.rect[0]; n.y = item.rect[1]; n.w = item.rect[2]; n.h = item.rect[3]; }
        if (item.radius !== undefined) { n.radius = item.radius; }
        if (item.reveal !== undefined) { n.reveal = item.reveal; }
        if (item.sweep !== undefined) { n.sweep = item.sweep; }
        if (item.start !== undefined) { n.start = item.start; }
        if (item.rotate !== undefined) { n.rotate = item.rotate; }
        if (item.elevation !== undefined) { n.elevation = item.elevation; }
        n.opacity = item.hidden ? 0 : (item.kind === 'box' ? item.alpha : 1);
        if (item.kind === 'box') { colour('fill', item.fill); colour('stroke', item.stroke); }
        else if (item.kind === 'text') { colour('color', item.color); }
        else { colour('stroke', item.stroke); }
        return n;
    }

    function rebuild(base, v, rgba) {
        const item = Object.assign({}, base, { hidden: false, alpha: 1 });
        if (base.rect) { item.rect = [v.x, v.y, v.w, v.h]; }
        if (base.radius !== undefined) { item.radius = v.radius; }
        item.strokeWidth = v.strokeWidth;
        item.dy = v.dy;
        item.dx = v.dx;
        if (base.reveal !== undefined) { item.reveal = v.reveal; }
        if (base.sweep !== undefined) { item.sweep = v.sweep; }
        if (base.start !== undefined) { item.start = v.start; }
        if (base.rotate !== undefined) { item.rotate = v.rotate; }
        if (base.elevation !== undefined) {
            item.elevation = v.elevation;
            item.shadow = { hi: DSM.web.css(rgba('shadow.highlight')), dr: DSM.web.css(rgba('shadow.drop')) };
        }
        const css = name => DSM.web.css([v[name + '.r'], v[name + '.g'], v[name + '.b'], v[name + '.a']]);
        if (base.kind === 'box') { item.fill = css('fill'); item.stroke = css('stroke'); }
        else if (base.kind === 'text') { item.color = css('color'); }
        else { item.stroke = css('stroke'); }
        if (base.kind === 'marks') {
            item.colors = {};
            for (const m of base.marks) { for (const r of [m.role, m.fill, m.stroke]) { if (r && !item.colors[r]) { item.colors[r] = DSM.web.css(rgba(r)); } } }
        }
        if (base.kind === 'cells') {
            // The cells follow the host's data, so their colours do not move; they only fade with the part.
            item.colors = {};
            for (const k of Object.keys(base.roles)) { if (base.roles[k]) { item.colors[k] = DSM.web.css(rgba(base.roles[k])); } }
        }
        return item;
    }

    function animator(options) {
        const o = Object.assign({ mode: () => 'full', draw: () => {}, rgba: () => [0, 0, 0, 1] }, options || {});
        const parts = new Map();
        let traces = [];
        let last = null;

        const mode = () => o.mode();
        const tokenFor = (rules, part) => {
            let found = null;
            for (const r of rules) {
                if ((r.part || 'root') !== 'root' && r.part !== part && part.indexOf(r.part + '/') !== 0) { continue; }
                const t = tokens()[r.token];
                if (t && !TRACES.includes(DSM.motion.resolve(t, 'full').curve)) { found = t; }
            }
            return found;
        };
        const identity = c => c;

        function retarget(ch, target, token, now) {
            ch.target = target;
            if (!token) { ch.drv = null; ch.value = target; return; }
            const t = DSM.motion.resolve(token, mode());
            if (DSM.motion.isSpring(token)) {
                if (!ch.spring) { ch.spring = new DSM.motion.Spring(ch.value); }
                ch.spring.state.value = ch.value;
                ch.spring.set(target, token, mode());
                ch.drv = 'spring';
                if (t.time <= 0) { ch.drv = null; ch.value = target; }
            } else if (!t.duration) {
                ch.drv = null; ch.value = target;
            } else {
                ch.drv = { from: ch.value, to: target, start: now, token };
            }
        }

        function snap(scene, now) {
            parts.clear();
            traces = [];
            for (const item of scene.items) {
                const nums = flatten(item, o.rgba, null);
                const ch = {};
                for (const k of Object.keys(nums)) { ch[k] = { value: nums[k], target: nums[k], drv: null, spring: null }; }
                parts.set(item.part, { base: item, nums, ch, text: item.text, textTarget: item.text, fade: null });
            }
            last = now;
            draw(now);
        }

        function go(scene, rules, now) {
            if (!parts.size) { snap(scene, now); return; }
            rules = rules || [];
            for (const item of scene.items) {
                const ps = parts.get(item.part);
                if (!ps) { continue; }
                const token = tokenFor(rules, item.part);
                const nums = flatten(item, o.rgba, ps);
                for (const k of Object.keys(nums)) {
                    if (!ps.ch[k]) { ps.ch[k] = { value: nums[k], target: nums[k], drv: null, spring: null }; }
                    else if (Math.abs(nums[k] - ps.ch[k].target) > 1e-9) { retarget(ps.ch[k], nums[k], token, now); }
                }
                if (item.kind === 'text' && item.text !== ps.textTarget) {
                    const t = token && DSM.motion.resolve(token, mode());
                    const dur = !t ? 0 : (DSM.motion.isSpring(token) ? 200 : t.duration || 0);
                    const seen = ps.ch.opacity.value > 0.02 || nums.opacity > 0.02;
                    if (!dur || !seen) { ps.text = item.text; ps.fade = null; }
                    else { ps.fade = { start: now, dur, next: item.text, swapped: false }; }
                    ps.textTarget = item.text;
                }
                ps.base = item;
                ps.nums = nums;
            }
            for (const r of rules) {
                const t = tokens()[r.token];
                if (t && TRACES.includes(DSM.motion.resolve(t, 'full').curve)) { traces.push({ token: t, part: r.part || 'root', start: now }); }
            }
        }

        function valuesOf(ps, now, dt) {
            const v = {};
            let moving = false;
            for (const k of Object.keys(ps.ch)) {
                const c = ps.ch[k];
                if (c.drv === 'spring') {
                    c.value = c.spring.step(dt);
                    if (c.spring.settled(0.02)) { c.value = c.target; c.drv = null; } else { moving = true; }
                } else if (c.drv) {
                    const p = DSM.motion.progress(c.drv.token, now - c.drv.start, mode());
                    c.value = c.drv.from + (c.drv.to - c.drv.from) * p;
                    if (DSM.motion.done(c.drv.token, now - c.drv.start, mode())) { c.value = c.target; c.drv = null; } else { moving = true; }
                }
                v[k] = c.value;
            }
            return { v, moving };
        }

        function draw(now) {
            const dt = last === null ? 0 : Math.max(0, now - last);
            last = now;
            let busy = false;
            traces = traces.filter(tr => {
                const t = DSM.motion.resolve(tr.token, mode());
                return t.duration && now - tr.start < t.duration;
            });
            if (traces.length) { busy = true; }
            for (const [part, ps] of parts) {
                const { v, moving } = valuesOf(ps, now, dt);
                if (moving) { busy = true; }
                const extra = { opacity: clamp01(v.opacity) };
                if (o.font) { extra.font = o.font; }
                // text: fade out, swap, fade in
                if (ps.fade) {
                    const t = now - ps.fade.start, half = ps.fade.dur / 2;
                    if (t >= ps.fade.dur) { ps.text = ps.fade.next; ps.fade = null; }
                    else if (t >= half) { ps.text = ps.fade.next; extra.opacity *= (t - half) / half; busy = true; }
                    else { extra.opacity *= 1 - t / half; busy = true; }
                }
                if (ps.base.kind === 'text') { extra.text = ps.text; }
                // an arc with spin turns while it shows
                if (ps.base.kind === 'arc' && ps.base.spin && tokens()[ps.base.spin]) {
                    extra.angle = 360 * DSM.motion.phase(tokens()[ps.base.spin], now, mode());
                    if (extra.opacity > 0.01 && mode() !== 'static') { busy = true; }
                }
                // a part that breathes (a status that waits for the user)
                if (ps.base.pulse && tokens()[ps.base.pulse]) { extra.opacity *= 0.45 + 0.55 * DSM.motion.phase(tokens()[ps.base.pulse], now, mode()); if (extra.opacity > 0.01 && mode() !== 'static') { busy = true; } }
                // traces
                for (const tr of traces) {
                    if (tr.part !== 'root' && tr.part !== part && part.indexOf(tr.part + '/') !== 0) { continue; }
                    const t = DSM.motion.resolve(tr.token, mode());
                    const p = (now - tr.start) / t.duration;
                    if (t.curve === 'shake') { extra.shakeX = (extra.shakeX || 0) + (t.amplitude || 6) * DSM.motion.curve('shake')(p); }
                    else { extra.filter = `brightness(${1 + 0.9 * DSM.motion.curve('decay')(p)})`; }
                }
                o.draw(part, rebuild(ps.base, v, o.rgba), extra, identity);
            }
            return busy;
        }

        return {
            snap, go,
            step: now => draw(now),
            // The number that a channel shows now, for tests and tools.
            value: (part, name) => (parts.get(part) ? parts.get(part).ch[name].value : undefined),
            text: part => (parts.get(part) ? parts.get(part).text : undefined)
        };
    }

    DSM.web = Object.assign(DSM.web || {}, { animator });
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('../../core/machine.js') : {}));

if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
