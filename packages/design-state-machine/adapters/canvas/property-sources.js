/* Trace the same look precedence used by the renderer. */
(function(root){
    'use strict';
    function trace(DSM,source,partId,system,instance,rendered,instanceLayers=[]){
        const p=source.parts[partId];if(!p)throw Error('Unknown property target');const layers=[];
        const add=(label,values,active=true,location=null)=>layers.push({label,values,active,location});
        const anatomy={};for(const key of ['radius','rect','at','size','type','fit','layout'])if(p[key]!==undefined)anatomy[key]=p[key];add('Component anatomy',anatomy);
        if(p.kind==='text'){add('Text slot default',{content:source.slots[p.slot]});add('Type token',{fontSize:system.scale.type[p.type||'label']?.size});}
        if(p.style)add('Shared pattern · '+p.style,system.patterns[p.style]||{},true,'patterns.'+p.style);
        const surface=system.surfaces[p.style]||(p.kind==='box'&&p.boundary?system.surfaces.control:null);if(surface)add('Design-system surface',surface);
        const active=r=>r.when===undefined||[].concat(r.when).every(s=>instance.actor.matches(s));
        for(const [i,r]of (source.look||[]).entries())if(r.part===partId)add(r.when?'State rule · '+[].concat(r.when).join(' + '):'Component look',r.set,active(r),'look['+i+']');
        for(const [name,rules]of Object.entries(system.componentLooks||{}))if(name.endsWith('*')&&source.name.startsWith(name.slice(0,-1)))for(const [i,r]of rules.entries())if(r.part===partId)add('System family · '+name,r.set,active(r),'componentLooks.'+name+'['+i+']');
        for(const [i,r]of (system.componentLooks?.[source.name]||[]).entries())if(r.part===partId)add('System component look',r.set,active(r),'componentLooks.'+source.name+'['+i+']');
        for(const l of instanceLayers)add(l.label,l.values,true,l.location);
        const properties={};for(const [i,l]of layers.entries())for(const [key,value]of Object.entries(l.values||{})){const prop=properties[key]||(properties[key]={key,chain:[]});prop.chain.push({layer:i,value,active:l.active});if(l.active){prop.value=value;prop.winner=i;}}
        for(const p of Object.values(properties)){if(['fill','stroke','text'].includes(p.key)&&typeof p.value==='string')p.resolved=system.roles[p.value];if(p.key==='radius'&&typeof p.value==='string')p.resolved=system.scale.radius[p.value];if(p.key==='width'&&p.value==='focus')p.resolved=DSM.tokens.scale.stroke.focus;if(['gap','padding'].includes(p.key))p.resolved=DSM.tokens.scale.space[p.value];}
        return {component:source.name,part:partId,state:instance.actor.atomics().map(n=>n.path.join('.')),layers,properties:Object.values(properties),rendered:rendered||null};
    }
    const api={trace};if(typeof module==='object'&&module.exports)module.exports=api;else root.CanvasPropertySources=api;
})(typeof globalThis==='object'?globalThis:this);
