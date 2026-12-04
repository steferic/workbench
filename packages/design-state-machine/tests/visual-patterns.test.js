'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const DSM=require('../index'),V=require('../kits/visual-patterns/engine').visualPatterns,defaults=require('../kits/visual-patterns/defaults.json');
const {Store}=require('../adapters/canvas/store'),{call}=require('../adapters/canvas/tools');
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'visual-patterns-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return {root,store:new Store(root)};}
function numbers(o,out=[]){if(typeof o==='number')out.push(o);else if(o&&typeof o==='object')for(const v of Object.values(o))numbers(v,out);return out;}
test('all defaults render deterministic finite marks with continuous time and fixed topology',()=>{
 for(const p of Object.values(defaults)){
  V.validate(p,DSM.tokens.roles.roles);const a=V.frame(p,{time:1}),b=V.frame(p,{time:1.00001});
  assert.deepEqual(a,V.frame(p,{time:1}));assert.notDeepEqual(a,V.frame(p,{time:2}),p.id);
  const aa=numbers(a),bb=numbers(b);assert(aa.every(Number.isFinite));assert.equal(aa.length,bb.length,p.id);
  assert(Math.max(...aa.map((x,i)=>Math.abs(x-bb[i])))<.01,p.id+' jumps in time');
  for(const[key,c]of Object.entries(V.controls))if(c.continuous){const q=structuredClone(p);q.params[key]+=.00001;const cc=numbers(V.frame(q,{time:1}));assert.equal(aa.length,cc.length);assert(Math.max(...aa.map((x,i)=>Math.abs(x-cc[i])))<.05,p.id+' jumps in '+key);}
  for(const edge of ['min','max']){const q=structuredClone(p);for(const[k,c]of Object.entries(V.controls))q.params[k]=c[edge];assert(numbers(V.frame(q,{time:100,level:1})).every(Number.isFinite));}
  assert.doesNotMatch(DSM.web.svg(a),/NaN|Infinity/);
 }
});
test('playback statechart explicitly handles play, pause and reduced motion',()=>{
 const actor=DSM.createMachine(V.playback).start();assert.equal(actor.value,'playing');actor.send('PAUSE');assert.equal(actor.value,'paused');actor.send('REDUCE');assert.equal(actor.value,'reduced');actor.send('PLAY');assert.equal(actor.value,'playing');
});
test('optional library, recipe forks, edits, undo and export use project-owned files',t=>{
 const {root,store}=fixture(t);assert.equal(store.state.document.visualPatternsEnabled,false);assert(!fs.existsSync(path.join(root,'visual-patterns')));
 const fork=call(store,'create_visual_pattern',{name:'Soft orbit',sourceId:'orbit'});assert.equal(fork.patternId,'soft-orbit');
 const board=call(store,'add_visual_pattern_board',{patternId:fork.patternId});
 call(store,'update_visual_pattern',{patternId:fork.patternId,patch:{params:{...defaults.orbit.params,amount:.8}}});
 assert.equal(new Store(root).state.visualPatterns['soft-orbit'].params.amount,.8);assert.equal(store.state.visualPatterns.orbit.params.amount,defaults.orbit.params.amount);
 assert.equal(JSON.parse(call(store,'export',{nodeId:board.nodeId,format:'json'}).text).id,'soft-orbit');assert.match(call(store,'export',{nodeId:board.nodeId,format:'svg'}).text,/<svg/);
 store.dispatch({type:'undo'});assert.equal(store.state.visualPatterns['soft-orbit'].params.amount,defaults.orbit.params.amount);
 store.dispatch({type:'redo'});store.dispatch({type:'set_active_system',systemId:'neomorphic'});assert.equal(store.state.document.boards.find(b=>b.id===board.nodeId).systemId,'neomorphic');
 call(store,'enable_visual_patterns',{enabled:false});assert(fs.existsSync(path.join(root,'visual-patterns/soft-orbit.json')));
});
test('invalid recipes and external changes cannot overwrite saved visual patterns',t=>{
 const {root,store}=fixture(t);call(store,'enable_visual_patterns',{enabled:true});const before=JSON.stringify(store.state);
 for(const patch of [{role:'#fff'},{renderer:'script'},{params:{...defaults.orbit.params,detail:3.5}},{params:{...defaults.orbit.params,speed:Infinity}}])assert.throws(()=>call(store,'update_visual_pattern',{patternId:'orbit',patch}),/Visual pattern/);
 assert.equal(JSON.stringify(store.state),before);
 const file=path.join(root,'visual-patterns/orbit.json');fs.appendFileSync(file,'\n');assert.throws(()=>call(store,'update_visual_pattern',{patternId:'orbit',patch:{name:'Changed'}}),/outside the editor/);
});
test('Max bundle includes the same clock-free visual renderer and project recipes',()=>{
 const code=require('../adapters/max/tools/bundle').build(['chip-panel'],{visualPatterns:defaults});const context=vm.createContext({});vm.runInContext(code,context);
 const scene=context.DSM.visualPatterns.frame(context.DSM.visualPatternData.orbit,{time:2});assert.deepEqual(JSON.parse(JSON.stringify(scene)),V.frame(defaults.orbit,{time:2}));
});
test('host-integrated phase holds the pose when speed changes',()=>{
 const recipe=structuredClone(defaults.orbit),a=V.frame(recipe,{phase:3,time:20});recipe.params.speed=0;
 assert.deepEqual(V.frame(recipe,{phase:3,time:20}),a);
 assert.notDeepEqual(V.frame(recipe,{phase:3.01,time:20}),a);
});
