// Production device identity and preview defaults. Shared by canvas and SVG export.
(function(root){
    'use strict';
    function stories(component,device){
        if(!device?.effect)return component.stories||[];
        const common=new Set(['CC map open','Sending a CC','Turning Mix','Off']);
        return (component.stories||[]).filter(s=>common.has(s.name)||(s.state||[]).includes('effect.'+device.effect)).map(s=>({...s,state:s.state.map(p=>p.startsWith('effect.')?'effect.'+device.effect:p)}));
    }
    function configure(DSM,inst,device){
        if(!device)return;
        for(const event of device.events)inst.send(event);
        if(device.effect)inst.sendTo('effect','DISABLE');
    }
    function scene(DSM,inst,device){
        if(!device)return inst.scene();
        // The kit of the FX devices belongs to the project (it loads with DSM_PROJECT); without it there are no meters.
        const fx = DSM.fxknobs;
        const data=device.effect&&fx?{meters:{marks:fx.displayMarks({values:device.cc,inactive:inst.matches('power.bypassed')})}}:{};
        return inst.scene({slots:device.slots,values:device.values,data});
    }
    const api={stories,configure,scene};
    if(typeof module==='object')module.exports=api;else root.CanvasProfile=api;
})(typeof window==='object'?window:{});
