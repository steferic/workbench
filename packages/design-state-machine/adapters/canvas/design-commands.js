'use strict';
const DSM=require('../../index'),Cache=require('../../tools/cache'),System=require('./system'),Scenarios=require('./scenarios'),Preview=require('./preview');
const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
function validate(store,next,names){
    const all={...store.components,...next.componentEdits};
    for(const system of Object.values(next.systems)){
        const themed=Object.fromEntries(Object.entries(all).map(([key,c])=>[key,System.component(c,system)]));
        System.withSystem(DSM,DSM.tokens,system,themed,()=>{
            for(const name of names){const errors=DSM.component.validate(themed[name]);assert(!errors.length,errors.join('\n'));const check=Cache.checked(DSM,themed[name]);assert(!check.errors.length,check.errors.map(e=>e.message).join('\n'));const walk=inst=>{if(Object.keys(inst.overrides).length){const r=DSM.explore.check(inst.component);assert(!r.errors.length,r.errors.map(e=>e.message).join('\n'));}for(const child of Object.values(inst.children))walk(child);};walk(DSM.instance(themed[name]));}
            for(const page of Object.values(themed).filter(c=>c.scenarios?.length))for(const scenario of page.scenarios){const inst=DSM.instance(page);Scenarios.apply(DSM,inst,scenario);const scene=inst.scene(Scenarios.options(scenario));assert(scene.items.every(p=>!p.rect||p.rect.every(Number.isFinite)),'Scenario has invalid geometry');}
        });
    }
}
function apply(store,next,c){
    const all={...store.components,...next.componentEdits},board=next.document.boards.find(b=>b.id===c.nodeId),changed=new Set();
    assert(board?.kind==='component','Choose a component board');const root=all[board.component],page=root.name;
    const edit=name=>{if(!changed.has(name)){all[name]=structuredClone(all[name]);next.componentEdits[name]=all[name];changed.add(name);}return all[name];};
    const container=path=>{let name=page;for(const key of (path||'').split('/').filter(Boolean)){const p=all[name]?.parts[key];assert(p?.kind==='child'&&all[p.component]?.composition?.owner===page,'Open the shared definition to edit its structure');name=p.component;}return edit(name);};
    const locate=path=>{const keys=String(path||'').split('/'),key=keys.pop(),owner=container(keys.join('/')),part=owner.parts[key];assert(part,'Unknown item');return {owner,key,part};};
    if(c.type==='set_layout'){
        const owner=container(c.path);assert(c.layout&&typeof c.layout==='object'&&!Array.isArray(c.layout),'Layout must be an object');owner.layout=structuredClone(c.layout);
    }else if(c.type==='set_item_constraints'){
        const {part}=locate(c.path);assert(!part.boundary,'The background follows the container');assert(c.constraints&&typeof c.constraints==='object'&&!Array.isArray(c.constraints),'Constraints must be an object');part.layout=structuredClone(c.constraints);
    }else if(c.type==='expose_content_slot'){
        const {part,owner,key}=locate(c.path);assert(part.kind==='child'&&!(part.bind||[]).length,'A content slot must be an unbound child');assert(typeof c.enabled==='boolean','Use a boolean');part.contentSlot=c.enabled;
        if(!c.enabled)for(const def of Object.values(all))for(const p of Object.values(def.parts))if(p.component===owner.name&&Object.hasOwn(p.content||{},key))throw Error('This slot is in use; reset its content overrides first');
    }else if(c.type==='set_instance_content'){
        const {part}=locate(c.path);assert(part.kind==='child','Choose a component instance');const slot=all[part.component]?.parts[c.slot];assert(slot?.contentSlot,'Unknown content slot');part.content={...part.content};
        if(c.component===null)delete part.content[c.slot];else{assert(all[c.component]&&!all[c.component].composition?.owner&&all[c.component].category!=='page','Choose a shared definition');part.content[c.slot]=c.component;}
    }else if(c.type==='set_instance_override'||c.type==='reset_instance_override'){
        const {part}=locate(c.path);assert(part.kind==='child','Choose a linked component instance');
        const inst=DSM.instance(all[part.component],{resolve:n=>all[n],content:part.content}),keys=String(c.part||'').split('/'),id=keys.pop(),target=keys.length?inst.child(keys.join('/')):inst;assert(target?.component.parts[id],'Unknown instance part');
        const allowed=['fill','stroke','text','radius','width','alpha','hidden','dx','dy'];assert(allowed.includes(c.property),'Unsupported look property');
        part.overrides=structuredClone(part.overrides||{});const look=part.overrides[c.part]||(part.overrides[c.part]={});
        if(c.type==='reset_instance_override')delete look[c.property];else{
            const v=c.value;
            if(['fill','stroke','text'].includes(c.property))assert(v===null||DSM.tokens.roles.roles[v],'Use a colour role');
            else if(c.property==='radius')assert(Object.hasOwn(DSM.tokens.scale.radius,v),'Use a radius token');
            else if(c.property==='hidden')assert(typeof v==='boolean','Hidden must be boolean');
            else assert(Number.isFinite(v)&&Math.abs(v)<=10000&&(c.property!=='alpha'||v>=0&&v<=1),'Use a valid numeric value');look[c.property]=v;
        }
        if(!Object.keys(look).length)delete part.overrides[c.part];
    }else if(c.type==='set_page_scenario'){
        assert(root.category==='page','Choose a page');const def=edit(page),scenario=structuredClone(c.scenario);def.scenarios=def.scenarios||[];const i=def.scenarios.findIndex(s=>s.name===scenario.name);if(i<0)def.scenarios.push(scenario);else def.scenarios[i]=scenario;
    }else if(c.type==='delete_page_scenario'){
        assert(root.category==='page','Choose a page');edit(page).scenarios=(root.scenarios||[]).filter(s=>s.name!==c.name);for(const b of next.document.boards)if(b.component===page&&b.scenario===c.name)delete b.scenario;
    }else if(c.type==='set_page_scenario_preview'){
        assert(root.category==='page','Choose a page');assert(c.name===null||root.scenarios?.some(s=>s.name===c.name),'Unknown scenario');if(c.name===null)delete board.scenario;else board.scenario=c.name;
    }else if(c.type==='set_page_viewport'){
        assert(root.category==='page','Choose a page');if(c.width===null)delete board.viewport;else{assert([c.width,c.height].every(n=>Number.isFinite(n)&&n>=16&&n<=10000),'Viewport size must be between 16 and 10000');board.viewport={w:c.width,h:c.height};}
    }else throw Error('Unknown design command');
    // Runtime expansion also checks cycles introduced through content slots.
    for(const name of changed)DSM.instance(all[name],{resolve:n=>all[n]});
    validate(store,next,changed);
    const parts=next.document.selectionPart;if(parts?.boardId===board.id){try{require('./context').resolvePart(all,board.component,parts.path);}catch{next.document.selectionPart=null;}}
    return {};
}
module.exports={apply,validate};
