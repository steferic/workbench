// Native contract derived from the actual component, including its panel states.
const fs=require('node:fs'),crypto=require('node:crypto');
const DSM=require('../../../index.js');
function contract(name){
 const c=DSM.components[name];if(!c||c.category!=='device')throw Error('Unknown device: '+name);
 const inst=DSM.instance(c),width=()=>inst.scene().items.find(p=>p.part==='body').rect[2];
 const closed=width(),initialScene=inst.scene(),panels=[],controls=[];
 for(const [id,p] of Object.entries(c.parts))if(p.kind==='child'&&p.component==='strip'){
  const on=(p.bind||[]).find(b=>b.send==='VALUE_ON');if(!on)throw Error(name+': unbound strip '+id);
  const state=[].concat(on.when)[0],region=state.split('.')[0],target=state.split('.').slice(1).join('.');
  const states=c.machine.states[region].states,initial=c.machine.states[region].initial;
  const find=(from,to)=>Object.entries(states[from].on||{}).filter(([e,t])=>(typeof t==='string'?t:t.target)===to).map(([e])=>e);
  const open=find(initial,target),close=find(target,initial),toggle=open.find(e=>close.includes(e));
  panels.push({path:id,region,state,open:open.find(e=>e!==toggle)||open[0],close:close.find(e=>e!==toggle)||close[0],toggle});
  if(inst.can(open[0]))inst.send(open[0]);
 }
 function walk(comp,prefix=''){
  for(const [id,p]of Object.entries(comp.parts))if(p.kind==='child'){
   const path=prefix+id,child=DSM.components[p.component];
   if(Object.values(child.parts).some(p=>p.kind==='child'))walk(child,path+'/');
   else if(!['plate','strip'].includes(p.component)&&path!=='power'){
    const item=initialScene.items.find(i=>i.part===path+'/hit');
    const origin=initialScene.items.find(i=>i.part==='body').rect[0];
    controls.push({path,widget:p.component,slots:p.slots||{},visible:!!item&&!item.hidden,rect:item&&item.rect?[item.rect[0]+(item.dx||0)-origin,item.rect[1]+(item.dy||0)-22,...item.rect.slice(2)]:null});
   }
  }
 }
 walk(c);
 return {schema:'dsm-max-device-v2',device:name,width:{closed,open:width()},height:169,panels,controls,
 designHash:crypto.createHash('sha256').update(JSON.stringify({components:DSM.components,tokens:DSM.tokens})).digest('hex')};
}
if(require.main===module){const name=process.argv[2],i=process.argv.indexOf('--out'),out=JSON.stringify(contract(name),null,2)+'\n';if(i>0)fs.writeFileSync(process.argv[i+1],out);else process.stdout.write(out);}
module.exports={contract};
