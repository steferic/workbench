/* Shared page anatomy and provenance. No filesystem or clock. */
(function(root){
    'use strict';
    const labels={page:'Page',component:'Component',base:'Base component',bespoke:'Page only',primitive:'Definition part'};
    function kind(c){if(c.category==='page')return 'page';if(c.category==='base')return 'base';return ['component','device','camera-node'].includes(c.category)||Object.values(c.parts||{}).some(p=>p.kind==='child')?'component':'base';}
    function geometry(p,all){return p.kind==='child'?[...(p.at||[0,0]),...(p.size||[all[p.component]?.size.w||100,all[p.component]?.size.h||40])]:p.rect;}
    function inspect(name,all,origins={},boards=[],system={},runtime={}){
        const definitions={};
        for(const c of Object.values(all))for(const [id,p]of Object.entries(c.parts||{}))if(p.kind==='child'){(definitions[p.component]||=[]).push({component:c.name,part:id});for(const [slot,name]of Object.entries(p.content||{}))(definitions[name]||=[]).push({component:c.name,part:id+'/'+slot});}
        const uses=n=>({definitions:definitions[n]||[],boards:boards.filter(b=>b.component===n).map(b=>({id:b.id,name:b.name}))});
        const page=all[name]?.category==='page'?name:null;
        const duplicates=new Map();
        function walk(n,prefix='',trail=[],content={}){
            if(!all[n]||trail.includes(n)||trail.length>8)return [];
            const c=all[n];
            return Object.entries(c.parts||{}).map(([id,p])=>{
                const path=prefix?prefix+'/'+id:id,target=content[id]||p.component,child=p.kind==='child'?all[target]:null;
                const local=!!page&&(n===page||c.composition?.owner===page);
                const owned=child?.composition?.owner===page&&!!page;
                const type=child?(owned?'bespoke':kind(child)):(local?'bespoke':'primitive');
                const matching=(system.componentLooks?.[child?.name||n]||[]).length+Object.entries(system.componentLooks||{}).filter(([key])=>key.endsWith('*')&&(child?.name||n).startsWith(key.slice(0,-1))).reduce((a,[,v])=>a+v.length,0);
                const node={path,id,kind:p.kind,type,label:labels[type],component:child?.name||n,owner:n,source:origins[child?.name||n]||null,editable:local&&id!=='body',group:owned,contentSlot:!!p.contentSlot,contentOverride:!!content[id],layout:p.layout||{},geometry:runtime.rects?.[path]||geometry(p,all),references:uses(child?.name||n),lookOverrides:Object.values(p.overrides||{}).reduce((sum,v)=>sum+Object.keys(v).length,0),contentOverrides:Object.keys(p.content||{}),overrides:Object.keys(p.slots||{}),systemOverrides:matching,children:child?walk(child.name,path,[...trail,n],p.content||{}):[]};
                if(local&&id!=='body'&&!child){const signature=JSON.stringify([p.kind,p.type,p.radius,c.slots?.[p.slot],(c.look||[]).filter(r=>r.part===id).map(r=>({when:r.when,set:r.set}))]);if(!duplicates.has(signature))duplicates.set(signature,[]);duplicates.get(signature).push(path);}
                return node;
            });
        }
        const nodes=walk(name),flat=[];const flatten=ns=>ns.forEach(n=>{flat.push(n);flatten(n.children);});flatten(nodes);
        // Count composition boundaries, not every primitive inside a shared control.
        const owned=flat.filter(n=>n.editable),shared=owned.filter(n=>['component','base'].includes(n.type));
        return {component:name,type:kind(all[name]||{}),source:origins[name]||null,references:uses(name),nodes,summary:{shared:shared.length,bespoke:owned.filter(n=>n.type==='bespoke').length,slotOverrides:shared.filter(n=>n.overrides.length).length,repeatedBespoke:[...duplicates.values()].filter(v=>v.length>1)}};
    }
    const api={kind,geometry,inspect,labels};if(typeof module==='object'&&module.exports)module.exports=api;else root.CanvasComposition=api;
})(typeof globalThis==='object'?globalThis:this);
