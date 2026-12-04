'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const Navigation=require('../adapters/canvas/navigation'),{Store}=require('../adapters/canvas/store'),{call}=require('../adapters/canvas/tools');
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'dsm-nav-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return new Store(root);}
test('collection classification separates pages, composed components, widgets and system boards',()=>{
 const components=[{name:'page',category:'page'},{name:'knob',parts:{body:{kind:'box'}}},{name:'panel',parts:{knob:{kind:'child',component:'knob'}}},{name:'quatro',category:'device'}];
 assert.deepEqual(components.map(c=>Navigation.classify(c)),['pages','base','components','components']);
 assert.equal(Navigation.classify(components[2],{native:true}),'base');
 const catalog=components.map(c=>({...c,collection:Navigation.classify(c)}));
 assert.equal(Navigation.boardCollection({kind:'system'},catalog),'systems');
 assert.equal(Navigation.boardCollection({kind:'visual'},catalog),'visuals');
 assert.equal(Navigation.boardCollection({kind:'component',component:'knob'},catalog),'base');
 assert.equal(Navigation.boardCollection({kind:'component',component:'panel',collection:'pages'},catalog),'pages');
});
test('base collection materialization is idempotent, persists, and does not move existing boards',t=>{
 const store=fixture(t),before=structuredClone(store.state.document.boards);store.dispatch({type:'ensure_collection_boards',collection:'base'});
 const expected=store.navigationCatalog().filter(c=>c.collection==='base');for(const c of expected)assert.ok(store.state.document.boards.some(b=>b.component===c.name));
 const count=store.state.document.boards.length;assert.equal(store.dispatch({type:'ensure_collection_boards',collection:'base'}).added,0);assert.equal(store.state.document.boards.length,count);
 assert.deepEqual(store.state.document.boards.slice(0,before.length),before);
 const added=store.state.document.boards.slice(before.length);for(let i=0;i<added.length;i++)for(let j=i+1;j<added.length;j++){const a=added[i],b=added[j];assert.ok(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y);}
 assert.equal(new Store(store.root).state.document.boards.length,count);
});
test('the canvas file keeps the steps that made generated boards, and only the generated boards that a person changed',t=>{
 const store=fixture(t),file=path.join(store.root,'.dsm/canvas.json'),saved=()=>JSON.parse(fs.readFileSync(file,'utf8'));
 const before=saved().boards.length;store.dispatch({type:'ensure_collection_boards',collection:'base'});store.dispatch({type:'ensure_visual_boards'});
 const made=store.state.document.boards.slice(before);assert.ok(made.length>1);
 assert.equal(saved().boards.length,before);assert.deepEqual(saved().generated,['collection:base','visuals']);
 const reloaded=new Store(store.root).state.document.boards;assert.deepEqual(reloaded.map(b=>b.id),store.state.document.boards.map(b=>b.id));
 const moved=made[0];call(store,'update_board',{nodeId:moved.id,left:moved.x+40});
 assert.deepEqual(saved().boards.slice(before).map(b=>b.id),[moved.id]);
 const again=new Store(store.root).state.document.boards;assert.equal(again.length,store.state.document.boards.length);assert.equal(again.find(b=>b.id===moved.id).x,moved.x+40);
});
test('explicit collection edits use the same persistence and undo contract as MCP',t=>{
 const store=fixture(t),id='component-ableton';call(store,'set_collection',{nodeId:id,collection:'pages'});
 assert.equal(new Store(store.root).state.document.boards.find(b=>b.id===id).collection,'pages');
 call(store,'undo');assert.equal(store.state.document.boards.find(b=>b.id===id).collection,undefined);
 assert.throws(()=>call(store,'set_collection',{nodeId:id,collection:'invalid'}),/Invalid component collection/);
 assert.throws(()=>call(store,'set_collection',{nodeId:'system-ableton',collection:'base'}),/Invalid component collection/);
});
test('previous and next follow collection order, stop at the ends and handle a removed selection',()=>{
 const boards=[{id:'a'},{id:'b'},{id:'c'}];assert.equal(Navigation.adjacent(boards,'b',1),'c');assert.equal(Navigation.adjacent(boards,'b',-1),'a');assert.equal(Navigation.adjacent(boards,'c',1),'c');assert.equal(Navigation.adjacent(boards,'a',-1),'a');assert.equal(Navigation.adjacent(boards,'missing',1),'a');assert.equal(Navigation.adjacent([],null,1),null);
 assert.equal(Navigation.arrowDirection({key:'ArrowRight'}),1);assert.equal(Navigation.arrowDirection({key:'ArrowLeft'}),-1);assert.equal(Navigation.arrowDirection({key:'ArrowRight',metaKey:true}),0);assert.equal(Navigation.arrowDirection({key:'ArrowRight',defaultPrevented:true}),0);
});
test('M4L base catalog follows actual device dependencies rather than unrelated camera and web components',t=>{
 const store=fixture(t);store.project.adapter='m4l-devices';store.m4l=[{id:'lfo',component:'lfo'}];
 const catalog=store.navigationCatalog();assert.equal(catalog.find(c=>c.name==='lfo').collection,'components');assert.equal(catalog.find(c=>c.name==='knob-sm').projectComponent,true);assert.equal(catalog.find(c=>c.name==='knob-sm').collection,'base');assert.equal(catalog.find(c=>c.name==='email-signup').projectComponent,false);
});

test('direct links resolve a component by name before rendering the initial board',()=>{
 const boards=[{id:'first',component:'knob',kind:'component',collection:'base'},{id:'area',component:'group-rack',kind:'component',collection:'components'}];
 const catalog=[];
 assert.deepEqual(Navigation.resolveTarget(new URLSearchParams('component=group-rack'),boards,catalog),{page:'components',view:'one',item:'area'});
 assert.deepEqual(Navigation.resolveTarget(new URLSearchParams('item=area'),boards,catalog),{page:'components',view:'one',item:'area'});
 assert.deepEqual(Navigation.resolveTarget(new URLSearchParams('item=first&component=group-rack'),boards,catalog),{page:'base',view:'one',item:'first'});
 assert.equal(Navigation.resolveTarget(new URLSearchParams('component=missing'),boards,catalog),null);
});
