'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {Store}=require('../adapters/canvas/store'),Project=require('../adapters/canvas/project');
const CLI=require('../adapters/canvas/project-cli'),DSM=require('../index');
// The device of the fixture project: the sample device of the DSM (examples/project), as "allpass".
const device=()=>({...JSON.parse(fs.readFileSync(path.join(__dirname,'../examples/project/dsm/components/sample-meter.json'),'utf8')),name:'allpass'});
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dsm-native-project-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 fs.mkdirSync(path.join(root,'lib'));fs.mkdirSync(path.join(root,'devices'));
 fs.writeFileSync(path.join(root,'lib/amxd.py'),'def write(*args):\n raise Exception("Inventory must not write native artifacts")\n');
 fs.writeFileSync(path.join(root,'devices/allpass.py'),'import amxd\namxd.write("All-Pass", "audio", {"patcher":{"boxes":[]}})\n');
 // A project of version 2 (tools/sources.js): its device component and its catalog are its own.
 fs.mkdirSync(path.join(root,'.dsm'));fs.mkdirSync(path.join(root,'dsm/components'),{recursive:true});
 fs.writeFileSync(path.join(root,'.dsm/project.json'),JSON.stringify({schema:'dsm-project-v2',adapter:'m4l-devices',components:'dsm/components',catalog:'dsm/catalog.json',systems:'design/canvas/systems',buildSystem:'ableton'}));
 fs.writeFileSync(path.join(root,'dsm/catalog.json'),JSON.stringify({groups:{'Audio effects':['allpass']},effects:{}}));
 fs.writeFileSync(path.join(root,'dsm/components/allpass.json'),JSON.stringify(device()));
 CLI.init(root);return root;
}
test('native project discovers source devices and persists experiments in its own repo',t=>{
 const root=fixture(t),s=new Store(root);assert.equal(s.m4l.length,1);assert.equal(s.m4l[0].name,'All-Pass');
 assert.equal(s.projectInfo.sources[0].generator,'devices/allpass.py');assert.equal(s.state.document.boards.filter(b=>b.deviceId).length,1);
 const before=fs.readFileSync(path.join(root,'.dsm/canvas.json'),'utf8');
 new Store(root,{readOnly:true});assert.equal(fs.readFileSync(path.join(root,'.dsm/canvas.json'),'utf8'),before);
 s.dispatch({type:'set_active_system',systemId:'neomorphic'});assert.equal(s.state.document.buildSystemId,'ableton');
 s.dispatch({type:'set_build_system',systemId:'neomorphic'});assert.equal(new Store(root).state.document.buildSystemId,'neomorphic');
 s.dispatch({type:'undo'});assert.equal(s.state.document.buildSystemId,'ableton');
 assert.equal(fs.existsSync(path.join(root,'design/dsm')),false);assert.equal(fs.existsSync(path.join(root,'components')),false);
 CLI.init(root);assert.equal(new Store(root).state.document.boards.filter(b=>b.deviceId).length,1);
});
test('project paths cannot escape through traversal or a directory symlink',t=>{
 const root=fixture(t);assert.throws(()=>Project.local(root,'../elsewhere'),/escapes/);
 fs.symlinkSync(os.tmpdir(),path.join(root,'outside'));assert.throws(()=>Project.local(root,'outside/system.json'),/symlink/);
});
test('native export carries edited tokens into Max and preserves behavior',t=>{
 const root=fixture(t),s=new Store(root),originalTokens=DSM.tokens,originalComponents=DSM.components;
 const baseline=CLI.prepare(root);assert.equal(fs.existsSync(path.join(root,'design/dsm')),false);
 s.dispatch({type:'update_system',systemId:'ableton',section:'roles',key:'shadow.drop',value:'#010203'});
 const result=CLI.sync(root),suite=JSON.parse(fs.readFileSync(path.join(root,'design/dsm/suite.json')));
 assert.notEqual(result.designHash,baseline.designHash);assert.equal(suite.palette['shadow.drop'],'#010203');assert.equal(suite.project.systemId,'ableton');
 const ctx=vm.createContext({max:{getcolor:()=>[1,0,0,1]}});vm.runInContext(fs.readFileSync(path.join(root,'js/_dsm.js'),'utf8'),ctx);
 assert.deepEqual(JSON.parse(JSON.stringify(ctx.DSM.components.allpass.machine)),device().machine);
 // The build follows the Live theme: a bound role reads Live's colour; the system colour is the fallback.
 assert.deepEqual(Array.from(ctx.DSM.max.color('shadow.drop')),[1,0,0,1]);assert.equal(suite.project.liveTheme,true);
 assert.equal(suite.project.systemFile,'design/canvas/systems/ableton.json');assert.equal(fs.readFileSync(path.join(root,'design/dsm/suite.json'),'utf8').split('\n').length,2);
 const outside=vm.createContext({});vm.runInContext(fs.readFileSync(path.join(root,'js/_dsm.js'),'utf8'),outside);
 assert.deepEqual(Array.from(outside.DSM.max.color('shadow.drop')),[1/255,2/255,3/255,1]);
 assert.equal(DSM.tokens,originalTokens);assert.equal(DSM.components,originalComponents);
 const previous=fs.readFileSync(path.join(root,'js/_dsm.js'),'utf8');
 const next=new Store(root);next.dispatch({type:'update_system',systemId:'ableton',section:'roles',key:'text.surface',value:next.state.systems.ableton.roles['surface.device']});
 assert.throws(()=>CLI.sync(root),/failed validation/);assert.equal(fs.readFileSync(path.join(root,'js/_dsm.js'),'utf8'),previous);
 assert.equal(DSM.tokens,originalTokens);assert.equal(DSM.components,originalComponents);
});
test('a system with liveTheme false draws its own fixed palette in Live',t=>{
 const root=fixture(t);CLI.init(root);const file=path.join(root,'design/canvas/systems/ableton.json'),s=JSON.parse(fs.readFileSync(file));
 s.liveTheme=false;s.roles['shadow.drop']='#010203';fs.writeFileSync(file,JSON.stringify(s));
 const result=CLI.sync(root);assert.equal(result.liveTheme,false);
 const ctx=vm.createContext({max:{getcolor:()=>[1,0,0,1]}});vm.runInContext(fs.readFileSync(path.join(root,'js/_dsm.js'),'utf8'),ctx);
 assert.deepEqual(Array.from(ctx.DSM.max.color('shadow.drop')),[1/255,2/255,3/255,1]);
});
test('a changed build selection aborts export before native files are written',t=>{
 // The sync checks every component through the cache (tools/cache.js): the first check changes the selection.
 const Cache=require('../tools/cache'),root=fixture(t),originalCheck=Cache.checked;let changed=false;
 Cache.checked=function(...a){
  if(!changed){changed=true;const file=path.join(root,'.dsm/canvas.json'),doc=JSON.parse(fs.readFileSync(file));doc.buildSystemId='neomorphic';fs.writeFileSync(file,JSON.stringify(doc));}
  return originalCheck(...a);
 };
 try{assert.throws(()=>CLI.sync(root),/changed during export/);assert.equal(fs.existsSync(path.join(root,'js/_dsm.js')),false);}
 finally{Cache.checked=originalCheck;}
});
test('a system gives a device the layout of one of its variants, in the canvas and in the build',t=>{
 const root=fixture(t),variant=(name,extra)=>({...device(),name,variant:'Wide',variantOf:'allpass',...extra});
 fs.writeFileSync(path.join(root,'dsm/components/allpass--wide.json'),JSON.stringify(variant('allpass--wide')));
 fs.writeFileSync(path.join(root,'dsm/components/allpass--bare.json'),JSON.stringify(variant('allpass--bare',{stories:[]})));
 const s=new Store(root);
 s.dispatch({type:'update_system',systemId:'neomorphic',section:'layouts',key:'allpass',value:'allpass--wide'});
 assert.equal(s.sources('neomorphic').allpass.name,'allpass--wide');assert.equal(s.sources('ableton').allpass.name,'allpass');
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root,'design/canvas/systems/neomorphic.json'))).layouts,{allpass:'allpass--wide'});
 // Only a variant of the component, with every story of the component (a board keeps its story when the system changes).
 assert.throws(()=>s.dispatch({type:'update_system',systemId:'ableton',section:'layouts',key:'allpass',value:'chip-panel'}),/one of its variants/);
 assert.throws(()=>s.dispatch({type:'update_system',systemId:'ableton',section:'layouts',key:'allpass',value:'allpass--bare'}),/has no story On/);
 // The build bakes the layout under the device name, and only if the layout has a Max host of its own.
 s.dispatch({type:'set_build_system',systemId:'neomorphic'});
 assert.throws(()=>CLI.prepare(root),/no Max host: allpass → allpass--wide/);
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'.dsm/project.json')));manifest.hosts={max:'dsm/hosts/max'};
 fs.writeFileSync(path.join(root,'.dsm/project.json'),JSON.stringify(manifest));
 fs.mkdirSync(path.join(root,'dsm/hosts/max'),{recursive:true});fs.writeFileSync(path.join(root,'dsm/hosts/max/allpass--wide.js'),'// the Max host of the wide layout\n');
 CLI.sync(root);const ctx=vm.createContext({});vm.runInContext(fs.readFileSync(path.join(root,'js/_dsm.js'),'utf8'),ctx);
 assert.equal(ctx.DSM.components.allpass.name,'allpass--wide');assert.equal(ctx.DSM.components.allpass.variantOf,'allpass');
 // A null value gives the component its own layout again.
 new Store(root).dispatch({type:'update_system',systemId:'neomorphic',section:'layouts',key:'allpass',value:null});
 assert.equal(new Store(root).sources('neomorphic').allpass.name,'allpass');
});
