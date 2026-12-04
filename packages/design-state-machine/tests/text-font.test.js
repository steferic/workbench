const test=require('node:test'),assert=require('node:assert/strict'),DSM=require('../index');
test('text can use its own font and inherits the system font when omitted',()=>{
 const c={name:'type',size:{w:200,h:100},machine:{id:'type',initial:'ready',states:{ready:{}}},slots:{title:'Radio'},parts:{title:{kind:'text',slot:'title',rect:[0,0,200,100],font:'Danh Da'}},look:[]};
 const paint=()=>DSM.web.svg(DSM.component.scene(c,DSM.createMachine(c.machine).start()),{font:'Paper Mono'});
 assert.match(paint(),/font-family="Danh Da"/);
 delete c.parts.title.font;assert.match(paint(),/font-family="Paper Mono"/);
});
