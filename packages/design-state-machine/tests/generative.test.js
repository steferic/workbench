const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const DSM = require('../kits/generative/player.js');
const G = DSM.generativeGeometry, O = DSM.generativeOps.ops;
const defaults = require('../kits/generative/defaults.json');
const op = (name, args, time = 0) => O[name]({ ...defaults[name], ...args }, { time, noise: DSM.generativeOps.noiseFactory(42) });
const near = (a, b, epsilon = 1e-8) => assert.ok(Math.abs(a-b) <= epsilon, `${a} != ${b}`);

test('degree angles, radial falloff, and scalar broadcasting preserve geometry', () => {
    const circle = op('polar-to-xy', { angle: [0,90,180,270], radius: 2 });
    circle.x.forEach((v,i) => near(v,[2,0,-2,0][i]));
    circle.y.forEach((v,i) => near(v,[0,2,0,-2][i]));
    assert.deepEqual(op('multiply2',{a:[1,2,3],b:4}).result,[4,8,12]);
    const f=op('radial-falloff',{x:[0,100],y:[0,0],strength:2,falloff:100});
    near(f.scale[0],3);near(f.x[0],0);near(f.x[1],100+100*Math.exp(-0.5));
});

test('seeded noise is deterministic and random point displacement stays within its radius', () => {
    const a=DSM.generativeOps.noiseFactory(8),b=DSM.generativeOps.noiseFactory(8),c=DSM.generativeOps.noiseFactory(9);
    near(a(0.32,0.81),b(0.32,0.81));assert.notEqual(a(0.32,0.81),c(0.32,0.81));
    const points=Array.from({length:200},()=>[0,0]);
    for(const [x,y] of op('jitter-points',{points,amount:7}).points)assert.ok(Math.hypot(x,y)<=7);
});

test('partial circles include both endpoints and isometric grids alternate rows', () => {
    const ring=op('circle-points',{count:3,spread:180,radius:10});
    near(ring.points[2][0],-10);near(ring.points[2][1],0);
    const grid=op('isometric-grid-points',{cols:3,rows:2,spacing:10});
    near(grid.points[3][0]-grid.points[0][0],5);
    near(grid.points[3][1]-grid.points[0][1],Math.sqrt(75));
    assert.equal(grid.cellCount,2);
});

test('clipped geometry uses the clip window for crop bounds', () => {
    const large=G.rect(200,100,0,{fill:true}),clipped=G.group(large,G.identity,{x:-5,y:-10,w:10,h:20});
    assert.deepEqual(G.bounds(clipped),{x:-5,y:-10,w:10,h:20});
    const crop=op('crop',{svg:clipped,padding:4});assert.equal(crop.width,18);assert.equal(crop.height,28);
    const svg=G.markup(clipped);assert.match(svg,/<clipPath/);assert.doesNotMatch(svg,/NaN|Infinity/);
});

test('packed grids cover every cell once', () => {
    const p=op('packed-grid',{cols:8,rows:6,spacingX:10,spacingY:10,maxWidth:3,maxHeight:3,seed:24}),seen=new Set();
    for(let i=0;i<p.count;i++){
        const x=Math.round(p.x[i]/10+4-p.cellCols[i]/2),y=Math.round(p.y[i]/10+3-p.cellRows[i]/2);
        for(let dy=0;dy<p.cellRows[i];dy++)for(let dx=0;dx<p.cellCols[i];dx++){const cell=`${x+dx},${y+dy}`;assert.ok(!seen.has(cell));seen.add(cell);}
    }
    assert.equal(seen.size,48);
});

test('the formula parser handles arithmetic without JavaScript access', () => {
    const f=DSM.generativeFormula('cos(cos(y) - a * x * y)');near(f({x:2,y:3,a:1}),Math.cos(Math.cos(3)-6));
    for(const code of ['window.location','fetch(x)','x.constructor','x;alert(1)'])assert.throws(()=>DSM.generativeFormula(code));
});

test('flow dots have uniform spacing in a constant field', () => {
    const flow=op('flow-lines',{fieldX:'0',fieldY:'-1',seeds:[[0,40]],width:100,height:100,domain:5,dotSpacing:0.2,minLength:0,maxLines:1});
    assert.equal(flow.groups.length,1);assert.ok(flow.points.length>20);
    for(let i=1;i<flow.points.length;i++)near(Math.hypot(flow.points[i][0]-flow.points[i-1][0],flow.points[i][1]-flow.points[i-1][1]),2);
});

test('a player takes host time, updates parameters, and does not cache stale frames', () => {
    const r={id:'fixture',controls:[{key:'radius',value:10,min:1,max:40,integer:false}],steps:[
        {op:'number',args:{value:10},parameter:'radius'},
        {op:'circle',args:{renderMode:1,strokeWidth:1},refs:{radius:[0,'out']}},
        {op:'drawing',args:{width:100,height:100,fillColor:'#ff0000',strokeColor:'#00ff00'},refs:{svg:[1,'svg']}}
    ],output:2};
    const player=DSM.generative.create(r);assert.match(player.svg(), /stroke="#00ff00"/);near(G.bounds(player.frame(0).shape).w,20);
    near(G.bounds(player.frame(0,{radius:30}).shape).w,60);
    near(G.bounds(player.frame(0).shape).w,20);
    assert.throws(()=>player.frame(NaN));assert.throws(()=>player.frame(0,{radius:Infinity}));
    const wave=op('oscillator',{amplitude:2,frequency:1,phase:0},0.25);near(wave.value,2);
});

test('filled shapes and holes reach both device renderers through path marks', () => {
    const D=require('../index.js'),vm=require('node:vm'),{build}=require('../adapters/max/tools/bundle.js');
    const outer=[[0,0],[20,0],[20,20],[0,20]],inner=[[5,5],[5,15],[15,15],[15,5]];
    const shape={...G.path(outer,{fill:true,stroke:true,closed:true}),paths:[outer,inner]};
    const marks=G.marks(shape,{w:100,h:100,pad:0});
    assert.equal(marks[0].t,'path');assert.equal(marks[0].paths.length,2);
    assert.equal(marks[0].fill,'signal.primary');
    const scene={size:{w:100,h:100},items:[{part:'figure',kind:'marks',rect:[0,0,100,100],marks,opacity:1}]};
    const svg=D.web.svg(scene,{color:()=> '#abc'});
    assert.match(svg,/fill-rule="nonzero"/);assert.match(svg,/fill="#abc"/);assert.doesNotMatch(svg,/NaN/);
    const context=vm.createContext({});new vm.Script(build()).runInContext(context);
    assert.equal(typeof context.DSM.generative.create,'function');
    const calls=[],graphics=new Proxy({}, {get:(_,name)=>(...args)=>calls.push([name,...args])});
    context.DSM.max.drawScene(graphics,scene,{palette:context.DSM.max.palette()});
    assert.equal(calls.filter(c=>c[0]==='fill').length,1);
    assert.equal(calls.filter(c=>c[0]==='stroke').length,1);
    assert.equal(calls.filter(c=>c[0]==='close_path').length,4);
});

const local=path.resolve(__dirname,'../.local/book-of-shapes');
test('every imported study renders finite geometry at multiple host times', {skip:!fs.existsSync(path.join(local,'catalog.json'))}, () => {
    DSM.generativeOps.glyphs=JSON.parse(fs.readFileSync(path.join(local,'glyphs.json')));
    const catalog=JSON.parse(fs.readFileSync(path.join(local,'catalog.json')));
    assert.equal(catalog.length,57);
    for(const item of catalog){
        const recipe=JSON.parse(fs.readFileSync(path.join(local,'recipes',item.id+'.json'))),player=DSM.generative.create(recipe);
        for(const time of [0,0.25,1]){
            const frame=player.frame(time);let count=0;
            G.walk(frame.shape,shape=>{for(const p of shape.points||[]){count++;assert.ok(p.every(Number.isFinite),`${item.id}: non-finite point`);}});
            assert.ok(count>0,item.id+' has no geometry');
            assert.ok(Number.isFinite(frame.width)&&frame.width>0,item.id+' has invalid width');
            assert.doesNotMatch(player.svg(time),/NaN|Infinity|undefined/,item.id);
        }
        const a=player.svg(0);player.frame(2);assert.equal(player.svg(0),a,item.id+' must support backward scrubbing');
        const marks=player.marks(0,{}, {w:164,h:94});
        assert.ok(marks.length,item.id+' has no device marks');
        for(const mark of marks){
            if(mark.t==='dot')assert.ok([mark.x,mark.y,mark.r].every(Number.isFinite),item.id);
            for(const points of mark.paths||[])for(const point of points)assert.ok(point.every(Number.isFinite),item.id);
        }
    }
});
