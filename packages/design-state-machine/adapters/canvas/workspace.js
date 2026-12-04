/* Canvas pages, precise selection and local coding-agent chat. */
const initialNavigation=new URL(location.href).searchParams;
let initialTargetApplied=false;
let activePage=CanvasNavigation.ids.includes(initialNavigation.get('page'))?initialNavigation.get('page'):'components',viewMode=initialNavigation.get('view')==='one'?'one':'all',focusedBoardId=initialNavigation.get('item'),sidebarMode='details',chatState=null,chatTimer,navigationQueue=Promise.resolve();
const pageOf=b=>CanvasNavigation.boardCollection(b,state.catalog);
function collectionBoards(){const q=$('collection-search').value.trim().toLowerCase();return state.document.boards.filter(b=>pageOf(b)===activePage&&(!q||(b.name+' '+(b.component||'')).toLowerCase().includes(q)));}
function visibleBoards(){const boards=collectionBoards();if(viewMode==='all')return boards;return boards.filter(b=>b.id===(boards.some(b=>b.id===focusedBoardId)?focusedBoardId:boards[0]?.id));}
function navigationURL(){const url=new URL(location.href);url.searchParams.set('page',activePage);url.searchParams.set('view',viewMode);if(viewMode==='one'&&focusedBoardId){url.searchParams.set('item',focusedBoardId);const board=state.document.boards.find(b=>b.id===focusedBoardId);if(board?.component)url.searchParams.set('component',board.component);else url.searchParams.delete('component');}else{url.searchParams.delete('item');url.searchParams.delete('component');}history.replaceState(null,'',url);}
async function changePage(page){
    activePage=page;focusedBoardId=null;$('collection-search').value='';showCollectionList();
    if(page==='visuals'&&(!state.document.visualPatternsEnabled||state.document.boards.some(b=>b.kind==='visual'&&!b.page)||Object.keys(state.visualPatterns).some(id=>!state.document.boards.some(b=>b.kind==='visual'&&b.patternId===id))))await command({type:'ensure_visual_boards'});
    if(page==='base'&&state.catalog.some(c=>c.projectComponent&&c.collection==='base'&&!state.document.boards.some(b=>b.component===c.name&&pageOf(b)==='base')))await command({type:'ensure_collection_boards',collection:'base'});
    if(page==='components'&&['m4l-devices','camera-app'].includes(state.project.adapter)&&state.m4l.some(d=>!state.document.boards.some(b=>b.deviceId===d.id)))await command({type:state.project.adapter==='camera-app'?'add_camera_nodes':'add_m4l_devices'});
    const boards=collectionBoards();focusedBoardId=boards.find(b=>state.document.selection.includes(b.id))?.id||boards[0]?.id||null;
    await command({type:'select',ids:viewMode==='one'&&focusedBoardId?[focusedBoardId]:[]});
    navigationURL();render();fit();
}
// The sidebar tree: collection > folder > item > page item, like the layers of Figma. A node with children folds; the tree keeps which nodes are open.
const treeOpen=(()=>{try{return JSON.parse(localStorage.getItem('dsm.tree'))||{};}catch{return {};}})();
let treeSelection='';
function setTreeOpen(key,open){treeOpen[key]=open;try{localStorage.setItem('dsm.tree',JSON.stringify(treeOpen));}catch{}renderTree();}
function definition(name){return state.componentEdits[name]||baseComponents[name];}
function openPageItem(b,path){focusedBoardId=b.id;viewMode='one';focusBoard(b);select(b.id,path);}
function renderTree(){
    const q=$('collection-search').value.trim().toLowerCase(),match=b=>!q||(b.name+' '+(b.component||'')).toLowerCase().includes(q);
    const selected=new Set(state.document.selection),part=state.document.selectionPart,rows=[];
    const row=(depth,{id,key,label,count,icon,open,current,active,onclick,title})=>{
        const r=el('div',{class:'tree-row'+(current?' current':'')+(active?' active':''),role:'treeitem','aria-level':String(depth+1),'data-key':id||key,...(key&&count?{'aria-expanded':String(open)}:{})},[
            key&&count?el('button',{class:'tree-chevron',tabindex:'-1','aria-label':(open?'Collapse ':'Expand ')+label,onclick:()=>setTreeOpen(key,!open)},[open?'▾':'▸']):el('span',{class:'tree-chevron'}),
            el('button',{class:'tree-label',title:title||label,onclick},[...(icon?[el('span',{class:'tree-icon',text:icon})]:[]),el('span',{class:'tree-name',text:label}),...(count!=null?[el('small',{text:String(count)})]:[])])]);
        r.style.paddingLeft=depth*12+'px';rows.push(r);
    };
    // A page shows its items. They come from the page definition, as in the anatomy of the inspector.
    const pageItems=(b,nodes,depth)=>{for(const n of nodes){
        const key='p:'+b.id+':'+n.path,open=treeOpen[key]??(part?.boardId===b.id&&part.path.startsWith(n.path+'/'));
        row(depth,{id:key,key:n.children.length?key:null,count:n.children.length||null,label:n.id,icon:n.type==='bespoke'?'▫':'◇',open,active:part?.boardId===b.id&&part.path===n.path,onclick:()=>openPageItem(b,n.path),title:n.path});
        if(open&&n.children.length)pageItems(b,n.children,depth+1);
    }};
    const item=(b,depth,label=b.name)=>{
        const page=isPage(b),nodes=page?CanvasComposition.inspect(b.component,{...baseComponents,...state.componentEdits},state.origins,state.document.boards,state.systems[b.systemId],{}).nodes:[];
        const key='b:'+b.id,open=!!nodes.length&&(treeOpen[key]??part?.boardId===b.id);
        row(depth,{id:key,key:nodes.length?key:null,count:nodes.length?nodes.length:null,label,icon:b.kind==='system'?'◈':b.kind==='visual'?'◌':page?'▭':'▧',open,active:selected.has(b.id)&&!(part?.boardId===b.id),onclick:()=>openCollectionItem(b),title:b.component&&b.component!==b.name?b.name+' · '+b.component:b.name});
        if(open)pageItems(b,nodes,depth+1);
    };
    // A component file may name its folder: "group": "Tint/Knob". A named folder shows even with 1 item. Otherwise a name such as "Assistant · Shell · History" is a path, and a base name such as "tint-knob-rose" is a path at "-". A part that 2 or more items share becomes a folder; a folder of 1 item stays 1 row.
    const joiner=b=>pageOf(b)==='base'?'-':' · ';
    const pathOf=b=>{const group=b.kind==='component'&&definition(b.component)?.group;if(group)return [...group.split('/').map(s=>s.trim()).filter(Boolean),b.name];return [state.m4l.find(d=>d.id===b.deviceId)?.group,...b.name.split(joiner(b))].filter(Boolean);};
    const leaves=n=>n.boards.length+[...n.kids.values()].reduce((t,k)=>t+leaves(k),0);
    const has=n=>n.boards.some(b=>selected.has(b.id))||[...n.kids.values()].some(has);
    const only=(n,path)=>n.boards.length?{b:n.boards[0],path}:(([s,k])=>only(k,path.concat(s)))([...n.kids][0]);
    const branch=(n,key,depth)=>{
        for(const [seg,k] of n.kids){
            const count=leaves(k);
            if(count===1&&!k.named){const {b,path}=only(k,[seg]);item(b,depth,definition(b.component)?.group?b.name:path.join(joiner(b)));continue;}
            const gkey=key+'/'+seg,gopen=q?true:treeOpen[gkey]??has(k);
            row(depth,{key:gkey,label:seg,count,open:gopen,onclick:()=>setTreeOpen(gkey,!gopen)});
            if(gopen){for(const b of k.boards)item(b,depth+1,seg);branch(k,gkey,depth+1);}
        }
    };
    for(const id of CanvasNavigation.ids){
        const boards=state.document.boards.filter(b=>pageOf(b)===id&&match(b));
        if(q&&!boards.length)continue;
        const key='c:'+id,open=!!boards.length&&(q?true:treeOpen[key]??id===activePage);
        row(0,{key,label:CanvasNavigation.labels[id],count:boards.length,open,current:id===activePage,onclick:()=>{if(id!==activePage)changePage(id);if(!open&&boards.length)setTreeOpen(key,true);}});
        if(!open)continue;
        const root={boards:[],kids:new Map()};
        for(const b of boards){
            const path=pathOf(b);
            const named=b.kind==='component'&&!!definition(b.component)?.group;
            let n=root;for(const seg of path.slice(0,-1)){if(!n.kids.has(seg))n.kids.set(seg,{boards:[],kids:new Map()});n=n.kids.get(seg);if(named)n.named=true;}
            const last=path[path.length-1];if(!n.kids.has(last))n.kids.set(last,{boards:[],kids:new Map()});n.kids.get(last).boards.push(b);
        }
        branch(root,key,1);
    }
    if(q&&!rows.length)rows.push(el('div',{class:'tree-empty',text:'No items match this filter.'}));
    // Keep the keyboard focus on the same row, and bring a new selection into view.
    const focused=$('layers').contains(document.activeElement)?document.activeElement.closest('.tree-row')?.dataset.key:null;
    $('layers').replaceChildren(...rows);
    if(focused)$('layers').querySelector(`.tree-row[data-key="${CSS.escape(focused)}"] .tree-label`)?.focus();
    const now=state.document.selection.join(',')+'|'+(part?.path||'');
    if(now!==treeSelection){treeSelection=now;$('layers').querySelector('.tree-row.active')?.scrollIntoView({block:'nearest'});}
}
// Arrow keys move through the tree. Right opens a row or goes to its first child; Left closes a row or goes to its parent.
function treeKeys(e){
    const rows=[...$('layers').querySelectorAll('.tree-row')],r=e.target.closest('.tree-row');if(!r||e.altKey||e.ctrlKey||e.metaKey)return;
    const i=rows.indexOf(r),level=+r.getAttribute('aria-level'),expanded=r.getAttribute('aria-expanded'),go=n=>n?.querySelector('.tree-label').focus();
    if(e.key==='ArrowDown')go(rows[i+1]);
    else if(e.key==='ArrowUp')go(rows[i-1]);
    else if(e.key==='Home')go(rows[0]);
    else if(e.key==='End')go(rows[rows.length-1]);
    else if(e.key==='ArrowRight'){if(expanded==='false')r.querySelector('.tree-chevron').click();else if(expanded==='true')go(rows[i+1]);}
    else if(e.key==='ArrowLeft'){if(expanded==='true')r.querySelector('.tree-chevron').click();else go(rows.slice(0,i).reverse().find(n=>+n.getAttribute('aria-level')<level));}
    else return;
    e.preventDefault();
}
function showCollectionList(){$('library').hidden=true;$('layers').hidden=false;$('collection-search').hidden=false;$('layers-tab').classList.add('active');$('library-tab').classList.remove('active');}
async function setView(mode){
    viewMode=mode;focusedBoardId=collectionBoards().find(b=>state.document.selection.includes(b.id))?.id||focusedBoardId||collectionBoards()[0]?.id||null;
    if(mode==='one'&&focusedBoardId)await select(focusedBoardId);
    navigationURL();render();fit();
}
function openCollectionItem(b){focusedBoardId=b.id;viewMode='one';select(b.id);focusBoard(b);}
function stepCollection(direction){
    navigationQueue=navigationQueue.then(async()=>{const boards=collectionBoards(),current=viewMode==='one'?focusedBoardId:boards.find(b=>state.document.selection.includes(b.id))?.id;
        const id=CanvasNavigation.adjacent(boards,current,direction);if(!id)return;
        viewMode='one';focusedBoardId=id;await select(id);navigationURL();render();fit();
    }).catch(e=>toast(e.message));return navigationQueue;
}
function renderNavigation(){
    const native=state.project.adapter==='m4l-devices';
    const boards=collectionBoards();if(viewMode==='one'&&!boards.some(b=>b.id===focusedBoardId)){focusedBoardId=boards[0]?.id||null;navigationURL();}
    const index=boards.findIndex(b=>b.id===(viewMode==='one'?focusedBoardId:state.document.selection[0]));
    $('collection-title').textContent=CanvasNavigation.labels[activePage];
    $('collection-description').textContent=({pages:'Screens and complete page compositions',components:state.project.adapter==='camera-app'?'Every node of the camera app · built from its definition':native?'Complete plugins · built from shared widgets':'Composed controls and complete features',base:'Shared knobs, controls, and other building blocks',visuals:'Reusable animated drawings',systems:'Tokens, surfaces, and style variants'})[activePage];
    $('view-all').setAttribute('aria-pressed',String(viewMode==='all'));$('view-one').setAttribute('aria-pressed',String(viewMode==='one'));$('view-one').disabled=!boards.length;
    $('previous-item').disabled=!boards.length||index===0;$('next-item').disabled=!boards.length||index===boards.length-1;
    $('item-position').textContent=index<0?boards.length+' items':(index+1)+' / '+boards.length;
    $('collection-empty').hidden=!!boards.length||!!missingBoards().length;$('collection-empty').textContent=$('collection-search').value?'No items match this filter.':activePage==='pages'?'No pages yet. Choose Add page to compose a screen.':'No items in this collection yet. Add a component to start.';
    $('add-m4l').hidden=true;
    $('add-board').textContent=activePage==='pages'?'＋ Add page':activePage==='visuals'?'＋ Create pattern':activePage==='systems'?'＋ Create system':'＋ Add component';
    $('collection-library').hidden=activePage!=='visuals';
}
function selectedDefinition(b){
    let c=state.componentEdits[b.component]||baseComponents[b.component],part=null;
    const path=state.document.selectionPart?.boardId===b.id?state.document.selectionPart.path:'';
    const keys=(path||'').split('/').filter(Boolean);
    for(let i=0;i<keys.length;i++){part=keys[i];const p=c.parts[part];if(!p)break;if(i<keys.length-1&&p.kind==='child')c=state.componentEdits[p.component]||baseComponents[p.component];}
    return {component:c,part};
}
function selectPartFromEvent(e,id){
    if(e.button!==0||space||e.target.closest('.composer-item'))return;
    // A part of a variant preview is not a part of the board's component: a click there selects the board.
    const inVariant=!!e.target.closest('.variant:not(.variant-primary)');
    const part=inVariant?null:e.target.closest('[data-part]')?.dataset.part||(e.target.closest('.visual-display')?'visual':null);
    const board=state.document.boards.find(b=>b.id===id);
    if((board.kind==='component'||board.kind==='visual')&&part)select(id,part);else select(id);
}
function refreshHighlight(){
    const selection=state?.document.selectionPart;
    for(const node of $('world').children){
        let box=node.querySelector('.part-highlight');
        if(!selection||selection.boardId!==node.dataset.id){box?.remove();continue;}
        const target=[...node.querySelectorAll('[data-part]')].find(n=>n.dataset.part===selection.path);
        if(!target){box?.remove();continue;}
        if(!box){box=el('div',{class:'part-highlight','aria-hidden':'true'});node.append(box);}
        const rect=target.getBoundingClientRect(),base=node.getBoundingClientRect();// A part that cannot be seen (the closed info panel of a card) gets no outline.
        box.hidden=(!rect.width&&!rect.height)||getComputedStyle(target).opacity==='0';
        Object.assign(box.style,{left:(rect.left-base.left)/camera.zoom+'px',top:(rect.top-base.top)/camera.zoom+'px',width:Math.max(4,rect.width/camera.zoom)+'px',height:Math.max(4,rect.height/camera.zoom)+'px'});
    }
}
function renderWorkspace(){
    renderNavigation();
    $('viewport').setAttribute('aria-label',CanvasNavigation.labels[activePage]+' canvas');
    const b=state.document.boards.find(b=>state.document.selection.includes(b.id));
    $('chat-context').textContent=b?(b.name+(state.document.selectionPart?.boardId===b.id?' / '+state.document.selectionPart.path:'')):'No selection · project context';
    if(b?.kind==='component'){const count=referenceTargets(b).reduce((n,name)=>n+(state.document.references?.[name]?.length||0),0);if(count)$('chat-context').textContent+=' · '+count+' reference image'+(count===1?'':'s');}
    $('chat-context').title='This selection and its reference images are attached to your next message.';
    $('inspector-content').hidden=sidebarMode!=='details';$('chat-panel').hidden=sidebarMode!=='chat';
    $('details-tab').setAttribute('aria-selected',String(sidebarMode==='details'));$('chat-tab').setAttribute('aria-selected',String(sidebarMode==='chat'));
    refreshHighlight();renderComposerOverlays();
}
function renderChat(){
    if(!chatState)return;
    const list=$('chat-messages'),nearEnd=list.scrollHeight-list.scrollTop-list.clientHeight<60;
    const sig=JSON.stringify(chatState.messages);
    if(list.dataset.signature!==sig){list.dataset.signature=sig;list.replaceChildren(...chatState.messages.map(m=>{
        const article=el('article',{class:'chat-message '+m.role});
        article.append(el('strong',{text:m.role==='user'?'You':m.provider==='codex'?'Codex':'Claude'}));
        if(m.mode)article.append(el('small',{text:m.mode==='code'?'Code + canvas':'Canvas edits only'}));
        if(m.context)article.append(el('small',{text:m.context.targets.map(t=>t.board.name+(t.partPath?' / '+t.partPath:'')).join(', ')||'Project context'}));
        article.append(el('div',{class:'chat-text',text:m.text||'Working…'}));
        if(m.activity?.length){const details=el('details',{},[el('summary',{text:m.activity.length+' tool updates'}),el('pre',{text:m.activity.join('\n')})]);article.append(details);}
        if(m.changes?.length){
            const files=el('details',{class:'chat-changes'},[el('summary',{text:m.changes.length+' files changed during this request'})]);
            for(const change of m.changes){const diff=el('details',{},[el('summary',{text:change.status+' · '+change.path}),el('small',{text:change.root})]);
                if(change.before!==null)diff.append(el('strong',{text:'Before'}),el('pre',{text:change.before}));if(change.after!==null)diff.append(el('strong',{text:'After'}),el('pre',{text:change.after}));files.append(diff);}
            article.append(files);
        }
        if(m.refresh?.error)article.append(el('p',{class:'chat-refresh-note',text:'Preview reload failed: '+m.refresh.error}));
        if(m.refresh?.restartRequired)article.append(el('p',{class:'chat-refresh-note',text:'Restart the canvas server to load server-side changes.'}));
        else if(m.refresh?.reloaded)article.append(el('button',{text:'Reload preview',onclick:()=>location.reload()}));
        if(m.refresh?.undoReset)article.append(el('small',{text:'Saved design data reloaded. Previous canvas undo history was cleared; source edits remain in your working tree.'}));
        if(m.status)article.append(el('small',{text:m.status+(m.endRevision!==undefined?' · revision '+m.startRevision+' → '+m.endRevision:'')}));return article;
    }));if(nearEnd)list.scrollTop=list.scrollHeight;}
    $('chat-mode').disabled=chatState.running;
    $('chat-send').disabled=chatState.running;$('chat-stop').hidden=!chatState.running;
    const selected=$('chat-provider').value;const options=chatState.providers;
    if(options.length){$('chat-provider').replaceChildren(...options.map(p=>el('option',{value:p.id,text:(p.id==='codex'?'Codex':'Claude')+' · '+(!p.available?'not installed':p.authenticated?'signed in':'sign in required')})));if(options.some(p=>p.id===selected))$('chat-provider').value=selected;}
}
async function pollChat(){try{chatState=await request('/api/chat');renderChat();}catch(e){$('chat-error').textContent=e.message;}finally{chatTimer=setTimeout(pollChat,chatState?.running?800:4000);}}
function setupWorkspace(){
    $('collection-library').onclick=browseVisuals;
    $('layers').addEventListener('keydown',treeKeys);
    $('view-all').onclick=()=>setView('all');$('view-one').onclick=()=>setView('one');$('previous-item').onclick=()=>stepCollection(-1);$('next-item').onclick=()=>stepCollection(1);
    $('collection-search').oninput=()=>{focusedBoardId=collectionBoards()[0]?.id||null;navigationURL();render();fit();if(viewMode==='one')command({type:'select',ids:focusedBoardId?[focusedBoardId]:[]});};
    window.addEventListener('keydown',e=>{const direction=CanvasNavigation.arrowDirection(e);if(!direction||!state||document.querySelector('dialog[open]')||e.target.closest('input,textarea,select,[contenteditable],.preview,.inspector,[role="slider"],[role="spinbutton"]'))return;e.preventDefault();stepCollection(direction);});
    $('details-tab').onclick=()=>{sidebarMode='details';renderWorkspace();};$('chat-tab').onclick=()=>{sidebarMode='chat';renderWorkspace();$('chat-input').focus();};
    $('chat-form').onsubmit=async e=>{e.preventDefault();$('chat-error').textContent='';const message=$('chat-input').value;try{await actionQueue;chatState=await request('/api/chat/send',{provider:$('chat-provider').value,message,mode:$('chat-mode').value});$('chat-input').value='';renderChat();}catch(e){$('chat-error').textContent=e.message;}};
    $('chat-stop').onclick=async()=>{try{chatState=await request('/api/chat/stop',{});renderChat();}catch(e){$('chat-error').textContent=e.message;}};
    $('chat-mode').onchange=()=>{$('chat-capabilities').textContent=$('chat-mode').value==='code'?'Can edit project source and run checks using your local login. Code edits use Git history; canvas edits support Undo. This is a separate agent conversation.':'Edits tokens, recipes, and component looks through canvas tools. Source-code editing and shell commands are disabled.';};
    $('chat-refresh').onclick=async()=>{try{chatState=await request('/api/chat/providers',{});renderChat();}catch(e){$('chat-error').textContent=e.message;}};
    setupComposer();pollChat();setInterval(()=>{if(state&&!document.hidden)refreshHighlight();positionComposerOverlays();},100);
}
