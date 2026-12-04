'use strict';
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const M4L=require('./m4l');
const ROOT=path.resolve(__dirname,'../..');
function local(root,relative){
    if(typeof relative!=='string'||!relative||path.isAbsolute(relative))throw Error('Project paths must be relative');
    const full=path.resolve(root,relative);
    if(!full.startsWith(path.resolve(root)+path.sep))throw Error('Project path escapes its root');
    // Existing parents must also stay inside the project when they are symlinks.
    let existing=full;while(!fs.existsSync(existing))existing=path.dirname(existing);
    if(fs.realpathSync(existing)!==fs.realpathSync(root)&&!fs.realpathSync(existing).startsWith(fs.realpathSync(root)+path.sep))throw Error('Project path escapes through a symlink');
    return full;
}
function load(root){
    const file=path.join(root,'.dsm/project.json');
    if(!fs.existsSync(file))return {adapter:'dsm',components:'components',systems:'design-systems',visualPatterns:'visual-patterns',catalog:M4L.catalog,configured:false};
    const p=JSON.parse(fs.readFileSync(file,'utf8'));
    if(!['dsm-project-v1','dsm-project-v2'].includes(p.schema)||!['m4l-devices','web','camera-app'].includes(p.adapter))throw Error('Unsupported project adapter');
    // A web project has no device inventory: its components and its vocabulary are its own.
    if(p.adapter==='web'){const w={components:'components',systems:'design-systems',visualPatterns:'visual-patterns',...p};for(const key of ['components','systems','visualPatterns'])local(root,w[key]);return {...w,configured:true,catalog:[]};}
    // The camera app: its exporter prints every node of its registry. The store builds the cards (adapters/canvas/camera.js).
    if(p.adapter==='camera-app'){
        const w={components:'design/canvas/components',systems:'design/canvas/systems',visualPatterns:'design/canvas/visual-patterns',catalog:'scripts/dsm-node-catalog.mjs',...p};
        for(const key of ['components','systems','visualPatterns'])local(root,w[key]);
        const cameraCatalog=require('./camera').read(root,local(root,w.catalog));
        return {...w,configured:true,catalog:[],cameraCatalog,sourceRevision:cameraCatalog.revision,sourceDirty:cameraCatalog.dirty};
    }
    for(const key of ['components','systems'])local(root,p[key]);
    p.visualPatterns=p.visualPatterns||'design/canvas/visual-patterns';local(root,p.visualPatterns);
    if(!/^[a-z0-9_-]+$/.test(p.buildSystem))throw Error('Invalid project build system');
    const inventory=JSON.parse(execFileSync('python3',[path.join(__dirname,'providers/m4l-inventory.py'),root],{encoding:'utf8',maxBuffer:8*1024*1024,timeout:60000}));
    // The groups of the canvas come from the project's catalog (dsm/catalog.json, tools/sources.js) when it has one.
    const own=p.catalog&&fs.existsSync(local(root,p.catalog))?JSON.parse(fs.readFileSync(local(root,p.catalog),'utf8')):null;
    const catalog=M4L.fromRecords(inventory.devices,own);
    if(catalog.length!==inventory.devices.length)throw Error('Some source devices have no preview model. Update the M4L provider before use.');
    return {...p,configured:true,catalog,sourceRevision:inventory.revision,sourceDirty:inventory.dirty};
}
function info(root,p){return {root,adapter:p.adapter,configured:p.configured,manifest:p.configured?'.dsm/project.json':null,
    paths:{components:p.components,systems:p.systems,visualPatterns:p.visualPatterns},sourceRevision:p.sourceRevision,sourceDirty:p.sourceDirty,
    capabilities:{preview:true,stories:true,designSystems:true,componentLooks:true,modelChecks:true,nativeDesignExport:p.adapter==='m4l-devices',liveAudio:false,liveConnection:false},
    preview:'Web engines with demo input; no connection to Ableton Live',
    nodes:p.adapter==='camera-app'?p.catalog.length:undefined,
    sources:p.catalog.map(d=>({id:d.id,component:d.component,generator:d.generator?'devices/'+d.generator+'.py':d.tuned?(p.nodes||'nodes')+'/'+d.id+'.js':null,componentOverride:p.components+'/'+d.component+'.json',sharedComponent:path.join(ROOT,'components',d.component+'.json'),contract:p.adapter==='m4l-devices'?'design/dsm/'+d.component+'.json':null,artifact:p.adapter==='m4l-devices'?'build/'+d.name+'.amxd':null}))};}
module.exports={load,info,local};
