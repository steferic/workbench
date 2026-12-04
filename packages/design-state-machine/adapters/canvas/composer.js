/* Page composition UI. Structural edits use the shared command store. */
let pageEditMode=true,showOrigins=false;
// Presentation is a local view preference, independent of layout editing.
try { showOrigins=localStorage.getItem('dsm.canvas.show-labels')==='true'; } catch { /* storage may be unavailable */ }
function setComposerLabels(visible){
    showOrigins=!!visible;
    try { localStorage.setItem('dsm.canvas.show-labels',String(showOrigins)); } catch { /* keep the current session usable */ }
    for(const input of document.querySelectorAll('[data-composer-labels]'))input.checked=showOrigins;
    renderComposerOverlays();
}
function compositionFor(b){const m=mounts.get(b.id),tree=m?scope(m,()=>CanvasPreview.tree(DSM,m.inst,m.previewOptions)):{};return CanvasComposition.inspect(b.component,{...baseComponents,...state.componentEdits},state.origins,state.document.boards,state.systems[b.systemId],tree);}
function flattenComposition(nodes){return nodes.flatMap(n=>[n,...flattenComposition(n.children)]);}
function isPage(b){return b.kind==='component'&&(state.componentEdits[b.component]||baseComponents[b.component])?.category==='page';}
function originBadge(n){return el('span',{class:'origin-badge origin-'+n.type,text:n.label,title:(n.source?.kind==='toolkit'?'Shared toolkit':'Project definition')+(n.source?.override?' · project override':'')});}
function openPageDialog(){const dialog=$('page-dialog');$('page-name').value='';dialog.showModal();$('page-name').focus();}
async function openDefinition(name){
    const all={...baseComponents,...state.componentEdits},definition=all[name],owner=definition?.composition?.owner;
    const target=owner||name,type=CanvasComposition.kind(all[target]||{}),collection=type==='page'?'pages':type==='base'?'base':'components';
    let b=state.document.boards.find(b=>b.kind==='component'&&b.component===target&&pageOf(b)===collection);
    if(!b){const r=await command({type:'create_board',component:target,collection});if(!r)return;b=state.document.boards.find(b=>b.id===r.nodeId);}
    activePage=collection;$('collection-search').value='';showCollectionList();openCollectionItem(b);navigationURL();render();
    if(owner){const n=flattenComposition(compositionFor(b).nodes).find(n=>n.component===name);if(n)await select(b.id,n.path);}
}
function compositionInspector(host,b){
    const report=compositionFor(b),all={...baseComponents,...state.componentEdits},page=isPage(b),flat=flattenComposition(report.nodes),path=state.document.selectionPart?.boardId===b.id?state.document.selectionPart.path:null,n=flat.find(n=>n.path===path);
    const section=el('section',{class:'composition-inspector'},[heading(page?'Page composition':'Anatomy & reuse')]);
    if(page){
        section.append(el('p',{class:'reuse-summary',text:report.summary.shared+' linked · '+report.summary.bespoke+' page only · '+report.summary.slotOverrides+' with text overrides'}));
        section.append(el('p',{class:'subtitle',text:'Page-only elements are intentional one-offs. Linked components share a definition. Counts exclude internals of shared components.'}));
        const toggles=el('div',{class:'composition-toggles'});
        for(const [label,checked,change]of [['Edit layout',pageEditMode,v=>pageEditMode=v],['Show labels',showOrigins,setComposerLabels]]){const input=el('input',{type:'checkbox','aria-label':label});input.checked=checked;if(label==='Show labels')input.setAttribute('data-composer-labels','');input.onchange=()=>{change(input.checked);renderComposerOverlays();};toggles.append(el('label',{},[input,document.createTextNode(label)]));}section.append(toggles);
        const pageDef=all[b.component],dimensions=el('div',{class:'property-row'});
        for(const [label,key]of [['Page width','w'],['Page height','h']])dimensions.append(field(label,pageDef.size[key],v=>command({type:'resize_page',nodeId:b.id,width:key==='w'?v:pageDef.size.w,height:key==='h'?v:pageDef.size.h}),'number'));
        section.append(dimensions,el('button',{class:'full-button',text:'＋ Insert into page',onclick:()=>openInsertDialog(b,flat)}));
        if(report.summary.repeatedBespoke.length)section.append(el('p',{class:'reuse-warning',text:'Repeated page-only content: '+report.summary.repeatedBespoke.map(paths=>paths.join(', ')).join('; ')+'. Consider a shared definition.'}));
    }
    designInspector(section,b,n,flat);
    const tree=el('div',{class:'composition-tree','aria-label':'Composition anatomy'});
    function rows(nodes,depth=0){for(const item of nodes){const row=el('div',{class:'composition-row'});row.style.paddingLeft=Math.min(depth,5)*10+'px';
        const button=el('button',{class:'anatomy-item'+(item.path===path?' active':''),'aria-label':'Select '+item.path,title:item.source?.file||'',onclick:()=>select(b.id,item.path)},[el('span',{text:item.id}),originBadge(item)]);row.append(button);tree.append(row);
        if(item.lookOverrides||item.contentOverrides.length)row.append(el('small',{class:'slot-label',text:item.lookOverrides+' look overrides · '+item.contentOverrides.length+' content overrides'}));
        if(item.contentSlot)row.append(el('small',{class:'slot-label',text:item.contentOverride?'Content slot · supplied instance':'Content slot · default content'}));
        if(item.kind==='child'&&!item.group)row.append(el('small',{class:'origin-location',text:item.source?.override?'Project override':item.source?.kind==='toolkit'?'Toolkit':'Project'}));
        if(item.children.length){const details=el('details',{class:'anatomy-children'});details.open=item.group||!!path?.startsWith(item.path+'/');details.append(el('summary',{text:item.children.length+' parts · '+item.component}));const container=tree;const start=container.childNodes.length;rows(item.children,depth+1);while(container.childNodes.length>start)details.append(container.childNodes[start]);tree.append(details);}
    }}rows(report.nodes);section.append(tree);
    const source=n?.source||report.source,refs=n?.references||report.references;
    section.append(heading('Source & impact'));
    if(n)section.append(originBadge(n));
    section.append(el('p',{class:'source-path',text:source?.file||'Source unavailable'}),el('p',{class:'subtitle',text:(source?.kind==='toolkit'?'Shared toolkit definition':source?.override?'Project override of a toolkit definition':'Project definition')+' · '+refs.definitions.length+' definition references · '+refs.boards.length+' canvas boards'}));
    if(refs.definitions.length){const usage=el('details',{},[el('summary',{text:'Used by '+refs.definitions.length+' definition references'})]);for(const use of refs.definitions)usage.append(el('button',{class:'text-button',text:use.component+' / '+use.part,onclick:()=>openDefinition(use.component)}));section.append(usage);}
    if(n){section.append(el('p',{class:'subtitle',text:(n.overrides.length?'Instance text overrides: '+n.overrides.join(', '):'No instance text overrides')+' · '+n.systemOverrides+' design-system look rules'}));if(['base','component'].includes(n.type))section.append(el('button',{class:'full-button',text:'Open shared definition',onclick:()=>openDefinition(n.component)}));}
    propertyInspector(section,b,n,flat);
    if(page&&n?.editable){
        section.append(heading('Selected item'));
        const authored=CanvasComposition.geometry(all[n.owner].parts[n.id],all);
        const geom=el('div',{class:'composition-geometry'});['X','Y','Width','Height'].forEach((label,i)=>geom.append(field('Item '+label,authored[i],value=>command({type:'update_page_item',nodeId:b.id,path:n.path,patch:{[['x','y','width','height'][i]]:value}}),'number')));section.append(geom);
        const owner=all[n.owner],part=owner.parts[n.id];
        if(part.kind==='text'){const input=el('textarea',{'aria-label':'Text',rows:'5'});input.value=owner.slots[part.slot];input.onchange=()=>command({type:'update_page_item',nodeId:b.id,path:n.path,patch:{text:input.value}});section.append(el('label',{text:'Text'},[input]));section.append(dropdown('Text style',part.type||'label',Object.keys(baseTokens.scale.type),type=>command({type:'update_page_item',nodeId:b.id,path:n.path,patch:{type}})));}
        if(part.kind==='text'||part.kind==='box'){const prop=part.kind==='box'?'fill':'textRole',look=owner.look.find(r=>r.part===n.id&&!r.when)?.set||{};section.append(dropdown('Colour role',look[part.kind==='box'?'fill':'text']||'',Object.keys(state.systems[b.systemId].roles),value=>command({type:'update_page_item',nodeId:b.id,path:n.path,patch:{[prop]:value}})));}
        if(part.kind==='image'){section.append(dropdown('Image fit',part.fit||'contain',['contain','cover'],fit=>command({type:'update_page_item',nodeId:b.id,path:n.path,patch:{fit}})));const file=el('input',{type:'file',accept:'image/png,image/jpeg,image/webp','aria-label':'Replace image'});file.onchange=async()=>{const chosen=file.files[0];if(!chosen)return;if(chosen.size>12*1024*1024||!['image/png','image/jpeg','image/webp'].includes(chosen.type)){toast('Use PNG, JPEG or WebP, up to 12 MB.');return;}try{await command({type:'update_page_item',nodeId:b.id,path:n.path,patch:{src:await readReferenceFile(chosen)}});}catch(error){toast(error.message);}};section.append(el('label',{text:'Replace image'},[file]));}
        if(part.kind==='box')section.append(dropdown('Corner token',part.radius||'none',Object.keys(baseTokens.scale.radius),radius=>command({type:'update_page_item',nodeId:b.id,path:n.path,patch:{radius}})));
        if(part.kind==='child'&&!n.group){const defaults=all[part.component].slots||{};for(const [key,value]of Object.entries(defaults))if(typeof value==='string')section.append(field('Text / '+key,part.slots?.[key]??value,text=>command({type:'update_page_item',nodeId:b.id,path:n.path,patch:{slots:{...part.slots,[key]:text}}})));if(n.overrides.length)section.append(el('button',{text:'Reset instance text',onclick:()=>command({type:'update_page_item',nodeId:b.id,path:n.path,patch:{slots:{}}})}));}
        const parentPath=n.path.split('/').slice(0,-1).join('/'),parents=[{id:'',name:'Page root'},...flat.filter(p=>p.group&&p.path!==n.path&&!p.path.startsWith(n.path+'/')).map(p=>({id:p.path,name:p.path}))];
        section.append(dropdown('Parent group',parentPath,parents,parentPath=>command({type:'move_page_item',nodeId:b.id,path:n.path,parentPath})));
        const keys=Object.keys(owner.parts),index=keys.indexOf(n.id),order=el('div',{class:'property-row'});
        for(const [label,delta]of [['Earlier',-1],['Later',1]]){const btn=el('button',{text:label,title:'Paint order',onclick:()=>command({type:'move_page_item',nodeId:b.id,path:n.path,parentPath,index:index+delta})});btn.disabled=index+delta<1||index+delta>=keys.length;order.append(btn);}section.append(order);
        if(n.type==='bespoke')section.append(el('button',{class:'full-button',text:'Make reusable…',onclick:()=>{const dialog=$('promote-dialog');dialog.dataset.node=b.id;dialog.dataset.path=n.path;$('promote-name').value='';dialog.showModal();$('promote-name').focus();}}));
        section.append(el('button',{class:'text-button',text:'Remove item',onclick:()=>command({type:'remove_page_item',nodeId:b.id,path:n.path})}));
    }else if(page&&n&&!n.editable&&n.id!=='body')section.append(el('p',{class:'scope-note',text:'This part belongs to a shared definition. Open its component to change all uses.'}),el('button',{text:'Open owning definition',onclick:()=>openDefinition(n.owner)}));
    host.append(section);
}
function openInsertDialog(b,flat){
    const dialog=$('insert-dialog');dialog.dataset.node=b.id;
    const list=$('insert-component');list.replaceChildren(...state.catalog.filter(c=>c.category!=='page').map(c=>el('option',{value:c.name,text:c.name+' · '+(c.collection==='base'?'Base component':'Component')})));
    const parents=$('insert-parent');parents.replaceChildren(el('option',{value:'',text:'Page root'}),...flat.filter(n=>n.group).map(n=>el('option',{value:n.path,text:n.path})));
    const path=state.document.selectionPart?.path||'';parents.value=flat.find(n=>n.path===path&&n.group)?path:path.split('/').slice(0,-1).join('/');
    $('insert-name').value='';$('insert-kind').value='component';$('insert-component-label').hidden=false;$('insert-image-label').hidden=true;$('insert-image').value='';dialog.showModal();
}
function renderComposerOverlays(){
    const toggle=$('toggle-labels');
    toggle.hidden=activePage!=='pages';
    toggle.setAttribute('aria-pressed',String(showOrigins));
    for(const boardNode of $('world').children){
        const b=state.document.boards.find(b=>b.id===boardNode.dataset.id);let overlay=boardNode.querySelector('.composer-overlay');
        if(!b||!isPage(b)||(!pageEditMode&&!showOrigins)){overlay?.remove();continue;}
        if(!overlay){overlay=el('div',{class:'composer-overlay'});boardNode.append(overlay);}
        overlay.replaceChildren();overlay.classList.toggle('editing',pageEditMode);
        const report=compositionFor(b),all={...baseComponents,...state.componentEdits};
        function walk(nodes,ox=0,oy=0){for(const n of nodes){if(!n.editable)continue;const g=n.geometry;if(!g)continue;
            const rect=[ox+g[0],oy+g[1],g[2],g[3]],item=el('div',{class:'composer-item origin-'+n.type+(n.group?' composer-group':''),'data-part':n.path});item.dataset.geometry=JSON.stringify(rect);
            const tag=el(pageEditMode?'button':'span',{class:'composer-tag',text:(showOrigins?n.label+' · ':'')+n.id,'aria-label':(pageEditMode?'Move ':'')+n.path});tag.hidden=!showOrigins;item.append(tag);
            item.classList.toggle('selected',state.document.selectionPart?.boardId===b.id&&state.document.selectionPart.path===n.path);
            item.onpointerdown=e=>{if(pageEditMode)startItemDrag(e,b,n,false);else{e.stopPropagation();select(b.id,n.path);}};
            if(pageEditMode&&(!n.layout.width||n.layout.width==='fixed')&&(!n.layout.height||n.layout.height==='fixed')){const handle=el('button',{class:'composer-resize','aria-label':'Resize '+n.path});handle.onpointerdown=e=>startItemDrag(e,b,n,true);item.append(handle);}
            overlay.append(item);if(n.group)walk(n.children,rect[0],rect[1]);
        }}walk(report.nodes);
    }
    positionComposerOverlays();
}
function positionComposerOverlays(){
    for(const node of $('world').children){const overlay=node.querySelector('.composer-overlay'),svg=node.querySelector('.preview svg');if(!overlay||!svg)continue;const sr=svg.getBoundingClientRect(),br=node.getBoundingClientRect(),view=svg.viewBox.baseVal;
        overlay.style.setProperty('--canvas-zoom',camera.zoom);
        for(const item of overlay.children){if(item.dataset.dragging)continue;const [x,y,w,h]=JSON.parse(item.dataset.geometry),sx=sr.width/view.width/camera.zoom,sy=sr.height/view.height/camera.zoom;Object.assign(item.style,{left:(sr.left-br.left)/camera.zoom+(x-view.x)*sx+'px',top:(sr.top-br.top)/camera.zoom+(y-view.y)*sy+'px',width:w*sx+'px',height:h*sy+'px'});}
    }
}
function startItemDrag(e,b,n,resize){
    if(e.button!==0||space)return;e.preventDefault();e.stopPropagation();
    const m=mounts.get(b.id),parentPath=n.path.split('/').slice(0,-1).join('/'),config=scope(m,()=>CanvasPreview.tree(DSM,m.inst,m.previewOptions)).configs[parentPath];
    if(!resize&&config?.mode!=='free'){select(b.id,n.path);toast('Auto-layout controls position. Use Earlier, Later or the layout controls.');return;}
    const node=e.currentTarget.closest('.board'),svg=node.querySelector('.preview svg'),rect=svg.getBoundingClientRect(),view=svg.viewBox.baseVal,scaleX=rect.width/view.width,scaleY=rect.height/view.height,start=[e.clientX,e.clientY],g=n.geometry,visual=e.target.closest('.composer-item');
    visual.dataset.dragging='true';
    const original={left:visual.style.left,top:visual.style.top,width:visual.style.width,height:visual.style.height};let dx=0,dy=0;
    const move=event=>{dx=(event.clientX-start[0])/scaleX;dy=(event.clientY-start[1])/scaleY;visual.style.transform=resize?'':`translate(${dx*scaleX/camera.zoom}px,${dy*scaleY/camera.zoom}px)`;if(resize){visual.style.width=Math.max(1,g[2]+dx)*scaleX/camera.zoom+'px';visual.style.height=Math.max(1,g[3]+dy)*scaleY/camera.zoom+'px';}};
    const finish=event=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',finish);window.removeEventListener('pointercancel',cancel);delete visual.dataset.dragging;visual.style.transform='';Object.assign(visual.style,original);if(Math.abs(dx)+Math.abs(dy)>1)command({type:'update_page_item',nodeId:b.id,path:n.path,patch:resize?{width:Math.max(1,Math.round(g[2]+dx)),height:Math.max(1,Math.round(g[3]+dy))}:{x:Math.round(g[0]+dx),y:Math.round(g[1]+dy)}});else select(b.id,n.path);};
    const cancel=()=>{dx=dy=0;finish();};window.addEventListener('pointermove',move);window.addEventListener('pointerup',finish);window.addEventListener('pointercancel',cancel);
}
function setupComposer(){
    $('toggle-labels').onclick=()=>setComposerLabels(!showOrigins);
    setupDesignInspector();
    $('cancel-page').onclick=()=>$('page-dialog').close();$('page-form').onsubmit=async e=>{e.preventDefault();const r=await command({type:'create_page',name:$('page-name').value,width:Number($('page-width').value),height:Number($('page-height').value)});if(r){$('page-dialog').close();activePage='pages';$('collection-search').value='';showCollectionList();openCollectionItem(state.document.boards.find(b=>b.id===r.nodeId));navigationURL();render();}};
    $('cancel-insert').onclick=()=>$('insert-dialog').close();$('insert-kind').onchange=()=>{$('insert-component-label').hidden=$('insert-kind').value!=='component';$('insert-image-label').hidden=$('insert-kind').value!=='image';};
    $('insert-form').onsubmit=async e=>{e.preventDefault();let src;const kind=$('insert-kind').value;if(kind==='image'){const file=$('insert-image').files[0];if(!file){toast('Choose an image file.');return;}if(file.size>12*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type)){toast('Use PNG, JPEG or WebP, up to 12 MB.');return;}try{src=await readReferenceFile(file);}catch(error){toast(error.message);return;}}const r=await command({type:'insert_page_item',src,nodeId:$('insert-dialog').dataset.node,kind:$('insert-kind').value,component:$('insert-component').value,name:$('insert-name').value||undefined,parentPath:$('insert-parent').value});if(r)$('insert-dialog').close();};
    $('cancel-promote').onclick=()=>$('promote-dialog').close();$('promote-form').onsubmit=async e=>{e.preventDefault();const r=await command({type:'promote_page_item',nodeId:$('promote-dialog').dataset.node,path:$('promote-dialog').dataset.path,name:$('promote-name').value});if(r)$('promote-dialog').close();};
}
