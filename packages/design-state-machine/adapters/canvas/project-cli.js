#!/usr/bin/env node
'use strict';
// The project's own kits and components load with the DSM (tools/sources.js): name the project first.
if(require.main===module&&process.argv[3])process.env.DSM_PROJECT=require('node:path').resolve(process.argv[3]);
const fs=require('node:fs'),path=require('node:path');
const {Store,ROOT}=require('./store');
const Project=require('./project'),System=require('./system'),DSM=require('../../index');
const Bundle=require('../max/tools/bundle'),Cache=require('../../tools/cache');
const json=v=>JSON.stringify(v,null,2)+'\n';
// suite.json is large and only read by tools: compact, as export-suite.js writes it.
const compact=v=>JSON.stringify(v)+'\n';
// The build follows the Live theme: each bound role reads Live's colour, and the
// system colour is the fallback outside Live. A system with "liveTheme": false
// draws its own fixed palette instead.
const maxRoles=system=>system.liveTheme===false?{schema:'dsm-max-roles-v1',roles:{}}:JSON.parse(fs.readFileSync(path.join(__dirname,'../max/roles.json')));
function write(root,name,value){const file=Project.local(root,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file+'.tmp',value);fs.renameSync(file+'.tmp',file);}
function init(root){
    root=path.resolve(root);
    if(!fs.existsSync(path.join(root,'lib/amxd.py')))throw Error('Expected an m4l-devices checkout');
    const file=path.join(root,'.dsm/project.json');
    if(!fs.existsSync(file))write(root,'.dsm/project.json',json({schema:'dsm-project-v1',adapter:'m4l-devices',components:'design/canvas/components',systems:'design/canvas/systems',buildSystem:'ableton'}));
    const project=Project.load(root);
    for(const name of ['ableton','neomorphic']){
        const dest=project.systems+'/'+name+'.json';
        if(fs.existsSync(Project.local(root,dest)))continue;
        const system=JSON.parse(fs.readFileSync(path.join(ROOT,'design-systems',name+'.json')));
        system.font='Ableton Sans, Inter, sans-serif';
        write(root,dest,json(system));
    }
    const store=new Store(root);
    store.dispatch({type:'add_m4l_devices'});
    store.dispatch({type:'select',ids:['m4l-quatro']});
    return {devices:store.m4l.length,project:root};
}
function prepare(root){
    const store=new Store(root,{readOnly:true});
    if(!store.project.configured)throw Error('Run project-cli.js init first');
    const systemId=store.state.document.buildSystemId,system=store.state.systems[systemId];
    const names=[...new Set(store.m4l.map(d=>d.component))];
    const components=Bundle.closure(store.sources(systemId),names);
    const previous={tokens:DSM.tokens,components:DSM.components};
    try{
        DSM.tokens=System.tokens(DSM.tokens,system);
        DSM.tokens.roles=structuredClone(DSM.tokens.roles);
        for(const [role,color]of Object.entries(system.roles))DSM.tokens.roles.roles[role].fallback=color;
        DSM.components=components;
        // Check the complete child closure before any generated file is changed.
        const errors=[];let warnings=0;
        for(const [name,c]of Object.entries(components)){
            const schema=DSM.component.validate(c);
            if(schema.length){errors.push(...schema.map(message=>({component:name,message})));continue;}
            const result=Cache.checked(DSM,c);warnings+=result.warnings.length;
            errors.push(...result.errors.map(e=>({component:name,...e})));
        }
        if(errors.length)throw Error('Build design system failed validation:\n'+json(errors));
        // A layout of the system (System.sources) takes the place of its device in the build. Its screen draws only through a
        // Max host of its own (<variant>.js in the project's Max hosts, which registers DSM.max.hosts[<variant>]).
        const maxHosts=new Set(require('../../tools/sources.js').lists(require('../../tools/sources.js').project(root)).maxHosts.map(f=>path.basename(f,'.js')));
        const unhosted=names.filter(name=>components[name].name!==name&&!maxHosts.has(components[name].name)).map(name=>name+' → '+components[name].name);
        if(unhosted.length)throw Error(system.name+' gives a device a layout that has no Max host: '+unhosted.join(', ')+'. Add the Max host, or build with another design system.');
        const systemFile=store.systemFile(systemId),liveTheme=system.liveTheme!==false;
        const provenance={adapter:'m4l-devices',systemId,systemFile,liveTheme,sourceRevision:store.project.sourceRevision,sourceDirty:store.project.sourceDirty,devices:store.m4l.map(d=>({id:d.id,component:d.component,generator:d.generator,sourceHash:d.sourceHash}))};
        const suite=require('../max/tools/export-suite').build();
        suite.font=system.font.split(',')[0].trim().replace(/^['"]|['"]$/g,'');
        suite.project=provenance;
        const visualPatterns=store.state.visualPatterns;
        const files={'design/dsm/suite.json':compact(suite),'design/dsm/visual-patterns.json':json({schema:'dsm-visual-library-v1',patterns:visualPatterns}),'js/_dsm.js':Bundle.build(names,{project:require('../../tools/sources.js').project(root),components,tokens:DSM.tokens,visualPatterns,maxRoles:maxRoles(system)})};
        for(const name of names)files['design/dsm/'+name+'.json']=json(require('../max/tools/export-device').contract(name));
        for(const [relative,original] of store.known){
            const file=Project.local(store.root,relative);
            const current=fs.existsSync(file)?fs.readFileSync(file,'utf8'):null;
            if(relative==='.dsm/canvas.json'&&JSON.parse(current||'{}').buildSystemId===systemId)continue;
            if(current!==original)throw Error('Project changed during export: '+relative+'. Retry with the saved design.');
        }
        return {files,systemId,systemFile,liveTheme,devices:store.m4l.length,components:Object.keys(components).length,warnings,designHash:suite.hash};
    }finally{DSM.tokens=previous.tokens;DSM.components=previous.components;}
}
function sync(root){const result=prepare(root);for(const[name,content]of Object.entries(result.files))write(root,name,content);const{files,...report}=result;return report;}
if(require.main===module){try{const [action,root]=process.argv.slice(2);if(!root||!['init','sync','check'].includes(action))throw Error('Usage: project-cli.js init|check|sync <project-root>');const result=action==='init'?init(root):action==='sync'?sync(root):prepare(root);const{files,...report}=result;console.log(json(report));}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={init,prepare,sync};
