'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const DSM=require('../index'),{Store}=require('../adapters/canvas/store'),{call}=require('../adapters/canvas/tools'),{blank}=require('../adapters/canvas/page-commands');
const S=require('../adapters/canvas/scenarios'),System=require('../adapters/canvas/system');
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'dsm-design-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const s=new Store(root),nodeId=call(s,'create_page',{name:'screen',width:600,height:400}).nodeId;return {s,nodeId};}
const add=(s,nodeId,kind,rest={})=>call(s,'insert_page_item',{nodeId,kind,...rest}).path;
function layoutSample(){const c=blank('flow',300,200);c.layout={mode:'row',padding:'inset',gap:'group',align:'start'};c.parts.a={kind:'box',rect:[10,10,60,30]};c.parts.b={kind:'box',rect:[90,10,60,30],layout:{width:'fill'}};return c;}
test('layout uses tokens, fills available space, remains pure and handles hidden items',()=>{
 const c=layoutSample(),before=structuredClone(c),out=DSM.layout.solve(c);assert.deepEqual(out.rects.a,[8,8,60,30]);assert.deepEqual(out.rects.b,[76,8,216,30]);assert.deepEqual(c,before);
 const hidden=DSM.layout.solve(c,{visibility:{a:false}});assert.deepEqual(hidden.rects.b,[8,8,284,30]);
});
test('wrapping, responsive directions and free pins respond to the supplied viewport',()=>{
 const c=layoutSample();delete c.parts.b.layout;c.parts.c={kind:'box',rect:[0,0,100,40]};c.layout.wrap=true;
 const wrapped=DSM.layout.solve(c,{size:{w:180,h:200}});assert.equal(wrapped.rects.b[0],76);assert.equal(wrapped.rects.c[1],46);
 c.layout.responsive=[{below:'compact',set:{mode:'column'}}];const mobile=DSM.layout.solve(c,{size:{w:180,h:200}});assert.equal(mobile.rects.b[0],8);assert.equal(mobile.rects.b[1],46);assert.equal(DSM.layout.solve(c,{size:{w:800,h:200}}).config.mode,'row');
 c.layout={mode:'free'};c.parts.a.layout={horizontal:'end',vertical:'stretch'};const pinned=DSM.layout.solve(c,{size:{w:400,h:250}});assert.deepEqual(pinned.rects.a,[110,10,60,80]);
});
test('hug sizes use a nested layout’s content and min/max constraints are enforced',()=>{
 const parent=blank('parent',400,300),child=layoutSample();delete child.parts.b.layout;parent.layout={mode:'column',gap:'group',padding:'inset'};parent.parts.card={kind:'child',component:'flow',at:[0,0],size:[300,200],layout:{width:'hug',height:'hug',maxWidth:120}};
 const inst=DSM.instance(parent,{resolve:n=>n==='flow'?child:undefined});const scene=inst.scene();const bg=scene.items.find(p=>p.part==='card/body');assert.equal(bg.rect[2],120);assert.equal(bg.rect[3],46);
 assert.match(DSM.component.validate({...parent,layout:{mode:'row',gap:23}}).join('\n'),/spacing token/);
});
test('content slots render defaults, supply distinct linked definitions per instance and remain isolated',()=>{
 const shell=blank('shell',200,100);shell.category='component';shell.parts.content={kind:'child',component:'knob',contentSlot:true,at:[8,8],size:[60,60]};
 const p=blank('page',600,200);p.parts.a={kind:'child',component:'shell',at:[0,0],content:{content:'chip-panel'}};p.parts.b={kind:'child',component:'shell',at:[220,0]};
 const all={...DSM.components,shell},inst=DSM.instance(p,{resolve:n=>all[n]});assert.equal(inst.child('a/content').component.name,'chip-panel');assert.equal(inst.child('b/content').component.name,'knob');assert.equal(shell.parts.content.component,'knob');inst.sendTo('a/content','POINTER_ENTER');assert.equal(inst.child('b/content').matches('interaction.rest'),true);
 assert.throws(()=>DSM.instance(p,{resolve:n=>({...all,shell:{...shell,parts:{content:{...shell.parts.content,contentSlot:false}}}})[n]}),/slot/);
});
test('page operations retain responsive layout, content slots, scenarios and overrides through persistence and undo',t=>{
 const {s,nodeId}=fixture(t),group=add(s,nodeId,'group',{name:'panel'}),slot=add(s,nodeId,'slot',{name:'content',parentPath:group});
 call(s,'set_layout',{nodeId,path:group,layout:{mode:'column',gap:'group',padding:'section',responsive:[{below:'compact',set:{mode:'row'}}]}});
 call(s,'promote_page_item',{nodeId,path:group,name:'panel'});call(s,'set_instance_content',{nodeId,path:group,slot:'content',component:'chip-panel'});
 assert.equal(s.preview(nodeId).inst.child('panel/content').component.name,'chip-panel');assert.ok(s.composition(nodeId).nodes.find(n=>n.path===group).children.find(n=>n.path===slot).contentOverride);
 call(s,'set_page_scenario',{nodeId,scenario:{name:'Disabled',why:'The page shows a disabled action.',targets:{'panel/content':{story:'Disabled, on'}}}});call(s,'set_page_scenario_preview',{nodeId,name:'Disabled'});
 const view=s.preview(nodeId);assert.equal(view.inst.child('panel/content').matches('availability.disabled'),true);
 call(s,'set_page_viewport',{nodeId,width:375,height:700});assert.equal(new Store(s.root).state.document.boards.find(b=>b.id===nodeId).viewport.w,375);
 assert.match(call(s,'export',{nodeId,format:'svg'}).text,/383/);call(s,'undo');assert.equal(s.state.document.boards.find(b=>b.id===nodeId).viewport,undefined);
});
test('scenarios reset deterministically, carry text fixtures and numeric values, and reject invalid references',t=>{
 const {s,nodeId}=fixture(t),knob=add(s,nodeId,'component',{component:'knob'});
 const scenario={name:'Populated',why:'A populated control shows the saved amount.',targets:{[knob]:{slots:{label:'Amount'},values:{value:.8}}}};call(s,'set_page_scenario',{nodeId,scenario});call(s,'set_page_scenario_preview',{nodeId,name:scenario.name});assert.match(call(s,'export',{nodeId,format:'svg'}).text,/Amount/);
 call(s,'set_page_scenario_preview',{nodeId,name:null});assert.ok(!call(s,'export',{nodeId,format:'svg'}).text.includes('Amount'));
 const saved=JSON.stringify(s.state);assert.throws(()=>call(s,'set_page_scenario',{nodeId,scenario:{...scenario,targets:{missing:{story:'Off'}}}}),/target/);assert.equal(JSON.stringify(s.state),saved);
 assert.throws(()=>call(s,'set_page_scenario',{nodeId,scenario:{...scenario,targets:{[knob]:{values:{value:3}}}}}),/range/);
});
test('property sources follow state, system and local precedence and reset restores sharing',t=>{
 const {s,nodeId}=fixture(t),chip=add(s,nodeId,'component',{component:'chip-panel'});const source=s.components['chip-panel'],part=Object.keys(source.parts).find(id=>source.parts[id].kind==='box');
 call(s,'set_instance_override',{nodeId,path:chip,part,property:'radius',value:'panel'});
 const report=call(s,'get_property_sources',{nodeId,part:chip+'/'+part}),radius=report.properties.find(p=>p.key==='radius');assert.equal(report.layers[radius.winner].label,'Instance look override');assert.equal(radius.resolved,s.state.systems.ableton.scale.radius.panel);
 const saved=new Store(s.root);assert.equal(saved.preview(nodeId).inst.child(chip).overrides[part].radius,'panel');
 call(s,'reset_instance_override',{nodeId,path:chip,part,property:'radius'});assert.ok(!s.preview(nodeId).inst.child(chip).overrides[part]);
 assert.throws(()=>call(s,'set_instance_override',{nodeId,path:chip,part,property:'fill',value:'#ff0000'}),/colour role/);
});
test('slot cycles, removal of used slots and malformed layouts fail before writing',t=>{
 const {s,nodeId}=fixture(t),g=add(s,nodeId,'group',{name:'panel'});add(s,nodeId,'slot',{parentPath:g,name:'content'});call(s,'promote_page_item',{nodeId,path:g,name:'panel'});
 const before=JSON.stringify(s.state);assert.throws(()=>call(s,'set_instance_content',{nodeId,path:g,slot:'content',component:'screen'}),/shared definition/);assert.equal(JSON.stringify(s.state),before);
 assert.throws(()=>call(s,'set_layout',{nodeId,layout:{mode:'grid'}}),/layout mode/);
 assert.throws(()=>call(s,'set_item_constraints',{nodeId,path:g,constraints:{minWidth:200,maxWidth:100}}),/minimum/);
});
test('scenario visibility survives nested fixtures and collapses hidden items in layout',()=>{
 const child=blank('child',100,100);child.slots.title='Default';child.parts.title={kind:'text',slot:'title',rect:[0,0,100,30]};child.look.push({part:'title',set:{text:'text.surface'}});
 const page=blank('page',400,400);page.layout={mode:'column',gap:'group',padding:'inset'};page.parts.group={kind:'child',component:'child',at:[0,0]};page.parts.second={kind:'child',component:'child',at:[0,0]};
 const inst=DSM.instance(page,{resolve:()=>child}),scenario={name:'Empty',why:'The first group is absent when no data exists.',targets:{group:{hidden:true},'group/title':{hidden:true},second:{slots:{title:'Still here'}}}};S.apply(DSM,inst,scenario);const scene=inst.scene(S.options(scenario));assert.equal(scene.items.find(p=>p.part==='group/title').hidden,true);assert.deepEqual(scene.items.find(p=>p.part==='second/body').rect,[8,8,100,100]);assert.equal(scene.items.find(p=>p.part==='second/title').text,'Still here');
});
test('shared slots cannot be removed while used, and local overrides cannot hide required focus feedback',t=>{
 const {s,nodeId}=fixture(t),g=add(s,nodeId,'group',{name:'panel'});add(s,nodeId,'slot',{parentPath:g,name:'content'});call(s,'promote_page_item',{nodeId,path:g,name:'panel'});call(s,'set_instance_content',{nodeId,path:g,slot:'content',component:'chip-panel'});
 const board=call(s,'create_artboard',{component:'panel'}).nodeId;assert.throws(()=>call(s,'expose_content_slot',{nodeId:board,path:'content',enabled:false}),/in use/);
 const chip=add(s,nodeId,'component',{component:'chip-panel'}),ring=Object.keys(s.components['chip-panel'].parts).find(id=>s.components['chip-panel'].parts[id].kind==='ring');
 assert.throws(()=>call(s,'set_instance_override',{nodeId,path:chip,part:ring,property:'hidden',value:true}),/focus/i);
});
test('property trace shows inactive state rules and the winning design-system rule',t=>{
 const {s,nodeId}=fixture(t),chip=add(s,nodeId,'component',{component:'chip-panel'}),part=Object.keys(s.components['chip-panel'].parts).find(id=>s.components['chip-panel'].parts[id].kind==='box');
 call(s,'set_tokens',{systemId:'ableton',section:'componentLooks',key:'chip-panel',value:[{part,set:{radius:'group'}}]});const trace=s.propertySources(nodeId,chip+'/'+part),radius=trace.properties.find(p=>p.key==='radius');assert.equal(trace.layers[radius.winner].label,'System component look');
 const target=s.components['chip-panel'].look.find(r=>r.when&&r.part);const other=s.propertySources(nodeId,chip+'/'+target.part);assert.ok(other.layers.some(l=>l.label.startsWith('State rule')&&!l.active));
});
test('property inspection retains nested and outer override sources in winning order',()=>{
 const shell=blank('shell',200,100);shell.parts.control={kind:'child',component:'chip-panel',at:[0,0],overrides:{hit:{radius:'group'}}};const page=blank('page',400,400);page.parts.card={kind:'child',component:'shell',at:[0,0],overrides:{'control/hit':{radius:'panel'}}};
 const all={...DSM.components,shell,page},system=require('../design-systems/ableton.json'),themed=Object.fromEntries(Object.entries(all).map(([n,c])=>[n,System.component(c,system)]));
 System.withSystem(DSM,DSM.tokens,system,themed,()=>{const inst=DSM.instance(themed.page),trace=require('../adapters/canvas/preview').trace(DSM,all,system,inst,'card/control/hit'),p=trace.properties.find(p=>p.key==='radius');assert.equal(p.value,'panel');assert.deepEqual(p.chain.filter(c=>trace.layers[c.layer].label==='Instance look override').map(c=>c.value),['group','panel']);});
});
test('hug follows scenario visibility inside nested auto-layout groups',()=>{
 const group=blank('group',200,200);group.layout={mode:'column',gap:'group',padding:'inset'};group.parts.a={kind:'box',rect:[0,0,60,30]};group.parts.b={kind:'box',rect:[0,0,60,30]};
 const page=blank('page',400,400);page.layout={mode:'column',padding:'inset'};page.parts.group={kind:'child',component:'group',at:[0,0],layout:{height:'hug'}};const inst=DSM.instance(page,{resolve:()=>group});
 assert.equal(inst.scene().items.find(p=>p.part==='group/body').rect[3],84);assert.equal(inst.scene({visibility:{group:{b:false}}}).items.find(p=>p.part==='group/body').rect[3],46);
});

test('MCP property inspection honors the saved board story and resets to another story',t=>{
 const {s}=fixture(t),nodeId=call(s,'create_artboard',{component:'chip-panel'}).nodeId;
 const on=s.components['chip-panel'].stories.find(st=>st.state.includes('value.on'));
 call(s,'set_story',{nodeId,story:on.name});assert.ok(call(s,'get_property_sources',{nodeId,part:'hit'}).state.includes('value.on'));
 const off=s.components['chip-panel'].stories.find(st=>st.state.includes('value.off'));
 call(s,'set_story',{nodeId,story:off.name});assert.ok(call(s,'get_property_sources',{nodeId,part:'hit'}).state.includes('value.off'));
});
