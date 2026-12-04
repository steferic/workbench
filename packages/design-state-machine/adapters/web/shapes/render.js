// Retain the SVG elements between frames. Static cube faces need no DOM updates.
var DSM = (function (DSM) {
    'use strict';
    let serial=0;
    const NS='http://www.w3.org/2000/svg',G=DSM.generativeGeometry;
    function create(host) {
        const svg=document.createElementNS(NS,'svg');host.replaceChildren(svg);
        let root=null;
        const prefix='motion-'+(++serial)+'-',paint={};let clips=0;
        const attr=(el,key,value)=>{const text=String(value);if(el.getAttribute(key)!==text)el.setAttribute(key,text);};
        function update(parent,s,record) {
            if(Array.isArray(s))s={children:s,transform:G.identity};
            if(!s)s=G.group([]);
            const tag=s.children?'g':s.tag==='circle'?'circle':s.tag==='rect'?'rect':'path';
            if(!record||record.tag!==tag){
                const el=document.createElementNS(NS,tag);
                if(record)parent.replaceChild(el,record.el);else parent.append(el);
                record={el,tag,children:[],shape:null};
            }
            if(record.shape===s)return record;
            const el=record.el;
            if(s.children){
                attr(el,'transform','matrix('+s.transform.map(G.number).join(' ')+')');
                if(s.clip){
                    if(!record.clip){const defs=document.createElementNS(NS,'defs'),clip=document.createElementNS(NS,'clipPath'),rect=document.createElementNS(NS,'rect'),id=prefix+(++clips);clip.id=id;clip.append(rect);defs.append(clip);el.prepend(defs);record.clip={defs,rect};attr(el,'clip-path','url(#'+id+')');}
                    for(const [key,val]of Object.entries({x:s.clip.x,y:s.clip.y,width:s.clip.w,height:s.clip.h}))attr(record.clip.rect,key,G.number(val));
                }else if(record.clip){record.clip.defs.remove();record.clip=null;el.removeAttribute('clip-path');}
                s.children.forEach((child,i)=>{record.children[i]=update(el,child,record.children[i]);});
                while(record.children.length>s.children.length)record.children.pop().el.remove();
            }else{
                attr(el,'fill',s.fill?(s.fill==='occlusion'?paint.occlusion:paint.fill):'none');attr(el,'stroke',s.stroke?paint.stroke:'none');attr(el,'stroke-width',G.number(s.width));
                attr(el,'stroke-linejoin','round');attr(el,'stroke-linecap','round');attr(el,'vector-effect','non-scaling-stroke');
                if(tag==='circle')attr(el,'r',G.number(Math.max(0,s.radius)));
                else if(tag==='rect')for(const [k,v]of Object.entries({x:-s.w/2,y:-s.h/2,width:Math.max(0,s.w),height:Math.max(0,s.h),rx:s.radius}))attr(el,k,G.number(v));
                else attr(el,'d',s.d||s.points.map((p,i)=>(i?'L':'M')+p.map(G.number).join(' ')).join(' ')+(s.closed?' Z':''));
            }
            record.shape=s;return record;
        }
        return {draw(frame){const v=frame.viewport;attr(svg,'viewBox',`${v.x} ${v.y} ${v.w} ${v.h}`);Object.assign(paint,{fill:'currentColor',stroke:'currentColor',occlusion:'var(--shape-ground)'},frame.colours);root=update(svg,frame.shape,root);}};
    }
    DSM.shapeView={create};return DSM;
})(typeof DSM==='object'&&DSM?DSM:{});
