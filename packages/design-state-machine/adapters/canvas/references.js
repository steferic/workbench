'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {local}=require('./project');
const LIMIT=12*1024*1024;
const assert=(ok,message)=>{if(!ok)throw Error(message);};
// A reference belongs to a page or component definition, or to the whole project (PROJECT): a project reference is for every board.
const PROJECT='@project';
function component(store,name){if(name===PROJECT)return name;assert(typeof name==='string'&&Object.hasOwn({...store.components,...store.state.componentEdits},name),'Choose a page or component for the reference, or '+PROJECT+' for the project');return name;}
function list(store,name){component(store,name);return (store.state.document.references?.[name]||[]).map(r=>({...r,component:name,url:'/api/references/'+r.id+'/image',file:local(store.root,'.dsm/references/'+r.asset)}));}
function find(store,id){for(const [name,items]of Object.entries(store.state.document.references||{})){const r=items.find(r=>r.id===id);if(r){assert(/^[a-f0-9]{64}\.(png|jpg|webp|gif)$/.test(r.asset),'Invalid reference asset');return {...r,component:name,url:'/api/references/'+r.id+'/image',file:local(store.root,'.dsm/references/'+r.asset)};}}throw Error('Unknown reference image');}
function bytes(store,id){const r=find(store,id);assert(/^[a-f0-9]{64}\.(png|jpg|webp|gif)$/.test(r.asset),'Invalid reference asset');const data=fs.readFileSync(local(store.root,'.dsm/references/'+r.asset));assert(data.length<=LIMIT,'Reference exceeds 12 MB');return {reference:r,data};}
function text(value,label,max){assert(typeof value==='string'&&value.length<=max,label+' is too long or is not text');return value.trim();}
function metadata(c){
    const out={};
    if(c.name!==undefined){out.name=text(c.name,'Reference name',160);assert(out.name,'Give the reference a name');}
    if(c.notes!==undefined)out.notes=text(c.notes,'Reference notes',4000);
    if(c.sourceUrl!==undefined){out.sourceUrl=text(c.sourceUrl,'Source URL',2000);if(out.sourceUrl)assert(/^https?:$/.test(new URL(out.sourceUrl).protocol),'Use an http or https source URL');}
    return out;
}
function decode(data){
    assert(typeof data==='string'&&data.length<=Math.ceil(LIMIT/3)*4+100,'Reference must be at most 12 MB');
    const encoded=data.replace(/^data:image\/(png|jpeg|webp|gif);base64,/, '');
    assert(encoded.length>0&&/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)&&encoded.length%4===0,'Use base64 image data');
    const b=Buffer.from(encoded,'base64');assert(b.length<=LIMIT,'Reference must be at most 12 MB');
    let ext,mimeType;
    if(b.length>=24&&b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))){ext='png';mimeType='image/png';}
    else if(b.length>=4&&b[0]===255&&b[1]===216&&b[2]===255){ext='jpg';mimeType='image/jpeg';}
    else if(b.length>=12&&b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP'){ext='webp';mimeType='image/webp';}
    else if(b.length>=10&&/^GIF8[79]a$/.test(b.toString('ascii',0,6))){ext='gif';mimeType='image/gif';}
    assert(ext,'Use a PNG, JPEG, WebP or GIF image');return {b,ext,mimeType};
}
function apply(store,next,c){
    const name=component(store,c.component),refs=next.document.references||(next.document.references={}),items=refs[name]||(refs[name]=[]);
    if(c.type==='add_reference'){
        const fields=metadata(c);assert(fields.name,'Give the reference a name');assert(items.length<100,'A component can have at most 100 references');
        const {b,ext,mimeType}=decode(c.data),asset=crypto.createHash('sha256').update(b).digest('hex')+'.'+ext,file=local(store.root,'.dsm/references/'+asset);
        fs.mkdirSync(path.dirname(file),{recursive:true});
        // Immutable, deduplicated assets survive removal so Undo can restore them.
        if(!fs.existsSync(file))fs.writeFileSync(file,b,{flag:'wx'});
        const r={id:crypto.randomUUID(),asset,mimeType,bytes:b.length,name:fields.name,notes:'',sourceUrl:'',...fields};items.push(r);return {referenceId:r.id,component:name};
    }
    const index=items.findIndex(r=>r.id===c.referenceId);assert(index>=0,'Unknown reference on this component');
    if(c.type==='update_reference')Object.assign(items[index],metadata(c));
    else if(c.type==='remove_reference')items.splice(index,1);
    else throw Error('Unknown reference command');
    return {referenceId:c.referenceId,component:name};
}
function copy(next,source,destination){const refs=next.document.references;if(refs?.[source])refs[destination]=refs[source].map(r=>({...r,id:crypto.randomUUID()}));}
module.exports={LIMIT,PROJECT,list,find,bytes,decode,apply,copy};
