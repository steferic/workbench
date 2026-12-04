// Independent implementations of the mathematical operations used by the studies.
// No host APIs, imports in the browser, or internal clock.
var DSM = (function (DSM) {
    'use strict';
    const G = DSM.generativeGeometry, { TAU, RAD, matrix, group, path, circle, rect, bounds } = G;
    const ops = Object.create(null);
    const arr = Array.isArray, list = x => arr(x) ? x : (x == null ? [] : [x]);
    const at = (x,i,f=0) => arr(x) ? (x[i] ?? f) : (x ?? f);
    const clamp = (x,a,b) => Math.max(a,Math.min(b,x));
    const count = x => clamp(Math.floor(Number(x) || 0),0,20000);
    const range = n => Array.from({length:count(n)},(_,i)=>i);
    const numeric = x => typeof x === 'number' ? x : 0;
    const pointValue = x => arr(x) && x.length===2 && typeof x[0]==='number';
    function broadcast(args, fn) {
        const arrays = args.filter(arr);
        return arrays.length ? range(Math.min(...arrays.map(a=>a.length))).map(i=>fn(...args.map(x=>at(x,i)))) : fn(...args);
    }
    function vector(p, names, fn, pointNames = []) {
        const arrays = names.filter(k=>arr(p[k]) && !(pointNames.includes(k) && pointValue(p[k])));
        const run = i => fn(Object.fromEntries(names.map(k=>[k,arrays.includes(k)?p[k][i]:p[k]])),i);
        return arrays.length ? range(Math.min(...arrays.map(k=>p[k].length))).map(run) : run(0);
    }
    const style = p => ({fill:p.renderMode!==1,stroke:p.renderMode!==0,width:p.strokeWidth});
    function rng(seed) { let state=Number(seed); return () => {state=(state*1103515245+12345)&0x7fffffff; return state/0x7fffffff;}; }
    function shuffled(values,seed,random=rng(seed)) { const out=values.slice(); for(let i=out.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[out[i],out[j]]=[out[j],out[i]];} return out; }
    function gradient1(x,seed) {
        const random=rng(seed), gradients=range(256).map(()=>random()*2-1), cell=Math.floor(x), t=x-cell;
        const a=gradients[cell&255]*t,b=gradients[(cell+1)&255]*(t-1);
        return a+(b-a)*t*t*(3-2*t);
    }
    // A seeded simplex field. The reference randomizes its table on page load.
    function noiseFactory(seed) {
        const random=rng(seed), table=range(256).map(()=>Math.floor(random()*256));
        const grad=[[1,1],[-1,1],[1,-1],[-1,-1],[1,0],[-1,0],[1,0],[-1,0],[0,1],[0,-1],[0,1],[0,-1]];
        const F=(Math.sqrt(3)-1)/2,U=(3-Math.sqrt(3))/6;
        return (x,y) => {
            const skew=(x+y)*F,i=Math.floor(x+skew),j=Math.floor(y+skew),unskew=(i+j)*U;
            const px=x-i+unskew,py=y-j+unskew,ix=px>py?1:0,iy=1-ix;
            const corners=[[px,py,0,0],[px-ix+U,py-iy+U,ix,iy],[px-1+2*U,py-1+2*U,1,1]];
            return 70*corners.reduce((sum,[a,b,di,dj])=>{const fall=Math.max(0,0.5-a*a-b*b),g=grad[table[((i+di)&255)+table[(j+dj)&255]&255]%12];return sum+fall**4*(g[0]*a+g[1]*b);},0);
        };
    }
    const unary = {negate:x=>-x,abs:Math.abs,sqrt:x=>Math.sqrt(Math.max(0,x)),floor:Math.floor,round:Math.round,exp:Math.exp};
    for(const [name,fn] of Object.entries(unary)) ops[name]=p=>({result:broadcast([p.value],fn)});
    ops.sin=p=>({result:broadcast([p.angle],x=>Math.sin(x*RAD))});
    ops.cos=p=>({result:broadcast([p.angle],x=>Math.cos(x*RAD))});
    for(const [name,fn] of Object.entries({add2:(a,b)=>a+b,subtract2:(a,b)=>a-b,multiply2:(a,b)=>a*b,divide:(a,b)=>b===0?0:a/b,min:Math.min})) ops[name]=p=>({result:broadcast([p.a,p.b],fn)});
    ops.add=p=>({result:broadcast([p.values],x=>x+p.amount)});
    ops.multiply=p=>({result:broadcast([p.values],x=>x*p.factor)});
    ops.power=p=>({result:broadcast([p.values],x=>p.mode===1?Math.sign(x)*Math.abs(x)**p.exponent:x**p.exponent)});
    ops.mod=p=>({result:broadcast([p.values,p.divisor],(x,d)=>d?((x%d)+d)%d:0)});
    ops.clamp=p=>({result:broadcast([p.values,p.min,p.max],clamp)});
    ops.lerp=p=>({result:broadcast([p.a,p.b,p.t],(a,b,t)=>a+(b-a)*t)});
    ops.remap=p=>({result:broadcast([p.value,p.inMin,p.inMax,p.outMin,p.outMax],(v,a,b,c,d)=>c+(b===a?0:(v-a)/(b-a))*(d-c))});
    ops.select=p=>({result:broadcast([p.condition,p.a,p.b,p.threshold],(v,a,b,t)=>v>=t?a:b)});
    ops.distance=p=>({result:broadcast([p.x,p.y],Math.hypot)});
    ops['polar-to-xy']=p=>({x:broadcast([p.angle,p.radius],(a,r)=>r*Math.cos(a*RAD)),y:broadcast([p.angle,p.radius],(a,r)=>r*Math.sin(a*RAD))});
    ops.ease=p=>({result:broadcast([p.value],x=>p.mode===0?x*x*(3-2*x):p.mode===1?x**p.exponent:p.mode===2?1-(1-x)**p.exponent:x<0.5?0.5*(2*x)**p.exponent:1-0.5*(2-2*x)**p.exponent)});
    ops.cumsum=p=>{let sum=0;return {result:arr(p.values)?p.values.map(v=>sum+=v):p.values};};
    ops['array-reduce']=p=>{const v=list(p.values),sum=v.reduce((a,b)=>a+b,0);return {result:!v.length?0:p.mode===1?Math.min(...v):p.mode===2?Math.max(...v):p.mode===3?sum/v.length:p.mode===4?v[v.length-1]:sum};};
    ops.number=p=>({out:p.value});ops.color=p=>({color:p.value});ops.notes=()=>({});ops.debug=p=>({out:p.value,svg:group([])});
    ops.sequence=p=>{const step=Math.max(0.1,p.step),n=Math.floor(Math.abs(p.end-p.start)/step)+1;return {values:range(n).map(i=>p.start+i*step*(p.end>=p.start?1:-1)),count:count(n)};};
    ops.linspace=p=>{const n=Math.max(2,count(p.count)),step=(p.end-p.start)/(n-1);return {values:range(n).map(i=>p.start+i*step),step};};
    ops.random=p=>{const random=rng(p.seed),span=p.max-p.min,one=(x,i)=>p.min+span*(p.mode===1?(gradient1((i??numeric(x))*p.perlinScale,p.seed)+1)/2:random());return {value:arr(p.input)?p.input.map(one):one(p.input)};};
    ops.oscillator=(p,c)=>({value:broadcast([p.x],x=>{const phase=(numeric(x)+(p.time||c.time))*p.frequency+p.phase,u=((phase%1)+1)%1;return p.amplitude*(p.waveType===1?4*Math.abs(u-0.5)-1:p.waveType===2?(u<0.5?1:-1):p.waveType===3?2*u-1:Math.sin(TAU*phase));})});
    ops.noise=(p,c)=>{const time=(p.time||c.time)*p.speed;return {noiseA:broadcast([p.x,p.y],(x,y)=>c.noise((numeric(x)+time)*p.scale,numeric(y)*p.scale)*p.amplitude),noiseB:broadcast([p.x,p.y],(x,y)=>c.noise((numeric(x)+time)*p.scale+1000,numeric(y)*p.scale)*p.amplitude)};};
    ops['make-point']=p=>({point:broadcast([p.x,p.y],(x,y)=>[x,y])});
    ops['pack-points']=p=>({points:range(Math.min(list(p.x).length,list(p.y).length)).map(i=>[at(p.x,i),at(p.y,i)])});
    ops['unpack-points']=p=>({x:(p.points||[]).map(q=>q[0]),y:(p.points||[]).map(q=>q[1]),count:(p.points||[]).length});
    ops['grid-points']=p=>{const cols=Math.max(1,count(p.cols)),rows=Math.max(1,count(p.rows)),index=range(cols*rows),row=index.map(i=>Math.floor(i/cols)),col=index.map(i=>i%cols);return {index,row,col,count:index.length,points:index.map((_,i)=>[(col[i]-(cols-1)/2)*p.spacingX,(row[i]-(rows-1)/2)*p.spacingY])};};
    ops['grid-positions']=p=>{const items=p.items||[],n=items.length||Math.max(1,count(p.count)),cols=Math.max(1,count(p.cols)),rows=Math.ceil(n/cols),data=ops['grid-points']({...p,cols,rows});data.points=data.points.slice(0,n);return {...data,items,...ops['unpack-points']({points:data.points.map((q,i)=>[q[0]+(p.offset===1&&data.row[i]%2?p.spacingX/2:0),q[1]])}),normalizedX:data.col.slice(0,n).map(x=>cols>1?x/(cols-1):0.5),normalizedY:data.row.slice(0,n).map(y=>rows>1?y/(rows-1):0.5)};};
    ops['isometric-positions']=p=>{const d=ops['grid-positions']({...p,spacingX:p.spacing,spacingY:p.spacing,offset:0}),points=d.x.map((x,i)=>[(x-d.y[i])*Math.cos(Math.PI/6),(x+d.y[i])*0.5]);const b=bounds(path(points));return {...d,...ops['unpack-points']({points:points.map(q=>[q[0]-b.x-b.w/2,q[1]-b.y-b.h/2])})};};
    ops['circle-points']=p=>{const n=Math.max(1,count(p.count)),index=range(n),angle=index.map(i=>p.startAngle+i*p.spread/(p.spread>=360?n:Math.max(1,n-1)));return {index,angle,count:n,points:angle.map(a=>[Math.cos(a*RAD)*p.radius,Math.sin(a*RAD)*p.radius])};};
    ops['transform-points']=p=>{const m=matrix(p.translateX,p.translateY,p.scale,p.scale,p.rotation);return {points:(p.points||[]).map(q=>G.point(q,m))};};
    ops['jitter-points']=(p,c)=>{const random=rng(p.seed);return {points:(p.points||[]).map(([x,y])=>{if(p.mode===0){const angle=random()*TAU,radius=random()*p.amount;return [x+Math.cos(angle)*radius,y+Math.sin(angle)*radius];}return [x+p.amount*c.noise(x*p.scale+p.seed,y*p.scale),y+p.amount*c.noise(x*p.scale+p.seed+1000,y*p.scale+1000)];})};};
    ops['lerp-points']=p=>{const n=Math.min((p.a||[]).length,(p.b||[]).length),points=range(n).map(i=>p.a[i].map((v,k)=>v+(p.b[i][k]-v)*at(p.t,i,0.5)));return {points,count:n};};
    ops['quad-grid-points']=p=>{const cols=Math.max(2,count(p.cols)),rows=Math.max(2,count(p.rows)),index=range(cols*rows),col=index.map(i=>i%cols),row=index.map(i=>Math.floor(i/cols));return {count:index.length,index,col,row,points:index.map((_,i)=>{const u=col[i]/(cols-1),v=row[i]/(rows-1);return [0,1].map(k=>(1-v)*((1-u)*p.p1[k]+u*p.p2[k])+v*((1-u)*p.p4[k]+u*p.p3[k]));})};};
    function cells(points,cols,rows) {const result={cellCount:0};for(let k=1;k<=4;k++){result['cellP'+k+'x']=[];result['cellP'+k+'y']=[];}for(let r=0;r<rows-1;r++)for(let c=0;c<cols-1;c++){const ids=[r*cols+c,r*cols+c+1,(r+1)*cols+c+1,(r+1)*cols+c];if(ids.some(i=>!points[i]))continue;ids.forEach((i,k)=>{result['cellP'+(k+1)+'x'].push(points[i][0]);result['cellP'+(k+1)+'y'].push(points[i][1]);});result.cellCount++;}return result;}
    ops['isometric-grid-points']=p=>{const cols=Math.max(1,count(p.cols)),rows=Math.max(1,count(p.rows)),d=ops['grid-points']({cols,rows,spacingX:p.spacing,spacingY:p.spacing*Math.sin(Math.PI/3)});const points=d.points.map(([x,y],i)=>[x+(d.row[i]%2?p.spacing/2:0),y]);return {...d,points,...ops['unpack-points']({points}),...cells(points,cols,rows)};};
    ops['mesh-lines']=p=>{const points=p.points||[],cols=Math.max(1,count(p.cols)),rows=Math.max(1,count(p.rows)),out={x1:[],y1:[],x2:[],y2:[],start:[],end:[],isHorizontal:[],direction:[]};const edge=(a,b,h,d=0)=>{if(!points[a]||!points[b])return;out.start.push(points[a]);out.end.push(points[b]);out.x1.push(points[a][0]);out.y1.push(points[a][1]);out.x2.push(points[b][0]);out.y2.push(points[b][1]);out.isHorizontal.push(h);out.direction.push(d);};if(p.mode!==2)for(let r=0;r<rows;r++){for(let c=0;c<cols-1;c++)edge(r*cols+c,r*cols+c+1,1);if(p.closedRows&&cols>1)edge(r*cols+cols-1,r*cols,1);}if(p.mode!==1)for(let r=0;r<rows-1;r++)for(let c=0;c<cols;c++){edge(r*cols+c,(r+1)*cols+c,0,p.mode===3?(r%2?1:2):0);if(p.mode===3){const next=c+(r%2?1:-1);if(next>=0&&next<cols)edge(r*cols+c,(r+1)*cols+next,0,r%2?2:1);}}return {...out,count:out.start.length,...cells(points,cols,rows)};};
    ops['radial-falloff']=p=>{const n=Math.min((p.x||[]).length,(p.y||[]).length),out={x:[],y:[],scale:[],distance:[]},fall=Math.max(1,p.falloff);for(let i=0;i<n;i++){const dx=p.x[i]-p.centerX,dy=p.y[i]-p.centerY,d=Math.hypot(dx,dy),weight=Math.exp(-d*d/(2*fall*fall)),push=p.strength*weight*fall/2;out.x.push(p.x[i]+(d?dx/d*push:0));out.y.push(p.y[i]+(d?dy/d*push:0));out.scale.push(1+p.strength*weight);out.distance.push(d);}return out;};
    ops.rect=p=>({svg:vector(p,['width','height','cornerRadius'],q=>rect(q.width,q.height,q.cornerRadius,style(p)))});
    ops.circle=p=>({svg:vector(p,['radius'],q=>circle(q.radius,style(p)))});
    ops.line=p=>{const xy=['x1','y1','x2','y2'];return {svg:xy.some(k=>arr(p[k]))?vector(p,xy,q=>path([[q.x1,q.y1],[q.x2,q.y2]],{width:p.strokeWidth})):vector(p,['start','end'],q=>path([q.start,q.end],{width:p.strokeWidth}),['start','end'])};};
    ops.quad=p=>{const xy=range(4).flatMap(i=>['p'+(i+1)+'x','p'+(i+1)+'y']),numericMode=xy.some(k=>arr(p[k]));const names=numericMode?[...xy,'scale']:['p1','p2','p3','p4','scale'];return {svg:vector(p,names,q=>{const points=range(4).map(i=>numericMode?[q['p'+(i+1)+'x'],q['p'+(i+1)+'y']]:q['p'+(i+1)]);return path(points.map(v=>v.map(x=>x*q.scale)),{...style(p),closed:true});},['p1','p2','p3','p4'])};};
    ops.arc=p=>({svg:vector(p,['radius','angle','rotation','innerRadius'],q=>{const angle=clamp(q.angle,1,360),r=q.radius,inner=clamp(q.innerRadius,0,Math.max(0,r-1)),n=Math.max(2,Math.ceil(angle/3)),outer=range(n+1).map(i=>[r*Math.cos(angle*i/n*RAD),r*Math.sin(angle*i/n*RAD)]),inside=inner?range(n+1).map(i=>[inner*Math.cos(angle*(1-i/n)*RAD),inner*Math.sin(angle*(1-i/n)*RAD)]):[[0,0]],shape=path([...outer,...inside],{...style(p),closed:true}),b=bounds(shape);return group(group(shape,matrix(p.stableCenter?0:-b.x-b.w/2,p.stableCenter?0:-b.y-b.h/2)),matrix(0,0,1,1,q.rotation));})});
    function envelope(values,t) {if(!values?.length)return 1;const index=t*(values.length-1),i=Math.floor(index),u=index-i;return values[i]+((values[i+1]??values[i])-values[i])*u;}
    ops.sine=p=>({svg:vector(p,['width','amplitude','frequency','phase','segments'],q=>path(range(Math.max(1,count(q.segments))+1).map(i=>{const t=i/Math.max(1,count(q.segments));return [(t-0.5)*q.width,Math.sin(TAU*q.frequency*t+q.phase*RAD)*q.amplitude*envelope(p.envelope,t)];}),{width:p.strokeWidth}))});
    ops['noise-wave']=(p,c)=>({svg:vector(p,['amplitude','y'],q=>path(range(Math.max(1,count(p.segments))+1).map(i=>{const t=i/Math.max(1,count(p.segments)),v=c.noise(t*p.scaleX*3+c.time*p.speed*0.1,q.y*p.scaleY);return [(t-0.5)*p.width,q.amplitude*envelope(p.envelope,t)*(p.unipolar?Math.abs(v):v)];}),{width:p.strokeWidth}))});
    ops['noise-circle']=(p,c)=>({svg:vector(p,['radius'],(q,index)=>path(range(Math.max(8,count(p.segments))+1).map(i=>{const t=i/Math.max(8,count(p.segments)),a=t*TAU,r=q.radius+c.noise(Math.cos(a)*p.noiseRadius+c.time*p.speed*0.1,Math.sin(a)*p.noiseRadius+index*p.scaleR)*p.amplitude*envelope(p.envelope,t);return [Math.cos(a)*r,Math.sin(a)*r];}),{width:p.strokeWidth,closed:true}))});
    function curve(points,smooth,tension,closed,width) {
        if(!smooth||points.length<3)return path(points,{closed,width});
        const result=[],segments=closed?points.length:points.length-1;
        for(let i=0;i<segments;i++){const a=points[closed?(i-1+points.length)%points.length:Math.max(0,i-1)],b=points[i],c=points[(i+1)%points.length],d=points[closed?(i+2)%points.length:Math.min(points.length-1,i+2)];for(let k=0;k<8;k++){const t=k/8,u=1-t;result.push([0,1].map(axis=>u*u*u*b[axis]+3*u*u*t*(b[axis]+(c[axis]-a[axis])*tension/6)+3*u*t*t*(c[axis]-(d[axis]-b[axis])*tension/6)+t*t*t*c[axis]));}}
        result.push(closed?points[0]:points[points.length-1]);return path(result,{closed,width});
    }
    ops.polyline=p=>{const points=p.points?.length?p.points:ops['pack-points'](p).points;return {svg:arr(points[0]?.[0])?points.map(ps=>curve(ps,p.smooth,p.tension,p.closed,p.strokeWidth)):curve(points,p.smooth,p.tension,p.closed,p.strokeWidth)};};
    ops['isometric-cube']=p=>({svg:vector(p,['width','depth','height'],q=>{const c=Math.cos(p.angle*RAD),s=Math.sin(p.angle*RAD),base=[[0,0],[q.width*c,-q.width*s],[(q.width-q.depth)*c,-(q.width+q.depth)*s],[-q.depth*c,-q.depth*s]],v=[...base,...base.map(([x,y])=>[x,y-q.height])],indices=[[0,3,2,1],[4,5,6,7],[0,1,5,4],[3,7,6,2],[0,4,7,3],[1,2,6,5]],names=['bottom','top','front','back','left','right'],depth=[(q.width+q.depth)/2,(q.width+q.depth)/2-q.height,q.width/2-q.height/2,q.width/2+q.depth-q.height/2,q.depth/2-q.height/2,q.width+q.depth/2-q.height/2];return Object.assign(group(range(6).sort((a,b)=>depth[b]-depth[a]).filter(i=>p[names[i]+'Face']).map(i=>{const mode=p[names[i]+'Face'];return path(indices[i].map(k=>v[k]),{closed:true,fill:mode&1?true:'occlusion',stroke:!!(mode&2),width:p.strokeWidth});})),{solid:true});})});
    ops['custom-shape']=p=>{const text=p.code||'',poly=text.match(/points="([^"]+)"/),d=text.match(/d="([^"]+)"/),numbers=(poly?.[1]||d?.[1]||'').match(/-?\d+(?:\.\d+)?/g)?.map(Number)||[],points=[];for(let i=0;i+1<numbers.length;i+=2)points.push([numbers[i],numbers[i+1]]);return {svg:group(path(points,{...style(p),closed:true}),matrix(p.offsetX,p.offsetY,p.scale))};};
    ops.letter=p=>({svg:vector(p,['fontSize'],q=>{const glyph=DSM.generativeOps.glyphs?.[p.char?.charAt(0)||'A'];if(!glyph)throw new Error('The local Inter Bold glyph is unavailable. Run tools/shapes/font.js.');return group({...path(glyph.paths.flat(),{...style(p),closed:true}),d:glyph.d,paths:glyph.paths},matrix(0,0,q.fontSize/100));})});
    ops.word=p=>{const chars=Array.from(String(p.text)),letters=chars.map(char=>ops.letter({...p,char}).svg);return {letters,count:chars.length,svg:group(letters.map((s,i)=>group(s,matrix((i-(chars.length-1)/2)*(p.fontSize*0.65+p.letterSpacing),0))))};};
    ops.rotate=p=>({svg:group(p.svg,matrix(0,0,1,1,p.angle))});
    ops.translate=p=>({svg:group(p.svg,matrix(p.x,p.y))});
    ops.scale=p=>({svg:group(p.svg,matrix(0,0,p.scaleX,p.scaleY))});
    ops.mirror=p=>({svg:group([...(p.keepOriginal?[p.svg]:[]),group(p.svg,matrix(0,0,p.axis===1?1:-1,p.axis===0?1:-1))])});
    ops.repeat=p=>({items:p.svg?range(Math.max(1,count(p.count))).map(()=>p.svg):[],indices:range(Math.max(1,count(p.count)))});
    ops['repeat-each']=p=>({result:list(p.values).flatMap(v=>range(p.count).map(()=>v))});
    ops.tile=p=>({result:range(p.count).flatMap(()=>list(p.values))});
    ops.collect=p=>{const items=['items','items1','items2','items3','items4'].flatMap(k=>list(p[k]));return {items:p.mode===1?shuffled(items,p.seed,(()=>{let s=p.seed;return ()=>{s=(s*1664525+1013904223)>>>0;return s/4294967295;};})()):items};};
    ops.shuffle=p=>({items:shuffled(p.items||[],p.seed)});
    const selected=(f,i,n)=>!f?true:f.mode===0?i%2===0:f.mode===1?i%2===1:f.mode===2?i<f.n:f.mode===3?i>=n-f.n:i%Math.max(1,f.n)===0;
    ops.filter=p=>({items:(p.items||[]).filter((_,i)=>selected(p,i,p.items.length)),filter:{mode:p.mode,n:Math.max(1,p.n)}});
    for(const name of ['map-rotate','map-scale','map-translate','map-iso-translate','map-mask'])ops[name]=p=>({items:(p.items||[]).map((s,i)=>{if(!selected(p.filter,i,p.items.length))return s;if(name==='map-rotate')return group(s,matrix(0,0,1,1,at(p.angles,i)));if(name==='map-scale')return group(s,matrix(0,0,at(p.scales,i,1)));if(name==='map-mask'){const w=at(p.width,i,50),h=at(p.height,i,50);return w>0&&h>0?group(group(s,matrix(at(p.offsetX,i),at(p.offsetY,i))),G.identity,{x:-w/2,y:-h/2,w,h}):s;}let x=at(p.x,i),y=at(p.y,i);if(name==='map-iso-translate'){const z=at(p.z,i);[x,y]=[(x-y)*Math.cos(p.angle*RAD),-(x+y)*Math.sin(p.angle*RAD)-z];}return group(s,matrix(x,y));})});
    ops.compose=p=>{const items=p.items||[],n=(arr(p.x)||arr(p.y))?Math.min(items.length,Math.max(list(p.x).length,list(p.y).length)):items.length,order=range(n);if(arr(p.depth))order.sort((a,b)=>at(p.depth,a)-at(p.depth,b));return {svg:group(order.filter(i=>at(p.scale,i,1)!==0).map(i=>group(items[i],matrix(at(p.x,i),at(p.y,i),at(p.scale,i,1),at(p.scale,i,1),at(p.rotation,i)))))};};
    ops.stack=p=>({svg:Object.assign(group(p.items||[]),{solid:!!p.solid})});
    ops.grid=p=>ops.compose({...ops['grid-positions']({...p,count:0,offset:0}),scale:1,rotation:0});
    ops.circular=p=>{const items=p.items||[],n=Math.max(1,count(p.count));return {svg:group(range(n).map(i=>{const a=p.startAngle+i*360/n;return group(items[i%items.length],matrix(Math.cos(a*RAD)*p.radius,Math.sin(a*RAD)*p.radius,1,1,p.rotateItems?a+90:0));}))};};
    ops.crop=p=>{const b=bounds(p.svg);return {svg:group(p.svg,matrix(-b.x-b.w/2,-b.y-b.h/2)),width:b.w+2*p.padding,height:b.h+2*p.padding};};
    ops.drawing=p=>({...p,svg:p.svg||group([])});
    ops['packed-grid']=p=>{const cols=Math.max(1,count(p.cols)),rows=Math.max(1,count(p.rows)),used=new Set(),random=rng(p.seed),order=shuffled(range(cols*rows),p.seed,random),out={items:p.items||[],x:[],y:[],width:[],height:[],area:[],cellCols:[],cellRows:[]};for(const index of order){if(used.has(index))continue;const col=index%cols,row=Math.floor(index/cols);let available=0;while(available<Math.min(p.maxWidth,cols-col)&&!used.has(index+available))available++;const w=Math.min(available,1+Math.floor(Math.sqrt(random())*available));let hmax=0;while(hmax<Math.min(p.maxHeight,rows-row)&&range(w).every(k=>!used.has((row+hmax)*cols+col+k)))hmax++;const h=Math.min(hmax,1+Math.floor(Math.sqrt(random())*hmax));for(let dy=0;dy<h;dy++)for(let dx=0;dx<w;dx++)used.add((row+dy)*cols+col+dx);out.x.push((col+w/2-cols/2)*p.spacingX);out.y.push((row+h/2-rows/2)*p.spacingY);out.width.push(w*p.spacingX);out.height.push(h*p.spacingY);out.area.push(w*h);out.cellCols.push(w);out.cellRows.push(h);}return {...out,count:out.x.length};};
    DSM.generativeOps={ops,broadcast,noiseFactory,rng,range,clamp,curve};
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('./geometry.js') : {}));
if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
