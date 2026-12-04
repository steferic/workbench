'use strict';
const DSM=require('../../index'),System=require('./system'),Composition=require('./composition');
const clone=structuredClone;
const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
const slug=s=>String(s||'').toLowerCase().replace(/[^a-z0-9_-]+/g,'-').replace(/^-|-$/g,'').slice(0,64);
function blank(name,w,h,owner){return {schema:'dsm-component-v1',name,...(owner?{composition:{owner}}:{category:'page'}),size:{w,h},surround:'surface.device',machine:{id:name,initial:'ready',states:{ready:{}}},slots:{},parts:{body:{kind:'box',rect:[0,0,w,h],radius:'none',boundary:true}},look:[{part:'body',set:{fill:'surface.device'}}],motion:[],stories:[{name:'Default',state:['ready'],why:'The composition shows its content.'}],ignore:[],invariants:[],still:[]};}
function apply(store,next,c,id){
    const all={...store.components,...next.componentEdits},changed=new Set(),d=next.document;
    const put=def=>{all[def.name]=def;next.componentEdits[def.name]=def;changed.add(def.name);return def;};
    const edit=name=>changed.has(name)?all[name]:put(clone(all[name]));
    const unique=label=>{const n=slug(label);assert(n&&!all[n],'Choose a unique component name');return n;};
    const dims=(w,h)=>{assert(Number.isFinite(w)&&w>=16&&w<=10000&&Number.isFinite(h)&&h>=16&&h<=10000,'Size must be between 16 and 10000');};
    let result={};
    if(c.type==='create_page'){
        const name=unique(c.name),w=c.width??960,h=c.height??640;dims(w,h);put(blank(name,w,h));
        const b={id:id(),kind:'component',collection:'pages',name:c.name,component:name,systemId:c.systemId||d.activeSystem,x:60,y:60,width:Math.max(480,w+60),height:Math.max(360,h+120),story:'Default'};
        assert(next.systems[b.systemId],'Unknown design system');d.boards.push(b);d.selection=[b.id];d.selectionPart=null;result={nodeId:b.id,component:name};
    }else{
        const b=d.boards.find(b=>b.id===c.nodeId);assert(b&&all[b.component]?.category==='page','Choose a page composition');
        const page=b.component;
        function container(path=''){
            let name=page;
            for(const key of path.split('/').filter(Boolean)){const p=all[name]?.parts[key];assert(p?.kind==='child'&&all[p.component]?.composition?.owner===page,'Edit shared definitions from their component board; only page-owned groups can be changed here');name=p.component;}
            return edit(name);
        }
        function locate(path){assert(typeof path==='string'&&path&&!path.endsWith('/'),'Choose a page item');const keys=path.split('/'),key=keys.pop(),parent=container(keys.join('/'));assert(key!=='body'&&parent.parts[key],'Choose a page item, not its background');return {parent,key,part:parent.parts[key]};}
        function partKey(parent,label){const seed=slug(label)||'item';let key=seed,n=2;while(parent.parts[key]||parent.slots[key])key=seed+'-'+n++;return key;}
        function clean(parent,key){delete parent.parts[key];delete parent.slots[key+'-text'];parent.look=parent.look.filter(r=>r.part!==key);}
        function select(path){d.selection=[b.id];d.selectionPart=path?{boardId:b.id,path}:null;}
        if(c.type==='insert_page_item'){
            const parent=container(c.parentPath),key=partKey(parent,c.name||c.component||c.kind),x=c.x??24,y=c.y??(24+Object.keys(parent.parts).length*36);
            let p;
            if(c.kind==='component'){assert(all[c.component]&&!all[c.component].composition?.owner&&all[c.component].category!=='page','Choose a reusable component');p={kind:'child',component:c.component,fit:'contain',at:[x,y],size:[c.width??all[c.component].size.w,c.height??all[c.component].size.h]};}
            else if(c.kind==='group'||c.kind==='slot'){const name=unique(page+'-'+key+'-'+id());const w=c.width??320,h=c.height??200;dims(w,h);put(blank(name,w,h,page));p={kind:'child',component:name,at:[x,y],size:[w,h],...(c.kind==='slot'?{contentSlot:true}:{})};}
            else if(c.kind==='image'){p={kind:'image',rect:[x,y,c.width??640,c.height??360],src:c.src,fit:c.fit??'contain'};}
            else if(c.kind==='text'){p={kind:'text',slot:key+'-text',rect:[x,y,c.width??180,c.height??32],type:'title',on:'body'};parent.slots[p.slot]=c.text??'Page text';parent.look.push({part:key,set:{text:'text.surface'}});}
            else {assert(c.kind==='box','Choose component, group, text, image or box');p={kind:'box',rect:[x,y,c.width??160,c.height??100],radius:'panel'};parent.look.push({part:key,set:{fill:'surface.section'}});}
            const rect=Composition.geometry(p,all);assert(rect.every(Number.isFinite)&&rect.slice(0,2).every(v=>Math.abs(v)<=10000)&&rect.slice(2).every(v=>v>=1&&v<=10000),'Invalid item geometry');
            parent.parts[key]=p;const path=[c.parentPath,key].filter(Boolean).join('/');select(path);result={path};
        }else if(c.type==='update_page_item'){
            const {parent,key,part}=locate(c.path),patch=c.patch||{};
            for(const k of Object.keys(patch))assert(['x','y','width','height','text','slots','fill','textRole','radius','type','src','fit'].includes(k),'Unknown page property: '+k);
            const g=Composition.geometry(part,all);assert(g,'This item has no editable rectangle');
            const rect=['x','y','width','height'].map((k,i)=>patch[k]??g[i]);assert(rect.every(Number.isFinite)&&rect.slice(0,2).every(v=>Math.abs(v)<=10000)&&rect.slice(2).every(v=>v>=1&&v<=10000),'Invalid item geometry');
            if(part.kind==='child'){if(all[part.component].composition?.owner!==page)part.fit='contain';part.at=rect.slice(0,2);part.size=rect.slice(2);if(all[part.component].composition?.owner===page){const group=edit(part.component);group.size={w:rect[2],h:rect[3]};group.parts.body.rect=[0,0,...rect.slice(2)];}}
            else part.rect=rect;
            for(const k of ['src','fit'])if(patch[k]!==undefined){assert(part.kind==='image','Choose an image item');part[k]=patch[k];}
            if(patch.text!==undefined){assert(part.kind==='text'&&typeof patch.text==='string'&&patch.text.length<=10000,'Choose a text item');parent.slots[part.slot]=patch.text;}
            if(patch.slots!==undefined){assert(part.kind==='child'&&patch.slots&&typeof patch.slots==='object'&&!Array.isArray(patch.slots),'Choose a component instance');for(const [k,v]of Object.entries(patch.slots)){assert(Object.hasOwn(all[part.component].slots||{},k)&&typeof v==='string','Unknown text slot');}part.slots=clone(patch.slots);}
            for(const k of ['radius','type'])if(patch[k]!==undefined){assert(part.kind===(k==='radius'?'box':'text'),'Property does not apply to this item');assert(DSM.tokens.scale[k==='radius'?'radius':'type'][patch[k]]!==undefined,'Unknown '+k+' token');part[k]=patch[k];}
            for(const [k,role]of [['fill','fill'],['textRole','text']])if(patch[k]!==undefined){assert(part.kind===(k==='fill'?'box':'text'),'Role does not apply to this item');assert(DSM.tokens.roles.roles[patch[k]],'Unknown colour role');let look=parent.look.find(r=>r.part===key&&!r.when);if(!look)parent.look.push(look={part:key,set:{}});look.set[role]=patch[k];}
            select(c.path);
        }else if(c.type==='remove_page_item'){const {parent,key}=locate(c.path);clean(parent,key);select(null);}
        else if(c.type==='move_page_item'){
            assert(c.parentPath!==c.path&&!c.parentPath?.startsWith(c.path+'/'),'An item cannot contain itself');
            const {parent,key,part}=locate(c.path),target=container(c.parentPath),newKey=parent===target?key:partKey(target,key);
            if(parent!==target){const looks=parent.look.filter(r=>r.part===key).map(r=>({...r,part:newKey}));if(part.kind==='text'){const value=parent.slots[part.slot];part.slot=newKey+'-text';target.slots[part.slot]=value;}target.look.push(...looks);clean(parent,key);}
            else delete parent.parts[key];
            const entries=Object.entries(target.parts),index=c.index??entries.length;assert(Number.isInteger(index)&&index>=1&&index<=entries.length,'Order must follow the background');entries.splice(index,0,[newKey,part]);target.parts=Object.fromEntries(entries);
            const path=[c.parentPath,newKey].filter(Boolean).join('/');select(path);result={path};
        }else if(c.type==='promote_page_item'){
            const {parent,key,part}=locate(c.path);assert(part.kind!=='child'||all[part.component].composition?.owner===page,'This item already references a reusable component');
            const name=unique(c.name),g=Composition.geometry(part,all);let promoted;
            if(part.kind==='child'){
                require('./references').copy(next,part.component,name);promoted=clone(all[part.component]);promoted.name=name;promoted.machine.id=name;delete promoted.composition;promoted.category='component';
                // A shared definition must not retain page-private descendants.
                const share=(def)=>{for(const p of Object.values(def.parts))if(p.kind==='child'&&all[p.component]?.composition?.owner===page){const sub=clone(all[p.component]);sub.name=unique(name+'-'+id());sub.machine.id=sub.name;delete sub.composition;sub.category='component';require('./references').copy(next,p.component,sub.name);share(sub);put(sub);p.component=sub.name;}};share(promoted);
            }else{promoted=blank(name,g[2],g[3]);promoted.category='base';promoted.parts.item={...clone(part),rect:[0,0,g[2],g[3]]};if(part.kind==='text')promoted.slots[part.slot]=parent.slots[part.slot];promoted.look.push(...parent.look.filter(r=>r.part===key).map(r=>({...clone(r),part:'item'})));}
            put(promoted);clean(parent,key);parent.parts[key]={kind:'child',component:name,fit:'contain',at:g.slice(0,2),size:g.slice(2)};select(c.path);result={component:name};
        }else if(c.type==='resize_page'){dims(c.width,c.height);const p=edit(page);p.size={w:c.width,h:c.height};p.parts.body.rect=[0,0,c.width,c.height];}
        else throw Error('Unknown page command');
        // Prevent cycles and the renderer's depth limit before writing any file.
        const visit=(name,trail=[])=>{assert(!trail.includes(name)&&trail.length<=8,'Composition cycle or nesting deeper than 8 levels');assert(all[name],'Missing component');for(const p of Object.values(all[name].parts))if(p.kind==='child')visit(p.component,[...trail,name]);};visit(page);
    }
    require('./design-commands').validate(store,next,changed);
    return result;
}
module.exports={apply,blank};
