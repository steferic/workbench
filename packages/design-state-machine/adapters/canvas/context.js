'use strict';
// Resolve a rendered part path through the real child-component definitions.
function resolvePart(components, name, partPath) {
    let component=components[name], part=null,content={};
    const chain=[];
    for(const key of (partPath||'').split('/').filter(Boolean)) {
        part=component?.parts[key];if(part&&content[key])part={...part,component:content[key]};
        if(!part)throw new Error('Unknown component part: '+partPath);
        chain.push({component:component.name,part:key,definition:part});
        if(part.kind==='child'){component=components[part.component];content=part.content||{};}
    }
    const target=chain.at(-1);
    return {component:target?.component||name,part:target?.part||null,chain};
}
function selectionContext(store, selection=store.state.document) {
    const d=store.state.document, components={...store.components,...store.state.componentEdits};
    const References=require('./references');
    return {project:store.root,revision:d.revision,projectReferences:References.list(store,References.PROJECT),targets:d.boards.filter(b=>selection.selection.includes(b.id)).map(board=>{
        const partPath=selection.selectionPart?.boardId===board.id?selection.selectionPart.path:null;
        const target={board,partPath,systemFile:store.systemFile(board.systemId),source:store.projectInfo.sources?.find(s=>s.id===board.deviceId)};
        if(board.kind==='component') {
            const resolved=resolvePart(components,board.component,partPath);
            const c=components[resolved.component];
            const names=new Set([board.component,c.name,...resolved.chain.filter(link=>link.definition.kind==='child').map(link=>link.definition.component)]);
            target.references=[...names].flatMap(name=>require('./references').list(store,name));
            Object.assign(target,{resolved,componentFile:store.componentFile(c.name),definition:c,composition:store.composition(board.id)});
        }
        if(board.kind==='visual')Object.assign(target,{recipe:store.state.visualPatterns[board.patternId],recipeFile:store.visualFile(board.patternId)});
        return target;
    })};
}
module.exports={resolvePart,selectionContext};
