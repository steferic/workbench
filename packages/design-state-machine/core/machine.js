// design-state-machine: statechart interpreter.
//
// A machine spec is plain data in a subset of the XState v5 JSON format:
// nested (compound) states, parallel regions, shallow and deep history,
// guarded transitions, and entry / exit / transition actions. Guards and
// actions are names in the spec; the host supplies the code for each name.
//
// Not supported, on purpose: delayed transitions (`after`), eventless
// transitions (`always`), invoked actors. Time and I/O belong to the host.
// The host sends an event when a clock, a beat or an engine reports one.
//
// This file is a classic script with no imports. It runs unchanged as a
// CommonJS module and as a script that is concatenated into a larger bundle,
// where it adds to the global `DSM` namespace.
var DSM = (function (DSM) {
    'use strict';

    const WILDCARD = '*';

    function asArray(v) {
        if (v === undefined || v === null) { return []; }
        return Array.isArray(v) ? v : [v];
    }

    // An action or a guard is a name, or an object { type, params }.
    function ref(v) {
        return typeof v === 'string' ? { type: v, params: undefined } : { type: v.type, params: v.params };
    }

    function asEvent(e) {
        return typeof e === 'string' ? { type: e } : e;
    }

    // ------------------------------------------------------------ the tree

    class StateNode {
        constructor(key, config, parent, machine) {
            this.key = key;
            this.parent = parent;
            this.machine = machine;
            this.config = config || {};
            this.path = parent ? parent.path.concat(key) : [];
            this.id = this.config.id || (parent ? [machine.id].concat(this.path).join('.') : machine.id);
            this.depth = this.path.length;
            this.order = machine._order++;
            this.meta = this.config.meta;
            this.tags = asArray(this.config.tags);
            this.entry = asArray(this.config.entry).map(ref);
            this.exit = asArray(this.config.exit).map(ref);
            this.children = [];
            this.states = {};
            machine._byId[this.id] = this;
            machine._nodes.push(this);
            const states = this.config.states || {};
            for (const name of Object.keys(states)) {
                const child = new StateNode(name, states[name], this, machine);
                this.states[name] = child;
                this.children.push(child);
            }
            const t = this.config.type;
            if (t === 'history') {
                this.type = 'history';
                this.history = this.config.history === 'deep' ? 'deep' : 'shallow';
            } else if (t === 'parallel') {
                this.type = 'parallel';
            } else if (t === 'final') {
                this.type = 'final';
            } else {
                this.type = this.children.length ? 'compound' : 'atomic';
            }
            this.transitions = {};
        }

        // Called once the whole tree exists, so a target can name any node.
        resolve() {
            const on = this.config.on || {};
            for (const evt of Object.keys(on)) {
                this.transitions[evt] = asArray(on[evt]).map((t) => this.makeTransition(evt, t));
            }
            if (this.type === 'compound') {
                const init = this.config.initial !== undefined ? this.config.initial : this.children.filter(c => c.type !== 'history')[0].key;
                this.initial = this.machine.lookup(this, '.' + init);
            }
            if (this.type === 'history') {
                this.defaultTargets = this.config.target !== undefined
                    ? asArray(this.config.target).map(s => this.machine.lookup(this, s)) : null;
            }
        }

        makeTransition(evt, t) {
            if (typeof t === 'string') { t = { target: t }; }
            return {
                event: evt,
                source: this,
                targets: t.target === undefined ? [] : asArray(t.target).map(s => this.machine.lookup(this, s)),
                guard: t.guard === undefined ? null : ref(t.guard),
                actions: asArray(t.actions).map(ref),
                reenter: !!t.reenter,
                description: t.description
            };
        }

        isDescendantOf(other) {
            let p = this.parent;
            while (p) { if (p === other) { return true; } p = p.parent; }
            return false;
        }

        ancestors(upTo) {
            const out = [];
            let p = this.parent;
            while (p && p !== upTo) { out.push(p); p = p.parent; }
            return out;
        }
    }

    // ------------------------------------------------------------ the machine

    class Machine {
        constructor(spec, impl) {
            if (!spec || typeof spec !== 'object') { throw new Error('machine: spec must be an object'); }
            this.spec = spec;
            this.id = spec.id || 'machine';
            this.impl = { guards: (impl && impl.guards) || {}, actions: (impl && impl.actions) || {} };
            this._order = 0;
            this._byId = {};
            this._nodes = [];
            this.root = new StateNode(null, spec, null, this);
            for (const n of this._nodes) { n.resolve(); }
            this.events = this.listEvents();
        }

        // Targets: "#id" names a node by id; ".child.grandchild" is relative to
        // the source; "sibling" or "sibling.child" is relative to its parent.
        lookup(from, s) {
            if (typeof s !== 'string' || !s.length) { throw new Error(`machine ${this.id}: bad target ${JSON.stringify(s)}`); }
            let node, parts;
            if (s[0] === '#') {
                const id = s.slice(1);
                const dot = id.indexOf('.');
                if (this._byId[id]) { return this._byId[id]; }
                // "#region.child": an id, then a relative path under it.
                if (dot > 0 && this._byId[id.slice(0, dot)]) {
                    node = this._byId[id.slice(0, dot)];
                    parts = id.slice(dot + 1).split('.');
                } else {
                    throw new Error(`machine ${this.id}: no state with id ${s}`);
                }
            } else if (s[0] === '.') {
                node = from;
                parts = s.slice(1).split('.');
            } else {
                node = from.parent || from;
                parts = s.split('.');
            }
            for (const p of parts) {
                const next = node.states[p];
                if (!next) { throw new Error(`machine ${this.id}: ${from.id} targets ${s}, but ${node.id} has no state ${p}`); }
                node = next;
            }
            return node;
        }

        listEvents() {
            const set = new Set();
            for (const n of this._nodes) { for (const e of Object.keys(n.transitions)) { set.add(e); } }
            return Array.from(set).sort();
        }

        node(path) {
            if (typeof path === 'string') { path = path.length ? path.split('.') : []; }
            let n = this.root;
            for (const p of path) {
                n = n.states[p];
                if (!n) { return null; }
            }
            return n;
        }

        // Every state path, for documentation, validation and a state lab.
        paths() {
            return this._nodes.filter(n => n !== this.root && n.type !== 'history').map(n => n.path.join('.'));
        }

        start(options) {
            return new Actor(this, options || {});
        }
    }

    // ------------------------------------------------------------ the actor

    class Actor {
        constructor(machine, options) {
            this.machine = machine;
            this.context = Object.assign({}, machine.spec.context || {}, options.context || {});
            this.config = new Set();
            this.historyValue = new Map();
            this.listeners = [];
            this.queue = [];
            this.busy = false;
            this.lastChange = { event: { type: 'xstate.init' }, entered: [], exited: [], transitions: [] };
            const init = { type: 'xstate.init' };
            const toEnter = new Set();
            this.addDescendants(machine.root, toEnter);
            this.enter(toEnter, init);
            this.lastChange.entered = this.sorted(toEnter).map(n => n.id);
        }

        // ---- public

        send(event) {
            this.queue.push(asEvent(event));
            if (this.busy) { return this; }
            this.busy = true;
            try {
                while (this.queue.length) { this.microstep(this.queue.shift()); }
            } finally {
                this.busy = false;
            }
            return this;
        }

        subscribe(fn) {
            this.listeners.push(fn);
            return { unsubscribe: () => { this.listeners = this.listeners.filter(l => l !== fn); } };
        }

        matches(path) {
            const n = this.machine.node(path);
            return !!n && this.config.has(n);
        }

        hasTag(tag) {
            for (const n of this.config) { if (n.tags.indexOf(tag) >= 0) { return true; } }
            return false;
        }

        // Would this event cause a transition? Guards run; nothing changes.
        can(event) {
            return this.select(asEvent(event)).length > 0;
        }

        get value() { return this.valueOf(this.machine.root); }

        snapshot() {
            return {
                value: this.value,
                context: this.context,
                active: this.sorted(this.config).filter(n => n !== this.machine.root).map(n => n.path.join('.')),
                change: this.lastChange
            };
        }

        // ---- the algorithm (after the SCXML reference algorithm, simplified)

        valueOf(node) {
            if (node.type === 'parallel') {
                const v = {};
                for (const c of node.children) { if (c.type !== 'history') { v[c.key] = this.valueOf(c); } }
                return v;
            }
            const active = node.children.find(c => this.config.has(c));
            if (!active) { return {}; }
            if (active.type === 'compound' || active.type === 'parallel') {
                const v = {};
                v[active.key] = this.valueOf(active);
                return v;
            }
            return active.key;
        }

        sorted(set) {
            return Array.from(set).sort((a, b) => a.order - b.order);
        }

        atomics() {
            return this.sorted(this.config).filter(n => n.type === 'atomic' || n.type === 'final');
        }

        guardOk(t, event) {
            if (!t.guard) { return true; }
            const g = t.guard;
            if (g.type === 'in') {
                // { state: "a.b" }, or { state: [..] } (all active), and { not: [..] } (none active).
                const list = v => (v === undefined ? [] : [].concat(v));
                const p = g.params || {};
                return list(p.state).every(x => this.matches(x)) && !list(p.not).some(x => this.matches(x));
            }
            const fn = this.machine.impl.guards[g.type];
            if (typeof fn !== 'function') { throw new Error(`machine ${this.machine.id}: no guard named ${g.type}`); }
            return !!fn(this.context, event, g.params);
        }

        select(event) {
            const chosen = [];
            for (const atomic of this.atomics()) {
                const chain = [atomic].concat(atomic.ancestors());
                let found = null;
                for (const s of chain) {
                    const list = (s.transitions[event.type] || []).concat(s.transitions[WILDCARD] || []);
                    for (const t of list) {
                        if (this.guardOk(t, event)) { found = t; break; }
                    }
                    if (found) { break; }
                }
                if (found && chosen.indexOf(found) < 0) { chosen.push(found); }
            }
            // Two transitions that would exit the same state conflict; the first wins.
            const kept = [];
            const exiting = new Set();
            for (const t of chosen) {
                const ex = this.exitSet(t);
                let clash = false;
                for (const n of ex) { if (exiting.has(n)) { clash = true; break; } }
                if (clash) { continue; }
                for (const n of ex) { exiting.add(n); }
                kept.push(t);
            }
            return kept;
        }

        domain(t) {
            if (!t.targets.length) { return null; }
            const src = t.source;
            if (!t.reenter && src.type === 'compound' && t.targets.every(n => n.isDescendantOf(src))) { return src; }
            // The nearest compound ancestor of the source that contains every target.
            for (const anc of src.ancestors()) {
                if ((anc.type === 'compound' || anc === this.machine.root) && t.targets.every(n => n.isDescendantOf(anc))) {
                    return anc;
                }
            }
            return this.machine.root;
        }

        exitSet(t) {
            const d = this.domain(t);
            const out = new Set();
            if (!d) { return out; }
            for (const n of this.config) { if (n.isDescendantOf(d)) { out.add(n); } }
            return out;
        }

        addDescendants(node, toEnter) {
            if (node.type === 'history') {
                const saved = this.historyValue.get(node);
                const targets = saved || node.defaultTargets || [node.parent.initial || node.parent.children.filter(c => c.type !== 'history')[0]];
                for (const s of targets) {
                    this.addDescendants(s, toEnter);
                    this.addAncestors(s, node.parent, toEnter);
                }
                return;
            }
            toEnter.add(node);
            if (node.type === 'compound') {
                this.addDescendants(node.initial, toEnter);
                this.addAncestors(node.initial, node, toEnter);
            } else if (node.type === 'parallel') {
                for (const c of node.children) {
                    if (c.type === 'history') { continue; }
                    if (!Array.from(toEnter).some(n => n === c || n.isDescendantOf(c))) { this.addDescendants(c, toEnter); }
                }
            }
        }

        addAncestors(node, upTo, toEnter) {
            for (const anc of node.ancestors(upTo)) {
                toEnter.add(anc);
                if (anc.type === 'parallel') {
                    for (const c of anc.children) {
                        if (c.type === 'history') { continue; }
                        if (!Array.from(toEnter).some(n => n === c || n.isDescendantOf(c))) { this.addDescendants(c, toEnter); }
                    }
                }
            }
        }

        run(refs, event) {
            for (const r of refs) {
                const fn = this.machine.impl.actions[r.type];
                if (typeof fn !== 'function') { throw new Error(`machine ${this.machine.id}: no action named ${r.type}`); }
                // An action may return an object: it is merged into the context.
                const out = fn(this.context, event, r.params, this);
                if (out && typeof out === 'object') { this.context = Object.assign({}, this.context, out); }
            }
        }

        enter(toEnter, event) {
            for (const n of this.sorted(toEnter)) {
                if (this.config.has(n)) { continue; }
                this.config.add(n);
                this.run(n.entry, event);
            }
        }

        microstep(event) {
            const ts = this.select(event);
            if (!ts.length) { return; }
            // Exit, deepest first, and remember history on the way out.
            const exitAll = new Set();
            for (const t of ts) { for (const n of this.exitSet(t)) { exitAll.add(n); } }
            const exitOrder = this.sorted(exitAll).reverse();
            for (const n of exitOrder) {
                for (const h of n.children) {
                    if (h.type !== 'history') { continue; }
                    const saved = h.history === 'deep'
                        ? this.sorted(this.config).filter(s => (s.type === 'atomic' || s.type === 'final') && s.isDescendantOf(n))
                        : n.children.filter(c => this.config.has(c));
                    this.historyValue.set(h, saved);
                }
            }
            for (const n of exitOrder) {
                this.run(n.exit, event);
                this.config.delete(n);
            }
            for (const t of ts) { this.run(t.actions, event); }
            const toEnter = new Set();
            for (const t of ts) {
                const d = this.domain(t);
                for (const target of t.targets) {
                    this.addDescendants(target, toEnter);
                    this.addAncestors(target, d, toEnter);
                }
                // The domain is a parallel state only when it is the root (a transition from one
                // region to another). Every region was exited, so each region that no target
                // names enters its initial state again, as in SCXML and XState.
                if (d && d.type === 'parallel') {
                    for (const c of d.children) {
                        if (c.type === 'history') { continue; }
                        if (!Array.from(toEnter).some(n => n === c || n.isDescendantOf(c))) { this.addDescendants(c, toEnter); }
                    }
                }
            }
            const entered = this.sorted(toEnter).filter(n => !this.config.has(n));
            this.enter(toEnter, event);
            this.lastChange = {
                event: event,
                exited: exitOrder.map(n => n.id),
                entered: entered.map(n => n.id),
                transitions: ts.map(t => ({ source: t.source.id, event: t.event, targets: t.targets.map(n => n.id) }))
            };
            const snap = this.snapshot();
            for (const l of this.listeners.slice()) { l(snap); }
        }
    }

    // ------------------------------------------------------------ validation

    // Static checks that a spec can be interpreted: every target resolves, and
    // every guard and action has an implementation when implementations are
    // given. Returns a list of problems; an empty list means the spec is sound.
    function validate(spec, impl) {
        const problems = [];
        let m;
        try {
            m = new Machine(spec, impl);
        } catch (e) {
            return [e.message];
        }
        for (const n of m._nodes) {
            if (n.type === 'parallel' && n.config.initial !== undefined) {
                problems.push(`${n.id}: a parallel state has no initial state`);
            }
            for (const evt of Object.keys(n.transitions)) {
                if (evt !== WILDCARD && !/^[A-Z][A-Z0-9_.]*$/.test(evt)) {
                    problems.push(`${n.id}: event ${evt} must be UPPER_SNAKE`);
                }
            }
            if (!impl) { continue; }
            const refs = n.entry.concat(n.exit);
            for (const evt of Object.keys(n.transitions)) {
                for (const t of n.transitions[evt]) {
                    for (const a of t.actions) { refs.push(a); }
                    if (t.guard && t.guard.type !== 'in' && typeof m.impl.guards[t.guard.type] !== 'function') {
                        problems.push(`${n.id}: no guard named ${t.guard.type}`);
                    }
                }
            }
            for (const a of refs) {
                if (typeof m.impl.actions[a.type] !== 'function') { problems.push(`${n.id}: no action named ${a.type}`); }
            }
        }
        return problems;
    }

    DSM.Machine = Machine;
    DSM.createMachine = function (spec, impl) { return new Machine(spec, impl); };
    DSM.validate = validate;
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : {});

if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
