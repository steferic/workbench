// Evaluate a compiled recipe at a host-supplied time in seconds.
var DSM = (function (DSM) {
    'use strict';
    const { ops, noiseFactory }=DSM.generativeOps, G=DSM.generativeGeometry;
    function create(recipe,{seed=42,fixedFrame=false}={}) {
        if(!recipe||!Array.isArray(recipe.steps))throw new TypeError('A compiled pattern recipe is required.');
        const noise=noiseFactory(seed),staticCache=new Map(),recent=new Map();
        const controls=recipe.controls||[], crops=new Map();
        const dynamic=new Set();
        recipe.steps.forEach((step,i)=>{if(['noise','oscillator','noise-circle','noise-wave','flow-lines'].includes(step.op)||step.parameter||Object.values(step.refs||{}).some(([n])=>dynamic.has(n)))dynamic.add(i);});
        function frame(time=0,parameters={}) {
            if(!Number.isFinite(time))throw new TypeError('Time must be finite.');
            const values=[];
            for(let i=0;i<recipe.steps.length;i++){
                const step=recipe.steps[i];
                if(staticCache.has(i)){values[i]=staticCache.get(i);continue;}
                const p=Object.assign({},step.args);
                for(const [key,[source,port]] of Object.entries(step.refs||{})){
                    if(!values[source]||!(port in values[source]))throw new Error(`${recipe.id}: missing ${source}.${port} for ${step.op}.${key}`);
                    p[key]=values[source][port];
                }
                if(p.items && !Array.isArray(p.items))p.items=[p.items];
                if(step.parameter&&Object.hasOwn(parameters,step.parameter)){
                    const control=controls.find(c=>c.key===step.parameter),v=parameters[step.parameter];
                    if(typeof control.value==='number'&&!Number.isFinite(v))throw new TypeError('Parameter '+step.parameter+' must be finite.');
                    p[step.parameterPort||'value']=typeof v==='number'?Math.max(control.min,Math.min(control.max,control.integer?Math.round(v):v)):String(v);
                }
                if(!ops[step.op])throw new Error('Unsupported operation: '+step.op);
                if(step.integer && step.op==='number')p.value=Math.round(p.value);
                const clockDependent=step.op==='oscillator'?!p.time:step.op==='noise'?(!p.time&&p.speed!==0):['noise-circle','noise-wave'].includes(step.op)?p.speed!==0:step.op==='flow-lines'?/\bt\b/.test((p.fieldX||'')+(p.fieldY||'')):false;
                const stamp=clockDependent?time:0,previous=recent.get(i);
                if(previous&&previous.stamp===stamp&&Object.keys(p).every(k=>Object.is(p[k],previous.args[k]))){values[i]=previous.result;continue;}
                try{
                    if(fixedFrame&&step.op==='crop'){
                        if(!crops.has(i))crops.set(i,G.bounds(p.svg));
                        const b=crops.get(i);
                        values[i]={svg:G.group(p.svg,G.matrix(-b.x-b.w/2,-b.y-b.h/2)),width:b.w+2*p.padding,height:b.h+2*p.padding};
                    }else values[i]=ops[step.op](p,{time,noise,seed});
                }catch(error){throw new Error(`${recipe.id}, step ${i} (${step.op}): ${error.message}`,{cause:error});}
                recent.set(i,{stamp,args:p,result:values[i]});
                if(!dynamic.has(i))staticCache.set(i,values[i]);
            }
            const out=values[recipe.output];
            const width=out.width>0?out.width:500,height=out.height>0?out.height:500;
            return {shape:out.svg,width,height,time,colours:{fill:out.fillColor,stroke:out.strokeColor,occlusion:out.occlusionColor}};
        }
        return {id:recipe.id,controls,frame,svg(time=0,parameters={},colours={}){const f=frame(time,parameters);return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-f.width/2} ${-f.height/2} ${f.width} ${f.height}">${G.markup(f.shape,{...f.colours,...colours,id:recipe.id})}</svg>`;},marks(time,parameters,options){return G.marks(frame(time,parameters).shape,options);},clearCache(){staticCache.clear();recent.clear();crops.clear();}};
    }
    DSM.generative={create};return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('./flow.js') : {}));
if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
