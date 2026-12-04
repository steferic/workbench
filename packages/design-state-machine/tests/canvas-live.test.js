'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Node,setup,emit,press}=require('../tools/testkit/canvas-live.js');
const components=require('../index').components;
// The tests of the devices of a project on the canvas are in the project (m4l-devices: dsm/tests/canvas-live.test.js).
test('standalone menu widgets open, choose, dismiss and honor disabled state',()=>{
 for(const component of ['menu','menu-wave','select']){
  const {mount,window,document}=setup(),{m,send}=mount({component,name:component,events:[]},{live:false});const hit=component==='select'?'body':'hit';
  m.walk=4;m.walking=true;press(m,window,hit);assert.equal(m.walk,5);assert.equal(m.walking,false);assert.ok(m.inst.matches('popup.open'),component);assert.equal(document.body.children.length,1,component);
  const list=document.body.children[0];assert.equal(list.role,'listbox');assert.ok(list.children.length>1);
  const label=list.children[1]['aria-label'];emit(list.children[1],'click');assert.ok(m.inst.matches('popup.closed'));assert.equal(m.slots.value,label);assert.equal(document.body.children.length,0);
  emit(m.els[hit],'keydown',{key:'Enter'});assert.ok(m.inst.matches('popup.open'));emit(m.els[hit],'keydown',{key:'Escape'});assert.equal(document.body.children.length,0);
  send('DISABLE');press(m,window,hit);assert.ok(m.inst.matches('popup.closed'));assert.equal(document.body.children.length,0);
  for(const off of m.cleanups)off();assert.ok([...window.listeners.values()].every(s=>s.size===0));
 }
});
test('generic pages wire nested popup boundaries and supplied content instances',()=>{
 const {D,mount,window,document}=setup(),{blank}=require('../adapters/canvas/page-commands');
 const shell=blank('popup-shell',300,200);shell.parts.content={kind:'child',component:'knob',contentSlot:true,at:[0,0]};
 const page=blank('popup-page',800,600);page.parts.card={kind:'child',component:'popup-shell',at:[0,0],content:{content:'select'}};
 const before=D.components;D.components={...components,'popup-shell':shell,'popup-page':page};components['popup-page']=page;components['popup-shell']=shell;
 try{const {m}=mount({component:'popup-page',name:'popup-page',events:[]},{live:false});press(m,window,'card/content/body');assert.ok(m.inst.child('card/content').matches('popup.open'));assert.equal(document.body.children.length,1);emit(document.body.children[0].children[1],'click');assert.equal(m.slots.card.content.value,'Square');assert.equal(document.body.children.length,0);for(const off of m.cleanups)off();}
 finally{D.components=before;delete components['popup-page'];delete components['popup-shell'];}
});
test('popup keyboard navigation, outside dismissal, theme and position are shared',()=>{
 const {mount,window,document}=setup(),{m}=mount({component:'menu',name:'menu',events:[]},{live:false});
 m.system={roles:{...require('../design-systems/neomorphic.json').roles},font:'Inter'};
 emit(m.els.hit,'keydown',{key:'Enter'});emit(m.els.hit,'keydown',{key:'ArrowDown'});assert.ok(m.inst.matches('popup.open'));emit(m.els.hit,'keydown',{key:'Enter'});assert.equal(m.slots.value,'12-TET');assert.equal(document.body.children.length,0);
 emit(m.els.hit,'keydown',{key:'Enter'});window.innerWidth=800;window.innerHeight=600;m.els.hit.getBoundingClientRect=()=>({left:780,top:550,bottom:580,width:100});m.syncPopups();const box=document.body.children[0];assert.equal(box.style.background,m.system.roles['surface.raised']);assert.equal(box.style['--popup-accent'],m.system.roles['signal.primary']);assert.ok(parseFloat(box.style.left)<780);assert.ok(parseFloat(box.style.top)<550);assert.equal(box.style.borderRadius,require('../tokens/scale.json').radius.panel+'px');
 emit(window,'pointerdown',{target:new Node()});assert.ok(m.inst.matches('popup.closed'));assert.equal(document.body.children.length,0);for(const off of m.cleanups)off();
});
test('hidden popup anatomy is also hidden from the accessibility tree',()=>{
 const D=require('../index'),c=D.components.select,inst=D.instance(c);let scene=inst.scene();assert.equal(D.web.describe(scene.items.find(p=>p.part==='list'),()=> '#fff').attrs['aria-hidden'],'true');
 inst.send('POINTER_DOWN');scene=inst.scene();assert.equal(D.web.describe(scene.items.find(p=>p.part==='list'),()=> '#fff').attrs['aria-hidden'],'false');
});

test('a composite preview gets sibling camera definitions without mounting their boards first',()=>{
 const {window}=setup();
 const datamosh={id:'datamosh',params:[{key:'mode',defaultValue:'melt'}]};
 const risograph={id:'risograph',params:[{key:'inks',defaultValue:2}]};
 const catalog=window.CanvasLive.cameraEffects([{component:'datamosh',node:datamosh},{component:'risograph',node:risograph},{component:'group-rack'}]);
 assert.equal(catalog.datamosh,datamosh);
 assert.equal(catalog.risograph,risograph);
 assert.equal(catalog['group-rack'],undefined);
 assert.deepEqual(Object.keys(window.CanvasLive.cameraEffects()).length,0);
});

test('project definitions stay aligned with saved tuned cards when the live catalog adds controls',()=>{
 const {window}=setup();
 const saved={id:'datamosh',params:[{key:'mode'}]};
 const live={id:'datamosh',params:[{key:'mode'},{key:'view'}]};
 const catalog=window.CanvasLive.cameraEffects([{component:'datamosh',node:live}],{datamosh:saved});
 assert.equal(catalog.datamosh,saved);
});
