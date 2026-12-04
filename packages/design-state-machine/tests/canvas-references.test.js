'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Store}=require('../adapters/canvas/store'),{call}=require('../adapters/canvas/tools'),{selectionContext}=require('../adapters/canvas/context');
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==';
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'dsm-refs-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return new Store(root);}
const add=(s,component='chip-panel',extra={})=>call(s,'add_reference',{component,name:'Control reference',data:PNG,...extra});
test('reference assets persist once, are shared by definitions, and attachment edits support Undo',t=>{
 const s=fixture(t),r=add(s);add(s,'knob');assert.equal(fs.readdirSync(path.join(s.root,'.dsm/references')).length,1);
 const loaded=new Store(s.root),image=call(loaded,'get_reference_image',r);assert.equal(image.data,PNG);assert.equal(image.mimeType,'image/png');
 call(s,'update_reference',{component:'chip-panel',...r,name:'New name',notes:'Use the arc spacing.',sourceUrl:'https://example.com/design'});
 assert.equal(call(s,'get_references',{component:'chip-panel'}).references[0].notes,'Use the arc spacing.');
 call(s,'remove_reference',{component:'chip-panel',...r});assert.equal(call(s,'get_references',{component:'chip-panel'}).references.length,0);assert.throws(()=>call(s,'get_reference_image',r),/Unknown/);
 call(s,'undo');assert.equal(call(s,'get_reference_image',r).data,PNG);call(s,'redo');assert.equal(call(s,'get_references',{component:'chip-panel'}).references.length,0);
 assert.equal(fs.readdirSync(path.join(s.root,'.dsm/references')).length,1);
});
test('page and nested component references appear in captured AI context without image bytes',t=>{
 const s=fixture(t),{nodeId}=call(s,'create_page',{name:'reference-page'}),{path:part}=call(s,'insert_page_item',{nodeId,kind:'component',component:'knob'});
 add(s,'reference-page',{name:'Page inspiration'});add(s,'knob',{name:'Knob screenshot'});
 const context=selectionContext(s,{selection:[nodeId],selectionPart:{boardId:nodeId,path:part}});
 assert.deepEqual(context.targets[0].references.map(r=>r.name),['Page inspiration','Knob screenshot']);assert.ok(!JSON.stringify(context).includes(PNG));
 const duplicate=call(s,'duplicate_nodes',{nodeId});assert.equal(selectionContext(s,{selection:[duplicate.nodeId]}).targets[0].references.length,1);
});
test('bad uploads, invalid sources, unknown targets and stale writes leave references unchanged',t=>{
 const s=fixture(t),before=JSON.stringify(s.state);
 for(const args of [{data:'not base64'},{data:Buffer.from('<svg onload="alert(1)"/>').toString('base64')},{sourceUrl:'javascript:alert(1)'},{name:''},{component:'missing'},{data:'A'.repeat(17*1024*1024)}])assert.throws(()=>add(s,args.component||'chip-panel',args));
 assert.equal(JSON.stringify(s.state),before);assert.ok(!fs.existsSync(path.join(s.root,'.dsm/references')));
 assert.throws(()=>add(s,'chip-panel',{expectedRevision:99}),/Revision conflict/);assert.ok(!fs.existsSync(path.join(s.root,'.dsm/references')));
 const r=add(s);assert.throws(()=>call(s,'remove_reference',{component:'knob',referenceId:r.referenceId}),/Unknown/);
});
test('asset reads and writes cannot escape the project through symlinks or forged paths',t=>{
 const s=fixture(t),outside=fs.mkdtempSync(path.join(os.tmpdir(),'dsm-ref-outside-'));t.after(()=>fs.rmSync(outside,{recursive:true,force:true}));
 fs.symlinkSync(outside,path.join(s.root,'.dsm/references'));assert.throws(()=>add(s),/symlink/);fs.unlinkSync(path.join(s.root,'.dsm/references'));
 const r=add(s);s.state.document.references['chip-panel'][0].asset='../../package.json';assert.throws(()=>call(s,'get_reference_image',r),/Invalid reference asset/);
});
test('HTTP serves image bytes with the correct MIME type and MCP emits an image block',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dsm-refs-http-')),{start}=require('../adapters/canvas/server');
 const app=start({root,port:0});await new Promise(resolve=>app.server.once('listening',resolve));t.after(async()=>{app.chat.close();await new Promise(resolve=>app.server.close(resolve));fs.rmSync(root,{recursive:true,force:true});});
 const url='http://127.0.0.1:'+app.server.address().port,r=add(app.store),response=await fetch(url+'/api/references/'+r.referenceId+'/image');
 assert.equal(response.headers.get('content-type'),'image/png');assert.equal(Buffer.from(await response.arrayBuffer()).toString('base64'),PNG);
 const forbidden=await fetch(url+'/api/references/'+r.referenceId+'/image',{headers:{Origin:'https://example.com'}});assert.equal(forbidden.status,403);
 const old=process.argv;process.argv=[...old,'--url',url];delete require.cache[require.resolve('../adapters/canvas/mcp')];const {rpc}=require('../adapters/canvas/mcp');process.argv=old;
 await rpc({jsonrpc:'2.0',id:1,method:'initialize'});const result=await rpc({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'get_reference_image',arguments:r}});
 assert.equal(result.result.isError,false);assert.deepEqual(result.result.content[1],{type:'image',mimeType:'image/png',data:PNG});
});

test('promoting a page group retains its references with distinct attachment identities',t=>{
 const s=fixture(t),{nodeId}=call(s,'create_page',{name:'reference-page'}),{path:group}=call(s,'insert_page_item',{nodeId,kind:'group',name:'card'});
 const original=s.preview(nodeId).inst.child(group).component.name,old=add(s,original);
 call(s,'promote_page_item',{nodeId,path:group,name:'shared-card'});
 const refs=call(s,'get_references',{component:'shared-card'}).references;
 assert.equal(refs.length,1);assert.notEqual(refs[0].id,old.referenceId);assert.equal(call(s,'get_reference_image',{referenceId:refs[0].id}).data,PNG);
 call(s,'undo');assert.equal(s.state.document.references['shared-card'],undefined);assert.equal(call(s,'get_reference_image',old).data,PNG);
});

test('a project reference belongs to no definition, and the AI context of every selection includes it',t=>{
 const s=fixture(t),r=add(s,'@project',{name:'Ableton Wavetable'});add(s,'knob',{name:'Knob screenshot'});
 assert.deepEqual(call(s,'get_references',{component:'@project'}).references.map(x=>x.name),['Ableton Wavetable']);
 assert.equal(call(s,'get_reference_image',r).data,PNG);
 const board=s.state.document.boards.find(b=>b.kind==='component');
 const context=selectionContext(s,{selection:board?[board.id]:[]});
 assert.deepEqual(context.projectReferences.map(x=>x.name),['Ableton Wavetable']);
 assert.ok(!context.targets.some(target=>(target.references||[]).some(x=>x.name==='Ableton Wavetable')),'a project reference is not a reference of the definition');
 call(s,'remove_reference',{component:'@project',...r});assert.equal(call(s,'get_references',{component:'@project'}).references.length,0);
 assert.throws(()=>add(s,'@other'),/Choose a page or component/);
});
