'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Store}=require('../adapters/canvas/store'),{invocation,readEvent}=require('../adapters/canvas/chat'),Source=require('../adapters/canvas/source-changes');
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'dsm-code-chat-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return {root,store:new Store(root)};}
test('code mode enables real local editing while canvas-only mode stays restricted',()=>{
 const code=invocation('codex','http://127.0.0.1:4197','code');assert.ok(code.args.includes('workspace-write'));assert.ok(code.args.includes('features.shell_tool=true'));assert.ok(code.args.includes('--add-dir'));assert.ok(!code.args.includes('--dangerously-bypass-approvals-and-sandbox'));
 const claude=invocation('claude','http://127.0.0.1:4197','code');assert.ok(claude.args.includes('Read,Edit,Write,Glob,Grep,Bash'));assert.ok(claude.args.includes('acceptEdits'));assert.ok(!claude.args.includes('--dangerously-skip-permissions'));
 assert.ok(invocation('codex','http://127.0.0.1:4197','canvas').args.includes('read-only'));assert.throws(()=>invocation('codex','http://127.0.0.1:4197','anything'),/Choose/);
});
test('source evidence compares the working files before this request, including untracked files',t=>{
 const {root}=fixture(t);fs.writeFileSync(path.join(root,'value.js'),'exports.value = 1;\n');fs.writeFileSync(path.join(root,'already-dirty.js'),'user edits\n');fs.writeFileSync(path.join(root,'.env'),'PRIVATE=secret');const before=Source.snapshot(root);
 fs.writeFileSync(path.join(root,'value.js'),'exports.value = 2;\n');fs.writeFileSync(path.join(root,'new.py'),'value = 2\n');const files=Source.changes(before,Source.snapshot(root));assert.deepEqual(files.map(f=>f.path),['new.py','value.js']);assert.equal(files[1].before,'exports.value = 1;\n');assert.equal(files[1].after,'exports.value = 2;\n');assert.ok(!before.has('.env'));
});
test('external design edits reload without overwriting code edits or retaining stale undo snapshots',t=>{
 const {root,store}=fixture(t);store.dispatch({type:'ensure_visual_boards'});const file=path.join(root,store.visualFile('orbit')),recipe=JSON.parse(fs.readFileSync(file));recipe.params.speed=.21;fs.writeFileSync(file,JSON.stringify(recipe));const previous=store.state.document.revision;let notified;store.listeners.add(r=>notified=r);
 assert.throws(()=>store.dispatch({type:'select',ids:[]}),/changed outside/);const result=store.reloadFromDisk();assert.equal(result.undoReset,true);assert.ok(notified>previous);assert.equal(store.state.visualPatterns.orbit.params.speed,.21);assert.equal(store.snapshot().canUndo,false);store.dispatch({type:'update_visual_pattern',patternId:'orbit',patch:{params:{speed:.22}}});assert.equal(JSON.parse(fs.readFileSync(file)).params.speed,.22);
});
test('failed reload preserves the active store and external invalid file for repair',t=>{
 const {root,store}=fixture(t);const file=path.join(root,store.systemFile('ableton'));fs.writeFileSync(file,'invalid json');const before=store.snapshot();assert.throws(()=>store.reloadFromDisk());assert.deepEqual(store.snapshot(),before);assert.equal(fs.readFileSync(file,'utf8'),'invalid json');
});
test('file and command events are visible as activity without exposing reasoning',()=>{
 assert.equal(readEvent('codex',{type:'item.completed',item:{type:'file_change',status:'completed',changes:[{path:'src/main.js'}]}}).activity,'Files · src/main.js · completed');assert.match(readEvent('codex',{item:{type:'command_execution',command:'npm test',status:'completed'}}).activity,/npm test/);
});
test('code-mode MCP edits keep Undo while direct source edits reload saved design data',t=>{
 const {root,store}=fixture(t),{refreshSource}=require('../adapters/canvas/server');store.dispatch({type:'ensure_visual_boards'});store.dispatch({type:'update_visual_pattern',patternId:'orbit',patch:{params:{speed:.18}}});let refreshed=0;const changed=[{root,path:store.visualFile('orbit')}];
 const mcp=refreshSource(store,changed,()=>refreshed++);assert.ok(store.snapshot().canUndo);assert.equal(mcp.undoReset,undefined);assert.equal(refreshed,1);
 const file=path.join(root,store.visualFile('orbit')),recipe=JSON.parse(fs.readFileSync(file));recipe.params.speed=.29;fs.writeFileSync(file,JSON.stringify(recipe));
 const direct=refreshSource(store,changed,()=>refreshed++);assert.equal(direct.undoReset,true);assert.equal(store.state.visualPatterns.orbit.params.speed,.29);assert.equal(refreshed,2);
});
