/* Reference images belong to a definition, independent of its design system, or to the whole project (PROJECT_REFERENCES). */
'use strict';
const referenceOwners=new Map(),PROJECT_REFERENCES='@project';
const ownerName=name=>name===PROJECT_REFERENCES?'the project':name;
function referenceTargets(b){
    const names=[b.component],inst=mounts.get(b.id)?.inst;
    let path=state.document.selectionPart?.boardId===b.id?state.document.selectionPart.path:'';
    while(path){const child=inst?.child(path);if(child)names.push(child.sourceComponent?.name||child.component.name);path=path.split('/').slice(0,-1).join('/');}
    return [...new Set(names),PROJECT_REFERENCES];
}
function referenceOwner(b){const targets=referenceTargets(b),saved=referenceOwners.get(b.id);return targets.includes(saved)?saved:b.component;}
function readReferenceFile(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('Could not read '+file.name));reader.readAsDataURL(file);});}
async function addReferenceFiles(files,b,component=referenceOwner(b)){
    if(!files.length)return;
    let added=0;const errors=[];
    for(const file of files){
        try{
            if(!['image/png','image/jpeg','image/webp','image/gif'].includes(file.type))throw Error(file.name+': use PNG, JPEG, WebP or GIF');
            if(file.size>12*1024*1024)throw Error(file.name+': the limit is 12 MB per image');
            const data=await readReferenceFile(file);
            const r=await command({type:'add_reference',component,name:(file.name||'Pasted screenshot').slice(0,160),data});if(r)added++;
        }catch(e){errors.push(e.message);}
    }
    if(added||errors.length)toast([added?`${added} reference${added===1?'':'s'} added to ${ownerName(component)}.`:'',...errors].filter(Boolean).join(' '));
}
function showReference(r){
    const dialog=$('reference-dialog');$('reference-title').textContent=r.name;$('reference-preview').src='/api/references/'+r.id+'/image';$('reference-preview').alt=r.name;
    $('reference-caption').textContent=r.notes||'';const source=$('reference-source');source.hidden=!r.sourceUrl;source.href=r.sourceUrl||'#';source.textContent=r.sourceUrl||'';
    dialog.showModal();
}
// One reference with its name, notes, source and Remove: in the inspector and in the gallery.
function referenceCard(r,component){
    const card=el('article',{class:'reference-card'},[
        el('button',{class:'reference-thumbnail','aria-label':'View reference '+r.name,onclick:()=>showReference(r)},[el('img',{src:'/api/references/'+r.id+'/image',alt:r.name,loading:'lazy'})]),
        field('Reference name',r.name,name=>command({type:'update_reference',component,referenceId:r.id,name}))
    ]);
    const notes=el('textarea',{'aria-label':'Reference notes',placeholder:'What should we learn from this image?',maxlength:'4000'});notes.value=r.notes;let savedNotes=notes.value;const saveNotes=()=>{if(notes.value!==savedNotes){savedNotes=notes.value;command({type:'update_reference',component,referenceId:r.id,notes:notes.value});}};notes.addEventListener('change',saveNotes);notes.addEventListener('blur',saveNotes);
    card.append(el('label',{text:'Notes'},[notes]),field('Source URL',r.sourceUrl,sourceUrl=>command({type:'update_reference',component,referenceId:r.id,sourceUrl}),'url'),el('button',{class:'text-button',text:'Remove reference',onclick:()=>command({type:'remove_reference',component,referenceId:r.id})}));
    return card;
}
// The drop zone that adds images to `component`.
function referenceDropzone(b,component){
    const input=el('input',{type:'file',accept:'image/png,image/jpeg,image/webp,image/gif',multiple:'',hidden:'','aria-label':'Upload reference images'});
    input.addEventListener('change',()=>addReferenceFiles([...input.files],b,component));
    const zone=el('div',{class:'reference-dropzone',tabindex:'0','aria-label':'Drop or paste reference images'},[
        el('button',{class:'full-button',text:'＋ Add reference images',onclick:()=>input.click()}),
        el('p',{text:'Drop images here or paste a screenshot. PNG, JPEG, WebP or GIF · up to 12 MB each.'}),input
    ]);
    zone.addEventListener('dragover',e=>{e.preventDefault();e.stopPropagation();zone.classList.add('drag-over');});
    zone.addEventListener('dragleave',()=>zone.classList.remove('drag-over'));
    zone.addEventListener('drop',e=>{e.preventDefault();e.stopPropagation();zone.classList.remove('drag-over');addReferenceFiles([...e.dataTransfer.files],b,component);});
    return zone;
}
function referenceInspector(host,b){
    const component=referenceOwner(b),items=state.document.references?.[component]||[];
    const section=el('details',{'data-section':'references',class:'reference-section',open:''},[el('summary',{text:`Reference images · ${items.length}`})]);
    const targets=referenceTargets(b);
    section.append(dropdown('References for',component,targets.map(id=>({id,name:id===PROJECT_REFERENCES?'Project (every board)':id})),value=>{referenceOwners.set(b.id,value);renderInspector();}));
    section.append(el('p',{class:'subtitle',text:component===PROJECT_REFERENCES?'For the whole project · shown on every component board and included in AI context.':`For ${component} · shared across its uses and included in AI context.`}));
    section.append(referenceDropzone(b,component));
    for(const r of items)section.append(referenceCard(r,component));
    host.append(section);
}
// The references on a component board, under its stories: first 1 button for the project references (there can be many), which
// opens the gallery of all references, then the images of the component. A click on an image opens the full image.
function referenceStrip(b){
    const own=state.document.references?.[b.component]||[],project=state.document.references?.[PROJECT_REFERENCES]||[];
    if(!own.length&&!project.length)return null;
    const strip=el('div',{class:'reference-strip','aria-label':'Reference images'});
    if(project.length)strip.append(el('button',{class:'reference-strip-project',title:'Open all references',onclick:e=>{e.stopPropagation();renderReferenceGallery();$('references-gallery').showModal();}},[el('span',{text:`Project · ${project.length}`}),el('small',{text:'Open all references ↗'})]));
    if(own.length){
        strip.append(el('span',{class:'reference-strip-label',text:'References'}));
        for(const r of own)strip.append(el('button',{class:'reference-strip-item',title:r.name+(r.notes?' · '+r.notes:''),'aria-label':'View reference '+r.name,onclick:e=>{e.stopPropagation();showReference(r);}},[el('img',{src:'/api/references/'+r.id+'/image',alt:r.name})]));      // not lazy: an image of no width in the scaled canvas never starts to load
    }
    return strip;
}
// The gallery of every reference: the project's (which can be added here), then those of each page or component.
function renderReferenceSection(){const all=Object.values(state.document.references||{}).reduce((n,items)=>n+items.length,0);$('reference-count').textContent=all||'';}
function renderReferenceGallery(){
    const refs=state.document.references||{},project=refs[PROJECT_REFERENCES]||[],body=$('references-gallery-body');
    const section=el('section',{class:'reference-gallery-group'},[el('h3',{text:`Project · ${project.length}`}),el('p',{class:'subtitle',text:'For the whole project: every component board shows these, and the AI context includes them.'}),referenceDropzone(null,PROJECT_REFERENCES)]);
    const grid=el('div',{class:'reference-gallery-grid'},project.map(r=>referenceCard(r,PROJECT_REFERENCES)));section.append(grid);
    const groups=[section];
    for(const [name,items] of Object.entries(refs).filter(([name,items])=>name!==PROJECT_REFERENCES&&items.length).sort(([a],[c])=>a.localeCompare(c))){
        const board=state.document.boards.find(b=>b.kind==='component'&&b.component===name);
        const head=el('div',{class:'reference-gallery-head'},[el('h3',{text:`${name} · ${items.length}`})]);
        if(board)head.append(el('button',{class:'text-button',text:'Go to board →',onclick:()=>{$('references-gallery').close();openCollectionItem(board);}}));
        groups.push(el('section',{class:'reference-gallery-group'},[head,el('div',{class:'reference-gallery-grid'},items.map(r=>el('button',{class:'reference-gallery-item','aria-label':'View reference '+r.name,onclick:()=>showReference(r)},[el('img',{src:'/api/references/'+r.id+'/image',alt:r.name,loading:'lazy'}),el('span',{text:r.name})])))]));
    }
    body.replaceChildren(...groups);
}
document.addEventListener('paste',e=>{
    if(e.target.closest('input,textarea,[contenteditable="true"]')||document.querySelector('dialog[open]'))return;
    const files=[...(e.clipboardData?.items||[])].filter(item=>item.kind==='file'&&item.type.startsWith('image/')).map(item=>item.getAsFile()).filter(Boolean);
    const b=state?.document.boards.find(b=>state.document.selection.includes(b.id));if(!files.length||b?.kind!=='component')return;
    e.preventDefault();addReferenceFiles(files,b);
});
