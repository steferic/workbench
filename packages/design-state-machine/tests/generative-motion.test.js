const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const DSM=require('../kits/generative/motion.js'),G=DSM.generativeGeometry;
const local=path.join(__dirname,'../.local/book-of-shapes');
const present=fs.existsSync(path.join(local,'catalog.json'));
const read=id=>JSON.parse(fs.readFileSync(path.join(local,'recipes',id+'.json')));
function points(frame){const out=[];G.walk(frame.shape,(s,m)=>{out.push(s.points.length);for(const i of [0,Math.floor(s.points.length/2)])if(s.points[i])out.push(...G.point(s.points[i],m));});return out;}
function distance(a,b){assert.equal(a.length,b.length,'geometry identities must persist');let max=0;for(let i=0;i<a.length;i++)max=Math.max(max,Math.abs(a[i]-b[i]));return max;}
const fixture={id:'iso-cross',controls:[{key:'gap',value:2,min:0,max:10,integer:true}],steps:[{op:'number',args:{value:2},integer:true,parameter:'gap'},{op:'circle',args:{radius:10,renderMode:0,strokeWidth:1}},{op:'translate',args:{x:0,y:0},refs:{svg:[1,'svg'],x:[0,'out']}},{op:'crop',args:{padding:2},refs:{svg:[2,'svg']}},{op:'drawing',args:{},refs:{svg:[3,'svg'],width:[3,'width'],height:[3,'height']}}],output:4};
test('motion recipes allow fractional form values without mutating the source',()=>{
 const p=DSM.generativeMotion.prepare(fixture);assert.equal(p.controls[0].integer,false);assert.equal(p.steps[0].integer,false);assert.equal(fixture.controls[0].integer,true);
});
test('fixed crop preserves motion rather than following its bounds',()=>{
 const p=DSM.generative.create(DSM.generativeMotion.prepare(fixture),{fixedFrame:true});
 const a=p.frame(0,{gap:2}),b=p.frame(0,{gap:2.01});assert.ok(distance(points(a),points(b))>0.009);assert.equal(a.width,b.width);
});
test('frame and device marks use a constant viewport during motion',()=>{
 const p=DSM.generativeMotion.create(fixture),a=p.frame(0),b=p.frame(3);assert.deepEqual(a.viewport,b.viewport);
 const ma=p.marks(0,{}, {w:100,h:100}, {mode:'form:gap'}),mb=p.marks(2,{}, {w:100,h:100},{mode:'form:gap'});assert.notEqual(ma[0].x,mb[0].x);assert.equal(ma[0].r,mb[0].r);
});
test('all local profiles retain geometry and loop without discontinuities', {skip:!present},()=>{
 DSM.generativeOps.glyphs=JSON.parse(fs.readFileSync(path.join(local,'glyphs.json')));
 const catalog=JSON.parse(fs.readFileSync(path.join(local,'catalog.json')));assert.equal(catalog.length,57);
 for(const item of catalog){
  const source=read(item.id),p=DSM.generativeMotion.create(source);
  for(const key of p.profile.form)assert.ok(source.controls.some(c=>c.key===key),`${item.id}: unknown form control ${key}`);
  for(const mode of p.profile.modes){
   const options={mode,bpm:60,beats:16,depth:0.65};
   const a=p.frame(0,{},options),mid=p.frame(4,{},options),end=p.frame(16,{},options);
   const pa=points(a),pm=points(mid),pe=points(end);
   assert.ok(pm.every(Number.isFinite),item.id+' finite coordinates');
   assert.ok(distance(pa,pm)>1e-5,item.id+' / '+mode+' must move');
   assert.ok(distance(pa,pe)<1e-7,item.id+' / '+mode+' must loop');
   const left=points(p.frame(4-1e-5,{},options)),right=points(p.frame(4+1e-5,{},options));
   assert.ok(distance(left,right)<Math.max(a.width,a.height)*1e-4,item.id+' / '+mode+' must be locally continuous');
   assert.deepEqual(a.viewport,mid.viewport,item.id+' fixed framing');
   assert.ok(distance(pm,points(p.frame(4,{},options)))<1e-10,item.id+' reversible time');
  }
 }
});
test('reviewed form controls preserve structure over a cycle', {skip:!present},()=>{
 const catalog=JSON.parse(fs.readFileSync(path.join(local,'catalog.json')));
 for(const item of catalog){const p=DSM.generativeMotion.create(read(item.id));for(const key of p.profile.form){
  const mode='form:'+key,a=points(p.frame(0,{}, {mode}));
  for(const t of [2,4,8,12,16]){const b=points(p.frame(t,{}, {mode}));assert.equal(b.length,a.length,item.id+' / '+key+' changes topology');assert.ok(b.every(Number.isFinite),item.id+' / '+key+' must be finite');}
 }}
});
test('structural controls cannot be selected as continuous motion drivers', {skip:!present},()=>{
 const p=DSM.generativeMotion.create(read('iso-cross'));assert.throws(()=>p.frame(1,{}, {mode:'form:resolution'}),/structure/);
});
test('clip rectangles remain present during tile motion', {skip:!present},()=>{
 const p=DSM.generativeMotion.create(read('masked_letter_grid'));const svg=p.svg(3);assert.match(svg,/<clipPath/);assert.doesNotMatch(svg,/NaN|Infinity/);
});
test('cube faces retain their shared edges under assembly motion', {skip:!present},()=>{
 const p=DSM.generativeMotion.create(read('iso-cross'));
 function firstSolid(s,m=G.identity){if(Array.isArray(s)){for(const child of s){const found=firstSolid(child,m);if(found)return found;}}else if(s?.children){const next=G.multiply(m,s.transform);if(s.solid)return {shape:s,m:next};for(const child of s.children){const found=firstSolid(child,next);if(found)return found;}}}
 const a=firstSolid(p.frame(0).shape),b=firstSolid(p.frame(3).shape);assert.ok(a&&b);
 const localPoint=a.shape.children[0].points[0],otherPoint=a.shape.children[0].points[1];
 const length=(solid)=>{const x=G.point(localPoint,solid.m),y=G.point(otherPoint,solid.m);return Math.hypot(x[0]-y[0],x[1]-y[1]);};
 assert.ok(Math.abs(length(a)-length(b))<1e-9,'cube size must remain rigid');
});
