'use strict';
// Build editable page definitions from the captured workflow content.
const fs=require('node:fs'),path=require('node:path');
const root=__dirname,toolkit=path.resolve(root,'../..'),content=require('./content.json');
const {blank}=require('../../adapters/canvas/page-commands');
const DSM=require('../../index');
let regular,bold;
try{const ot=require('opentype.js');const load=file=>{const bytes=fs.readFileSync(file);return ot.parse(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));};regular=load('/System/Library/Fonts/Supplemental/Arial.ttf');bold=load('/System/Library/Fonts/Supplemental/Arial Black.ttf');}catch{/* Other hosts use the toolkit's conservative text measure. */}
const write=(relative,value)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');};
const sizes={document:46,heading:26,number:32,body:20,note:16,kicker:16};
const scale={type:Object.fromEntries(Object.entries(sizes).map(([k,size])=>[k,{size,use:'Workflow '+k}]))};
write('tokens/scale.json',scale);
const system=structuredClone(require('../../design-systems/ableton.json'));
Object.assign(system,{id:'editorial',name:'Editorial walkthrough',description:'White pages, cobalt step numbers and large source screenshots.',font:'Arial, sans-serif',surfaces:{},componentLooks:{}});
for(const key of Object.keys(system.roles)){
 if(key.startsWith('surface.'))system.roles[key]='#FFFFFF';
 else if(key.startsWith('text.'))system.roles[key]=key.includes('quiet')||key.includes('label')?'#555555':'#111111';
 else if(key.startsWith('signal.')||key==='line.focus')system.roles[key]='#214FE8';
}
system.roles['surface.section']='#F2F4FA';system.scale={...system.scale,type:{...system.scale.type,...scale.type}};
write('design-systems/editorial.json',system);write('tokens/themes/editorial.json',{roles:system.roles,font:system.font});
write('.dsm/project.json',{schema:'dsm-project-v2',adapter:'web',components:'components',systems:'design-systems',assets:'assets',vocabulary:{scale:'tokens/scale.json',themes:'tokens/themes'}});
function wrap(text,width,type){const size=sizes[type],font=type==='document'||type==='heading'||type==='number'||type==='kicker'?bold:regular;const measure=t=>font?font.getAdvanceWidth(t,size):DSM.layout.measureText(t,size).w;return String(text).split('\n').map(para=>{const lines=[];let line='';for(const word of para.split(/\s+/)){if(line&&measure(line+' '+word)>width){lines.push(line);line=word;}else line+=(line?' ':'')+word;}lines.push(line);return lines.join('\n');}).join('\n');}
function text(def,id,value,x,y,w,type='body',role='text.surface'){
 const str=wrap(value,w,type),h=Math.ceil(str.split('\n').length*sizes[type]*1.45);
 def.slots[id]=str;def.parts[id]={kind:'text',slot:id,rect:[x,y,w,h],type,on:'body',...(type==='document'||type==='heading'||type==='number'||type==='kicker'?{font:'Arial Black, Arial, sans-serif'}:{})};def.look.push({part:id,set:{text:role}});return h;
}
const boards=[],definitions=[];
for(const [index,flow]of content.flows.entries()){
 const page=blank(flow.id,1440,1000);page.theme='editorial';page.description=flow.intro;
 let y=56;y+=text(page,'kicker',`${String(index+1).padStart(2,'0')} / LIVE APP WALKTHROUGH · ${content.captured.toUpperCase()}`,56,y,1328,'kicker','signal.primary')+18;
 y+=text(page,'title',flow.title,56,y,1328,'document')+20;
 y+=text(page,'intro',flow.intro,56,y,1328,'body','text.surface-quiet')+44;
 function group(id,height){const def=blank(flow.id+'-'+id,1328,height,flow.id);def.theme='editorial';definitions.push(def);page.parts[id]={kind:'child',component:def.name,at:[56,y],size:[1328,height]};return def;}
 function row(step,num,id){
  const def=group(id,550);let ty=0;ty+=text(def,'number',String(num),0,ty,336,'number','signal.primary')+12;
  ty+=text(def,'title',step.title,0,ty,336,'heading')+18;
  ty+=text(def,'explanation',step.body,0,ty,336,'body')+20;
  ty+=text(def,'evidence',step.note,0,ty,336,'note','text.surface-quiet');
  const file=fs.readdirSync(path.join(root,'assets')).find(f=>f.startsWith(step.image+'.'));
  if(!file)throw Error('Missing screenshot: '+step.image);
  const bytes=fs.readFileSync(path.join(root,'assets',file)),mime=bytes[0]===0xff?'jpeg':'png';
  def.parts.screenshot={kind:'image',rect:[368,0,960,550],src:`data:image/${mime};base64,${bytes.toString('base64')}`,fit:'contain'};
  if(ty>550)throw Error('Step text is too tall: '+id+' ('+ty+')');
  y+=590;
 }
 flow.steps.forEach((step,i)=>row(step,i+1,'step-'+(i+1)));
 const finish=group('finishing',600);finish.look[0].set.fill='surface.section';let fy=32;
 fy+=text(finish,'title',flow.finish.title,32,fy,1264,'heading')+18;
 for(const [i,para]of flow.finish.paragraphs.entries())fy+=text(finish,'paragraph-'+(i+1),para,32,fy,1264,'body')+18;
 fy+=text(finish,'evidence',flow.finish.note,32,fy,1264,'note','text.surface-quiet')+32;
 finish.size.h=fy;finish.parts.body.rect[3]=fy;page.parts.finishing.size[1]=fy;y+=fy+40;
 if(flow.optional)row(flow.optional,6,'step-6');
 y+=text(page,'sources',flow.source,56,y,1328,'note','text.surface-quiet')+56;
 page.size.h=y;page.parts.body.rect[3]=y;definitions.push(page);
 boards.push({id:'flow-'+flow.id,kind:'component',collection:'pages',name:flow.name+' · live walkthrough',component:flow.id,systemId:'editorial',x:60+index*1580,y:60,width:1500,height:y+100,story:'Default'});
}
for(const def of definitions)write('components/'+def.name+'.json',def);
const canvas=path.join(root,'.dsm/canvas.json');
// Keep manual canvas positions, board names and selection after the first build.
if(!fs.existsSync(canvas))write('.dsm/canvas.json',{schema:'dsm-canvas-v1',revision:0,name:'Higgsfield — Creator workflow walkthroughs',activeSystem:'editorial',boards,selection:[boards[0].id],visualPatternsEnabled:false});
console.log(`Built ${content.flows.length} walkthroughs with ${content.flows.reduce((n,f)=>n+f.steps.length+(f.optional?1:0),0)} embedded screenshots.`);
