/* Shared preview preparation for canvas, export, scenarios and inspection. */
(function(root){
    'use strict';
    const Scenarios=typeof module==='object'?require('./scenarios'):root.CanvasScenarios;
    const Properties=typeof module==='object'?require('./property-sources'):root.CanvasPropertySources;
    function scenario(component,board){return (component.scenarios||[]).find(s=>s.name===board.scenario);}
    function prepare(DSM,inst,board){const s=scenario(inst.component,board);if(board.scenario&&!s)throw Error('Unknown page scenario');Scenarios.apply(DSM,inst,s);return {...Scenarios.options(s),...(board.viewport?{size:board.viewport}:{})};}
    function tree(DSM,inst,opts={},path='',result={rects:{},configs:{}}){
        const intrinsic=Object.fromEntries(Object.entries(inst.children).map(([key,child])=>[key,child.measure(DSM.tokens.scale,{visibility:opts.visibility?.[key]})])),looks=DSM.component.look(inst.component,inst.actor),hidden=Object.fromEntries(Object.entries(looks).map(([key,l])=>[key,l.hidden===true]));
        const solved=DSM.layout.solve(inst.component,{...opts,intrinsic,hidden,scale:DSM.tokens.scale});result.configs[path]=solved.config;
        for(const [key,rect]of Object.entries(solved.rects))result.rects[[path,key].filter(Boolean).join('/')]=rect;
        for(const [key,child]of Object.entries(inst.children)){const p=solved.parts[key];tree(DSM,child,{visibility:opts.visibility?.[key],size:child.component.layout?{w:p.size?.[0]||child.component.size.w,h:p.size?.[1]||child.component.size.h}:undefined},[path,key].filter(Boolean).join('/'),result);}
        return result;
    }
    function trace(DSM,all,system,inst,path,opts={}){
        const keys=path.split('/'),part=keys.pop();let at=inst,raw=all[at.sourceComponent.name],layers=[];
        const authoredPath=[],overrideLayers=[];
        for(const key of keys){const p=at.component.parts[key];if(!p||p.kind!=='child')throw Error('Choose a rendered part');const relative=[...keys.slice(authoredPath.length+1),part].join('/');if(p.overrides?.[relative])overrideLayers.push({label:'Instance look override',values:p.overrides[relative],location:at.component.name+'.parts.'+key+'.overrides.'+relative});authoredPath.push(key);at=at.child(key);raw=all[at.sourceComponent.name];}
        if(!at.component.parts[part])throw Error('Unknown part');
        // The runtime already combines outer and inner instance overrides in precedence order.
        layers.push(...overrideLayers.reverse());
        const def=raw.parts[part];let slotOptions=opts.slots;for(const key of keys)slotOptions=slotOptions?.[key];
        if(def.kind==='text'){
            if(keys.length){const parent=keys.length>1?inst.child(keys.slice(0,-1).join('/')):inst,p=parent.component.parts[keys.at(-1)];if(p.slots&&Object.hasOwn(p.slots,def.slot))layers.push({label:'Instance text override',values:{content:p.slots[def.slot]}});if(parent._boundSlots[keys.at(-1)]?.[def.slot]!==undefined)layers.push({label:'State binding',values:{content:parent._boundSlots[keys.at(-1)][def.slot]}});}
            if(slotOptions&&Object.hasOwn(slotOptions,def.slot))layers.push({label:'Scenario text fixture',values:{content:slotOptions[def.slot]}});
        }
        const layoutInfo=tree(DSM,inst,opts).configs[keys.join('/')];
        if(at.component.layout){layers.push({label:'Container layout',values:{layoutMode:at.component.layout.mode||'free',gap:at.component.layout.gap||'group',padding:at.component.layout.padding||'inset'}});if(layoutInfo)layers.push({label:'Responsive layout at current width',values:{layoutMode:layoutInfo.mode,gap:layoutInfo.gap||'group',padding:layoutInfo.padding||'inset'}});}
        const rendered=inst.scene(opts).items.find(p=>p.part===path);return Properties.trace(DSM,raw,part,system,at,rendered,layers);
    }
    const api={scenario,prepare,tree,trace};if(typeof module==='object'&&module.exports)module.exports=api;else root.CanvasPreview=api;
})(typeof globalThis==='object'?globalThis:this);
