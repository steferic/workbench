/* Saved page scenarios use existing child stories and host inputs. No clock. */
(function(root){
    'use strict';
    function target(inst,path){if(!path)return inst;return inst.child(path);}
    function story(DSM,inst,name,send){
        const definition=typeof name==='object'?name:(inst.component.stories||[]).find(s=>s.name===name);if(!definition)throw Error('Unknown story '+name+' on '+inst.component.name);
        const graph=DSM.explore(inst.machine),goal=DSM.explore.resolveStory(graph,definition),from=inst.actor.atomics().map(n=>n.path.join('.')).sort().join('|'),route=goal&&DSM.explore.route(graph,from,goal.key);
        if(!goal||route===null)throw Error('Unreachable story '+name);for(const event of route)send(event);
        for(const [path,state]of Object.entries(definition.children||{})){
            const child=inst.child(path);if(!child)throw Error('Missing story child '+path);const g=DSM.explore(child.machine),to=DSM.explore.resolveStory(g,{state}),key=child.actor.atomics().map(n=>n.path.join('.')).sort().join('|'),events=to&&DSM.explore.route(g,key,to.key);if(!to||events===null)throw Error('Unreachable child story '+path);for(const event of events)inst.sendTo(path,event);
        }
    }
    function validate(inst,scenario){
        if(!scenario||typeof scenario.name!=='string'||!scenario.name.trim()||scenario.name.length>80)throw Error('Scenario needs a name');
        if(typeof scenario.why!=='string'||scenario.why.trim().length<8)throw Error('Explain what the scenario demonstrates');
        if(!scenario.targets||typeof scenario.targets!=='object'||Array.isArray(scenario.targets))throw Error('Scenario targets must be a map');
        for(const [path,value]of Object.entries(scenario.targets)){
            const child=target(inst,path),keys=path.split('/'),id=keys.pop(),owner=keys.length?inst.child(keys.join('/')):inst;
            if(!child&&!owner?.component.parts[id])throw Error('Unknown scenario target: '+path);
            for(const key of Object.keys(value))if(!['story','slots','values','hidden'].includes(key))throw Error('Unknown fixture property: '+key);
            if(value.story!==undefined&&!child?.component.stories?.some(s=>s.name===value.story))throw Error('Unknown target story: '+path);
            if(path===''&&value.hidden!==undefined)throw Error('Hide a child, not the page root');
            if(value.hidden!==undefined&&typeof value.hidden!=='boolean')throw Error('Visibility must be boolean');
            for(const [key,v]of Object.entries(value.slots||{}))if(!child||!Object.hasOwn(child.component.slots||{},key)||typeof v!=='string')throw Error('Unknown fixture text slot: '+key);
            for(const [key,v]of Object.entries(value.values||{})){const range=child?.component.values?.[key];if(!range||!Number.isFinite(v)||v<range.min||v>range.max)throw Error('Fixture value outside its declared range: '+key);}
        }
    }
    function options(scenario){
        const out={slots:{},values:{},visibility:{}};
        const set=(key,path,value)=>{let at=out[key];const ids=path.split('/').filter(Boolean);for(const id of ids.slice(0,-1))at=at[id]||(at[id]={});if(ids.length)at[ids.at(-1)]=value;else Object.assign(at,value);};
        for(const [path,v]of Object.entries(scenario?.targets||{}).sort(([a],[b])=>b.split('/').length-a.split('/').length)){if(v.slots)set('slots',path,v.slots);if(v.values)set('values',path,v.values);if(v.hidden!==undefined)set('visibility',path,!v.hidden);}
        return out;
    }
    function apply(DSM,inst,scenario){
        if(!scenario)return;validate(inst,scenario);
        // Parents before descendants: a child fixture can refine a parent's story.
        for(const [path,v]of Object.entries(scenario.targets).sort(([a],[b])=>a.split('/').length-b.split('/').length))if(v.story)story(DSM,target(inst,path),v.story,e=>path?inst.sendTo(path,e):inst.send(e));
    }
    const api={validate,options,apply,story};if(typeof module==='object'&&module.exports)module.exports=api;else root.CanvasScenarios=api;
})(typeof globalThis==='object'?globalThis:this);
