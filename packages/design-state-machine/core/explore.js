// design-state-machine: state-space exploration.
//
// A statechart says which states exist and which events move between them.
// This file answers the questions that a designer must answer before a
// component is finished:
//
//   product      every combination of the states of the parallel regions
//   reachable    the combinations that some sequence of events can reach
//   unreachable  the rest (a guard or a missing transition rules them out)
//   edges        for each reachable combination and event, where it goes
//   ignored      the (combination, event) pairs that do nothing
//
// A combination is called a configuration. It is named by its atomic states,
// sorted, joined with "|", for example "availability.enabled|interaction.rest".
//
// The search replays event paths from a fresh actor, so it needs no way to
// copy an actor. Actions and guards that the spec names but the caller does
// not supply are stubs: an action does nothing, a guard passes.
var DSM = (function (DSM) {
    'use strict';

    const stubs = () => new Proxy({}, { get: () => () => true });
    const quiet = () => new Proxy({}, { get: () => () => {} });

    function keyOf(paths) { return paths.slice().sort().join('|'); }

    // Every configuration the structure allows, ignoring guards and events.
    // Each one is a list of atomic state paths.
    function product(machine) {
        function walk(node) {
            if (node.type === 'atomic' || node.type === 'final') { return [[node.path.join('.')]]; }
            const kids = node.children.filter(c => c.type !== 'history');
            if (node.type === 'parallel') {
                return kids.map(walk).reduce((acc, list) => {
                    const out = [];
                    for (const a of acc) { for (const b of list) { out.push(a.concat(b)); } }
                    return out;
                }, [[]]);
            }
            return [].concat(...kids.map(walk));
        }
        return walk(machine.root).map(keyOf);
    }

    function explore(machine, options) {
        const impl = Object.assign({ actions: quiet(), guards: stubs() }, (options && options.impl) || {});
        const m = new DSM.Machine(machine.spec, impl);
        const events = m.events.filter(e => e !== '*');
        const at = path => {
            const actor = m.start();
            for (const e of path) { actor.send(e); }
            return actor;
        };
        const keyNow = actor => keyOf(actor.atomics().map(n => n.path.join('.')));

        const seen = new Map();
        const first = at([]);
        seen.set(keyNow(first), { key: keyNow(first), atomics: keyNow(first).split('|'), active: first.snapshot().active, via: [] });
        const edges = [], ignored = [];
        for (const cfg of seen.values()) {
            for (const event of events) {
                const actor = at(cfg.via);
                if (!actor.can(event)) { ignored.push({ from: cfg.key, event }); continue; }
                actor.send(event);
                const to = keyNow(actor);
                edges.push({ from: cfg.key, event, to });
                if (!seen.has(to)) {
                    seen.set(to, { key: to, atomics: to.split('|'), active: actor.snapshot().active, via: cfg.via.concat(event) });
                }
            }
        }
        const all = product(m);
        return {
            events,
            product: all,
            reachable: Array.from(seen.values()),
            unreachable: all.filter(k => !seen.has(k)),
            edges,
            ignored
        };
    }

    // The reason for an ignored event, when the machine itself shows it; null
    // when a person must write it. Two cases:
    //   already  every transition on the event leads to a state that is active
    //            already, with no action (DISABLE while disabled)
    //   guarded  every transition on the event from an active state has a
    //            built-in `in` guard, and the guard fails here
    // A host guard, or an event that no active state handles, needs a written reason.
    function derivedReason(machine, active, event) {
        const pathOf = n => n.path.join('.');
        const isActive = n => !n.parent || active.has(pathOf(n));
        const all = [];
        for (const n of machine._nodes) { for (const t of n.transitions[event] || []) { all.push(t); } }
        if (!all.length) { return null; }
        const targets = [];
        for (const t of all) { for (const n of t.targets) { if (targets.indexOf(n) < 0) { targets.push(n); } } }
        // To take such a transition would change nothing only if it runs no action and enters no state with an entry action.
        if (all.every(t => t.targets.length && !t.actions.length) && targets.every(n => n.type !== 'history' && isActive(n) && !n.entry.length)) {
            const names = targets.map(pathOf);
            return { kind: 'already', why: `${event} leads only to ${names.join(', ')}, which ${names.length > 1 ? 'are' : 'is'} active already.` };
        }
        const here = all.filter(t => isActive(t.source));
        if (here.length && here.every(t => t.guard && t.guard.type === 'in')) {
            const list = v => (v === undefined ? [] : [].concat(v));
            const needs = here.map(t => {
                const p = t.guard.params || {};
                return list(p.state).join(' and ') + (list(p.not).length ? (list(p.state).length ? ' and not ' : 'not ') + list(p.not).join(' or ') : '');
            }).filter((x, i, xs) => xs.indexOf(x) === i);
            return { kind: 'guarded', why: `The guard of ${event} needs ${needs.join(', or ')}.` };
        }
        return null;
    }

    // A started actor that stands in one reachable configuration.
    function actorAt(machine, config, options) {
        const impl = Object.assign({ actions: quiet(), guards: stubs() }, (options && options.impl) || {});
        const actor = new DSM.Machine(machine.spec, impl).start();
        for (const e of config.via) { actor.send(e); }
        return actor;
    }

    // The design questions for one component, answered from its data:
    //   unstyled   atomic states that no look rule names. One state of a region
    //              may stay unnamed (it is the base look); two or more cannot
    //              be told apart.
    //   twins      reachable configurations with the same look. That is fine
    //              when the difference is not visual, and a gap when it is.
    //   silent     reachable transitions with no motion rule. They snap.
    function audit(component, options) {
        const machine = DSM.createMachine(component.machine);
        const result = explore(machine, options);
        const named = new Set();
        for (const rule of component.look || []) {
            if (rule.when !== undefined) { for (const p of [].concat(rule.when)) { named.add(p); } }
        }
        // A state that a child's bind reads is seen by the user through the child.
        for (const part of Object.values(component.parts || {})) {
            for (const b of part.bind || []) { for (const p of [].concat(b.when || [], b.any || [], b.not || [], ...(b.groups || []))) { named.add(p); } }
        }
        const isNamed = path => Array.from(named).some(n => n === path || n.indexOf(path + '.') === 0 || path.indexOf(n + '.') === 0);
        // A region may leave one of its states unnamed: that state is the base look.
        // Two or more unnamed states cannot be told apart by their look.
        const unnamed = machine._nodes.filter(n => (n.type === 'atomic' || n.type === 'final') && n.parent && !isNamed(n.path.join('.')));
        const perRegion = new Map();
        for (const n of unnamed) { perRegion.set(n.parent, (perRegion.get(n.parent) || 0) + 1); }
        const unstyled = unnamed.map(n => ({ state: n.path.join('.'), base: perRegion.get(n.parent) === 1 }));
        const byLook = new Map();
        for (const cfg of result.reachable) {
            // A device with children looks like its parts and its children together.
            const hasChildren = Object.keys(component.parts || {}).some(n => component.parts[n].kind === 'child');
            const actor = actorAt(machine, cfg, options);
            const k = hasChildren ? JSON.stringify(DSM.instance(component, { actor }).scene().items) : JSON.stringify(DSM.component.look(component, actor));
            if (!byLook.has(k)) { byLook.set(k, []); }
            byLook.get(k).push(cfg.key);
        }
        const twins = Array.from(byLook.values()).filter(g => g.length > 1);
        const cfgOf = new Map(result.reachable.map(c => [c.key, c]));
        const silent = result.edges.filter(e => {
            if (e.from === e.to) { return false; }
            const actor = actorAt(machine, cfgOf.get(e.from), options);
            actor.send(e.event);
            return DSM.component.motionFor(component, actor).length === 0;
        });
        return Object.assign(result, { machine, unstyled, twins, silent });
    }

    // The completeness gate. A component is finished when `errors` is empty.
    // Each problem is { code, message, fix }; a warning is worth a look but
    // does not fail the build. The three declarations that answer the errors:
    //   invariants  a combination that no event reaches must be declared impossible
    //   ignore      an event that a state does not handle must be declared ignored
    //   still       each part that a transition changes must play a motion, or be declared still
    //               (a still entry may name a `part`; without one it covers every part)
    // Every declaration has a `why`, and every declaration must be true: an
    // invariant that a path reaches, an ignore that the machine handles, or a
    // declaration that matches nothing is an error too.
    function check(component, options) {
        const a = audit(component, options);
        const machine = a.machine;
        const errors = [], warnings = [];
        const list = v => (v === undefined ? [] : [].concat(v));
        const covers = (paths, set) => list(paths).every(p => set.has(p));
        const setOf = key => {
            const out = new Set();
            for (const p of key.split('|')) {
                out.add(p);
                for (const anc of machine.node(p).ancestors()) { if (anc.parent) { out.add(anc.path.join('.')); } }
            }
            return out;
        };
        const cfgOf = new Map(a.reachable.map(c => [c.key, c]));
        const reachableSet = new Set(a.reachable.map(c => c.key));
        const show = key => key.split('|').join(' + ');
        const err = (code, message, fix) => errors.push({ code, message, fix });

        // ---- invariants
        const invariants = component.invariants || [];
        const invUsed = new Set();
        for (const key of a.product) {
            const set = setOf(key);
            const hits = invariants.filter(inv => covers(inv.never, set));
            hits.forEach(h => invUsed.add(h));
            if (reachableSet.has(key) && hits.length) {
                err('invariant-violated', `${show(key)} is reachable, but the invariant never [${list(hits[0].never).join(', ')}] says it cannot happen.`,
                    'Add a guard or remove a transition so that no event reaches it, or delete the invariant.');
            }
            if (!reachableSet.has(key) && !hits.length) {
                err('impossible-undeclared', `${show(key)} cannot be reached, and no invariant says why.`,
                    'Add { "never": [...], "why": "..." } to invariants, or add a transition that reaches it.');
            }
        }
        for (const inv of invariants) {
            if (!invUsed.has(inv)) { err('invariant-stale', `The invariant never [${list(inv.never).join(', ')}] matches no combination of the machine.`, 'Delete it, or fix the state paths (two states of one region never occur together).'); }
        }

        // ---- ignored events
        const ignores = component.ignore || [];
        const ignoredPair = new Set(a.ignored.map(x => x.from + '>' + x.event));
        const igUsed = new Set();
        const undeclared = new Map();
        // The pairs whose reason the machine shows need no entry (derivedReason).
        const derived = [];
        for (const x of a.ignored) {
            const set = new Set(cfgOf.get(x.from).active);
            const hits = ignores.filter(ig => list(ig.event).includes(x.event) && covers(ig.when, set));
            hits.forEach(h => igUsed.add(h));
            const reason = hits.length ? null : derivedReason(machine, set, x.event);
            if (reason) { derived.push({ from: x.from, event: x.event, kind: reason.kind, why: reason.why }); continue; }
            if (!hits.length) {
                if (!undeclared.has(x.event)) { undeclared.set(x.event, []); }
                undeclared.get(x.event).push(x.from);
            }
        }
        for (const [event, froms] of undeclared) {
            err('ignore-undeclared', `${event} does nothing in ${froms.length} state(s) and no ignore entry says so: ${froms.slice(0, 3).map(show).join('; ')}${froms.length > 3 ? '; ...' : ''}.`,
                `Add { "event": "${event}", "when": [...], "why": "..." } to ignore, or add a transition for it.`);
        }
        for (const ig of ignores) {
            for (const cfg of a.reachable) {
                for (const event of list(ig.event)) {
                    if (covers(ig.when, new Set(cfg.active)) && !ignoredPair.has(cfg.key + '>' + event)) {
                        err('ignore-contradicted', `The ignore entry for ${event} covers ${show(cfg.key)}, but the machine handles ${event} there.`, 'Narrow its when list, or delete it.');
                    }
                }
            }
            if (!igUsed.has(ig)) { err('ignore-stale', `The ignore entry for ${list(ig.event).join(', ')} covers no ignored event.`, 'Delete it, or fix its event and when.'); }
        }

        // ---- looks
        for (const u of a.unstyled) {
            if (!u.base) { err('unstyled-state', `${u.state} has no look rule, so the user cannot see it.`, `Add a look rule with "when": "${u.state}".`); }
        }
        for (const rule of component.look || []) {
            if (rule.when !== undefined && !a.reachable.some(c => covers(rule.when, new Set(c.active)))) {
                warnings.push({ code: 'look-dead', message: `The look rule when [${list(rule.when).join(', ')}] never applies: no reachable state has all of them.`, fix: 'Delete it, or fix its when.' });
            }
        }
        const twinBy = new Map();
        for (const g of a.twins) {
            const sets = g.map(k => k.split('|'));
            const differ = sets[0].filter(x => !sets.every(t => t.includes(x))).concat(...sets.slice(1).map(t => t.filter(x => !sets[0].includes(x)))).filter((x, i, all) => all.indexOf(x) === i).sort();
            const key = differ.join(' | ');
            if (!twinBy.has(key)) { twinBy.set(key, []); }
            twinBy.get(key).push(g);
        }
        for (const [key, groups] of twinBy) {
            const firstCfg = cfgOf.get(groups[0][0]);
            warnings.push({ code: 'twin-states', message: `${groups.length} pair(s) of states look the same and differ only in: ${key}. Example: ${groups[0].map(show).join(' | ')}.`,
                fix: 'Check that the difference is not one that the user needs to see.', state: groups[0][0], via: firstCfg ? firstCfg.via : [] });
        }

        // ---- motion, per part
        // A transition changes the look of some parts. Each changed part needs a
        // motion rule for that part (part "root", or no part, covers every part),
        // or a still entry (with a `part`, or without one for every part).
        const stills = component.still || [];
        const laidOut = component.parts && DSM.layout && DSM.layout.uses(component) && !Object.values(component.parts).some(p => p.kind === 'child');
        const placesOf = actor => {
            const out = {};
            for (const it of DSM.component.scene(component, actor).items) { if (it.rect && !it.hidden) { out[it.part] = it.rect; } }
            return out;
        };
        const motionUsed = new Set(), stillUsed = new Set(), worked = new Set(), matchedMoving = new Set(), seenGap = new Set();
        for (const e of a.edges) {
            const before = actorAt(machine, cfgOf.get(e.from), options);
            const lookBefore = DSM.component.look(component, before);
            before.send(e.event);
            const lookAfter = DSM.component.look(component, before);
            const rules = (component.motion || []).filter(r => DSM.component.changeMatches(r, before));
            const still = stills.filter(r => DSM.component.changeMatches(r, before));
            rules.forEach(r => motionUsed.add(r));
            still.forEach(r => stillUsed.add(r));
            if (e.from === e.to) { continue; }
            rules.forEach(r => matchedMoving.add(r));
            const from = e.from.split('|'), to = e.to.split('|');
            const what = `${e.event}: ${from.filter(x => !to.includes(x)).join(', ')} -> ${to.filter(x => !from.includes(x)).join(', ')}`;
            const changed = Object.keys(lookBefore).concat(Object.keys(lookAfter)).filter((p, i, all) => all.indexOf(p) === i)
                .filter(p => JSON.stringify(lookBefore[p]) !== JSON.stringify(lookAfter[p]));
            // In a layout, a change of one part can move others (a part hides, and its siblings close the gap).
            if (laidOut) {
                const placeBefore = placesOf(actorAt(machine, cfgOf.get(e.from), options)), placeAfter = placesOf(before);
                for (const p of Object.keys(placeAfter)) {
                    if (!changed.includes(p) && placeBefore[p] && JSON.stringify(placeBefore[p]) !== JSON.stringify(placeAfter[p])) { changed.push(p); }
                }
            }
            for (const part of changed) {
                const covering = rules.filter(r => (r.part || 'root') === 'root' || r.part === part);
                covering.forEach(r => worked.add(r));
                const stilled = still.filter(r => r.part === undefined || r.part === part);
                if (!covering.length && !stilled.length && !seenGap.has(what + '|' + part)) {
                    seenGap.add(what + '|' + part);
                    const fromCfg = cfgOf.get(e.from);
                    errors.push({ code: 'motion-undeclared', message: `${what} changes the part ${part}, but no motion rule or still entry covers that part.`,
                        fix: `Add a motion rule ({ event | from | to, part: "${part}", token }), or a still entry ({ ..., part: "${part}", why }) to say that it snaps.`,
                        part, event: e.event, state: e.from, via: fromCfg ? fromCfg.via : [] });
                }
            }
        }
        for (const st of stills) {
            if (!stillUsed.has(st)) { err('still-stale', `The still entry ${JSON.stringify({ event: st.event, from: st.from, to: st.to })} matches no transition.`, 'Delete it, or fix its event, from and to.'); }
        }
        for (const r of component.motion || []) {
            const shown = JSON.stringify({ event: r.event, from: r.from, to: r.to, part: r.part, token: r.token });
            if (!motionUsed.has(r)) { warnings.push({ code: 'motion-dead', message: `The motion rule ${shown} matches no transition.`, fix: 'Delete it, or fix its event, from and to.' }); }
            else if (r.part && r.part !== 'root' && matchedMoving.has(r) && !worked.has(r)) {
                warnings.push({ code: 'motion-idle', message: `The motion rule ${shown} matches transitions, but the part ${r.part} never changes in them.`, fix: 'Name the part that changes, or delete the rule.' });
            }
        }

        // ---- declarations must be written, not left as a TODO
        for (const key of ['invariants', 'ignore', 'still']) {
            for (const d of component[key] || []) {
                if (/^\s*todo/i.test(d.why || '')) { err('why-todo', `A ${key} entry still has a TODO reason: ${JSON.stringify(d.never || d.event || d.to || d.from)}.`, 'Write the reason, or delete the entry.'); }
            }
        }

        // ---- anatomy, variants and accessibility
        const parts = component.parts;
        const events = new Set(a.events);
        const variantList = DSM.component && DSM.component.variantCombinations ? DSM.component.variantCombinations(component) : [null];
        const variantTag = sel => (sel ? ` [variant: ${DSM.component.variantKey(sel)}]` : '');
        const resolvedVariants = variantList.map(sel => ({
            selection: sel,
            key: sel ? DSM.component.variantKey(sel) : null,
            comp: sel && DSM.component && DSM.component.resolveVariant ? DSM.component.resolveVariant(component, sel) : component
        }));
        if (!parts) {
            err('no-parts', 'The component has no parts, so an adapter cannot draw it.', 'Add size, slots and parts (docs/spec.md, section 2).');
        } else if (DSM.contrast && (DSM.tokens && DSM.tokens.roles || (options && options.theme))) {
            const fallback = {};
            const roles = (DSM.tokens && DSM.tokens.roles && DSM.tokens.roles.roles) || {};
            for (const r of Object.keys(roles)) { fallback[r] = roles[r].fallback; }
            const known = (DSM.tokens && DSM.tokens.themes) || {};
            // The theme that the component is designed for: `theme` names a file of tokens/themes/.
            const theme = Object.assign({}, fallback);
            if (component.theme !== undefined) {
                const named = known[component.theme];
                if (!named) { err('unknown-theme', `The component names the theme ${component.theme}, which does not exist.`, 'Use a name from tokens/themes/, or remove theme.'); }
                else { Object.assign(theme, named.roles); }
            }
            Object.assign(theme, (options && options.theme) || {});
            // The other themes in which the component must pass too: `themes` of the component (names), and
            // `themes` of the options ({ name: roles }), with which a caller tests more themes.
            const palettes = [{ name: null, roles: theme }];
            const also = (name, colours) => {
                if (name !== component.theme && !palettes.some(p => p.name === name)) { palettes.push({ name, roles: Object.assign({}, fallback, colours) }); }
            };
            for (const name of list(component.themes)) {
                if (!known[name]) { err('unknown-theme', `The component names the theme ${name} in themes, which does not exist.`, 'Use a name from tokens/themes/, or remove it from themes.'); }
                else { also(name, known[name].roles); }
            }
            for (const name of Object.keys((options && options.themes) || {})) { also(name, options.themes[name]); }
            const C = DSM.contrast;
            const seenA = new Set();
            const once = (code, key, message, fix, themeName, meta) => {
                const vKey = (meta && meta.variant) || '';
                if (seenA.has(code + key + '|' + themeName + '|' + vKey)) { return; }
                seenA.add(code + key + '|' + themeName + '|' + vKey);
                err(code, message, fix);
                const last = errors[errors.length - 1];
                if (themeName) { last.theme = themeName; }
                if (meta) { Object.assign(last, meta); }
            };
            for (const rv of resolvedVariants) {
                const vComp = rv.comp;
                const vParts = vComp.parts || {};
                const surroundRole = vComp.surround || 'surface.device';
                const vSuffix = variantTag(rv.selection);
                for (const cfg of a.reachable) {
                    const actor = actorAt(machine, cfg, options);
                    if (actor.hasTag('inactive')) { continue; }
                    const sc = DSM.component.scene(vComp, actor, { variant: false });
                    let ringShown = false;
                    for (const p of palettes) {
                        const surround = p.roles[surroundRole];
                        const rgba = (role, alpha) => { const c = C.parse(p.roles[role]); c[3] = c[3] * alpha; return c; };
                        // An error in another theme names the theme, and its fix can be in the theme.
                        const the = p.name ? `In the theme ${p.name}, the` : 'The';
                        const orTheme = p.name ? `, or change the colour of the role in the theme ${p.name}` : '';
                        for (const item of sc.items) {
                            if (item.hidden) { continue; }
                            const def = vParts[item.part];
                            if (item.kind === 'text' && item.color && item.text) {
                                let bg = C.parse(surround);
                                const onto = def.on || def.in;
                                const under = onto && sc.items.find(i => i.part === onto);
                                if (under && !under.hidden && under.fill) { bg = C.over(rgba(under.fill, under.alpha), bg); }
                                const contrastMode = (options && options.contrastMode) || component.contrastMode || 'wcag';
                                if (contrastMode !== 'apca') {
                                    const r = C.ratio(p.roles[item.color], bg);
                                    if (r < 4.5) {
                                        once('contrast-text', item.part + item.color + (under && under.fill),
                                            `${the} text ${item.part} (${item.color}) has contrast ${r.toFixed(2)} on ${under && under.fill ? under.fill : surroundRole} in ${show(cfg.key)}${vSuffix}. It needs 4.5.`,
                                            `Use a text role with more contrast, or change the fill under it${orTheme}.`, p.name,
                                            Object.assign({ part: item.part, state: cfg.key, via: cfg.via }, rv.key ? { variant: rv.key } : {}));
                                    }
                                }
                                if ((contrastMode === 'apca' || contrastMode === 'both') && C.apca) {
                                    const lc = C.apca(p.roles[item.color], bg);
                                    const needLc = C.apcaMin ? C.apcaMin(item.size) : 60;
                                    if (Math.abs(lc) < needLc) {
                                        const msg = `${the} text ${item.part} (${item.color}) has APCA Lc ${lc.toFixed(1)} on ${under && under.fill ? under.fill : surroundRole} in ${show(cfg.key)}${vSuffix}. It needs |Lc| >= ${needLc}.`;
                                        const fix = `Use a text role with higher perceptual contrast, or adjust the fill under it${orTheme}.`;
                                        const meta = Object.assign({ part: item.part, state: cfg.key, via: cfg.via, apca: Math.round(lc * 10) / 10 }, rv.key ? { variant: rv.key } : {});
                                        if (contrastMode === 'apca') {
                                            once('contrast-apca', item.part + item.color + (under && under.fill), msg, fix, p.name, meta);
                                        } else {
                                            const wk = 'apca|' + item.part + item.color + (under && under.fill) + '|' + p.name + '|' + (rv.key || '');
                                            if (!seenA.has(wk)) {
                                                seenA.add(wk);
                                                warnings.push(Object.assign({ code: 'contrast-apca', message: msg, fix }, p.name ? { theme: p.name } : {}, meta));
                                            }
                                        }
                                    }
                                }
                            } else if (item.kind === 'box' && def.boundary && item.stroke) {
                                const r = C.ratio(p.roles[item.stroke], surround);
                                if (r < 3) {
                                    once('contrast-boundary', item.part + item.stroke, `${the} boundary ${item.part} (${item.stroke}) has contrast ${r.toFixed(2)} on ${surroundRole} in ${show(cfg.key)}${vSuffix}. It needs 3.`,
                                        `Use a stroke role with more contrast${orTheme}.`, p.name,
                                        Object.assign({ part: item.part, state: cfg.key, via: cfg.via }, rv.key ? { variant: rv.key } : {}));
                                }
                            } else if (item.kind === 'ring') {
                                ringShown = true;
                                const r = C.ratio(p.roles[item.stroke], surround);
                                if (r < 3) {
                                    once('contrast-focus', item.stroke, `${the} focus ring (${item.stroke}) has contrast ${r.toFixed(2)} on ${surroundRole}${vSuffix}. It needs 3.`,
                                        `Use a stroke role with more contrast${orTheme}.`, p.name,
                                        Object.assign({ part: item.part, state: cfg.key, via: cfg.via }, rv.key ? { variant: rv.key } : {}));
                                }
                            }
                        }
                    }
                    if (actor.hasTag('focused') && !ringShown) {
                        once('focus-invisible', cfg.key.split('|').find(k => /focus/.test(k)) || '', `A state with the tag focused shows no focus ring: ${show(cfg.key)}${vSuffix}.`,
                            'Add a ring part, and a look rule that shows it while the tag focused is active.', null,
                            Object.assign({ state: cfg.key, via: cfg.via }, rv.key ? { variant: rv.key } : {}));
                    }
                }
            }
        }

        // ---- layout: the content fits in every reachable state, at every viewport, with every sample text
        for (const rv of resolvedVariants) {
            const vComp = rv.comp;
            const vLaidOut = vComp.parts && DSM.layout && DSM.layout.uses(vComp) && !Object.values(vComp.parts).some(p => p.kind === 'child');
            if (!vLaidOut) { continue; }
            const sizes = [null].concat((vComp.viewports || []).map(v => ({ w: v.w, h: v.h === undefined ? vComp.size.h : v.h, name: v.name })));
            const samples = [null].concat(vComp.samples || []);
            const seenO = new Set();
            const vSuffix = variantTag(rv.selection);
            for (const cfg of a.reachable) {
                const actor = actorAt(machine, cfg, options);
                for (const size of sizes) {
                    for (const sample of samples) {
                        const sc = DSM.component.scene(vComp, actor, { variant: false, size: size ? { w: size.w, h: size.h } : undefined, slots: sample ? sample.slots : undefined });
                        for (const o of sc.overflow || []) {
                            const where = (size ? ` at the viewport ${size.name || size.w + ' x ' + size.h}` : '') + (sample ? ` with the sample ${sample.name}` : '') + vSuffix;
                            const key = o.kind + (o.part || '') + o.axis + where;
                            if (seenO.has(key)) { continue; }
                            seenO.add(key);
                            const meta = Object.assign({ part: o.part || undefined, state: cfg.key, via: cfg.via },
                                size ? { viewport: size.name || `${size.w}x${size.h}` } : {},
                                sample ? { sample: sample.name } : {},
                                rv.key ? { variant: rv.key } : {});
                            if (o.kind === 'text') {
                                warnings.push(Object.assign({ code: 'text-overflow', message: `The text ${o.part} needs about ${Math.ceil(o.need)} of width but has ${Math.floor(o.have)} in ${show(cfg.key)}${where}.`,
                                    fix: 'Let the text hug its content, give it more room (fill), or shorten the slot. The width is an estimate: confirm it in the stage.' }, meta));
                            } else {
                                warnings.push(Object.assign({ code: 'layout-overflow', message: `The content of ${o.part || 'the component'} needs ${Math.ceil(o.need)} of ${o.axis} but has ${Math.floor(o.have)} in ${show(cfg.key)}${where}.`,
                                    fix: 'Let a part fill the space and shrink, set wrap, change the mode at a breakpoint (responsive), or make the container larger.' }, meta));
                            }
                        }
                    }
                }
            }
        }

        // ---- hit-target size audit (WCAG 2.2 AA 24x24, touch 44x44)
        const targetProfile = (options && options.targetProfile) || component.targetProfile || null;
        const targetMin = (options && options.targetMin) || (targetProfile === 'touch' ? 44 : targetProfile === 'wcag-aa' ? 24 : null);
        if (targetMin && parts && (['POINTER_DOWN', 'POINTER_UP'].some(e => events.has(e)) || (component.intents || []).length)) {
            const seenT = new Set();
            for (const rv of resolvedVariants) {
                const vComp = rv.comp;
                const vParts = vComp.parts || {};
                const hitId = vComp.hit || Object.keys(vParts).find(k => vParts[k].boundary);
                if (!hitId) { continue; }
                const vSuffix = variantTag(rv.selection);
                const sizes = [null].concat((vComp.viewports || []).map(v => ({ w: v.w, h: v.h === undefined ? vComp.size.h : v.h, name: v.name })));
                for (const cfg of a.reachable) {
                    const actor = actorAt(machine, cfg, options);
                    if (actor.hasTag('inactive')) { continue; }
                    for (const size of sizes) {
                        const sc = DSM.component.scene(vComp, actor, { variant: false, size: size ? { w: size.w, h: size.h } : undefined });
                        const hitItem = sc.items.find(i => i.part === hitId && !i.hidden && i.rect);
                        if (!hitItem) { continue; }
                        const [, , w, h] = hitItem.rect;
                        if (w < targetMin || h < targetMin) {
                            const where = (size ? ` at viewport ${size.name || size.w + ' x ' + size.h}` : '') + vSuffix;
                            const k = hitId + '|' + where;
                            if (seenT.has(k)) { continue; }
                            seenT.add(k);
                            const finding = Object.assign({
                                code: 'hit-target-small',
                                message: `The interactive target ${hitId} is ${Math.round(w)}x${Math.round(h)} in ${show(cfg.key)}${where}. It needs at least ${targetMin}x${targetMin} (${targetProfile || 'custom'}).`,
                                fix: `Increase the size or minWidth/minHeight of ${hitId} to at least ${targetMin}x${targetMin}, or enlarge the hit box.`,
                                part: hitId, state: cfg.key, via: cfg.via
                            }, rv.key ? { variant: rv.key } : {});
                            if ((options && options.strictTargets) || component.targetProfile) { errors.push(finding); }
                            else { warnings.push(finding); }
                        }
                    }
                }
            }
        }

        // ---- composite child audits: dead/constant binds & focus reading order
        const childEntries = Object.entries(parts || {}).filter(([, p]) => p.kind === 'child');
        const compositeFocusOrder = [];
        if (childEntries.length) {
            const evalBind = (b, set) => {
                const on = p => set.has(p);
                const all = list(b.when).every(on);
                const some = b.any === undefined || list(b.any).some(on);
                const none = !list(b.not).some(on);
                const group = b.groups === undefined || b.groups.some(g => list(g).every(on));
                return all && some && none && group;
            };
            const activeSets = a.reachable.map(c => new Set(c.active));
            for (const [cid, def] of childEntries) {
                for (let bi = 0; bi < (def.bind || []).length; bi++) {
                    const b = def.bind[bi];
                    const hasCond = (b.when && list(b.when).length) || b.any !== undefined || (b.not && list(b.not).length) || b.groups !== undefined;
                    if (!hasCond) { continue; }
                    const hits = activeSets.filter(set => evalBind(b, set)).length;
                    if (hits === 0) {
                        warnings.push({
                            code: 'bind-dead',
                            part: cid,
                            message: `Bind #${bi + 1} on child ${cid} never holds in any reachable state of ${component.name || 'the component'}.`,
                            fix: 'Fix the when/any/not/groups condition on the bind, or remove it.'
                        });
                    } else if (hits === activeSets.length && b.otherwise !== undefined) {
                        warnings.push({
                            code: 'bind-constant',
                            part: cid,
                            message: `Bind #${bi + 1} on child ${cid} always holds, so otherwise (${b.otherwise}) never fires.`,
                            fix: 'Narrow the bind condition, or remove otherwise.'
                        });
                    }
                }
                const childComp = DSM.components && DSM.components[def.component];
                const isFocusable = childComp && ((childComp.intents || []).length > 0 || Object.values(childComp.parts || {}).some(q => q.kind === 'ring'));
                if (isFocusable && Array.isArray(def.at)) {
                    compositeFocusOrder.push({ id: cid, component: def.component, x: def.at[0], y: def.at[1], declared: compositeFocusOrder.length });
                }
            }
            if (compositeFocusOrder.length > 1) {
                // Visual reading order: row-major (bucket rows within 24px tolerance, then left-to-right)
                const visual = compositeFocusOrder.slice().sort((p, q) => (Math.abs(p.y - q.y) > 24 ? p.y - q.y : p.x - q.x));
                let inversions = 0;
                for (let i = 0; i < visual.length; i++) {
                    if (visual[i].id !== compositeFocusOrder[i].id) { inversions++; }
                }
                if (inversions > 0 && options && options.checkFocusOrder) {
                    warnings.push({
                        code: 'focus-order-mismatch',
                        message: `Composite focus order differs from visual reading order for ${inversions} child part(s): declared [${compositeFocusOrder.map(x => x.id).join(', ')}] vs visual [${visual.map(x => x.id).join(', ')}].`,
                        fix: 'Order child parts in parts{} to match top-to-bottom, left-to-right reading order.'
                    });
                }
            }
        }

        // ---- keyboard: every intent has a key
        const intents = component.intents || [];
        const handled = new Set(a.edges.map(e => e.event));
        const canPoint = ['POINTER_DOWN', 'POINTER_UP'].some(e => events.has(e));
        if (canPoint && !intents.length) {
            err('no-intents', 'The machine takes pointer events, but the component declares no intents.', 'Add intents: { name, pointer: [events], keyboard: [events] } that say what the pointer does and how the keyboard does it.');
        }
        for (const it of intents) {
            if (!(it.keyboard || []).length) { err('no-keyboard', `The intent ${it.name} has no keyboard event.`, 'Add a keyboard event to the machine, and to the intent.'); }
            for (const e of it.keyboard || []) {
                if (/^POINTER_/.test(e)) { err('keyboard-is-pointer', `The intent ${it.name} names the pointer event ${e} as a keyboard event.`, 'Use a KEY_ event.'); continue; }
                if (!handled.has(e)) { err('keyboard-dead', `The keyboard event ${e} of the intent ${it.name} is handled in no reachable state.`, 'Add a transition for it, or fix the name.'); continue; }
                const bad = a.edges.find(x => x.event === e && !actorAt(machine, cfgOf.get(x.from), options).hasTag('focused') && !actorAt(machine, cfgOf.get(x.to), options).hasTag('focused'));
                if (bad) {
                    const badCfg = cfgOf.get(bad.from);
                    errors.push({ code: 'keyboard-unfocused', message: `The keyboard event ${e} acts in a state without focus: ${show(bad.from)}.`,
                        fix: 'Add a guard { "type": "in", "params": { "state": "focus.focused" } }, or put the transition in the focused state. (A key event may act without focus only if it moves the component into focus.)',
                        event: e, state: bad.from, via: badCfg ? badCfg.via : [] });
                }
                if (!(component.keys || []).some(k => k.event === e)) { err('key-unbound', `The keyboard event ${e} has no key in keys.`, 'Add { "key": "...", "event": "' + e + '" } to keys.'); }
            }
            for (const e of it.pointer || []) {
                if (!handled.has(e)) { err('pointer-dead', `The pointer event ${e} of the intent ${it.name} is handled in no reachable state.`, 'Add a transition for it, or fix the name.'); }
            }
        }
        // ---- a11y: the role has its states, each state changes, and the control has a name in every state
        const ax = component.a11y;
        const A = DSM.component && DSM.component.A11Y;
        if (ax && A && A.roles.indexOf(ax.role) >= 0) {
            const mapped = ax.states || {};
            for (const s of A.needs[ax.role] || []) {
                if (mapped[s] === undefined) { err('a11y-state-missing', `The role ${ax.role} needs the state ${s}, and a11y.states does not have it.`, `Add "${s}" to a11y.states, with the state of the machine in which the control is ${s}.`); }
            }
            const active = (cfg, when) => list(when).every(p => cfg.key.split('|').some(k => k === p || k.indexOf(p + '.') === 0));
            for (const s of Object.keys(mapped)) {
                if (A.only[s] && A.only[s].indexOf(ax.role) < 0) { err('a11y-state-unsupported', `The role ${ax.role} cannot have the state ${s}. The roles that can: ${A.only[s].join(', ')}.`, `Remove "${s}" from a11y.states, or change the role.`); }
                const on = a.reachable.filter(cfg => active(cfg, mapped[s])).length;
                if (on === 0 || on === a.reachable.length) {
                    err('a11y-state-constant', `The state ${s} of a11y is ${on ? 'always' : 'never'} true: ${list(mapped[s]).join(' + ')} is ${on ? 'active in every reachable combination' : 'active in no reachable combination'}.`,
                        'Name the state of the machine that changes it, or remove the entry.');
                }
            }
            // The name: the text of the label slot, or (for a role that takes its name from its content) a text that the control shows.
            const slotText = k => { const v = (component.slots || {})[k]; return v === undefined || v === null ? '' : String(v).trim(); };
            if (ax.label !== undefined) {
                if (!slotText(ax.label)) { err('a11y-no-name', `The slot ${ax.label}, which is the name of the control, is empty.`, 'Give the slot a text.'); }
            } else if (A.named.indexOf(ax.role) < 0) {
                err('a11y-no-name', `The role ${ax.role} does not get its name from the text that it shows, and a11y has no label.`, 'Add a11y.label: the slot that holds the name.');
            } else if (parts) {
                for (const cfg of a.reachable) {
                    const sc = DSM.component.scene(component, actorAt(machine, cfg, options));
                    if (sc.items.some(i => i.kind === 'text' && !i.hidden && String(i.text || '').trim())) { continue; }
                    errors.push({ code: 'a11y-no-name', message: `The ${ax.role} shows no text in ${show(cfg.key)}, so it has no name there.`,
                        fix: 'Add a11y.label (the slot that holds the name), or show a text in that state.', state: cfg.key, via: cfg.via });
                    break;
                }
            }
        }

        // ---- stories: named states for a person to look at
        const stories = component.stories || [];
        if (!stories.length) { warnings.push({ code: 'no-stories', message: 'The component has no stories, so a review page has nothing to name.', fix: 'Add stories: [{ name, why, state: [paths] }] for the states that a designer must see.' }); }
        const storyNames = new Set();
        for (const st of stories) {
            if (storyNames.has(st.name)) { err('story-duplicate', `Two stories are named ${st.name}.`, 'Give each story its own name.'); }
            storyNames.add(st.name);
            if (!resolveStory(a, st)) { err('story-unreachable', `The story ${st.name} names states that no reachable combination has together: ${list(st.state).join(' + ')}.`, 'Fix the state paths, or delete the story.'); }
            for (const id of Object.keys(st.children || {})) {
                const part = (component.parts || {})[id];
                const child = part && DSM.components && DSM.components[part.component];
                if (!child) { continue; }
                const sub = explore(DSM.createMachine(child.machine));
                if (!resolveStory(sub, { state: st.children[id] })) { err('story-unreachable', `The story ${st.name} names states of ${id} that no reachable combination of ${part.component} has together: ${st.children[id].join(' + ')}.`, 'Fix the state paths, or delete the story.'); }
            }
        }
        for (const k of component.keys || []) {
            const live = a.edges.some(e => e.event === k.event && (k.when === undefined || list(k.when).every(p => new Set(cfgOf.get(e.from).active).has(p))));
            if (!live) { err('key-dead', `The key ${JSON.stringify(k.key)} for ${k.event}${k.when ? ' when ' + list(k.when).join(' + ') : ''} never does anything: no reachable state accepts the event there.`, 'Fix the event or the when, or delete the binding.'); }
        }
        // The written entries that cover only pairs whose reason the machine shows: they can go.
        const derivedPair = new Set(derived.map(d => d.from + '>' + d.event));
        const derivable = ignores.filter(ig => {
            const pairs = a.ignored.filter(x => list(ig.event).includes(x.event) && covers(ig.when, new Set(cfgOf.get(x.from).active)));
            return pairs.length > 0 && pairs.every(x => derivedPair.has(x.from + '>' + x.event) || derivedReason(machine, new Set(cfgOf.get(x.from).active), x.event));
        });
        return { errors, warnings, audit: a, derived, derivable };
    }

    // For the ignored (state, event) pairs that no `ignore` entry covers: a
    // short list of entries that would cover them, each with a TODO reason. An
    // entry is safe: the machine ignores the event in every state that it
    // matches. Write the reasons, then run the check again.
    function suggestIgnores(component, options) {
        const a = audit(component, options);
        const list = v => (v === undefined ? [] : [].concat(v));
        const ignoredPair = new Set(a.ignored.map(x => x.from + '>' + x.event));
        const declared = (component.ignore || []);
        const activeOf = new Map(a.reachable.map(c => [c.key, new Set(c.active)]));
        const out = [];
        for (const event of a.events) {
            let todo = a.ignored.filter(x => x.event === event && !declared.some(ig => list(ig.event).includes(event) && list(ig.when).every(p => activeOf.get(x.from).has(p)))
                && !derivedReason(a.machine, activeOf.get(x.from), event)).map(x => x.from);
            const safe = when => a.reachable.every(c => !when.every(p => activeOf.get(c.key).has(p)) || ignoredPair.has(c.key + '>' + event));
            const covers = when => todo.filter(k => when.every(p => activeOf.get(k).has(p)));
            while (todo.length) {
                const paths = new Set();
                for (const k of todo) { for (const p of activeOf.get(k)) { paths.add(p); } }
                let best = null;
                const consider = when => {
                    if (!safe(when)) { return; }
                    const n = covers(when).length;
                    if (n && (!best || n > best.n || (n === best.n && when.length < best.when.length))) { best = { when, n }; }
                };
                for (const p of paths) { consider([p]); }
                if (!best) { for (const p of paths) { for (const q of paths) { if (p < q) { consider([p, q]); } } } }
                if (!best) { const k = todo[0]; best = { when: k.split('|'), n: 1 }; }
                const done = new Set(covers(best.when));
                out.push({ event, when: best.when.length === 1 ? best.when[0] : best.when, why: 'TODO: say why the machine ignores ' + event + ' here' });
                todo = todo.filter(k => !done.has(k));
            }
        }
        return out;
    }

    // The shortest list of events that takes the machine from one reachable
    // combination to another (or to any one of several). [] when it is already
    // there; null when no path exists. Host events are events too: a route that
    // needs SUBMIT_OK includes it, and the caller decides how to send it.
    function route(result, fromKey, toKeys) {
        const goals = new Set([].concat(toKeys));
        if (goals.has(fromKey)) { return []; }
        const out = new Map();
        for (const e of result.edges) { if (e.from !== e.to) { if (!out.has(e.from)) { out.set(e.from, []); } out.get(e.from).push(e); } }
        const seen = new Map([[fromKey, null]]);
        const queue = [fromKey];
        while (queue.length) {
            const k = queue.shift();
            for (const e of out.get(k) || []) {
                if (seen.has(e.to)) { continue; }
                seen.set(e.to, { from: k, event: e.event });
                if (goals.has(e.to)) {
                    const events = [];
                    for (let at = e.to; seen.get(at); at = seen.get(at).from) { events.unshift(seen.get(at).event); }
                    return events;
                }
                queue.push(e.to);
            }
        }
        return null;
    }

    // A story is a named state that a designer cares about: { name, why?, state: [paths] }.
    // It names some of the states, not all of them. This gives the reachable
    // combination that has all of them and is nearest to the start.
    function resolveStory(result, story) {
        const want = [].concat(story.state || []);
        const hits = result.reachable.filter(c => want.every(p => c.active.includes(p)));
        hits.sort((x, y) => x.via.length - y.via.length);
        return hits[0] || null;
    }

    // For the combinations that no event reaches and no invariant explains: a
    // short list of invariants (pairs of states that never occur together, or a
    // single state that is never reached) that would explain them, each with a
    // TODO reason. An invariant is safe: no reachable combination has all of its states.
    function suggestInvariants(component, options) {
        const a = audit(component, options);
        const machine = a.machine;
        const list = v => (v === undefined ? [] : [].concat(v));
        const setOf = key => {
            const out = new Set();
            for (const p of key.split('|')) { out.add(p); for (const anc of machine.node(p).ancestors()) { if (anc.parent) { out.add(anc.path.join('.')); } } }
            return out;
        };
        const reachable = a.reachable.map(c => new Set(c.active));
        const declared = component.invariants || [];
        let todo = a.unreachable.filter(k => { const set = setOf(k); return !declared.some(inv => list(inv.never).every(p => set.has(p))); });
        const out = [];
        const safe = when => reachable.every(set => !when.every(p => set.has(p)));
        while (todo.length) {
            const sets = todo.map(setOf);
            const paths = Array.from(new Set([].concat(...sets.map(x => Array.from(x))))).sort();
            const covers = when => sets.filter(x => when.every(p => x.has(p))).length;
            let best = null;
            const consider = when => {
                if (!safe(when)) { return; }
                const n = covers(when);
                if (n && (!best || n > best.n || (n === best.n && when.length < best.when.length))) { best = { when, n }; }
            };
            for (const p of paths) { consider([p]); }
            for (let i = 0; i < paths.length; i++) { for (let j = i + 1; j < paths.length; j++) { consider([paths[i], paths[j]]); } }
            if (!best) { best = { when: todo[0].split('|'), n: 1 }; }
            out.push({ never: best.when, why: 'TODO: say why these states never occur together' });
            todo = todo.filter(k => { const set = setOf(k); return !best.when.every(p => set.has(p)); });
        }
        return out;
    }

    // Interactive statechart debugger graph for a component:
    //   nodes: [{ key, label, depth, via, active, stories, twinGroup, ignoredCount }]
    //   edges: [{ from, to, event, motionTokens, selfLoop }]
    function graph(component, options) {
        const machine = DSM.createMachine(component.machine);
        const a = audit(component, options);
        const cfgOf = new Map(a.reachable.map(c => [c.key, c]));
        const twinGroupOf = new Map();
        a.twins.forEach((group, idx) => { for (const k of group) { twinGroupOf.set(k, idx); } });
        const ignoredCount = new Map();
        for (const ig of a.ignored) { ignoredCount.set(ig.from, (ignoredCount.get(ig.from) || 0) + 1); }
        const storyMap = new Map();
        for (const st of component.stories || []) {
            const hit = resolveStory(a, st);
            if (!hit) { continue; }
            if (!storyMap.has(hit.key)) { storyMap.set(hit.key, []); }
            storyMap.get(hit.key).push(st.name);
        }
        const nodes = a.reachable.map(c => ({
            key: c.key,
            label: c.atomics.map(p => p.split('.').pop()).join(' · '),
            depth: c.via.length,
            via: c.via,
            active: c.active,
            stories: storyMap.get(c.key) || [],
            twinGroup: twinGroupOf.has(c.key) ? twinGroupOf.get(c.key) : null,
            ignoredCount: ignoredCount.get(c.key) || 0
        }));
        const edges = a.edges.map(e => {
            let motionTokens = [];
            if (e.from !== e.to && cfgOf.has(e.from)) {
                const actor = actorAt(machine, cfgOf.get(e.from), options);
                actor.send(e.event);
                motionTokens = DSM.component.motionFor(component, actor).map(m => m.part === 'root' ? m.token : `${m.part}:${m.token}`);
            }
            return { from: e.from, to: e.to, event: e.event, motionTokens, selfLoop: e.from === e.to };
        });
        return { nodes, edges, productCount: a.product.length, unreachableCount: a.unreachable.length };
    }

    DSM.explore = explore;
    DSM.explore.product = product;
    DSM.explore.actorAt = actorAt;
    DSM.explore.audit = audit;
    DSM.explore.check = check;
    DSM.explore.graph = graph;
    DSM.explore.route = route;
    DSM.explore.resolveStory = resolveStory;
    DSM.explore.suggestIgnores = suggestIgnores;
    DSM.explore.derivedReason = derivedReason;
    DSM.explore.suggestInvariants = suggestInvariants;
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('./component.js') : {}));

if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
