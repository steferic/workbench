'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const DSM=require('../index'),{Store}=require('../adapters/canvas/store'),{call}=require('../adapters/canvas/tools'),{blank}=require('../adapters/canvas/page-commands');
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'dsm-composition-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return new Store(root);}
function page(s,name='studio'){return call(s,'create_page',{name}).nodeId;}
const insert=(s,nodeId,kind,more={})=>call(s,'insert_page_item',{nodeId,kind,...more}).path;
test('core accepts page and reusable categories and still rejects unknown categories',()=>{
 for(const category of ['page','component','base']){const c={...blank('screen',640,480),category};assert.deepEqual(DSM.component.validate(c),[]);assert.deepEqual(DSM.explore.check(c).errors,[]);}
 assert.match(DSM.component.validate({...blank('screen',640,480),category:'banana'}).join('\n'),/category/);
});
test('pages persist real child references, page-only text and nested groups; exports resolve them',t=>{
 const s=fixture(t),nodeId=page(s),group=insert(s,nodeId,'group',{name:'header'}),text=insert(s,nodeId,'text',{parentPath:group,text:'Studio'}),knob=insert(s,nodeId,'component',{component:'knob'});
 assert.equal(text,'header/text');const report=call(s,'get_composition',{nodeId});assert.equal(report.summary.shared,1);assert.equal(report.summary.bespoke,2);assert.equal(report.nodes.find(n=>n.path===knob).type,'base');assert.equal(report.nodes.find(n=>n.path===knob).source.kind,'toolkit');
 assert.match(call(s,'export',{nodeId,format:'svg'}).text,/Studio/);
 const reloaded=new Store(s.root);assert.equal(reloaded.composition(nodeId).summary.shared,1);assert.deepEqual(reloaded.validate('studio','ableton').errors,[]);assert.deepEqual(reloaded.validate('studio','neomorphic').errors,[]);
 assert.ok(!reloaded.navigationCatalog().some(c=>c.name.startsWith('studio-header-')));
});
test('geometry, text, nesting and order share revision checks and undo across reload',t=>{
 const s=fixture(t),nodeId=page(s),text=insert(s,nodeId,'text'),group=insert(s,nodeId,'group',{name:'footer'});
 const revision=s.state.document.revision;assert.throws(()=>call(s,'update_page_item',{nodeId,path:text,patch:{x:90},expectedRevision:revision-1}),/Revision conflict/);
 call(s,'update_page_item',{nodeId,path:text,patch:{x:90,y:50,text:'One-off'}});assert.equal(s.state.componentEdits.studio.parts.text.rect[0],90);
 const moved=call(s,'move_page_item',{nodeId,path:text,parentPath:group}).path;assert.equal(moved,'footer/text');assert.match(call(s,'export',{nodeId,format:'svg'}).text,/One-off/);
 call(s,'undo');assert.ok(s.state.componentEdits.studio.parts.text);call(s,'redo');assert.ok(!s.state.componentEdits.studio.parts.text);
 assert.equal(new Store(s.root).composition(nodeId).nodes.find(n=>n.path===group).children.at(-1).path,moved);
 call(s,'remove_page_item',{nodeId,path:moved});assert.equal(s.state.document.selectionPart,null);call(s,'undo');assert.match(call(s,'export',{nodeId,format:'svg'}).text,/One-off/);
});
test('invalid edits do not write files; shared internals and group cycles cannot be edited as page-local',t=>{
 const s=fixture(t),nodeId=page(s),group=insert(s,nodeId,'group'),knob=insert(s,nodeId,'component',{component:'knob'}),text=insert(s,nodeId,'text');
 const before=JSON.stringify(s.state),saved=fs.readFileSync(path.join(s.root,'components/studio.json'),'utf8');
 for(const [name,args]of [['move_page_item',{path:group,parentPath:group}],['insert_page_item',{kind:'component',component:'studio'}],['update_page_item',{path:knob+'/body',patch:{x:2}}],['update_page_item',{path:text,patch:{textRole:'#fff'}}],['update_page_item',{path:text,patch:{width:-5}}],['remove_page_item',{path:'body'}]])assert.throws(()=>call(s,name,{nodeId,...args}));
 assert.equal(JSON.stringify(s.state),before);assert.equal(fs.readFileSync(path.join(s.root,'components/studio.json'),'utf8'),saved);
});
test('promotion keeps content and appearance, links uses and survives undo plus restart',t=>{
 const s=fixture(t),nodeId=page(s),group=insert(s,nodeId,'group',{name:'header'});insert(s,nodeId,'text',{parentPath:group,text:'Shared title'});const nested=insert(s,nodeId,'group',{parentPath:group,name:'inside'});insert(s,nodeId,'box',{parentPath:nested});
 call(s,'promote_page_item',{nodeId,path:group,name:'shared-header'});
 assert.equal(s.state.componentEdits.studio.parts.header.component,'shared-header');assert.equal(s.state.componentEdits['shared-header'].composition,undefined);assert.match(call(s,'export',{nodeId,format:'svg'}).text,/Shared title/);
 const second=page(s,'second');insert(s,second,'component',{component:'shared-header'});assert.equal(s.composition(nodeId).nodes.find(n=>n.path===group).references.definitions.length,2);
 const reloaded=new Store(s.root);assert.equal(reloaded.composition(second).summary.shared,1);
 call(s,'undo');assert.equal(s.composition(nodeId).nodes.find(n=>n.path===group).references.definitions.length,1);
});
test('reuse report distinguishes instance overrides, local definition overrides, system rules and repeated one-offs',t=>{
 const s=fixture(t),nodeId=page(s),knob=insert(s,nodeId,'component',{component:'knob'});insert(s,nodeId,'text');insert(s,nodeId,'text');
 call(s,'update_page_item',{nodeId,path:knob,patch:{slots:{label:'Mix'}}});let report=s.composition(nodeId);assert.equal(report.summary.slotOverrides,1);assert.equal(report.summary.repeatedBespoke.length,1);assert.deepEqual(report.nodes.find(n=>n.path===knob).overrides,['label']);
 call(s,'set_component_look',{component:'knob',part:Object.keys(s.components.knob.parts)[0],set:{}});report=s.composition(nodeId);assert.equal(report.nodes.find(n=>n.path===knob).source.override,true);
 call(s,'update_page_item',{nodeId,path:knob,patch:{slots:{}}});assert.equal(s.composition(nodeId).summary.slotOverrides,0);
});
test('promotion of a primitive, page resizing and exact selection context are checked',t=>{
 const s=fixture(t),nodeId=page(s),text=insert(s,nodeId,'text',{text:'Reusable'});
 call(s,'promote_page_item',{nodeId,path:text,name:'page-label'});assert.equal(s.state.componentEdits['page-label'].category,'base');assert.equal(s.navigationCatalog().find(c=>c.name==='page-label').collection,'base');
 call(s,'resize_page',{nodeId,width:1200,height:800});assert.deepEqual(s.state.componentEdits.studio.parts.body.rect,[0,0,1200,800]);assert.match(call(s,'export',{nodeId,format:'svg'}).text,/Reusable/);
 const context=call(s,'get_selection_context');assert.equal(context.targets[0].composition.summary.shared,1);assert.equal(context.targets[0].partPath,text);
 assert.deepEqual(s.validate('page-label','ableton').errors,[]);
});
test('shared definition edits propagate to both pages without copying their content',t=>{
 const s=fixture(t),first=page(s),group=insert(s,first,'group');insert(s,first,'text',{parentPath:group,text:'Shared'});
 call(s,'promote_page_item',{nodeId:first,path:group,name:'banner'});const second=page(s,'other');insert(s,second,'component',{component:'banner'});
 call(s,'set_component_look',{component:'banner',part:'body',set:{fill:'surface.section'}});
 assert.equal(s.state.componentEdits.studio.parts.group.component,'banner');assert.equal(s.state.componentEdits.other.parts.banner.component,'banner');
 const a=call(s,'export',{nodeId:first,format:'svg'}).text,b=call(s,'export',{nodeId:second,format:'svg'}).text;assert.match(a,/Shared/);assert.match(b,/Shared/);
 assert.ok(!s.state.componentEdits.other.slots.Shared);
});
test('page edits reject unreadable text in a saved theme and externally modified files',t=>{
 const s=fixture(t),nodeId=page(s),text=insert(s,nodeId,'text'),before=JSON.stringify(s.state);
 assert.throws(()=>call(s,'update_page_item',{nodeId,path:text,patch:{textRole:'surface.device'}}),/contrast|ratio|text/i);assert.equal(JSON.stringify(s.state),before);
 const file=path.join(s.root,'components/studio.json');fs.appendFileSync(file,' ');
 assert.throws(()=>call(s,'update_page_item',{nodeId,path:text,patch:{x:100}}),/changed outside/);assert.equal(JSON.stringify(s.state),before);assert.ok(fs.readFileSync(file,'utf8').endsWith(' '));
});
test('page instances resize the complete drawing, preserve proportions and keep legacy stretching unchanged',()=>{
 const child=DSM.components.knob,p=blank('scale-page',500,400);p.parts.control={kind:'child',component:'knob',at:[10,20],size:[child.size.w*2,child.size.h*3],fit:'contain'};
 const normal=DSM.instance(child).scene(),scaled=DSM.instance(p).scene();
 for(const item of normal.items){const out=scaled.items.find(n=>n.part==='control/'+item.part);if(item.center)assert.deepEqual(out.center,[10+2*item.center[0],20+2*item.center[1]]);if(item.r)assert.equal(out.r,item.r*2);if(item.points)assert.deepEqual(out.points,item.points.map(q=>[10+q[0]*2,20+q[1]*2]));if(item.kind==='text')assert.equal(out.size,item.size*2);if(item.rect)assert.deepEqual(out.rect,[10+2*item.rect[0],20+2*item.rect[1],2*item.rect[2],2*item.rect[3]]);}
 delete p.parts.control.fit;const legacy=DSM.instance(p).scene();const arc=normal.items.find(n=>n.kind==='arc');assert.equal(legacy.items.find(n=>n.part==='control/'+arc.part).r,arc.r);
 p.parts.control.fit='banana';assert.match(DSM.component.validate(p).join('\n'),/fit must be contain/);
});
test('contained page drawings scale nested marks and clipping without changing source data',()=>{
 const child=blank('drawing',100,100);child.parts.drawing={kind:'marks',rect:[0,0,100,100]};const parent=blank('parent',400,400);parent.parts.drawing={kind:'child',component:'drawing',at:[10,20],size:[200,300],fit:'contain'};
 const marks=[{t:'path',paths:[[[1,2],[3,4]]],clip:[0,0,50,50],stroke:'signal.primary'},{t:'text',text:'Hi',x:2,y:3,role:'text.surface'}],original=structuredClone(marks);
 const inst=DSM.instance(parent,{resolve:name=>name==='drawing'?child:undefined}),scene=inst.scene({data:{drawing:{drawing:{marks}}}}),out=scene.items.find(n=>n.part==='drawing/drawing');
 assert.deepEqual(out.rect,[10,20,200,200]);assert.deepEqual(out.marks[0].paths,[[[2,4],[6,8]]]);assert.deepEqual(out.marks[0].clip,[0,0,100,100]);assert.equal(out.marks[0].width,2);assert.equal(out.marks[1].size,20);assert.deepEqual(marks,original);
});
