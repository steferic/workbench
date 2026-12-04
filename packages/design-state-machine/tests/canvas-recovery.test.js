'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Store,ROOT}=require('../adapters/canvas/store'),{call}=require('../adapters/canvas/tools'),{watchSources,codeStatus,changedData}=require('../adapters/canvas/server');
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'dsm-recovery-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root;}
const canvas=root=>JSON.parse(fs.readFileSync(path.join(root,'.dsm/canvas.json'),'utf8'));
const until=async(ok,ms=8000)=>{for(const end=Date.now()+ms;Date.now()<end;await new Promise(r=>setTimeout(r,50)))if(ok())return true;return ok();};

test('a board whose component is missing waits as a placeholder, stays in the file and comes back with its component',async t=>{
 const root=fixture(t);new Store(root);const doc=canvas(root);
 doc.boards.push({id:'ghost-board',kind:'component',name:'Ghost',component:'ghost',systemId:doc.activeSystem,x:0,y:2000,width:520,height:330,story:null});doc.selection=['ghost-board'];
 fs.writeFileSync(path.join(root,'.dsm/canvas.json'),JSON.stringify(doc));
 const store=new Store(root);
 assert.deepEqual(store.state.document.missing.map(b=>b.id),['ghost-board']);assert.ok(!store.state.document.boards.some(b=>b.id==='ghost-board'));assert.deepEqual(store.state.document.selection,[]);
 store.dispatch({type:'select',ids:[]});assert.ok(canvas(root).boards.some(b=>b.id==='ghost-board'),'the file keeps the board');assert.equal(canvas(root).missing,undefined);
 assert.match(JSON.stringify(await call(store,'get_basic_info',{})),/ghost-board \| Ghost \| component ghost is missing/);
 const knob=JSON.parse(fs.readFileSync(path.join(ROOT,'components/knob.json'),'utf8'));fs.mkdirSync(path.join(root,'components'),{recursive:true});fs.writeFileSync(path.join(root,'components/ghost.json'),JSON.stringify({...knob,name:'ghost'}));
 store.reloadFromDisk();assert.ok(store.state.document.boards.some(b=>b.id==='ghost-board'));assert.equal(store.state.document.missing,undefined);
 fs.rmSync(path.join(root,'components/ghost.json'));store.reloadFromDisk();
 store.dispatch({type:'delete_boards',ids:['ghost-board']});assert.equal(store.state.document.missing,undefined);assert.ok(!canvas(root).boards.some(b=>b.id==='ghost-board'));
 store.dispatch({type:'undo'});assert.deepEqual(store.state.document.missing.map(b=>b.id),['ghost-board'],'undo brings the placeholder back');
});

test('a design system that changes on disk loads again; an invalid one leaves the last valid version and reports the error',async t=>{
 const root=fixture(t),store=new Store(root),file=path.join(root,store.systemFile('ableton')),statuses=[];
 const w=watchSources(store,()=>{},()=>{},()=>{},{code:{check:()=>false,stale:()=>[]},onStatus:()=>statuses.push(store.dataError)});t.after(()=>w.close());
 await new Promise(r=>setTimeout(r,250)); // macOS starts a new watcher a moment after fs.watch returns: an earlier write is lost.
 assert.deepEqual(changedData(store,[store.systemFile('ableton')]),[],'a file that the editor saved is not a change');
 const s=JSON.parse(fs.readFileSync(file,'utf8'));s.name='Ableton edited';fs.writeFileSync(file,JSON.stringify(s,null,2)+'\n');
 assert.ok(await until(()=>store.state.systems.ableton.name==='Ableton edited'),'the store loads the edited file');
 store.dispatch({type:'select',ids:[]});
 fs.writeFileSync(file,'{ not json');
 assert.ok(await until(()=>store.dataError),'the error shows');assert.equal(store.state.systems.ableton.name,'Ableton edited');assert.match(store.dataError,/design-systems\/ableton\.json/);
 fs.writeFileSync(file,JSON.stringify(s,null,2)+'\n');
 assert.ok(await until(()=>store.dataError===null),'a fix clears the error');assert.ok(statuses.length>=2);
});

test('the server is stale while a file of its code differs from the start; a browser file is not a reason to restart',t=>{
 const code=codeStatus(),file=path.join(ROOT,'core/zz-stale-probe.js');t.after(()=>fs.rmSync(file,{force:true}));
 assert.equal(code.check(['adapters/canvas/client.js']),false);assert.deepEqual(code.stale(),[]);
 fs.writeFileSync(file,'// probe\n');assert.equal(code.check(['core/zz-stale-probe.js']),true);assert.deepEqual(code.stale(),['core/zz-stale-probe.js']);
 fs.rmSync(file);assert.equal(code.check(['core/zz-stale-probe.js']),true);assert.deepEqual(code.stale(),[]);
});
