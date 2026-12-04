'use strict';
// The devices of a Max for Live project (adapter "m4l-devices"), for the canvas. The inventory (the devices that the
// project's generators write: providers/m4l-inventory.py) gives the records; the project's catalog (dsm/catalog.json,
// tools/sources.js) gives the groups of the canvas and the devices that are FX presets. The DSM has no devices of its
// own here: with no project, the catalog is empty.
const effects = {};
const groups = {};
const records = [];
// own: the project's catalog ({ groups, effects }), or null for none.
function fromRecords(records, own) { const G=own&&own.groups||groups, E=own&&own.effects||effects; return Object.entries(G).flatMap(([group,names]) => names.flatMap(component => records.filter(d=>d.generator===component).map(d=>{
    const effect=E[d.device], slots={title:d.device}, values={}, cc=[];
    if(effect){
        slots.effect={value:d.device.slice(3).replaceAll('-',' ')};
        d.controls.filter(c=>c.parameter?.parameter_initial).forEach((control,i)=>{
            const p=control.parameter,v=p.parameter_initial[0],lo=p.parameter_mmin,hi=p.parameter_mmax,n=hi>lo?(v-lo)/(hi-lo):0;
            const menu=p.parameter_type===2,key='p'+(i+1)+(menu?'m':'');
            slots[key]={value:menu?p.parameter_enum[v]:String(v)};
            if(!menu)values[key]={value:lo<0?v/hi:n};
            slots['cv'+(i+1)]=String(Math.round(n*127));cc.push(Math.round(n*127));
        });
    }
    return {id:d.device.toLowerCase().replace(/[^a-z0-9]+/g,'-'),name:d.device,component,group,generator:d.generator,sourceHash:d.sourceHash,effect,events:effect?['EFFECT.'+effect.toUpperCase()]:[],slots,values,cc};
}))); }
const catalog=fromRecords(records);
function layout(document, components, systemId, devices=catalog) {
    const existing = new Set(document.boards.map(b=>b.deviceId).filter(Boolean));
    const start = document.boards.length ? Math.max(...document.boards.map(b=>b.y+b.height))+100 : 60;
    let row=0,col=0,lastGroup='';
    const ids=new Set(document.boards.map(b=>b.id));
    return devices.filter(d=>!existing.has(d.id)).map(d=>{
        if(!components[d.component])throw new Error('Missing M4L component: '+d.component);
        if(lastGroup && lastGroup!==d.group && col){row++;col=0;}
        const width=Math.max(720,components[d.component].size.w+60),span=width>720?2:1;
        if(col+span>4){row++;col=0;}
        let id='m4l-'+d.id;for(let suffix=2;ids.has(id);suffix++)id='m4l-'+d.id+'-'+suffix;ids.add(id);
        const b={id,kind:'component',name:d.name,deviceId:d.id,component:d.component,systemId,x:60+col*790,y:start+row*390,width,height:330,story:null};
        col+=span;if(col===4){row++;col=0;}lastGroup=d.group;return b;
    });
}
module.exports={catalog,layout,fromRecords};
