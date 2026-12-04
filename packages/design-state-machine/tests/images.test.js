const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');
const src = 'data:image/png;base64,iVBORw0KGgo=';
const component = () => ({schema:'dsm-component-v1',name:'image-test',size:{w:200,h:100},machine:{id:'image-test',initial:'visible',states:{visible:{on:{HIDE:'hidden'}},hidden:{}}},parts:{photo:{kind:'image',rect:[10,15,180,70],src}},look:[{when:'hidden',part:'photo',set:{hidden:true}}]});
test('embedded images retain geometry, source and state visibility through SVG rendering',()=>{
 const c=component();
 assert.deepEqual(DSM.component.validate(c),[]);
 const actor=DSM.createMachine(c.machine).start();
 const item=DSM.component.scene(c,actor).items[0];
 assert.deepEqual(item.rect,[10,15,180,70]);
 const svg=DSM.web.svg(DSM.component.scene(c,actor));
 assert.match(svg,/<image data-part="photo"/);
 assert.ok(svg.includes(`href="${src}"`));
 assert.match(svg,/preserveAspectRatio="xMidYMid meet"/);
 actor.send('HIDE');
 assert.match(DSM.web.svg(DSM.component.scene(c,actor)),/opacity:0/);
 c.parts.photo.fit='cover';
 assert.match(DSM.web.svg(DSM.component.scene(c,actor)),/xMidYMid slice/);
});
test('images reject external URLs and active SVG payloads and validate fit and geometry',()=>{
 for(const bad of ['https://example.com/a.png','javascript:alert(1)','data:image/svg+xml;base64,PHN2Zz4=']){
  const c=component();c.parts.photo.src=bad;
  assert.match(DSM.component.validate(c).join('\n'),/embedded PNG/);
  assert.match(DSM.web.svg(DSM.component.scene(c,DSM.createMachine(c.machine).start())),/href=""/);
 }
 const c=component(); c.parts.photo.fit='stretch'; c.parts.photo.rect=[1,2];
 assert.match(DSM.component.validate(c).join('\n'),/rect/);
 assert.match(DSM.component.validate(c).join('\n'),/fit must/);
});
