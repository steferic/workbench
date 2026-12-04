const test=require('node:test');
const assert=require('node:assert/strict');
const DSM=require('../index.js');
const {exportLayout}=require('../adapters/max/tools/export-layout.js');
const actor=c=>DSM.createMachine(c.machine).start();
const devices=Object.values(DSM.components).filter(c=>c.category==='device');
test('every device uses the shared body and display patterns without local surface radii',()=>{
 for(const c of devices){assert.equal(c.parts.body.style,'audio.body',c.name);assert.ok(['audio.display','tint.display'].includes(c.parts.lcd.style),c.name);for(const p of Object.values(c.parts))if(p.style){assert.equal(p.radius,undefined,c.name);assert.ok(DSM.tokens.styles.patterns[p.style]);}}
});
test('one style and radius token change reaches every device and the Max export',()=>{
 const pattern=DSM.tokens.styles.patterns['audio.display'],old=pattern.fill,oldRadius=DSM.tokens.scale.radius.display;
 try{pattern.fill='surface.group';DSM.tokens.scale.radius.display=9;
  for(const c of devices.filter(c=>c.parts.lcd.style==='audio.display')){const scene=DSM.component.scene(c,actor(c)),lcd=scene.items.find(p=>p.part==='lcd');assert.equal(lcd.fill,'surface.group',c.name);assert.equal(lcd.radius,9,c.name);}
  const lcd=exportLayout('lfo').sections.find(p=>p.id==='lcd');assert.equal(lcd.role,'surface.group');assert.equal(lcd.radius,9);
 }finally{pattern.fill=old;DSM.tokens.scale.radius.display=oldRadius;}
});
// The examples below are the DSM's device (lfo); the loops above also cover a project's devices (DSM_PROJECT).
test('state looks override a shared style without changing the style definition',()=>{
 const c=structuredClone(DSM.components.lfo);c.look.push({part:'lcd',when:'power.bypassed',set:{stroke:'state.alert'}});
 const a=actor(c);a.send('BYPASS');assert.equal(DSM.component.look(c,a).lcd.stroke,'state.alert');assert.equal(DSM.tokens.styles.patterns['audio.display'].stroke,'line.display');
});
test('unknown styles and style roles are validation errors',()=>{
 const c=structuredClone(DSM.components.lfo);c.parts.lcd.style='missing';assert.ok(DSM.component.validate(c).some(e=>e.includes('unknown style')));
 c.parts.lcd.style='test';assert.ok(DSM.component.validate(c,{roles:DSM.tokens.roles.roles,styles:{...DSM.tokens.styles.patterns,test:{fill:'bad.role'}}}).some(e=>e.includes('unknown role')));
});
