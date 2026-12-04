// Export expanded native layouts from the shared component/widget definitions.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const D=require('../../../index');
function layout(name){
 const c=D.components[name],inst=D.instance(c),events=[];
 for(const p of Object.values(c.parts))if(p.kind==='child'&&p.component==='strip'){
  const b=(p.bind||[]).find(b=>b.send==='VALUE_ON');
  if(b){const state=[].concat(b.when)[0],region=state.split('.')[0],target=state.split('.').slice(1).join('.');
   for(const [id,s]of Object.entries(c.machine.states[region].states))for(const [e,t]of Object.entries(s.on||{}))if((typeof t==='string'?t:t.target)===target&&inst.can(e)){inst.send(e);events.push(e);break;}
  }
 }
 const scene=inst.scene(),body=scene.items.find(p=>p.part==='body'),controls=[];
 function walk(comp,prefix=''){
  for(const [id,p]of Object.entries(comp.parts))if(p.kind==='child'){
   const key=prefix+id,w=D.components[p.component];
   if(Object.values(w.parts).some(v=>v.kind==='child'))walk(w,key+'/');
   else if(!['plate','strip'].includes(p.component)&&key!=='power'){
    const items=scene.items.filter(i=>i.part.startsWith(key+'/'));
    const hit=items.find(i=>/\/(hit|bg)$/.test(i.part));
    if(hit&&hit.rect){let r=hit.rect;if(p.component.startsWith('knob')){const rr=items.filter(i=>i.rect&&i.kind!=='ring').map(i=>i.rect);const x=Math.min(...rr.map(r=>r[0])),y=Math.min(...rr.map(r=>r[1]));r=[x,y,Math.max(...rr.map(r=>r[0]+r[2]))-x,Math.max(...rr.map(r=>r[1]+r[3]))-y];}controls.push({id:key,widget:p.component,label:p.slots?.label||p.slots?.value||id,rect:[r[0]+(hit.dx||0)-body.rect[0],r[1]+(hit.dy||0)-22,r[2],Math.floor(r[3])]});}
   }
  }
 }
 walk(c);
 const skip=p=>p==='title'||p.startsWith('power/')||p.startsWith('strip/')||p.startsWith('stripR/')||controls.some(c=>p.startsWith(c.id+'/'));
 const items=scene.items.filter(i=>!i.hidden&&!skip(i.part)).map(i=>({...i,dx:(i.dx||0)-body.rect[0],dy:(i.dy||0)-22}));
 return {name,width:body.rect[2],height:169,events,controls,items,marks:scene.items.filter(i=>i.kind==='marks'&&!i.hidden).map(i=>({id:i.part,rect:[i.rect[0]+(i.dx||0)-body.rect[0],i.rect[1]+(i.dy||0)-22,...i.rect.slice(2)]}))};
}
function build(){return {schema:'dsm-native-suite-v1',hash:crypto.createHash('sha256').update(JSON.stringify({components:D.components,tokens:D.tokens})).digest('hex'),palette:Object.fromEntries(Object.entries(D.tokens.roles.roles).map(([k,v])=>[k,v.fallback])),scale:D.tokens.scale,devices:Object.fromEntries(Object.entries(D.components).filter(([,c])=>c.category==='device').map(([name])=>[name,layout(name)]))};}
if(require.main===module)fs.writeFileSync(process.argv[2],JSON.stringify(build()));
module.exports={build,layout};
