/* global DSM */
// Visual patterns share the canvas store, tokens and undo history.
let visualGalleryMounts=[];
function visualMount(root,recipe,system){
    const media=matchMedia('(prefers-reduced-motion: reduce)'),actor=DSM.createMachine(DSM.visualPatterns.playback).start();
    if(media.matches)actor.send('REDUCE');
    let target=clone(recipe),current=clone(recipe),time=0,phase=0,last=performance.now(),painted=0,frameId,visible=true,disposed=false;
    const display=el('div',{class:'visual-display','aria-label':recipe.name+' animated preview',role:'img'});
    display.style.background=system.roles['surface.display'];
    const play=el('button',{'aria-label':'Pause '+recipe.name}),reduce=el('button',{text:'Reduced motion'}),status=el('span',{class:'visual-status'});
    const buttons=el('div',{class:'visual-playback'},[play,reduce,status]);root.append(display,buttons);
    const updateControls=()=>{play.textContent=actor.value==='playing'?'Pause':'Play';play.setAttribute('aria-label',play.textContent+' '+target.name);reduce.setAttribute('aria-pressed',String(actor.value==='reduced'));status.textContent=actor.value==='reduced'?'Still frame':actor.value==='paused'?'Paused':'Demo input';};
    play.onclick=()=>{actor.send(actor.value==='playing'?'PAUSE':'PLAY');updateControls();};
    reduce.onclick=()=>{actor.send(actor.value==='reduced'?'PLAY':'REDUCE');updateControls();};
    const preference=()=>{actor.send(media.matches?'REDUCE':'PAUSE');updateControls();};media.addEventListener('change',preference);updateControls();
    const observer=new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;});observer.observe(root);
    function draw(now){
        if(disposed)return;
        frameId=requestAnimationFrame(draw);const dt=Math.min(.05,(now-last)/1000);last=now;
        if(!visible||document.hidden)return;
        const settle=system.motion.tokens.settle.duration/1000;
        for(const[key,spec]of Object.entries(DSM.visualPatterns.controls))current.params[key]=spec.continuous&&settle>0?current.params[key]+(target.params[key]-current.params[key])*(1-Math.exp(-dt/settle)):target.params[key];
        if(actor.value==='playing'){time+=dt;phase+=dt*current.params.speed;}
        if(now-painted<1000/30)return;painted=now;
        const scene=DSM.visualPatterns.frame(current,{time,phase:actor.value==='reduced'?0:phase,level:.55,width:480,height:240});
        display.innerHTML=DSM.web.svg(scene,{color:role=>system.roles[role],idPrefix:'visual-'+recipe.id});
    }
    frameId=requestAnimationFrame(draw);
    return {setRecipe(next){target=clone(next);current={...clone(next),params:current.params};display.setAttribute('aria-label',next.name+' animated preview');updateControls();},dispose(){disposed=true;cancelAnimationFrame(frameId);observer.disconnect();media.removeEventListener('change',preference);}};
}
function visualSheet(b,signature){
    const recipe=state.visualPatterns[b.patternId],root=el('div',{class:'visual-sheet'}),s=state.systems[b.systemId];sheetStyle(root,s);
    const renderer=DSM.visualPatterns.renderers[recipe.renderer];
    root.append(el('div',{class:'visual-caption',text:renderer.category}));
    const player=visualMount(root,recipe,s);
    root.append(el('p',{class:'visual-description',text:recipe.description}));
    mounts.set(b.id,{id:b.id,root,signature,player,cleanups:[()=>player.dispose()]});return root;
}
async function openVisualPattern(patternId){
    if(activePage!=='visuals')await changePage('visuals');
    let b=state.document.boards.find(b=>b.kind==='visual'&&b.patternId===patternId);
    if(!b){const result=await command({type:'add_visual_board',patternId});if(!result)return;b=state.document.boards.find(b=>b.id===result.nodeId);}
    else await select(b.id);
    $('visual-gallery').close();openCollectionItem(b);
}
function renderVisualSection(){
    const enabled=state.document.visualPatternsEnabled;
    $('visual-pattern-count').textContent=enabled?Object.keys(state.visualPatterns).length:'';
    $('browse-visuals').textContent=enabled?'Open visual canvas ↗':'Enable visual patterns';
    $('new-visual').hidden=!enabled;
}
function closeVisualGallery(){for(const m of visualGalleryMounts)m.dispose();visualGalleryMounts=[];}
function renderVisualGallery(){
    closeVisualGallery();const grid=$('visual-gallery-grid');grid.replaceChildren();
    const query=$('visual-search').value.toLowerCase(),category=$('visual-category').value;
    const recipes=Object.values(state.visualPatterns).filter(p=>(p.name+' '+p.description).toLowerCase().includes(query)&&(!category||DSM.visualPatterns.renderers[p.renderer].category===category));
    for(const recipe of recipes){
        const card=el('article',{class:'visual-card'}),renderer=DSM.visualPatterns.renderers[recipe.renderer];
        card.append(el('div',{class:'visual-caption',text:renderer.category}),el('h3',{text:recipe.name}));
        visualGalleryMounts.push(visualMount(card,recipe,state.systems[state.document.activeSystem]));
        card.append(el('p',{text:recipe.description}),el('button',{class:'full-button',text:'Open '+recipe.name,onclick:()=>openVisualPattern(recipe.id)}));grid.append(card);
    }
    if(!recipes.length)grid.append(el('p',{text:'No patterns match. Try another name or category.'}));
}
async function browseVisuals(){
    if(!state.document.visualPatternsEnabled)await command({type:'enable_visual_patterns',enabled:true});
    const select=$('visual-category'),previous=select.value;select.replaceChildren(el('option',{value:'',text:'All categories'}),...[...new Set(Object.values(DSM.visualPatterns.renderers).map(r=>r.category))].map(name=>el('option',{value:name,text:name})));select.value=previous;
    $('visual-gallery').showModal();renderVisualGallery();
}
function forkVisual(sourceId){
    $('visual-gallery').close();$('visual-source').replaceChildren(...Object.values(state.visualPatterns).map(p=>el('option',{value:p.id,text:p.name})));
    $('visual-source').value=sourceId||Object.keys(state.visualPatterns)[0];$('visual-name').value='';$('visual-create-dialog').showModal();$('visual-name').focus();
}
function visualInspector(host,b){
    const p=state.visualPatterns[b.patternId],r=DSM.visualPatterns.renderers[p.renderer];
    host.append(heading('Visual pattern'),el('p',{class:'subtitle',text:r.category+' · '+p.description}),el('p',{class:'scope-note',text:'Edits update every board using this recipe. Create a variation to keep the original.'}));
    host.append(field('Pattern name',p.name,name=>command({type:'update_visual_pattern',patternId:p.id,patch:{name}})),field('Description',p.description,description=>command({type:'update_visual_pattern',patternId:p.id,patch:{description}})));
    host.append(dropdown('Renderer',p.renderer,Object.entries(DSM.visualPatterns.renderers).map(([id,r])=>({id,name:r.name})),renderer=>command({type:'update_visual_pattern',patternId:p.id,patch:{renderer}})));
    host.append(dropdown('Signal color role',p.role,Object.keys(state.systems[b.systemId].roles),role=>command({type:'update_visual_pattern',patternId:p.id,patch:{role}})));
    host.append(heading('Animation controls'));
    for(const[key,spec]of Object.entries(DSM.visualPatterns.controls)){
        const value=el('output',{text:String(p.params[key])}),input=el('input',{type:'range',min:spec.min,max:spec.max,step:spec.step,value:p.params[key],'aria-label':spec.name});
        const label=el('label',{class:'visual-control',text:spec.name+(spec.continuous?' · continuous':' · structure')},[value,input]);
        input.oninput=()=>{value.textContent=input.value;const next={...p,params:{...p.params,[key]:Number(input.value)}};for(const board of state.document.boards)if(board.kind==='visual'&&board.patternId===p.id)mounts.get(board.id)?.player.setRecipe(next);};
        input.onchange=()=>command({type:'update_visual_pattern',patternId:p.id,patch:{params:{...p.params,[key]:Number(input.value)}}});host.append(label);
    }
    host.append(el('p',{class:'subtitle',text:'Animate speed, depth, and spread smoothly. Detail changes the number of elements and is a structural setting.'}),el('button',{class:'full-button',text:'Create variation',onclick:()=>forkVisual(p.id)}),el('p',{class:'source-path',text:state.project.paths.visualPatterns+'/'+p.id+'.json'}));
}
function setupVisuals(){
    $('browse-visuals').onclick=()=>changePage('visuals');$('search-visual-library').onclick=browseVisuals;$('new-visual').onclick=()=>forkVisual();$('gallery-new-visual').onclick=()=>forkVisual();
    $('close-visual-gallery').onclick=()=>$('visual-gallery').close();$('visual-gallery').addEventListener('close',closeVisualGallery);
    $('visual-search').oninput=renderVisualGallery;$('visual-category').onchange=renderVisualGallery;
    $('hide-visuals').onclick=async()=>{await command({type:'enable_visual_patterns',enabled:false});$('visual-gallery').close();};
    $('cancel-visual').onclick=()=>$('visual-create-dialog').close();
    $('visual-create-form').onsubmit=async e=>{e.preventDefault();const result=await command({type:'create_visual_pattern',sourceId:$('visual-source').value,name:$('visual-name').value});if(result){$('visual-create-dialog').close();await openVisualPattern(result.patternId);}};
}
