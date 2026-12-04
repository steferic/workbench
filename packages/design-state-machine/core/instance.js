// design-state-machine: instances.
//
// A component is data. An instance is a component that runs: an actor for its
// machine, and an instance for each of its children (parts of kind "child").
// Every child has a machine of its own, so a device of 20 widgets does not need
// one machine for the product of their states. The parent drives its children
// with `bind` entries, and the widgets are designed and checked one by one.
//
//   const inst = DSM.instance(DSM.components.lfo);
//   inst.send('HOLD.TOGGLE');            the parent's machine; the binds follow
//   inst.sendTo('rate', 'POINTER_DOWN'); a child's machine
//   inst.scene({ slots, values, data })  the parent's parts and every child's, in one list
//   inst.motionFor()                     the motion rules of what changed since the last call
//
// A bind is { when?: [parent states], any?: [parent states], not?: [parent states], groups?: [[parent states], ...],
// send?: EVENT, otherwise?: EVENT,
// slot?: { name: text }, otherwiseSlot?: { name: text } }.
// The bind holds when every state of `when` is active, and one of `any` is (if it is
// given), and none of `not` is, and every state of at least one list of `groups` is (an OR of
// ANDs, if it is given). When it holds the child gets `send`; else it gets `otherwise`. An event that the child cannot
// take in its state is skipped. Later binds win, and an empty `when` is always true.
var DSM = (function (DSM) {
    'use strict';

    const quiet = () => new Proxy({}, { get: () => () => {} });
    const pass = () => new Proxy({}, { get: () => () => true });
    const list = v => (v === undefined ? [] : [].concat(v));

    function instance(component, options, depth) {
        const o = options || {};
        const level = depth || 0;
        if (level > 8) { throw new Error(`instance: ${component.name} nests deeper than 8 levels (a cycle?)`); }
        const resolve = o.resolve || (name => DSM.components && DSM.components[name]);
        const sourceComponent = component;
        if (o.variant && DSM.component && DSM.component.resolveVariant) {
            component = DSM.component.resolveVariant(component, o.variant);
        } else if (component.defaultVariants && o.variant !== false && DSM.component && DSM.component.resolveVariant) {
            component = DSM.component.resolveVariant(component);
        }
        if (o.content && Object.keys(o.content).length) {
            component = Object.assign({}, component, {parts:Object.assign({},component.parts)});
            for (const [slot,target] of Object.entries(o.content)) {
                const part=component.parts[slot];
                if (!part || part.kind!=='child' || !part.contentSlot || (part.bind||[]).length) throw new Error('Unknown or bound content slot: '+slot);
                if (!resolve(target)) throw new Error('Unknown slot component: '+target);
                component.parts[slot]=Object.assign({},part,{component:target,fit:'contain'});
            }
        }
        const ownOverrides=Object.entries(o.overrides||{}).filter(([key])=>!key.includes('/'));
        if(ownOverrides.length){
            for(const [key]of ownOverrides)if(!component.parts[key])throw new Error('Unknown override part: '+key);
            component=Object.assign({},component,{look:[...(component.look||[]),...ownOverrides.map(([part,set])=>({part,set}))]});
        }
        const impl = o.impl || { actions: quiet(), guards: pass() };
        const machine = DSM.createMachine(component.machine, impl);
        const inst = {
            component, sourceComponent, overrides:o.overrides||{}, machine,
            actor: o.actor || machine.start(),
            children: {},
            _boundSlots: {},
            _parentDirty: true,
            _dirtyKids: new Set()
        };
        const parts = component.parts || {};
        for (const name of Object.keys(parts)) {
            if (parts[name].kind !== 'child') { continue; }
            const child = resolve(parts[name].component);
            if (!child) { throw new Error(`instance: ${component.name} has a child ${name} of unknown component ${parts[name].component}`); }
            const inherited=Object.fromEntries(Object.entries(o.overrides||{}).filter(([key])=>key.startsWith(name+'/')).map(([key,value])=>[key.slice(name.length+1),value]));
            const overrides=Object.assign({},parts[name].overrides||{});
            for(const [key,value]of Object.entries(inherited))overrides[key]=Object.assign({},overrides[key]||{},value);
            inst.children[name] = instance(child, { resolve, impl: o.impl, content:parts[name].content, overrides, variant: parts[name].variant }, level + 1);
        }

        function syncBinds() {
            for (const name of Object.keys(inst.children)) {
                for (const b of parts[name].bind || []) {
                    const on = p => inst.actor.matches(p);
                    const all = list(b.when).every(on);
                    const some = b.any === undefined || list(b.any).some(on);
                    const none = !list(b.not).some(on);
                    const group = b.groups === undefined || b.groups.some(g => list(g).every(on));
                    const holds = all && some && none && group;
                    const event = holds ? b.send : b.otherwise;
                    if (event && inst.children[name].actor.can(event)) { inst.children[name].send(event); inst._dirtyKids.add(name); }
                    // A bind may also set the text of a child: { slot: { label: "Remap" }, otherwiseSlot: { label: "Mod" } }.
                    const text = holds ? b.slot : b.otherwiseSlot;
                    if (text) { inst._boundSlots[name] = Object.assign({}, inst._boundSlots[name], text); }
                }
            }
        }

        inst.send = function (event) { inst.actor.send(event); inst._parentDirty = true; syncBinds(); return inst; };
        inst.sendTo = function (path, event) {
            const ids = String(path).split('/');
            let at = inst;
            const trail = [];
            for (const id of ids) {
                if (!at.children[id]) { throw new Error(`instance: ${at.component.name} has no child ${id}`); }
                trail.push([at, id]);
                at = at.children[id];
            }
            at.send(event);
            for (const [parent, id] of trail) { parent._dirtyKids.add(id); }
            return inst;
        };
        inst.can = event => inst.actor.can(event);
        inst.matches = path => inst.actor.matches(path);
        inst.child = path => String(path).split('/').reduce((at, id) => at && at.children[id], inst);

        inst.measure = function(scale, options) {
            const opts=options||{};
            if(!component.layout){
                const frame=component.frame&&component.parts[component.frame];
                if(frame){const look=DSM.component.look(component,inst.actor)[component.frame]||{},rect=look.rect||frame.rect;if(rect)return {w:rect[2],h:rect[3]};}
                return component.size;
            }
            const intrinsic=Object.fromEntries(Object.entries(inst.children).map(([key,child])=>[key,child.measure(scale,{visibility:opts.visibility?.[key]})]));
            const looks=DSM.component.look(component,inst.actor),hidden=Object.fromEntries(Object.entries(looks).map(([key,l])=>[key,l.hidden===true]));
            return DSM.layout.solve(component,{scale,intrinsic,hidden,visibility:opts.visibility}).intrinsic;
        };
        inst.scene = function (opts) { return DSM.component.scene(component, inst.actor, Object.assign({}, opts, { children: inst.children, boundSlots: inst._boundSlots })); };

        // The motion rules for what changed since the last call. A rule of a
        // child names its part as "child/part", and a rule for the whole child
        // names just "child".
        inst.motionFor = function () {
            // The rules of the children come first, and those of the parent last: the parent knows the whole
            // change (a panel that opens moves a strip that is also changing state), so its rule for a part wins.
            const rules = [];
            for (const id of inst._dirtyKids) {
                for (const r of inst.children[id].motionFor()) {
                    const part = r.part === 'root' ? id : id + '/' + r.part;
                    rules.push(Object.assign({}, r, { part }));
                }
            }
            if (inst._parentDirty) { rules.push(...DSM.component.motionFor(component, inst.actor)); }
            inst._parentDirty = false;
            inst._dirtyKids.clear();
            return rules;
        };
        // Start again with nothing changed, for a first scene.
        inst.settle = function () { inst._parentDirty = false; inst._dirtyKids.clear(); for (const id of Object.keys(inst.children)) { inst.children[id].settle(); } return inst; };

        syncBinds();
        return inst;
    }

    DSM.instance = instance;
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('./component.js') : {}));

if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
