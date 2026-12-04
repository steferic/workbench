'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const DSM=require('../index'),{Store}=require('../adapters/canvas/store'),{call,tools}=require('../adapters/canvas/tools');
const src='data:image/png;base64,iVBORw0KGgo=';
test('page images persist in nested groups, can change fit and source, and support undo',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dsm-walkthrough-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const s=new Store(root),nodeId=call(s,'edit_page',{op:'create',name:'walkthrough'}).nodeId;
 const group=call(s,'edit_page',{op:'insert',nodeId,kind:'group',name:'step',width:800,height:500}).path;
 const image=call(s,'edit_page',{op:'insert',nodeId,kind:'image',parentPath:group,name:'screenshot',src,x:8,y:8,width:700,height:400}).path;
 assert.equal(image,'step/screenshot');assert.match(call(s,'export',{nodeId}).text,/preserveAspectRatio="xMidYMid meet"/);
 call(s,'edit_page',{op:'update',nodeId,path:image,patch:{fit:'cover',src:'data:image/jpeg;base64,AAAA'}});
 assert.match(call(s,'export',{nodeId}).text,/xMidYMid slice/);call(s,'undo');
 assert.match(call(s,'export',{nodeId}).text,/xMidYMid meet/);
 assert.equal(new Store(root).composition(nodeId).nodes.find(n=>n.path===group).children.find(n=>n.path===image).kind,'image');
 const before=JSON.stringify(s.state);
 for(const patch of [{src:'https://example.com/tracker.png'},{src:'data:image/svg+xml;base64,PHN2Zz4='},{fit:'stretch'}])assert.throws(()=>call(s,'edit_page',{op:'update',nodeId,path:image,patch}));
 assert.equal(JSON.stringify(s.state),before);
 const schema=tools.find(t=>t.name==='edit_page').inputSchema.properties;assert.ok(schema.kind.enum.includes('image'));assert.ok(schema.src);assert.ok(schema.fit);
});
test('multiline text keeps line positions and escapes markup in exports and live patches',()=>{
 const item={kind:'text',part:'caption',rect:[10,20,200,100],size:20,align:'left',text:'First <line>\nSecond & last',color:'text.surface'};
 const scene={size:{w:300,h:200},items:[item]},svg=DSM.web.svg(scene);
 assert.match(svg,/<tspan x="10" y="30">First &lt;line&gt;<\/tspan>/);assert.match(svg,/<tspan x="10" y="59">Second &amp; last<\/tspan>/);
 const el={ownerSVGElement:null,style:{setProperty(){},removeProperty(){}},setAttribute(){},removeAttribute(){},textContent:'',innerHTML:''};
 DSM.web.apply(el,item,()=> '#000');assert.match(el.innerHTML,/<tspan/);
 DSM.web.apply(el,{...item,text:'One line'},()=> '#000');assert.equal(el.textContent,'One line');assert.equal(el.__inner,undefined);
});
