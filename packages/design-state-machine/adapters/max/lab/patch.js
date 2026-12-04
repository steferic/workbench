// A Max for Live patch in the lab: the .amxd reader and a small cord tracer.
//
// The lab does not run Max. It runs the device's display scripts, and it
// follows patch cords far enough that the native controls, live.thisdevice
// and the scripts can reach each other the way they do in Live: through
// prepend, append, trigger, select, route, delay, message boxes and the
// live.* controls. Everything else (DSP, the engine script, the native
// external) is outside the lab; a scenario stands in for it.
(function (root) {
    'use strict';

    // .amxd: 'ampf' u32 type, 'meta' u32 u32, 'ptch' u32 len, JSON + NUL.
    function readAmxd(buffer) {
        const bytes = new Uint8Array(buffer);
        const view = new DataView(buffer);
        for (let i = 0; i < bytes.length - 8; i++) {
            if (bytes[i] === 0x70 && bytes[i + 1] === 0x74 && bytes[i + 2] === 0x63 && bytes[i + 3] === 0x68) {
                const len = view.getUint32(i + 4, true);
                const json = new TextDecoder().decode(bytes.subarray(i + 8, i + 8 + len - 1));
                return JSON.parse(json).patcher;
            }
        }
        throw new Error('not an unfrozen .amxd: no ptch chunk');
    }

    function num(t) {
        return /^-?(\d+\.?\d*|\.\d+)(e-?\d+)?$/i.test(t) ? Number(t) : t;
    }

    // "a 1 2, b 3" -> [["a", 1, 2], ["b", 3]], with $1..$9 from the input.
    function parseMessage(text, input) {
        return String(text).split(',').map(part => part.trim()).filter(Boolean).map(part =>
            part.split(/\s+/).map(tok => {
                const m = /^\$(\d)$/.exec(tok);
                if (m) { return input[Number(m[1]) - 1]; }
                return num(tok);
            }).filter(v => v !== undefined));
    }

    const CONTROLS = new Set(['live.text', 'live.numbox', 'live.toggle', 'live.menu', 'live.tab', 'live.dial', 'live.slider', 'live.button']);

    class Patch {
        constructor(patcher, host) {
            this.patcher = patcher;
            this.host = host;
            this.boxes = patcher.boxes.map(b => b.box);
            this.byId = {};
            this.byName = {};
            for (const b of this.boxes) {
                this.byId[b.id] = b;
                if (b.varname) { this.byName[b.varname] = b; }
            }
            this.out = {};
            for (const { patchline: l } of patcher.lines) {
                const k = `${l.source[0]}:${l.source[1]}`;
                (this.out[k] = this.out[k] || []).push({ dest: l.destination[0], inlet: l.destination[1], order: l.order });
            }
            // Max fires fan-out right to left; `order` overrides it, and the
            // lowest order fires last.
            for (const k of Object.keys(this.out)) {
                this.out[k].sort((a, b) => {
                    if (a.order !== undefined || b.order !== undefined) { return (b.order || 0) - (a.order || 0); }
                    const ax = (this.byId[a.dest].patching_rect || [0])[0], bx = (this.byId[b.dest].patching_rect || [0])[0];
                    return bx - ax;
                });
            }
            this.values = {};
            for (const b of this.boxes) {
                if (!CONTROLS.has(b.maxclass)) { continue; }
                const v = b.saved_attribute_attributes && b.saved_attribute_attributes.valueof;
                this.values[b.id] = v && v.parameter_initial ? Number(v.parameter_initial[0]) : 0;
            }
            this.depth = 0;
        }

        text(b) { return (b.text || '').trim(); }
        words(b) { return this.text(b).split(/\s+/).map(num); }
        className(b) { return b.maxclass === 'newobj' ? String(this.words(b)[0]) : b.maxclass; }
        isControl(b) { return CONTROLS.has(b.maxclass); }
        find(pred) { return this.boxes.filter(pred); }

        // Send a message out of a box's outlet.
        send(id, outlet, msg) {
            const lines = this.out[`${id}:${outlet}`];
            if (!lines) { return; }
            if (this.depth > 64) { this.host.log('warn', `patch: stopped a message loop at ${id}`); return; }
            this.depth++;
            try {
                for (const l of lines) { this.deliver(this.byId[l.dest], l.inlet, msg.slice()); }
            } finally {
                this.depth--;
            }
        }

        deliver(b, inlet, msg) {
            if (!b) { return; }
            const cls = this.className(b);
            this.host.trace(b, inlet, msg);
            if (b.maxclass === 'v8ui' || b.maxclass === 'jsui') { this.host.toScript(b, msg); return; }
            if (b.maxclass === 'message') {
                if (msg[0] === 'set') { b.text = msg.slice(1).join(' '); return; }
                for (const m of parseMessage(b.text, msg)) { this.send(b.id, 0, m); }
                return;
            }
            if (this.isControl(b)) { this.control(b, msg); return; }
            if (b.maxclass === 'live.comment' || b.maxclass === 'comment') {
                if (msg[0] === 'set') { b.text = msg.slice(1).join(' '); }
                return;
            }
            if (b.maxclass !== 'newobj') { return; }
            const w = this.words(b), args = w.slice(1);
            switch (cls) {
                case 'prepend': this.send(b.id, 0, args.concat(msg)); return;
                case 'append': this.send(b.id, 0, msg.concat(args)); return;
                case 't': case 'trigger': {
                    for (let i = args.length - 1; i >= 0; i--) {
                        const a = String(args[i]);
                        let out;
                        if (a === 'b' || a === 'bang') { out = ['bang']; }
                        else if (a === 'i' || a === 'int') { out = [Math.trunc(Number(msg[0]) || 0)]; }
                        else if (a === 'f' || a === 'float') { out = [Number(msg[0]) || 0]; }
                        else if (a === 'l' || a === 'list' || a === 'a' || a === 'anything') { out = msg; }
                        else if (a === 's' || a === 'symbol') { out = [String(msg[0])]; }
                        else { out = [args[i]]; }
                        this.send(b.id, i, out);
                    }
                    return;
                }
                case 'sel': case 'select': {
                    const k = args.findIndex(a => a === msg[0] || String(a) === String(msg[0]));
                    if (k >= 0) { this.send(b.id, k, ['bang']); } else { this.send(b.id, args.length, msg); }
                    return;
                }
                case 'route': {
                    const k = args.findIndex(a => String(a) === String(msg[0]));
                    if (k >= 0) { this.send(b.id, k, msg.slice(1).length ? msg.slice(1) : ['bang']); } else { this.send(b.id, args.length, msg); }
                    return;
                }
                case 'delay': case 'del': case 'pipe': {
                    if (inlet !== 0) { return; }
                    const ms = Number(args[cls === 'pipe' ? args.length - 1 : 0]) || 0;
                    this.host.after(ms, () => this.send(b.id, 0, cls === 'pipe' ? msg : ['bang']));
                    return;
                }
                case 'defer': case 'deferlow': this.host.after(0, () => this.send(b.id, 0, msg)); return;
                case 'live.thisdevice': this.host.thisdevice(b, msg); return;
                case 'thispatcher': this.host.thispatcher(msg); return;
                default: this.host.unknown(cls);
            }
        }

        // A live.* control receives a message.
        control(b, msg) {
            const head = msg[0];
            if (typeof head === 'number') { this.setValue(b, head, true); return; }
            if (head === 'set') { this.setValue(b, Number(msg[1]) || 0, false); return; }
            if (head === 'bang') {
                if (b.maxclass === 'live.text' && b.mode === 1) { this.setValue(b, this.values[b.id] ? 0 : 1, true); return; }
                this.output(b);
                return;
            }
            if (head === 'outputvalue') { this.output(b); return; }
            // Anything else is an attribute: remember it for drawing.
            b[head] = msg.length === 2 ? msg[1] : msg.slice(1);
            this.host.changed();
        }

        range(b) {
            const v = b.saved_attribute_attributes && b.saved_attribute_attributes.valueof;
            if (v && v.parameter_enum) { return [0, v.parameter_enum.length - 1, 2]; }
            if (v) { return [Number(v.parameter_mmin || 0), Number(v.parameter_mmax === undefined ? 127 : v.parameter_mmax), v.parameter_type]; }
            if (b.maxclass === 'live.toggle' || b.maxclass === 'live.text') { return [0, 1, 1]; }
            return [0, 127, 0];
        }

        setValue(b, v, output) {
            const [lo, hi, type] = this.range(b);
            let x = Math.max(lo, Math.min(hi, Number(v)));
            if (type === 1 || type === 2) { x = Math.round(x); }
            this.values[b.id] = x;
            this.host.changed();
            if (output) { this.output(b); }
        }

        output(b) {
            if (b.maxclass === 'live.button' || (b.maxclass === 'live.text' && b.mode === 0)) { this.send(b.id, 0, ['bang']); return; }
            this.send(b.id, 0, [this.values[b.id]]);
        }

        // The user acts on a control, as a click or drag in Live would.
        gesture(b, kind, amount) {
            if (b.maxclass === 'live.text') {
                if (b.mode === 0) { this.output(b); } else { this.setValue(b, this.values[b.id] ? 0 : 1, true); }
            } else if (b.maxclass === 'live.toggle') {
                this.setValue(b, this.values[b.id] ? 0 : 1, true);
            } else if (b.maxclass === 'live.button') {
                this.output(b);
            } else if (b.maxclass === 'live.menu' || b.maxclass === 'live.tab') {
                const [lo, hi] = this.range(b);
                const next = kind === 'index' ? amount : this.values[b.id] + 1;
                this.setValue(b, next > hi ? lo : next, true);
            } else if (kind === 'drag') {
                const [lo, hi, type] = this.range(b);
                const step = type === 0 ? (hi - lo) / 200 : Math.max(1, Math.round((hi - lo) / 200));
                this.setValue(b, this.values[b.id] + amount * step, true);
            }
        }
    }

    root.DSMPatch = { readAmxd, parseMessage, Patch, CONTROLS };
})(typeof window !== 'undefined' ? window : globalThis);
