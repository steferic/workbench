const test=require('node:test'),assert=require('node:assert/strict');
const DSM=require('../index');
const panel=()=>({name:'test-panel',size:{w:900,h:300},frame:'body',slots:{},parts:{
 body:{kind:'box',rect:[0,0,220,140]},
 wide:{kind:'box',rect:[0,0,900,300]},
},machine:{initial:'compact',states:{compact:{on:{OPEN:'expanded'}},expanded:{on:{CLOSE:'compact'}}}},look:[
 {part:'wide',set:{hidden:true}},{part:'wide',when:'expanded',set:{hidden:false}},
 {part:'body',when:'expanded',set:{rect:[0,0,900,300]}}
]});

test('visible frame defines the current extent for any state-driven component',()=>{
 const inst=DSM.instance(panel());
 assert.deepEqual(inst.scene().size,{w:900,h:300},'the maximum stays available for validation');
 assert.deepEqual(inst.scene().viewport,{x:0,y:0,w:220,h:140});
 assert.deepEqual(inst.measure(DSM.tokens.scale),{w:220,h:140});
 assert.match(DSM.web.svg(inst.scene()),/viewBox="-4 -4 228 148"/);
 inst.send('OPEN');assert.deepEqual(inst.scene().viewport,{x:0,y:0,w:900,h:300});
 inst.send('CLOSE');assert.deepEqual(inst.measure(DSM.tokens.scale),{w:220,h:140});
});
test('an explicit viewport remains authoritative, while a translated frame keeps its origin',()=>{
 const c=panel();c.parts.body.rect=[12,24,220,140];const inst=DSM.instance(c);
 assert.deepEqual(inst.scene().viewport,{x:12,y:24,w:220,h:140});
 assert.match(DSM.web.svg(inst.scene()),/viewBox="8 20 228 148"/);
 assert.equal(inst.scene({size:{w:500,h:400}}).viewport,undefined);
});
test('a composed child fits its visible frame and gives its parent the current intrinsic size',()=>{
 const child=panel();const parent={name:'parent',size:{w:1000,h:400},slots:{},parts:{content:{kind:'child',component:child.name,at:[10,10],size:[220,140]}},machine:{initial:'ready',states:{ready:{}}}};
 const inst=DSM.instance(parent,{resolve:name=>name===child.name?child:undefined});
 const body=inst.scene().items.find(i=>i.part==='content/body');
 assert.deepEqual(body.rect,[10,10,220,140]);
 assert.deepEqual(inst.child('content').measure(DSM.tokens.scale),{w:220,h:140});
});
test('the shared web fitter updates both dimensions and frame clipping, then restores expanded content',()=>{
 const inst=DSM.instance(panel()),attrs={},clipAttrs={};const svg={setAttribute:(k,v)=>attrs[k]=v,querySelector:()=>({setAttribute:(k,v)=>clipAttrs[k]=v})};
 DSM.web.fit(svg,inst.scene(),{width:456,height:296});
 assert.equal(attrs.viewBox,'-4 -4 228 148');assert.equal(attrs.width,456);assert.equal(attrs.height,296);
 assert.equal(clipAttrs.width,228);assert.equal(clipAttrs.height,148);
 inst.send('OPEN');DSM.web.fit(svg,inst.scene(),{scale:1});assert.equal(attrs.width,908);assert.equal(attrs.height,308);
});
