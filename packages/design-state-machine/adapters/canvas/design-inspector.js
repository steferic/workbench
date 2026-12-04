/* Controls for layout, linked content, scenarios and property provenance. */
const scenarioTargets=new Map(),traceProperties=new Map();
function designInspector(section,b,n,flat){
    const all={...baseComponents,...state.componentEdits},root=all[b.component],page=root.category==='page',composed=page||root.category==='component'||Object.values(root.parts||{}).some(p=>p.kind==='child'),scale={...baseTokens.scale,...state.systems[b.systemId].scale,space:{...baseTokens.scale.space,...state.systems[b.systemId].scale.space},breakpoints:{...baseTokens.scale.breakpoints,...state.systems[b.systemId].scale.breakpoints}};
    if(page){
        const view=b.viewport||root.size;
        const responsive=el('details',{class:'design-section','data-section':'responsive'},[el('summary',{text:'Responsive preview · '+view.w+' × '+view.h})]);
        responsive.append(dropdown('Viewport preset','custom',[{id:'custom',name:'Custom'},...Object.entries(scale.breakpoints).map(([id,w])=>({id,name:id+' · '+w+' px'})),{id:'authored',name:'Authored size'}],preset=>{if(preset==='authored')command({type:'set_page_viewport',nodeId:b.id,width:null});else if(preset!=='custom')command({type:'set_page_viewport',nodeId:b.id,width:scale.breakpoints[preset],height:view.h});}));
        responsive.append(field('Viewport width',view.w,width=>command({type:'set_page_viewport',nodeId:b.id,width,height:view.h}),'number'),field('Viewport height',view.h,height=>command({type:'set_page_viewport',nodeId:b.id,width:view.w,height}),'number'));section.append(responsive);
        scenarioInspector(section,b,flat);
    }
    if(composed){
        const group=n?.group?n:null,path=group?.path||'',definition=group?all[group.component]:root,config={mode:'free',gap:'group',padding:'inset',align:'start',justify:'start',wrap:false,...definition.layout};
        const layout=el('details',{class:'design-section','data-section':'layout/'+path},[el('summary',{text:'Layout · '+(group?group.id:'Root')+' · '+config.mode})]);
        const save=patch=>command({type:'set_layout',nodeId:b.id,path,layout:{...config,...patch}});
        layout.append(dropdown('Layout direction',config.mode,['free','row','column'],mode=>save({mode})),dropdown('Gap token',config.gap,Object.keys(scale.space),gap=>save({gap})),dropdown('Padding token',config.padding,Object.keys(scale.space),padding=>save({padding})),dropdown('Cross-axis alignment',config.align,['start','center','end','stretch'],align=>save({align})),dropdown('Distribution',config.justify,['start','center','end','between'],justify=>save({justify})),dropdown('Wrap items',String(config.wrap),[{id:'false',name:'No wrap'},{id:'true',name:'Wrap'}],wrap=>save({wrap:wrap==='true'})));
        const mounted=mounts.get(b.id),active=mounted&&scope(mounted,()=>CanvasPreview.tree(DSM,mounted.inst,mounted.previewOptions)).configs[path];if(active)layout.append(el('p',{class:'subtitle',text:'Current preview uses '+active.mode+' layout.'}));
        layout.append(heading('Responsive rules'));
        for(const [i,r]of (config.responsive||[]).entries()){const row=el('div',{class:'responsive-rule'},[el('span',{text:'At '+r.below+' ('+scale.breakpoints[r.below]+' px) or below → '+r.set.mode}),el('button',{text:'Remove',onclick:()=>save({responsive:config.responsive.filter((_,j)=>j!==i)})})]);layout.append(row);}
        const breakSelect=dropdown('Breakpoint','compact',Object.keys(scale.breakpoints),()=>{}),modeSelect=dropdown('Responsive direction','column',['row','column','free'],()=>{});
        layout.append(breakSelect,modeSelect,el('button',{text:'Add responsive rule',onclick:()=>{const below=breakSelect.querySelector('select').value,mode=modeSelect.querySelector('select').value;save({responsive:[...(config.responsive||[]).filter(r=>r.below!==below),{below,set:{mode}}]});}}));section.append(layout);
    }
    if(n?.editable||composed&&n&&n.id!=='body'&&n.path.split('/').length===1){
        const part=all[n.owner].parts[n.id],constraints=part.layout||{},panel=el('details',{class:'design-section','data-section':'sizing/'+n.path},[el('summary',{text:'Sizing & constraints'})]),save=patch=>command({type:'set_item_constraints',nodeId:b.id,path:n.path,constraints:{...constraints,...patch}});
        for(const key of ['width','height'])panel.append(dropdown(key+' sizing',constraints[key]||'fixed',['fixed','fill','hug'],value=>save({[key]:value})));
        for(const key of ['horizontal','vertical'])panel.append(dropdown(key+' pin',constraints[key]||'start',['start','end','center','stretch'],value=>save({[key]:value})));
        for(const key of ['minWidth','maxWidth','minHeight','maxHeight'])panel.append(field(key,constraints[key]??'',value=>{const next={...constraints};if(value==='')delete next[key];else next[key]=Number(value);command({type:'set_item_constraints',nodeId:b.id,path:n.path,constraints:next});}));
        panel.append(el('p',{class:'subtitle',text:'Fill uses available space. Hug uses content bounds. Pins apply in free layout. The item fields below retain authored geometry.'}));section.append(panel);
    }
    if(n?.kind==='child'&&(n.editable||composed&&n.path.split('/').length===1)){
        const part=all[n.owner].parts[n.id],child=all[part.component],slots=Object.entries(child.parts).filter(([,p])=>p.contentSlot),panel=el('details',{class:'design-section','data-section':'slots/'+n.path},[el('summary',{text:'Composition slots'+(slots.length?' · '+slots.length:'')})]);
        panel.append(dropdown('Expose as content slot',String(!!part.contentSlot),[{id:'false',name:'Fixed child'},{id:'true',name:'Replaceable content'}],value=>command({type:'expose_content_slot',nodeId:b.id,path:n.path,enabled:value==='true'})));
        for(const [slot,p]of slots)panel.append(dropdown('Content / '+slot,part.content?.[slot]||'',[{id:'',name:'Default · '+p.component},...state.catalog.filter(c=>c.category!=='page').map(c=>({id:c.name,name:c.name}))],component=>command({type:'set_instance_content',nodeId:b.id,path:n.path,slot,component:component||null})));
        panel.append(el('p',{class:'subtitle',text:'Slots accept linked components. Reset to Default to inherit the shared content again. Text slots remain separate.'}));section.append(panel);
    }
}
function propertyInspector(section,b,n,flat){
    if(!n)return;const m=mounts.get(b.id);if(!m)return;
    const path=n.kind==='child'?flattenComposition(n.children).find(p=>p.kind!=='child')?.path:n.path;if(!path)return;
    let report;try{report=scope(m,()=>CanvasPreview.trace(DSM,{...baseComponents,...state.componentEdits},state.systems[b.systemId],m.inst,path,m.previewOptions));}catch(e){section.append(el('p',{class:'subtitle',text:e.message}));return;}
    const panel=el('details',{class:'design-section property-trace','data-section':'trace/'+path},[el('summary',{text:'Why this looks this way · '+path}),el('p',{class:'subtitle',text:'Current state: '+report.state.join(' + ')}),el('button',{text:'Refresh current values',onclick:()=>renderInspector()})]);
    const boundary=flat.find(p=>p.editable&&p.kind==='child'&&!p.group&&path.startsWith(p.path+'/'));
    const properties=el('div');const render=key=>{traceProperties.set(b.id+'/'+path,key);const p=report.properties.find(p=>p.key===key);properties.replaceChildren();if(!p)return;properties.append(el('p',{class:'resolved-value',text:'Resolved: '+JSON.stringify(p.resolved??p.value)}));
        for(const step of p.chain){const layer=report.layers[step.layer];properties.append(el('div',{class:'trace-step'+(!step.active?' inactive':'')+(p.winner===step.layer?' winner':'')},[el('strong',{text:layer.label+(p.winner===step.layer?' · wins':'')}),el('code',{text:JSON.stringify(step.value)}),el('small',{text:layer.location||''})]));}
        if(report.rendered){const map={text:'color',content:'text',fontSize:'size',width:'strokeWidth'};const actual=report.rendered[map[key]||key];if(actual!==undefined)properties.append(el('p',{class:'subtitle',text:'Rendered value: '+JSON.stringify(actual)}));}
        if(boundary&&['fill','stroke','text','radius','width','alpha','hidden','dx','dy'].includes(key)){
            const relative=path.slice(boundary.path.length+1),owner=({...baseComponents,...state.componentEdits})[boundary.owner],part=owner.parts[boundary.id],local=Object.hasOwn(part.overrides?.[relative]||{},key);
            const save=value=>command({type:'set_instance_override',nodeId:b.id,path:boundary.path,part:relative,property:key,value});
            if(['fill','stroke','text'].includes(key))properties.append(dropdown('Instance '+key,p.value||'',[{id:'',name:'None'},...Object.keys(state.systems[b.systemId].roles)],v=>save(v||null)));
            else if(key==='radius')properties.append(dropdown('Instance radius',String(p.value),Object.keys(baseTokens.scale.radius),save));
            else if(key==='hidden')properties.append(dropdown('Instance hidden',String(p.value),['false','true'],v=>save(v==='true')));
            else properties.append(field('Instance '+key,typeof p.value==='number'?p.value:p.resolved??0,save,'number'));
            const reset=el('button',{text:'Reset to shared',onclick:()=>command({type:'reset_instance_override',nodeId:b.id,path:boundary.path,part:relative,property:key})});reset.disabled=!local;properties.append(reset);
        }
    };
    const current=report.properties.find(p=>p.key===traceProperties.get(b.id+'/'+path))?.key||report.properties[0]?.key;panel.append(dropdown('Inspect property',current||'',report.properties.map(p=>p.key),render),properties);render(current);section.append(panel);
}
function scenarioInspector(section,b,flat){
    const root=state.componentEdits[b.component]||baseComponents[b.component],scenarios=root.scenarios||[],current=scenarios.find(s=>s.name===b.scenario);
    const panel=el('details',{class:'design-section','data-section':'scenario'},[el('summary',{text:'Page scenario · '+(current?.name||'Default')})]);
    panel.append(dropdown('Page scenario',b.scenario||'',[{id:'',name:'Default'},...scenarios.map(s=>({id:s.name,name:s.name}))],name=>command({type:'set_page_scenario_preview',nodeId:b.id,name:name||null})));
    panel.append(el('button',{text:'＋ Add scenario',onclick:()=>openScenarioDialog(b)}));
    if(current){
        panel.append(field('Scenario purpose',current.why,why=>command({type:'set_page_scenario',nodeId:b.id,scenario:{...current,why}})));
        const targets=[{id:'',name:'Page root'},...flat.filter(n=>n.kind==='child'||n.editable).map(n=>({id:n.path,name:n.path+' · '+(n.kind==='child'?n.component:'visibility')}))],controls=el('div');
        let selected=scenarioTargets.get(b.id)??state.document.selectionPart?.path??'';if(!targets.some(t=>t.id===selected))selected='';
        const render=path=>{scenarioTargets.set(b.id,path);controls.replaceChildren();const m=mounts.get(b.id),inst=path?m.inst.child(path):m.inst,c=inst?.component,value=current.targets[path]||{},save=patch=>command({type:'set_page_scenario',nodeId:b.id,scenario:{...current,targets:{...current.targets,[path]:{...value,...patch}}}});
            if(c)controls.append(dropdown('Fixture story',value.story||'',[{id:'',name:'Initial state'},...(c.stories||[]).map(s=>({id:s.name,name:s.name}))],story=>{const next={...value};if(story)next.story=story;else delete next.story;command({type:'set_page_scenario',nodeId:b.id,scenario:{...current,targets:{...current.targets,[path]:next}}});}));
            if(path)controls.append(dropdown('Fixture visibility',String(!!value.hidden),[{id:'false',name:'Use component visibility'},{id:'true',name:'Hide in this scenario'}],v=>save({hidden:v==='true'})));
            for(const [slot,v]of Object.entries(c?.slots||{}))if(typeof v==='string')controls.append(field('Fixture text / '+slot,value.slots?.[slot]??v,text=>save({slots:{...value.slots,[slot]:text}})));
            for(const [key,range]of Object.entries(c?.values||{}))controls.append(field('Fixture value / '+key,value.values?.[key]??range.default??range.min,v=>save({values:{...value.values,[key]:v}}),'number'));
            controls.append(el('button',{text:'Reset target fixture',onclick:()=>{const targets={...current.targets};delete targets[path];command({type:'set_page_scenario',nodeId:b.id,scenario:{...current,targets}});}}));
        };
        panel.append(dropdown('Scenario target',selected,targets,render),controls);render(selected);
        panel.append(el('button',{class:'text-button',text:'Delete scenario',onclick:()=>command({type:'delete_page_scenario',nodeId:b.id,name:current.name})}));
    }
    section.append(panel);
}
function openScenarioDialog(b){const dialog=$('scenario-dialog');dialog.dataset.node=b.id;$('scenario-name').value='';$('scenario-why').value='';dialog.showModal();$('scenario-name').focus();}
function setupDesignInspector(){
    $('cancel-scenario').onclick=()=>$('scenario-dialog').close();$('scenario-form').onsubmit=async e=>{e.preventDefault();const nodeId=$('scenario-dialog').dataset.node,name=$('scenario-name').value;const r=await command({type:'set_page_scenario',nodeId,scenario:{name,why:$('scenario-why').value,targets:{}}});if(r){await command({type:'set_page_scenario_preview',nodeId,name});$('scenario-dialog').close();}};
}
