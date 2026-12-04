// Visual recipes have no clock. Hosts supply seconds and a normalized input level.
var DSM = (function (DSM) {
    'use strict';
    const TAU = Math.PI * 2;
    const controls = {
        speed: {name:'Speed',min:0,max:2,step:0.01,initial:0.35,continuous:true},
        amount: {name:'Motion depth',min:0,max:1,step:0.01,initial:0.55,continuous:true},
        spread: {name:'Spread',min:0.2,max:1,step:0.01,initial:0.65,continuous:true},
        detail: {name:'Detail',min:3,max:16,step:1,initial:8,continuous:false}
    };
    const renderers = {
        ribbon:{name:'Signal ribbon',category:'Signals · 2D',description:'Layered waves with a smooth travelling phase.'},
        contours:{name:'Flow contours',category:'Fields · 2D',description:'Parallel lines bend through a continuous flow field.'},
        particles:{name:'Particle cloud',category:'Fields · 3D',description:'A stable cloud of points turns in depth without random jumps.'},
        orbit:{name:'Orbital rings',category:'Forms · 3D',description:'Tilted rings breathe and turn around a common center.'},
        lattice:{name:'Voxel lattice',category:'Forms · 3D',description:'A fixed lattice of cubes breathes with smooth changes of scale.'}
    };
    const playback = {id:'visual-pattern-playback',initial:'playing',states:{
        playing:{on:{PAUSE:'paused',REDUCE:'reduced'}},
        paused:{on:{PLAY:'playing',REDUCE:'reduced'}},
        reduced:{on:{PLAY:'playing',PAUSE:'paused'}}
    }};
    function validate(recipe, roles) {
        const fail = message => {throw Error('Visual pattern: '+message);};
        if(!recipe||recipe.schema!=='dsm-visual-pattern-v1'||!/^[a-z0-9_-]+$/.test(recipe.id))fail('invalid identity');
        if(['__proto__','prototype','constructor'].includes(recipe.id))fail('reserved identity');
        if(typeof recipe.name!=='string'||!recipe.name.trim()||recipe.name.length>80)fail('use a name with 1–80 characters');
        if(typeof recipe.description!=='string'||recipe.description.length>1000)fail('invalid description');
        if(!Object.hasOwn(renderers,recipe.renderer))fail('unknown renderer');
        if(!roles||!Object.hasOwn(roles,recipe.role))fail('unknown color role');
        if(!recipe.params||typeof recipe.params!=='object')fail('missing parameters');
        for(const [key,spec] of Object.entries(controls)){
            const value=recipe.params[key];
            if(!Number.isFinite(value)||value<spec.min||value>spec.max||(!spec.continuous&&!Number.isInteger(value)))fail('invalid '+key);
        }
        for(const key of Object.keys(recipe.params))if(!Object.hasOwn(controls,key))fail('unknown parameter '+key);
        return recipe;
    }
    function frame(recipe,{time=0,phase,level=0.5,width=480,height=240}={}) {
        if(!Number.isFinite(time)||!Number.isFinite(level)||!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)throw Error('Invalid visual frame input');
        if(phase!==undefined&&!Number.isFinite(phase))throw Error('Invalid visual phase');
        const p=recipe.params,t=phase??time*p.speed,depth=p.amount*(0.3+0.7*Math.max(0,Math.min(1,level))),n=p.detail;
        const marks=[],role=recipe.role,w=width,h=height,scale=Math.min(w,h)*0.36*p.spread;
        const line=(points,alpha=1)=>marks.push({t:'line',points,role,width:1,alpha});
        const project=(x,y,z)=>{
            const a=t*.35,c=Math.cos(a),s=Math.sin(a),xx=x*c+z*s,zz=z*c-x*s;
            return [w/2+(xx-zz*.35)*scale,h/2+(y+zz*.3)*scale];
        };
        if(recipe.renderer==='ribbon'||recipe.renderer==='contours'){
            for(let j=0;j<n;j++){
                const points=[];
                for(let i=0;i<=96;i++){
                    const u=i/96,phase=u*TAU*1.5-t*2+j*.18;
                    const bend=recipe.renderer==='ribbon'?Math.sin(phase)*Math.sin(Math.PI*u):Math.sin(u*TAU-t+j*.13)*.7+Math.cos(u*TAU*2+t*.6)*.25;
                    points.push([w*(.06+u*.88),h/2+(j-(n-1)/2)*h*.035*p.spread+bend*h*.24*depth]);
                }
                line(points,.3+.7*(j+1)/n);
            }
        }else if(recipe.renderer==='orbit'){
            for(let j=0;j<n;j++){
                const points=[],tilt=j/n*Math.PI,breath=1+depth*.16*Math.sin(t+j*.3);
                for(let i=0;i<=96;i++){const a=i/96*TAU,x=Math.cos(a)*breath,y=Math.sin(a)*breath;points.push(project(x,y*Math.cos(tilt),y*Math.sin(tilt)));}
                line(points,.35+.6*j/n);
            }
        }else if(recipe.renderer==='particles'){
            for(let j=0;j<n*12;j++){
                const y=1-2*(j+.5)/(n*12),r=Math.sqrt(1-y*y),a=j*2.399963229728653;
                const breath=1+depth*.18*Math.sin(t*1.5+j*.12),pos=project(r*Math.cos(a)*breath,y*breath,r*Math.sin(a)*breath);
                marks.push({t:'dot',x:pos[0],y:pos[1],r:1.1+depth*(.5+.5*Math.sin(t+j)),fill:role,alpha:.35+.6*(y+1)/2});
            }
        }else if(recipe.renderer==='lattice'){
            const side=Math.max(2,Math.round(Math.sqrt(n))),cells=[];
            for(let x=0;x<side;x++)for(let y=0;y<side;y++)for(let z=0;z<side;z++)cells.push([x,y,z]);
            // Fixed order and vertex count prevent topology changes during motion.
            for(const [x,y,z]of cells){
                const step=1.45/side,cx=(x-(side-1)/2)*step,cy=(y-(side-1)/2)*step,cz=(z-(side-1)/2)*step;
                const r=step*(.22+.1*depth*Math.sin(t*1.5+x*.7+y*.5+z*.8));
                const v=[];for(let k=0;k<8;k++)v.push(project(cx+(k&1?r:-r),cy+(k&2?r:-r),cz+(k&4?r:-r)));
                for(const [a,b]of [[0,1],[0,2],[0,4],[1,3],[1,5],[2,3],[2,6],[3,7],[4,5],[4,6],[5,7],[6,7]])line([v[a],v[b]],.6);
            }
        }else throw Error('Unknown visual renderer');
        return {size:{w,h},items:[{part:'visual',kind:'marks',rect:[0,0,w,h],marks,hidden:false}]};
    }
    DSM.visualPatterns={controls,renderers,playback,validate,frame};
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('../../core/machine.js') : {}));
if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
