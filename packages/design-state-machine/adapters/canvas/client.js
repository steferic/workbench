/* global DSM, CanvasSystem, CanvasProfile, CanvasLive */
'use strict';
const $ = id => document.getElementById(id);
const el = (tag, props = {}, children = []) => {
    const n = document.createElement(tag);
    for (const [k,v] of Object.entries(props)) {
        if (k === 'text') n.textContent = v;
        else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
        else if (k === 'class') n.className = v;
        else n.setAttribute(k, v);
    }
    n.append(...children); return n;
};
const clone = v => structuredClone(v);
let state, baseComponents, baseTokens = DSM.tokens, camera = { x: 25, y: 25, zoom: .62 }, speed = 1, space = false, inspectorTab = 'colors', actionQueue = Promise.resolve(), lastComponents = '', lastInspected = '';
const mounts = new Map(), modelCache = new Map();
function disposeMount(id){const m=mounts.get(id);for(const v of m?.variants||[])disposeMount(v.id);m?.resizeObserver?.disconnect();m?.visibilityObserver?.disconnect();for(const off of m?.cleanups||[])off();mounts.delete(id);}
let sourceCache = new Map();
function toast(message) { $('toast').textContent = message; $('toast').hidden = false; clearTimeout(toast.timer); toast.timer = setTimeout(() => $('toast').hidden = true, 6500); }
async function request(url, data) {
    const response = await fetch(url, data === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const body = await response.json(); if (!response.ok) throw new Error(body.error || response.statusText); return body;
}
function command(cmd) {
    const work = actionQueue.then(async () => {
        $('save-status').textContent = 'Saving…';
        const result = await request('/api/command', { command: cmd, expectedRevision: state.document.revision });
        accept(result.state); return result.result;
    });
    actionQueue = work.catch(async e => { toast(e.message); try { accept(await request('/api/state')); } catch {} });
    return work.catch(() => null);
}
const tool = (name, args) => request('/api/tool', { name, arguments: args });
function accept(next) {
    if (state && next.document.revision < state.document.revision) return;
    const compSig = JSON.stringify(next.componentEdits);
    if (lastComponents !== compSig) { modelCache.clear(); lastComponents = compSig; }
    // Supply every camera definition before the first preview is constructed.
    // A standalone group host immediately reads its nested effects.
    DSM.cameraEffects = CanvasLive.cameraEffects(next.m4l, DSM.projectCameraEffects);
    state = next;
    if (!initialTargetApplied) {
        const target = CanvasNavigation.resolveTarget(initialNavigation, next.document.boards, next.catalog);
        if (target) { activePage = target.page; viewMode = target.view; focusedBoardId = target.item; }
        initialTargetApplied = true;
    }
    sourceCache.clear(); render(); $('save-status').textContent = 'Saved locally';
}
function sources(systemId) {
    if (!sourceCache.has(systemId)) sourceCache.set(systemId, CanvasSystem.sources({ ...baseComponents, ...state.componentEdits }, state.systems[systemId]));
    return sourceCache.get(systemId);
}
function scope(m, fn) {
    const previous={tokens:DSM.tokens,components:DSM.components};
    try{DSM.tokens=m.resolvedTokens||(m.resolvedTokens=CanvasSystem.tokens(baseTokens,m.system));DSM.components=m.sources;return fn();}
    finally{DSM.tokens=previous.tokens;DSM.components=previous.components;}
}
function model(name, systemId) {
    const key = name + ':' + systemId;
    if (!modelCache.has(key)) modelCache.set(key, tool('get_component', { component: name, systemId, full: true }));
    return modelCache.get(key);
}
function sheetStyle(node, system) {
    node.style.setProperty('--sheet-bg', system.roles['surface.device']);
    node.style.setProperty('--sheet-text', system.roles['text.surface']);
    node.style.setProperty('--sheet-muted', system.roles['text.surface-quiet']);
    node.style.setProperty('--sheet-font', system.font);
    node.style.setProperty('--sample-radius', system.scale.radius.control + 'px');
    node.style.setProperty('--sample-bg', system.roles['surface.raised']);
    node.style.setProperty('--sample-line', system.roles['line.control']);
    const elevated = system.surfaces.control?.elevation?.startsWith('raised');
    node.style.setProperty('--sample-shadow', elevated ? `4px 4px 9px ${system.roles['shadow.drop']}, -4px -4px 9px ${system.roles['shadow.highlight']}` : 'none');
}
function systemSheet(b) {
    const s = state.systems[b.systemId], root = el('div', { class: 'system-sheet' }); sheetStyle(root, s);
    root.append(el('div', { class: 'sheet-overline' }, [el('span',{text:'DESIGN SYSTEM / '+s.id}),el('span',{text:'01 — FOUNDATION'})]), el('h2',{text:s.name}),el('p',{text:s.description}));
    const palette = el('div',{class:'palette'});
    for (const role of ['surface.device','surface.section','surface.raised','text.surface','signal.primary','signal.secondary']) {
        const btn = el('button',{title:role, 'aria-label':'Edit '+role, onclick:() => { inspectorTab = 'colors'; select(b.id); }}); btn.style.background = s.roles[role]; palette.append(btn);
    }
    root.append(palette, el('div',{class:'palette-labels'},[el('span',{text:'SURFACES'}),el('span',{text:'TYPE'}),el('span',{text:'SIGNAL'})]));
    root.append(el('div',{class:'specimens'},[el('span',{class:'type-specimen',text:'Aa'}),el('div',{class:'specimen-meta',text:`${s.scale.type.title.size} / ${s.scale.type.label.size} / ${s.scale.type.caption.size}\nTYPE SCALE`}),el('div',{class:'surface-sample',text:'Surface'})]));
    root.append(el('div',{class:'sheet-footer'},[el('span',{text:'SHARED TOKENS · INDEPENDENT FILE'}),el('span',{text:Object.keys(s.motion.tokens).length+' MOTIONS'})]));
    return root;
}
function keyOf(actor) { return actor.atomics().map(n => n.path.join('.')).sort().join('|'); }
function tick(m) {
    if (m.running) return; m.running = true;
    let previous = performance.now();
    const frame = t => {
        if (mounts.get(m.id) !== m) return;
        const visible=m.visible&&!document.hidden;
        if(visible)m.clock += Math.min(100,t - previous) * speed; previous = t;
        let busy = false;
        m.popupsSuspended=!visible||m.panning?.();if(!visible)scope(m,()=>m.syncPopups?.());
        try { if(visible)busy = scope(m, () => {m.popupsSuspended=m.panning?.();m.syncPopups?.();if(m.host?.tick&&(m.lastHostTick===undefined||t-m.lastHostTick>=(camera.zoom<.25?100:1000/30))){m.host.tick(m.clock);m.lastHostTick=t;}const busy=m.anim.step(m.clock);if(m.component.frame)m.fitPreview?.();return busy;}); } catch (e) { m.failed=true; toast(m.component.name+': '+e.message); console.error(e); }
        if (!m.failed&&(busy||m.host?.live||m.popupOpen)) requestAnimationFrame(frame); else m.running = false;
    };
    requestAnimationFrame(frame);
}
function send(m, event, childId) {
    return scope(m, () => {
        const actor=childId?m.inst.child(childId):m.inst;
        if(!actor?.can(event))return false;
        if (childId) m.inst.sendTo(childId,event); else m.inst.send(event);
        if(!childId)m.host?.after?.(event);
        m.syncPopups?.();
        if(m.anim){m.anim.go(m.sceneNow(),m.inst.motionFor(),m.clock);m.inst.settle();tick(m);}
        return true;
    });
}
async function goStory(m, name, instant = false) {
    const token = ++m.walk;
    const story = CanvasProfile.stories(m.component,m.device).find(s => s.name === name); if (!story) return; m.walking=true;
    try {
        const result = await model(m.component.name,m.system.id);
        const target = DSM.explore.resolveStory(result.exploration, story);
        const route = target && DSM.explore.route(result.exploration,keyOf(m.inst.actor),target.key);
        if (route === null || !target) throw new Error('This story has no route from the current state.');
        const walk = async (events, childId) => {
            for (const event of events || []) {
                if (token !== m.walk || mounts.get(m.id) !== m) return false;
                send(m,event,childId);
                if (!instant) await new Promise(resolve => setTimeout(resolve,180 / speed));
            }
            return true;
        };
        if (!(await walk(route))) return;
        for (const [childId, paths] of Object.entries(story.children || {})) {
            const child = m.inst.child(childId), r = await model(child.component.name,m.system.id), goal = DSM.explore.resolveStory(r.exploration,{state:paths});
            const events = goal && DSM.explore.route(r.exploration,keyOf(child.actor),goal.key);
            if (!goal || events === null) throw new Error('Child story has no route: ' + childId);
            if (!(await walk(events,childId))) return;
        }
        if (instant && mounts.get(m.id) === m) scope(m, () => { m.anim.snap(m.sceneNow(),m.clock); m.inst.settle(); });
    } catch (e) { toast(e.message); } finally {if(token===m.walk)m.walking=false;}
}
// The variants of a component (each names it in `variantOf`), in name order. The board of a component shows them under it.
function variantsOf(name) { return Object.values({ ...baseComponents, ...state.componentEdits }).filter(c => c.variantOf === name).sort((a, c) => a.name.localeCompare(c.name)); }
// One live preview of the component `name` on the board b. The first one has the board id; a variant has the id <board>~<name>.
function mountPreview(b, name, id, signature) {
    const preview = el('div',{class:'preview',tabindex:'0','aria-label':name+' state preview'}), s = state.systems[b.systemId], all = sources(b.systemId), component = all[name];
    const m = { id,boardId:b.id,signature,root:preview,system:clone(s),sources:all,component,device:state.m4l.find(d=>d.id===b.deviceId),clock:0,walk:0,story:b.story,running:false,visible:true };
    scope(m, () => {
        m.inst = DSM.instance(component,{resolve:name => all[name]});
        m.previewOptions=CanvasPreview.prepare(DSM,m.inst,b);m.previewSize=b.viewport||component.size;
        CanvasProfile.configure(DSM,m.inst,m.device);
        m.panning=()=>space||(isPage(b)&&pageEditMode);
        CanvasLive.attach(m,{scope:fn=>scope(m,fn),send:(event,child)=>send(m,event,child),redraw:()=>scope(m,()=>{if(m.anim){m.anim.go(m.sceneNow(),[],m.clock);tick(m);}}),
            h:(tag,props,...kids)=>el(tag,props,kids.flat().filter(k=>k!==null&&k!==undefined)),speed:()=>speed,active:()=>mounts.get(m.id)===m});
        preview.innerHTML = DSM.web.svg(m.sceneNow(),{color:role=>s.roles[role],font:s.font,idPrefix:id.replace(/[^\w-]/g,'_')});
        m.svg = preview.firstElementChild;
        m.svg.setAttribute('role','group');
        m.svg.querySelectorAll('[tabindex]').forEach(n=>n.setAttribute('tabindex','-1'));
        const fitPreview=m.fitPreview=()=>{const scene=m.sceneNow(), v=DSM.web.viewport(scene);if(component.frame&&!b.viewport&&m.anim){for(const [key,channel]of Object.entries({x:'x',y:'y',w:'w',h:'h'})){const value=m.anim.value(component.frame,channel);if(Number.isFinite(value)&&(key==='x'||key==='y'||value>0))v[key]=value;}}DSM.web.fit(m.svg,scene,{viewport:v,width:preview.clientWidth-32,height:preview.clientHeight-32});};
        m.resizeObserver=new ResizeObserver(fitPreview);m.resizeObserver.observe(preview);
        m.hostEl=preview;
        const parts = m.els = Object.fromEntries([...m.svg.querySelectorAll('[data-part]')].map(n=>[n.dataset.part,n]));
        m.anim = DSM.web.animator({rgba:DSM.web.rgbaFrom(s.roles),font:s.font,mode:()=>m.motionMode,draw:(part,item,extra,color)=>{if(parts[part])DSM.web.apply(parts[part],item,color,extra);}});
        m.anim.snap(m.sceneNow(),0); m.inst.settle();
    });
    mounts.set(id,m);
    return m;
}
function startPreview(m) {
    scope(m,()=>{m.host.mount?.();m.svg.addEventListener('pointerenter',()=>CanvasLive.freeLabels(m));m.syncPopups?.();m.host.tick?.(0);m.anim.snap(m.sceneNow(),0);m.inst.settle();});
    m.visibilityObserver=new IntersectionObserver(entries=>{m.visible=entries[0].isIntersecting;},{root:$('viewport')});m.visibilityObserver.observe(m.root);
    if(m.host.live)tick(m);
    if (m.story) goStory(m,m.story,true);
}
// The board of a component: its live preview, then one for each of its variants (a caption names each design), and the stories.
// A story button walks every preview to that story. The inspector, the layers and part selection use the first preview.
function componentSheet(b, signature) {
    const root = el('div',{class:'component-sheet'}), s = state.systems[b.systemId], component = sources(b.systemId)[b.component];
    sheetStyle(root,s);
    // A system can give the component one of its variants as its layout (CanvasSystem.sources): the board then shows that layout
    // alone. The board of a device shows the device as its system draws it; another board of the component compares the variants.
    const variants = component.name !== b.component || b.deviceId ? [] : variantsOf(b.component).filter(v => sources(b.systemId)[v.name]);
    const m = mountPreview(b, b.component, b.id, signature);
    if (!variants.length) root.append(m.root);
    else {
        const grid = el('div',{class:'variant-grid'});
        const cell = (mm, c, primary) => el('figure',{class:'variant'+(primary?' variant-primary':''),'data-variant':c.name},[el('figcaption',{text:(c.variant||c.name)+(primary?'':' · variant')}),mm.root]);
        grid.append(cell(m, component, true));
        m.variants = variants.map(v => { const mm = mountPreview(b, v.name, b.id+'~'+v.name, signature); grid.append(cell(mm, v, false)); return mm; });
        root.append(grid);
    }
    const stories = el('div',{class:'stories'});
    for (const story of CanvasProfile.stories(component,m.device)) stories.append(el('button',{text:story.name,class:story.name===b.story?'active':'',onclick:()=>command({type:'update_board',id:b.id,patch:{story:story.name}})}));
    root.append(stories);
    const references = referenceStrip(b); if (references) root.append(references);
    for (const mm of [m, ...(m.variants||[])]) startPreview(mm);
    return root;
}
function select(id,part=null) { if(state.document.selection.length===1&&state.document.selection[0]===id&&(state.document.selectionPart?.path||null)===part)return Promise.resolve();return command({type:'select',ids:[id],part}); }
function renderBoards() {
    const alive = new Set(visibleBoards().map(b=>b.id));
    for (const n of [...$('world').children]) if (!alive.has(n.dataset.id)&&!n.classList.contains('missing')) { disposeMount(n.dataset.id); n.remove(); }
    visibleBoards().forEach((b,index) => {
        let node = [...$('world').children].find(n=>n.dataset.id===b.id&&!n.classList.contains('missing'));
        if (!node) {
            node = el('section',{class:'board','data-id':b.id,'aria-label':b.name});
            const header=el('div',{class:'board-header'},[el('span',{class:'board-number'}),el('span',{class:'board-label'}),el('span',{class:'board-type'})]);
            header.addEventListener('pointerdown',e=>startBoardDrag(e,b.id,false));
            const handle=el('div',{class:'resize-handle',title:'Resize board'});handle.addEventListener('pointerdown',e=>startBoardDrag(e,b.id,true));
            node.append(header,el('div',{class:'board-content'}),handle); node.addEventListener('pointerdown',e=>selectPartFromEvent(e,b.id),true); $('world').append(node);
        }
        node.classList.toggle('selected',state.document.selection.includes(b.id));
        node.setAttribute('aria-label',b.name);
        Object.assign(node.style,{left:b.x+'px',top:b.y+'px',width:b.width+'px',height:b.height+'px'});
        node.querySelector('.board-number').textContent=String(index+1).padStart(2,'0');
        node.querySelector('.board-label').textContent=b.name;node.querySelector('.board-type').textContent=b.kind==='system'?'SYSTEM':b.kind==='visual'?'VISUAL PATTERN':(state.m4l.find(d=>d.id===b.deviceId)?.group || b.component);
        const signature=JSON.stringify([b.kind,b.component,b.deviceId,b.systemId,state.systems[b.systemId],state.componentEdits,b.width,b.height,b.viewport,b.scenario,b.kind==='component'?[state.document.references?.[b.component],state.document.references?.[PROJECT_REFERENCES]]:null]);
        if (node.dataset.signature !== signature) {
            disposeMount(b.id); node.querySelector('.board-content').replaceChildren(b.kind==='system'?systemSheet(b):b.kind==='visual'?visualSheet(b,signature):componentSheet(b,signature));node.dataset.signature=signature;
        } else if (b.kind==='visual') {
            mounts.get(b.id).player.setRecipe(state.visualPatterns[b.patternId]);
            node.querySelector('.visual-caption').textContent=DSM.visualPatterns.renderers[state.visualPatterns[b.patternId].renderer].category;
            node.querySelector('.visual-description').textContent=state.visualPatterns[b.patternId].description;
        } else if (b.kind==='component') {
            const m=mounts.get(b.id);
            for(const mm of [m,...(m.variants||[])])if(mm.story!==b.story){mm.story=b.story;if(b.story)goStory(mm,b.story);}
            node.querySelectorAll('.stories button').forEach(btn=>btn.classList.toggle('active',btn.textContent===b.story));
        }
    });
}
// A board whose component or visual pattern is missing: a placeholder that names the source and removes the board on request.
function missingBoards(){return viewMode==='all'?(state.document.missing||[]).filter(b=>pageOf(b)===activePage):[];}
function missingSource(b){return b.kind==='visual'?'visual pattern '+b.patternId:'component '+b.component;}
function renderMissing(){
    const alive=new Set(missingBoards().map(b=>b.id));
    for(const n of $('world').querySelectorAll('.board.missing'))if(!alive.has(n.dataset.id))n.remove();
    for(const b of missingBoards()){
        if($('world').querySelector(`.board.missing[data-id="${CSS.escape(b.id)}"]`))continue;
        const node=el('section',{class:'board missing','data-id':b.id,'aria-label':b.name+' (missing '+missingSource(b)+')'},[el('div',{class:'board-header'},[el('span',{class:'board-label',text:b.name}),el('span',{class:'board-type',text:'MISSING'})]),el('div',{class:'board-content missing-content'},[el('strong',{text:'Missing '+missingSource(b)}),el('p',{text:'The canvas file keeps this board. It comes back when the '+(b.kind==='visual'?'pattern':'component')+' file does.'}),el('button',{text:'Remove board',onclick:()=>command({type:'delete_boards',ids:[b.id]})})])]);
        Object.assign(node.style,{left:b.x+'px',top:b.y+'px',width:b.width+'px',height:b.height+'px'});$('world').append(node);
    }
}
// The server sends its state on each connection and after each change of code or data. The first version is the one that this page loaded.
let serverState=null,loadedVersion=null;
function renderServerBanner(){
    const s=serverState,missing=state?.document.missing||[],notes=[],short=files=>files.slice(0,3).join(', ')+(files.length>3?` and ${files.length-3} more`:'');
    if(s&&s.version!==loadedVersion)notes.push([`The canvas code changed after this page loaded.`,el('button',{text:'Reload page',onclick:()=>location.reload()})]);
    if(s?.stale.length)notes.push([`The server runs old code: restart it to load ${short(s.stale)}.`]);
    if(s?.dataError)notes.push([`A file did not load, so the canvas shows the last valid version: ${s.dataError}`]);
    if(missing.length)notes.push([`${missing.length} board${missing.length===1?' uses a source that is':'s use sources that are'} missing: ${short([...new Set(missing.map(missingSource))])}.`,el('button',{text:missing.length===1?'Remove board':'Remove boards',onclick:()=>command({type:'delete_boards',ids:missing.map(b=>b.id)})})]);
    $('server-banner').replaceChildren(...notes.map(([text,...actions])=>el('p',{},[el('span',{text}),...actions])));$('server-banner').hidden=!notes.length;
}
function serverStatus(s){loadedVersion??=s.version;serverState=s;renderServerBanner();}
function render() {
    $('project-name').textContent=state.document.name;$('board-count').textContent=state.document.boards.length;
    $('undo').disabled=!state.canUndo;$('redo').disabled=!state.canRedo;
    renderTree();
    const deviceBoards=state.document.boards.filter(b=>b.deviceId);
    $('add-m4l').hidden=state.m4l.every(d=>deviceBoards.some(b=>b.deviceId===d.id));
    $('systems-list').replaceChildren(...Object.values(state.systems).map(s=>{const dot=el('span',{class:'system-dot'});dot.style.background=s.roles['signal.primary'];return el('button',{class:'system-entry '+(state.document.activeSystem===s.id?'active':''),title:'Preview all components in '+s.name,'aria-pressed':String(state.document.activeSystem===s.id),onclick:()=>command({type:'set_active_system',systemId:s.id})},[dot,el('span',{text:s.name})]);}));
    renderBoards();renderMissing();renderServerBanner();renderInspector();renderLibrary();renderVisualSection();renderReferenceSection();renderWorkspace();
    if($('visual-gallery').open)renderVisualGallery();
    if($('references-gallery').open)renderReferenceGallery();
}
function field(label,value,change,type='text') {
    const input=el('input',{type,value,'aria-label':label,...(type==='number'?{step:'any'}:{})});commitField(input,()=>change(type==='number'?Number(input.value):input.value));return el('label',{text:label},[input]);
}
function commitField(input,save){let saved=input.value;const commit=()=>{if(input.value===saved)return;saved=input.value;save();};input.addEventListener('change',commit);input.addEventListener('blur',commit);input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();commit();}});}
function dropdown(label,value,options,change) {
    const select=el('select',{'aria-label':label},options.map(o=>el('option',{value:typeof o==='string'?o:o.id,text:typeof o==='string'?o:o.name})));select.value=value;select.addEventListener('change',()=>change(select.value));return el('label',{text:label},[select]);
}
function heading(text){return el('h3',{text});}
function updateSystem(s,section,value,key) { return command({type:'update_system',systemId:s.id,section,...(key===undefined?{}:{key}),value}); }
function renderInspector() {
    const host=$('inspector-content'),b=state.document.boards.find(b=>state.document.selection.includes(b.id));
    const disclosures=new Map([...host.querySelectorAll('details[data-section]')].map(n=>[n.dataset.section,n.open]));
    const projectSourceOpen=host.querySelector('.project-source')?.open;
    host.replaceChildren();
    if (lastInspected !== (b?.id || '')) { host.parentElement.scrollTop = 0; lastInspected = b?.id || ''; }
    if(!b){host.append(el('h2',{text:'A place to explore.'}),el('p',{class:'subtitle',text:'Select a board to edit its design system or component states.'}));return;}
    const s=state.systems[b.systemId];
    host.append(el('h2',{text:b.kind==='system'?s.name:b.kind==='visual'?state.visualPatterns[b.patternId].name:b.deviceId||isPage(b)?b.name:b.component}),el('p',{class:'subtitle',text:b.kind==='system'?'Shared foundations for every linked component.':b.kind==='visual'?'A reusable visual recipe, with its clock supplied by the host.': isPage(b)?'A page of linked components and page-only elements.':'A live component, driven by its state machine.'}));
    const mounted=mounts.get(b.id);if(mounted?.host?.live){host.append(heading('Live preview'),el('p',{class:'subtitle',text:'Demo input · '+(mounted.host.hint||'')}),mounted.hostbar);}
    host.append(field('Board name',b.name,name=>command({type:'update_board',id:b.id,patch:{name}})));
    host.append(dropdown('Design system',b.systemId,Object.values(state.systems),systemId=>command({type:'update_board',id:b.id,patch:{systemId}})));
    if(state.project?.configured){
        const details=el('details',{class:'project-source'},[el('summary',{text:'Project source · '+state.project.adapter})]);
        details.open=!!projectSourceOpen;
        details.append(el('p',{class:'subtitle',text:state.project.preview}),dropdown('Build design system',state.document.buildSystemId,Object.values(state.systems),systemId=>command({type:'set_build_system',systemId})));
        const source=state.project.sources.find(d=>d.id===b.deviceId);
        for(const [label,value] of Object.entries(source?{Generator:source.generator,'Component override':source.componentOverride,'Shared component':source.sharedComponent,'Generated contract':source.contract,'Built device':source.artifact}:{'System file':state.project.paths.systems+'/'+b.systemId+'.json'}))if(value)details.append(el('p',{class:'source-path',text:label+'\n'+value}));
        details.append(el('p',{class:'subtitle',text:'Preview changes save to this repo. Run npm run design:sync to export the selected build system.'}));host.append(details);
    }
    const geometry=el('div',{class:'property-row'});
    for(const key of ['width','height'])geometry.append(field(key==='width'?'Width':'Height',b[key],value=>command({type:'update_board',id:b.id,patch:{[key]:value}}),'number'));
    host.append(geometry);
    if(b.kind==='visual'){
        visualInspector(host,b);
    }else if(b.kind==='system'){
        host.append(el('p',{class:'scope-note',text:`Edits apply to every board using ${s.name}. Fork this system to try another direction.`}));
        host.append(el('button',{class:'full-button',text:'＋ Fork this design system',onclick:()=>openFork(s.id)}));
        const tabs=el('div',{class:'inspector-tabs'});
        for(const tab of ['colors','shape','motion','rules'])tabs.append(el('button',{text:tab,class:tab===inspectorTab?'active':'',onclick:()=>{inspectorTab=tab;renderInspector();}}));host.append(tabs);
        if(inspectorTab==='colors'){
            host.append(heading('Semantic colors'));
            for(const [role,value] of Object.entries(s.roles)){
                const swatch=el('input',{type:'color',value:value.slice(0,7),'aria-label':role+' color'}),hex=el('input',{class:'hex',value,'aria-label':role+' hex'});
                commitField(swatch,()=>updateSystem(s,'roles',swatch.value,role));commitField(hex,()=>updateSystem(s,'roles',hex.value,role));
                host.append(el('div',{class:'token-row'},[swatch,el('span',{class:'token-name',text:role}),hex]));
            }
        } else if(inspectorTab==='shape'){
            host.append(field('Font family',s.font,value=>updateSystem(s,'font',value)),heading('Corner radii'));
            for(const [key,value] of Object.entries(s.scale.radius))host.append(field('Radius / '+key,value,value=>{const scale=clone(s.scale);scale.radius[key]=value;updateSystem(s,'scale',scale);},'number'));
            host.append(heading('Spacing tokens'));
            for(const [key,value]of Object.entries({...baseTokens.scale.space,...s.scale.space}))host.append(field('Space / '+key,value,n=>{const scale=clone(s.scale);scale.space={...baseTokens.scale.space,...scale.space,[key]:n};updateSystem(s,'scale',scale);},'number'));
            host.append(heading('Responsive breakpoints'));
            for(const [key,value]of Object.entries({...baseTokens.scale.breakpoints,...s.scale.breakpoints}))host.append(field('Breakpoint / '+key,value,n=>{const scale=clone(s.scale);scale.breakpoints={...baseTokens.scale.breakpoints,...scale.breakpoints,[key]:n};updateSystem(s,'scale',scale);},'number'));
            host.append(heading('Type scale'));
            for(const [key,value] of Object.entries(s.scale.type))host.append(field('Type / '+key,value.size,size=>{const scale=clone(s.scale);scale.type[key].size=size;updateSystem(s,'scale',scale);},'number'));
            host.append(heading('Surface depth'),dropdown('Control elevation',s.surfaces.control?.elevation||'flat',['flat','raised-sm','raised','raised-lg','inset-sm','inset'],elevation=>updateSystem(s,'surfaces',{...s.surfaces.control,elevation},'control')));
        } else if(inspectorTab==='motion'){
            host.append(el('p',{class:'subtitle',text:'Shared motion tokens. Duration is in milliseconds; spring time is in seconds.'}));
            for(const [key,value] of Object.entries(s.motion.tokens)){
                const prop=value.kind==='spring'?'time':'duration';if(value[prop]===undefined)continue;
                host.append(field(key+(prop==='time'?' · seconds':' · ms'),value[prop],amount=>{const motion=clone(s.motion);motion.tokens[key][prop]=amount;updateSystem(s,'motion',motion);},'number'));
            }
        } else {
            host.append(heading('Reusable surface patterns'),el('p',{class:'subtitle',text:'Patterns use role and radius names. Component looks can override them for a state.'}));
            jsonEditor(host,s.patterns,value=>updateSystem(s,'patterns',value),'Save patterns');
            host.append(heading('System-specific component looks'),el('p',{class:'subtitle',text:'Map a component name to look rules. A trailing * shares a rule across a family, such as knob*. These rules belong only to this system.'}));
            jsonEditor(host,s.componentLooks,value=>updateSystem(s,'componentLooks',value),'Save system looks');
        }
    }else{
        referenceInspector(host,b);
        compositionInspector(host,b);
        host.append(dropdown('Collection',pageOf(b),['pages','components','base'].map(id=>({id,name:CanvasNavigation.labels[id]})),async collection=>{await command({type:'update_board',id:b.id,patch:{collection}});openCollectionItem(state.document.boards.find(item=>item.id===b.id));}));
        host.append(dropdown('Component',b.component,state.catalog.map(c=>c.name),component=>command({type:'update_board',id:b.id,patch:{component,story:null}})));
        host.append(dropdown('Motion speed',String(speed),[{id:'1',name:'1× · Real time'},{id:'0.25',name:'¼× · Review motion'}],value=>speed=Number(value)));
        if(!isPage(b)){
        const selected=selectedDefinition(b),c=selected.component;host.append(el('p',{class:'source-path',text:'Selected: '+(state.document.selectionPart?.path||b.component)+' · '+c.name}));
        host.append(heading('Component look'),el('p',{class:'scope-note',text:state.project?.configured?'These edits save a component override in '+state.project.paths.components+'. Use a system’s rules tab for style-specific experiments.':'These edits update the component JSON for all design systems. Use a system’s rules tab for a style-specific experiment.'}));
        let selectedPart=selected.part||Object.keys(c.parts)[0],selectedWhen='';
        const rules=el('div');
        const renderRule=()=>{
            rules.replaceChildren();
            const existing=(c.look||[]).find(r=>r.part===selectedPart&&JSON.stringify(r.when||'')===JSON.stringify(selectedWhen));
            jsonEditor(rules,existing?.set||{},set=>command({type:'set_component_look',component:c.name,part:selectedPart,when:selectedWhen||undefined,set}),'Save component look');
        };
        const paths=[];const walk=(node,prefix='')=>{for(const [key,v]of Object.entries(node.states||{})){const p=prefix?prefix+'.'+key:key;if(!v.states)paths.push(p);else walk(v,p);}};walk(c.machine);
        host.append(dropdown('Part',selectedPart,Object.keys(c.parts),value=>{const path=state.document.selectionPart?.boardId===b.id?state.document.selectionPart.path:'';const prefix=path.includes('/')?path.slice(0,path.lastIndexOf('/')+1):'';select(b.id,prefix+value);}),dropdown('State scope','',[{id:'',name:'Base appearance'},...paths.map(p=>({id:p,name:p}))],value=>{selectedWhen=value;renderRule();}),rules);renderRule();
        host.append(el('hr'),el('button',{class:'full-button',text:'Check this component',onclick:async()=>{
            const out=$('check-output');out.replaceChildren(el('span',{text:'Checking states, contrast and motion…'}));
            try{
                const r=await tool('validate_component',{component:c.name,systemId:b.systemId});
                out.classList.toggle('error',!!r.errors.length);
                const items=[...r.errors.map(e=>({...e,severity:'error'})),...r.warnings.map(w=>({...w,severity:'warning'}))];
                const head=el('div',{class:'check-summary',text:`${r.errors.length} errors · ${r.warnings.length} warnings`});
                if(!items.length){out.replaceChildren(head,el('p',{class:'subtitle',text:'All completeness, contrast and motion checks passed.'}));return;}
                const cards=items.map(item=>{
                    const btn=el('button',{class:'finding-btn '+item.severity,title:item.fix||'',onclick:()=>reproduceFinding(b,item)},[
                        el('strong',{text:item.code+(item.part?' · '+item.part:'')}),
                        el('span',{text:item.message}),
                        item.fix?el('small',{text:'Fix: '+item.fix}):null,
                        item.via?el('small',{class:'repro-tag',text:'Click to jump to failing state'+(item.part?' & highlight '+item.part:'')}):null
                    ]);
                    return btn;
                });
                out.replaceChildren(head,...cards);
            }catch(e){out.textContent=e.message;}
        }}),el('div',{id:'check-output',class:'check-result',text:'Not checked in this design system yet.'}));
        const graphSec=el('details',{class:'design-section','data-section':'state-graph'});
        graphSec.append(el('summary',{text:'State graph & transitions'}));
        const graphBody=el('div',{class:'state-graph-inspector',text:'Open to inspect reachable states and edges.'});
        graphSec.append(graphBody);
        graphSec.addEventListener('toggle',()=>{
            disclosures.set('state-graph',graphSec.open);
            if(!graphSec.open)return;
            renderInspectorStateGraph(graphBody,b,c);
        });
        host.append(graphSec);
        }
    }
    host.append(el('hr'),el('button',{class:'full-button',text:b.kind==='system'?'Export design system':'Export SVG',onclick:async()=>{
        try{const r=await tool('export',{nodeId:b.id,format:b.kind==='system'?'json':'svg'});const url=URL.createObjectURL(new Blob([r.text],{type:r.mimeType})),a=el('a',{href:url,download:(b.kind==='system'?s.id:b.kind==='visual'?b.patternId:b.component)+(b.kind==='system'?'.json':'.svg')});a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){toast(e.message);}
    }}));
    host.append(el('button',{class:'full-button',text:'Duplicate board',onclick:()=>command({type:'duplicate_board',id:b.id})}),el('button',{class:'text-button',text:'Remove from canvas',onclick:()=>command({type:'delete_boards',ids:[b.id]})}));
    for(const n of host.querySelectorAll('details[data-section]'))if(disclosures.has(n.dataset.section))n.open=disclosures.get(n.dataset.section);
}
function jsonEditor(host,value,save,label){const input=el('textarea',{'aria-label':label,spellcheck:'false'});input.value=JSON.stringify(value,null,2);host.append(input,el('button',{class:'full-button',text:label,onclick:()=>{try{save(JSON.parse(input.value));}catch(e){toast(e.message);}}}));}
async function replayVia(m, via) {
    const token = ++m.walk;
    m.walking = true;
    try {
        scope(m, () => {
            m.inst = DSM.instance(m.component, { resolve: name => m.sources[name] });
            CanvasProfile.configure(DSM, m.inst, m.device);
            for (const ev of via || []) { if (m.inst.can(ev)) m.inst.send(ev); }
            m.anim.go(m.sceneNow(), m.inst.motionFor(), m.clock);
            m.inst.settle();
            tick(m);
        });
    } finally { if (token === m.walk) m.walking = false; }
}
async function reproduceFinding(b, item) {
    const m = mounts.get(b.id);
    if (!m) return;
    if (Array.isArray(item.via)) await replayVia(m, item.via);
    if (item.part) select(b.id, item.part);
    toast(`${item.code}: jumped to ${item.state ? item.state.split('|').join(' + ') : 'current state'}${item.part ? ' · highlighted ' + item.part : ''}`);
}
async function renderInspectorStateGraph(host, b, c) {
    const m = mounts.get(b.id);
    if (!m) return;
    host.replaceChildren(el('span', { class: 'source-path', text: 'Exploring state space…' }));
    try {
        const g = DSM.explore.graph(c, { theme: m.system.roles });
        const curKey = keyOf(m.inst.actor);
        const cap = g.nodes.slice(0, 40);
        const rows = cap.map(n => {
            const outEdges = g.edges.filter(e => e.from === n.key && !e.selfLoop);
            const row = el('div', {}, [
                el('button', { class: 'sg-node' + (n.key === curKey ? ' active' : ''), title: n.key, onclick: async () => { await replayVia(m, n.via); renderInspectorStateGraph(host, b, c); } }, [
                    el('span', { text: n.label }),
                    el('small', { text: n.stories.length ? n.stories[0] : `${outEdges.length}→` })
                ]),
                n.key === curKey && outEdges.length ? el('div', { class: 'sg-edges' }, outEdges.map(e =>
                    el('button', { class: 'sg-edge', title: (e.motionTokens.length ? 'Motion: ' + e.motionTokens.join(', ') : 'No motion') + ' → ' + e.to, onclick: () => { send(m, e.event); renderInspectorStateGraph(host, b, c); } }, e.event)
                )) : null
            ]);
            return row;
        });
        const meta = el('div', { class: 'source-path', text: `${g.nodes.length} reachable · ${g.unreachableCount} impossible · ${g.edges.length} edges${g.nodes.length > 40 ? ' (showing first 40)' : ''}` });
        host.replaceChildren(meta, ...rows);
    } catch (e) { host.replaceChildren(el('span', { class: 'error', text: e.message })); }
}
function renderLibrary(){const q=$('component-search').value.toLowerCase();$('component-list').replaceChildren(...state.catalog.filter(c=>c.projectComponent&&c.name.includes(q)&&(activePage==='pages'||!['base','components'].includes(activePage)||c.collection===activePage)).map(c=>el('button',{class:'library-item',onclick:()=>addComponent(c.name)},[el('span',{text:c.name}),el('small',{text:c.category.toUpperCase()})])));}
function showLibrary(){ $('collection-search').hidden=true;$('library').hidden=false;$('layers').hidden=true;$('library-tab').classList.add('active');$('layers-tab').classList.remove('active');$('component-search').focus(); }
async function addComponent(component){if(activePage==='pages'){const b=state.document.boards.find(b=>state.document.selection.includes(b.id)&&isPage(b));if(!b){toast('Create or select a page before inserting a component.');return;}await command({type:'insert_page_item',nodeId:b.id,kind:'component',component});return;}if(!['components','base','pages'].includes(activePage))await changePage('components');const rect=$('viewport').getBoundingClientRect();const result=await command({type:'create_board',component,collection:activePage,systemId:state.document.activeSystem,x:(rect.width/2-camera.x)/camera.zoom-260,y:(rect.height/2-camera.y)/camera.zoom-165,name:component+' study'});if(result){const b=state.document.boards.find(b=>b.id===result.nodeId);openCollectionItem(b);}}
function openFork(sourceId){$('fork-source').replaceChildren(...Object.values(state.systems).map(s=>el('option',{value:s.id,text:s.name})));$('fork-source').value=sourceId||state.document.activeSystem;$('system-name').value='';$('fork-dialog').showModal();$('system-name').focus();}
function transform(){ $('world').style.transform=`translate(${camera.x}px,${camera.y}px) scale(${camera.zoom})`;$('viewport').style.backgroundSize=`${Math.max(12,20*camera.zoom)}px ${Math.max(12,20*camera.zoom)}px`;$('viewport').style.backgroundPosition=`${camera.x}px ${camera.y}px`;$('zoom-reset').textContent=Math.round(camera.zoom*100)+'%'; }
function zoom(next,x=$('viewport').clientWidth/2,y=$('viewport').clientHeight/2){next=Math.max(.04,Math.min(3,next));const factor=next/camera.zoom;camera.x=x-(x-camera.x)*factor;camera.y=y-(y-camera.y)*factor;camera.zoom=next;transform();}
function fit(){const boards=[...visibleBoards(),...missingBoards()];if(!boards.length)return;if(viewMode==='one'){focusBoard(boards[0]);return;}const x=Math.min(...boards.map(b=>b.x)),y=Math.min(...boards.map(b=>b.y)),right=Math.max(...boards.map(b=>b.x+b.width)),bottom=Math.max(...boards.map(b=>b.y+b.height));camera.zoom=Math.max(.04,Math.min(1.1,($('viewport').clientWidth-80)/(right-x),($('viewport').clientHeight-180)/(bottom-y)));camera.x=($('viewport').clientWidth-(right-x)*camera.zoom)/2-x*camera.zoom;camera.y=110-y*camera.zoom;transform();}
function fitWidth(){const boards=visibleBoards(),b=boards.find(b=>state.document.selection.includes(b.id))||boards[0];if(!b)return;const viewport=$('viewport');camera.zoom=Math.max(.04,Math.min(1,(viewport.clientWidth-64)/b.width));camera.x=(viewport.clientWidth-b.width*camera.zoom)/2-b.x*camera.zoom;camera.y=100-b.y*camera.zoom;transform();}
function focusBoard(b){if(activePage!==pageOf(b)){activePage=pageOf(b);$('collection-search').value='';showCollectionList();}focusedBoardId=b.id;navigationURL();render();camera.zoom=Math.min(1,($('viewport').clientWidth-70)/b.width,($('viewport').clientHeight-170)/b.height);camera.x=($('viewport').clientWidth-b.width*camera.zoom)/2-b.x*camera.zoom;camera.y=90+($('viewport').clientHeight-110-b.height*camera.zoom)/2-b.y*camera.zoom;transform();}
function startBoardDrag(e,id,resize){if(e.button!==0||space)return;e.stopPropagation();e.preventDefault();select(id);const b=state.document.boards.find(b=>b.id===id),start={...b,px:e.clientX,py:e.clientY},node=[...$('world').children].find(n=>n.dataset.id===id);const target=e.currentTarget;target.setPointerCapture(e.pointerId);let patch;
 const move=event=>{const dx=(event.clientX-start.px)/camera.zoom,dy=(event.clientY-start.py)/camera.zoom;patch=resize?{width:Math.max(240,Math.round(start.width+dx)),height:Math.max(200,Math.round(start.height+dy))}:{x:Math.round(start.x+dx),y:Math.round(start.y+dy)};for(const[k,v]of Object.entries(patch))node.style[k==='x'?'left':k==='y'?'top':k]=v+'px';};
 const end=()=>{target.removeEventListener('pointermove',move);target.removeEventListener('pointerup',end);target.removeEventListener('pointercancel',cancel);if(patch)command({type:'update_board',id,patch});};
 const cancel=()=>{patch=null;end();renderBoards();};target.addEventListener('pointermove',move);target.addEventListener('pointerup',end);target.addEventListener('pointercancel',cancel);
}
// A trackpad pinch arrives as a wheel event with ctrlKey. Pinch (or Cmd/Ctrl + wheel) zooms; a plain scroll pans, unless an element under the pointer can scroll that way.
function canScroll(target,dx,dy){for(let n=target;n&&n!==$('viewport');n=n.parentElement){const s=getComputedStyle(n);if(dy&&/(auto|scroll)/.test(s.overflowY)&&(dy<0?n.scrollTop>0:n.scrollTop+n.clientHeight<n.scrollHeight-1))return true;if(dx&&/(auto|scroll)/.test(s.overflowX)&&(dx<0?n.scrollLeft>0:n.scrollLeft+n.clientWidth<n.scrollWidth-1))return true;}return false;}
$('viewport').addEventListener('wheel',e=>{const unit=e.deltaMode===1?16:e.deltaMode===2?$('viewport').clientHeight:1,dx=e.deltaX*unit,dy=e.deltaY*unit;if(e.ctrlKey||e.metaKey){e.preventDefault();const r=$('viewport').getBoundingClientRect();zoom(camera.zoom*Math.exp(-Math.max(-50,Math.min(50,dy))*.01),e.clientX-r.left,e.clientY-r.top);return;}if(canScroll(e.target,dx,dy))return;e.preventDefault();const [px,py]=e.shiftKey&&!dx?[dy,0]:[dx,dy];camera.x-=px;camera.y-=py;transform();},{passive:false});
$('viewport').addEventListener('pointerdown',e=>{if(!(space||e.button===1||e.target===$('viewport')))return;e.preventDefault();const start={x:e.clientX,y:e.clientY,cx:camera.x,cy:camera.y},target=$('viewport');target.setPointerCapture(e.pointerId);const move=event=>{camera.x=start.cx+event.clientX-start.x;camera.y=start.cy+event.clientY-start.y;transform();};const end=()=>{target.removeEventListener('pointermove',move);target.removeEventListener('pointerup',end);target.removeEventListener('pointercancel',end);};target.addEventListener('pointermove',move);target.addEventListener('pointerup',end);target.addEventListener('pointercancel',end);});
window.addEventListener('keydown',e=>{if(e.target.matches('input,textarea,select')||document.querySelector('dialog[open]'))return;if(e.code==='Space'){space=true;e.preventDefault();}if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();command({type:e.shiftKey?'redo':'undo'});}if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();command({type:'delete_boards',ids:state.document.selection});}if(e.key==='Escape')command({type:'select',ids:[]});});window.addEventListener('keyup',e=>{if(e.code==='Space')space=false;});window.addEventListener('blur',()=>space=false);

$('add-m4l').onclick=async()=>{const camera=state.project.adapter==='camera-app',result=await command({type:camera?'add_camera_nodes':'add_m4l_devices'});if(result){fit();toast(`${result.added} ${camera?'camera node':'M4L device'} boards added.`);}};
$('undo').onclick=()=>command({type:'undo'});$('redo').onclick=()=>command({type:'redo'});$('fit').onclick=()=>setView('all');$('fit-width').onclick=fitWidth;$('zoom-in').onclick=()=>zoom(camera.zoom*1.2);$('zoom-out').onclick=()=>zoom(camera.zoom/1.2);$('zoom-reset').onclick=()=>zoom(1);$('new-system').onclick=()=>openFork();$('cancel-fork').onclick=()=>$('fork-dialog').close();$('add-board').onclick=()=>activePage==='visuals'?forkVisual():activePage==='systems'?openFork():activePage==='pages'?openPageDialog():showLibrary();$('library-tab').onclick=showLibrary;$('open-references').onclick=()=>{renderReferenceGallery();$('references-gallery').showModal();};$('layers-tab').onclick=showCollectionList;$('component-search').oninput=renderLibrary;
$('fork-form').onsubmit=async e=>{e.preventDefault();const result=await command({type:'create_system',name:$('system-name').value,sourceId:$('fork-source').value});if(result){$('fork-dialog').close();focusBoard(state.document.boards.find(b=>b.id===result.nodeId));}};
$('connection-info').onclick=()=>{$('mcp-config').textContent=JSON.stringify({mcpServers:{'dsm-canvas':{command:'node',args:[state.mcpEntry,'--url',location.origin]}}},null,2);$('agent-dialog').showModal();};$('close-agent').onclick=()=>$('agent-dialog').close();
setupVisuals();setupWorkspace();
(async()=>{try{baseComponents=await request('/api/components');accept(await request('/api/state'));if(activePage==='visuals'||activePage==='base'){const requested=focusedBoardId;await changePage(activePage);if(requested&&collectionBoards().some(b=>b.id===requested))focusedBoardId=requested;}if(viewMode==='one'){focusedBoardId=collectionBoards().find(b=>b.id===focusedBoardId)?.id||collectionBoards()[0]?.id||null;if(focusedBoardId)await select(focusedBoardId);}if(viewMode==='all'&&!collectionBoards().some(b=>state.document.selection.includes(b.id)))await command({type:'select',ids:[]});navigationURL();render();fit();const events=new EventSource('/api/events');events.onmessage=async event=>{if(Number(event.data)>state.document.revision){await actionQueue;try{const next=await request('/api/state');if(next.document.revision>state.document.revision)accept(next);}catch(e){toast(e.message);}}};events.addEventListener('reload',()=>location.reload());events.addEventListener('server',e=>serverStatus(JSON.parse(e.data)));events.onerror=()=>$('save-status').textContent='Reconnecting…';events.onopen=()=>$('save-status').textContent='Saved locally';}catch(e){console.error('[DSM Canvas] Initial preview failed',e);toast(e.message);$('save-status').textContent='Preview failed';}})();
