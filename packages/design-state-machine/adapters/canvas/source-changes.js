'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const excluded=p=>p!=='.dsm/project.json'&&p.split('/').some(s=>['.git','node_modules','dist','build','__pycache__','.dsm'].includes(s)||s.startsWith('.env'));
function snapshot(root){
    let names;
    try{names=execFileSync('git',['ls-files','-c','-o','--exclude-standard','-z'],{cwd:root,encoding:'utf8',maxBuffer:16000000,stdio:['ignore','pipe','ignore']}).split('\0').filter(Boolean);}
    catch{names=[];const walk=(dir,prefix='')=>{for(const item of fs.readdirSync(dir,{withFileTypes:true})){const name=prefix+item.name;if(excluded(name)||item.isSymbolicLink())continue;if(item.isDirectory())walk(path.join(dir,item.name),name+'/');else names.push(name);}};walk(root);}
    const files=new Map();
    for(const name of new Set(names)){
        if(excluded(name))continue;const file=path.resolve(root,name);if(!file.startsWith(path.resolve(root)+path.sep))continue;
        let stat;try{stat=fs.lstatSync(file);}catch{continue;}if(!stat.isFile())continue;
        if(stat.size>1000000){files.set(name,{hash:stat.size+':'+stat.mtimeMs,text:null});continue;}
        const bytes=fs.readFileSync(file);files.set(name,{hash:crypto.createHash('sha256').update(bytes).digest('hex'),text:bytes.length<=50000&&!bytes.includes(0)?bytes.toString('utf8'):null});
    }
    return files;
}
function changes(before,after){
    return [...new Set([...before.keys(),...after.keys()])].filter(name=>before.get(name)?.hash!==after.get(name)?.hash).sort().map(name=>{
        const a=before.get(name),b=after.get(name);
        return {path:name,status:!a?'added':!b?'deleted':'modified',before:a?.text??null,after:b?.text??null};
    });
}
module.exports={snapshot,changes};
