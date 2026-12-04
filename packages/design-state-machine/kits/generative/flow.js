// Streamlines use a fixed integration step and a seeded placement order.
var DSM = (function (DSM) {
    'use strict';
    const { ops, rng, range, clamp, curve } = DSM.generativeOps;
    // The formula language accepts arithmetic and a small set of math functions.
    // It cannot access JavaScript properties, the network, or the host.
    function formula(source) {
        const tokens=String(source).match(/(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?|[A-Za-z_]+|[()+\-*/^,]/gi)||[];
        if(tokens.join('')!==String(source).replace(/\s/g,''))throw new Error('Unsupported field formula');
        let cursor=0;
        const functions={sin:Math.sin,cos:Math.cos,tan:Math.tan,abs:Math.abs,sqrt:Math.sqrt,exp:Math.exp,min:Math.min,max:Math.max,pow:Math.pow};
        function parse(min=0){let token=tokens[cursor++],left;if(token==='('){left=parse();if(tokens[cursor++]!==')')throw new Error('Unclosed formula');}else if(token==='-'||token==='+'){const value=parse(4);left=env=>token==='-'?-value(env):value(env);}else if(/^\d|^\./.test(token||'')){const value=Number(token);left=()=>value;}else if(functions[token]&&tokens[cursor]==='('){cursor++;const args=[parse()];while(tokens[cursor]===','){cursor++;args.push(parse());}if(tokens[cursor++]!==')')throw new Error('Unclosed function');left=env=>functions[token](...args.map(f=>f(env)));}else if(['x','y','a','b','hx','hy','t','pi'].includes(token)){left=env=>env[token]??0;}else throw new Error('Unknown field term: '+token);
            while(cursor<tokens.length){const op=tokens[cursor],priority={'+':1,'-':1,'*':2,'/':2,'^':3}[op];if(!priority||priority<min)break;cursor++;const right=parse(priority+(op==='^'?0:1)),previous=left;left=env=>{const a=previous(env),b=right(env);return op==='+'?a+b:op==='-'?a-b:op==='*'?a*b:op==='/'?(b?a/b:0):a**b;};}return left;}
        const result=parse();if(cursor!==tokens.length)throw new Error('Unexpected field term');return result;
    }
    const formulaCache=new Map();
    const compile=s=>{if(!formulaCache.has(s))formulaCache.set(s,formula(s));return formulaCache.get(s);};
    function resample(points, spacing) {
        if (!points.length || spacing <= 0) return points;
        const result=[points[0]];let remainder=0;
        for(let i=1;i<points.length;i++){
            const a=points[i-1],b=points[i],length=Math.hypot(b[0]-a[0],b[1]-a[1]);
            if(length<1e-9)continue;
            let next=spacing-remainder;
            for(;next<=length;next+=spacing){const t=next/length;result.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);}
            remainder=length-next+spacing;
        }
        return result;
    }
    function simplify(points,tolerance){
        if(points.length<3||tolerance<=0)return points;
        const keep=new Set([0,points.length-1]),pending=[[0,points.length-1]];
        while(pending.length){const [lo,hi]=pending.pop(),a=points[lo],b=points[hi],dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy;let worst=tolerance*tolerance,index=-1;
            for(let i=lo+1;i<hi;i++){const q=points[i],t=length?clamp(((q[0]-a[0])*dx+(q[1]-a[1])*dy)/length,0,1):0,d=(q[0]-a[0]-t*dx)**2+(q[1]-a[1]-t*dy)**2;if(d>worst){worst=d;index=i;}}
            if(index>=0){keep.add(index);pending.push([lo,index],[index,hi]);}
        }
        return points.filter((_,i)=>keep.has(i));
    }
    ops['flow-lines']=(p,ctx)=>{
        const fx=compile(p.fieldX),fy=compile(p.fieldY),density=compile(p.density||'1');
        let randomState=Math.floor(p.seed)%2147483647+1;if(randomState<=0)randomState+=2147483646;
        const random=()=>{randomState=randomState*16807%2147483647;return (randomState-1)/2147483646;};
        const w=Math.max(1,p.width),h=Math.max(1,p.height),domain=Math.max(0.01,p.domain),unit=Math.min(w,h)/(2*domain),hx=w/(2*unit),hy=h/(2*unit);
        const step=Math.max(0.001,p.timeStep),separation=Math.max(0.001,p.separation),stop=Math.min(separation,Math.max(0.0005,p.stopDistance));
        const groups=[],dots=[],cells=new Map(),cellSize=separation,maxSteps=Math.ceil(4*(hx+hy)/step);
        const outside=q=>Math.abs(q[0])>hx||Math.abs(q[1])>hy,key=(x,y)=>x+','+y;
        const env=q=>({x:q[0],y:q[1],a:p.a,b:p.b,hx,hy,t:ctx.time,pi:Math.PI});
        const localSpacing=q=>separation/clamp(Math.max(1e-6,density(env(q)))**Math.max(0,p.densityGain),0.25,4);
        function occupied(q,r){const cx=Math.floor(q[0]/cellSize),cy=Math.floor(q[1]/cellSize),radius=Math.ceil(r/cellSize);for(let x=cx-radius;x<=cx+radius;x++)for(let y=cy-radius;y<=cy+radius;y++)for(const point of cells.get(key(x,y))||[])if((q[0]-point[0])**2+(q[1]-point[1])**2<r*r)return true;return false;}
        function field(q){let vx=fx(env(q)),vy=fy(env(q));for(let i=0;i<(p.poles||[]).length;i++){const pole=p.poles[i],dx=q[0]-pole[0]/unit,dy=q[1]+pole[1]/unit,weight=(p.poleStrength?.[i%(p.poleStrength?.length||1)]??1)/(dx*dx+dy*dy+p.poleCore*p.poleCore),kind=Math.round(p.poleKind?.[i%(p.poleKind?.length||1)]??0);if(kind===1){vx-=dy*weight;vy+=dx*weight;}else{vx+=dx*weight;vy+=dy*weight*(kind===2?-1:1);}}const norm=Math.hypot(vx,vy);return norm>1e-9&&Number.isFinite(norm)?[vx/norm,vy/norm]:null;}
        function advance(q,sign){
            const dt=step*sign,a=field(q);if(!a)return null;
            const b=field([q[0]+a[0]*dt/2,q[1]+a[1]*dt/2]);if(!b)return null;
            const c=field([q[0]+b[0]*dt/2,q[1]+b[1]*dt/2]);if(!c)return null;
            const d=field([q[0]+c[0]*dt,q[1]+c[1]*dt]);if(!d)return null;
            return [0,1].map(i=>q[i]+dt*(a[i]+2*b[i]+2*c[i]+d[i])/6);
        }
        const explicit=(p.seeds||[]).map(q=>[q[0]/unit,-q[1]/unit]);
        function trace(seed,sign){const points=[];let q=seed;for(let i=0;i<maxSteps;i++){q=advance(q,sign);if(!q||outside(q)||(!explicit.length&&i>0&&occupied(q,localSpacing(q)/separation*stop)))break;points.push(q);}return points;}
        const randomPoint=()=>[(random()*2-1)*hx,(random()*2-1)*hy];
        const queue=explicit.length?explicit:[randomPoint()];let attempts=0;
        for(let at=0;groups.length<Math.min(1000,p.maxLines);at++){
            if(at>=queue.length){if(explicit.length||attempts++>=2000)break;queue.push(randomPoint());}
            const seed=queue[at];if(outside(seed)||(!explicit.length&&occupied(seed,localSpacing(seed)*(1-1e-9))))continue;
            const forward=trace(seed,1),backward=trace(seed,-1),line=[...backward.reverse(),seed,...forward];
            let length=0;for(let i=1;i<line.length;i++)length+=Math.hypot(line[i][0]-line[i-1][0],line[i][1]-line[i-1][1]);
            if(line.length<2||length<p.minLength)continue;
            const display=line.map(q=>[q[0]*unit,-q[1]*unit]);groups.push(simplify(display,p.simplify));dots.push(...resample(display,Math.max(0,p.dotSpacing)*unit));
            for(const q of line){const cell=key(Math.floor(q[0]/cellSize),Math.floor(q[1]/cellSize));if(!cells.has(cell))cells.set(cell,[]);cells.get(cell).push(q);}
            if(explicit.length)continue;
            let travelled=Infinity;
            for(let i=0;i<line.length;i++){
                if(i)travelled+=Math.hypot(line[i][0]-line[i-1][0],line[i][1]-line[i-1][1]);
                const q=line[i],spacing=localSpacing(q);if(travelled<spacing)continue;travelled=0;
                const before=line[Math.max(0,i-1)],after=line[Math.min(line.length-1,i+1)],dx=after[0]-before[0],dy=after[1]-before[1],norm=Math.hypot(dx,dy);if(norm<1e-9)continue;
                const nx=-dy/norm*spacing,ny=dx/norm*spacing;queue.push([q[0]+nx,q[1]+ny],[q[0]-nx,q[1]-ny]);
            }
        }
        return {groups,points:dots,count:groups.length};
    };
    DSM.generativeFormula=formula;
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('./operations.js') : {}));
if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
