'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const DSM = require('../../index.js');
const System = require('./system.js');
const M4L = require('./m4l.js');
const Project = require('./project.js');
const Visuals = require('../../kits/visual-patterns/engine.js').visualPatterns;
const defaultVisuals = require('../../kits/visual-patterns/defaults.json');
const Navigation = require('./navigation');
const ROOT = path.resolve(__dirname, '../..');
const clone = v => structuredClone(v);
const json = v => JSON.stringify(v, null, 2) + '\n';
const id = () => crypto.randomUUID().slice(0, 12);
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 64);
const assert = (ok, message) => { if (!ok) throw new Error(message); };
const read = file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
function safeObject(value) {
    if (!value || typeof value !== 'object') return;
    for (const key of Object.keys(value)) {
        assert(!['__proto__', 'constructor', 'prototype'].includes(key), 'Unsafe property: ' + key);
        safeObject(value[key]);
    }
}
function validateSystem(s) {
    safeObject(s);
    assert(s.schema === 'dsm-design-system-v1' && /^[a-z0-9_-]+$/.test(s.id), 'Invalid design-system identity');
    assert(typeof s.name === 'string' && s.name.length > 0, 'A design system needs a name');
    for (const role of Object.keys(DSM.tokens.roles.roles)) assert(/^#[\da-f]{6}([\da-f]{2})?$/i.test(s.roles[role]), 'Use a hex colour for ' + role);
    for (const group of ['radius', 'space', 'stroke']) for (const n of Object.values(s.scale[group])) assert(Number.isFinite(n) && n >= 0 && n <= 200, 'Invalid ' + group + ' value');
    for(const n of Object.values(s.scale.breakpoints||{}))assert(Number.isFinite(n)&&n>=16&&n<=10000,'Invalid breakpoint');
    for (const t of Object.values(s.scale.type)) assert(Number.isFinite(t.size) && t.size >= 1 && t.size <= 200, 'Invalid type size');
    for (const [name, t] of Object.entries(s.motion.tokens)) {
        assert(DSM.tokens.motion.tokens[name], 'Unknown motion token: ' + name);
        if (t.duration !== undefined) assert(Number.isFinite(t.duration) && t.duration >= 0 && t.duration <= 60000, 'Invalid motion duration');
        if (t.time !== undefined) assert(Number.isFinite(t.time) && t.time > 0 && t.time <= 20, 'Invalid spring time');
        if (t.bounce !== undefined) assert(Number.isFinite(t.bounce) && t.bounce >= 0 && t.bounce <= .9, 'Invalid spring bounce');
        const original = DSM.tokens.motion.tokens[name];
        assert(t.kind === original.kind && t.curve === original.curve, 'Keep the motion kind and curve; edit its timing or bounce');
    }
    for (const name of Object.keys(DSM.tokens.motion.tokens)) assert(s.motion.tokens[name], 'Missing motion token: ' + name);
    for (const name of Object.keys(DSM.tokens.styles.patterns)) assert(s.patterns[name], 'Missing shared pattern: ' + name);
    assert(typeof s.font === 'string' && s.font.length < 500, 'Invalid font');
    for (const look of Object.values(s.surfaces)) {
        if (look.elevation) assert(['flat','raised','raised-sm','raised-lg','inset','inset-sm'].includes(look.elevation), 'Invalid elevation');
    }
    const checkLook = look => {
        assert(look && typeof look === 'object' && !Array.isArray(look), 'A look must be an object');
        for (const key of ['fill','stroke','text','dot','current','edit']) if (typeof look[key] === 'string') assert(s.roles[look[key]], 'Unknown role: ' + look[key]);
        if (typeof look.radius === 'string') assert(s.scale.radius[look.radius] !== undefined, 'Unknown radius: ' + look.radius);
    };
    Object.values(s.patterns).forEach(checkLook);
    Object.values(s.surfaces).forEach(checkLook);
    assert(s.componentLooks && typeof s.componentLooks === 'object' && !Array.isArray(s.componentLooks), 'Component looks must be a map');
    for (const rules of Object.values(s.componentLooks)) { assert(Array.isArray(rules), 'Component look rules must be an array'); for (const r of rules) checkLook(r.set); }
    if (s.layouts !== undefined) {
        assert(s.layouts && typeof s.layouts === 'object' && !Array.isArray(s.layouts), 'Layouts must be a map');
        for (const [name, variant] of Object.entries(s.layouts)) assert(/^[a-z0-9_-]+$/.test(name) && typeof variant === 'string' && /^[a-z0-9_-]+$/.test(variant), 'Invalid layout: ' + name);
    }
}
// A layout of a system is a variant of its component, and it has every story of the component: a board keeps its story when the system changes.
function validateLayouts(s, all) {
    for (const [name, variant] of Object.entries(s.layouts || {})) {
        assert(all[name], s.name + ' gives a layout to an unknown component: ' + name);
        assert(all[variant]?.variantOf === name, s.name + ': the layout of ' + name + ' must be one of its variants, not ' + variant);
        const own = new Set((all[variant].stories || []).map(x => x.name));
        for (const story of all[name].stories || []) assert(own.has(story.name), s.name + ': the layout ' + variant + ' has no story ' + story.name);
    }
}
// The largest machine that the canvas explores (the product of the states of parallel regions, the sum of the states of a compound state).
const EXPLORE_LIMIT = 20000;
function combinations(node) {
    const kids = Object.values(node.states || {});
    if (!kids.length) return 1;
    return node.type === 'parallel' ? kids.reduce((a, k) => a * combinations(k), 1) : kids.reduce((a, k) => a + combinations(k), 0);
}
class Store {
    constructor(root, { readOnly = false } = {}) {
        this.root = path.resolve(root); this.readOnly=readOnly; this.project=Project.load(this.root); this.m4l=this.project.catalog;
        // The project's vocabulary (roles, motion, scale, themes) replaces the bundled one for this process.
        if(this.project.configured&&this.project.vocabulary)DSM.useVocabulary({project:this.root});
        this.projectInfo=Project.info(this.root,this.project);
        this.listeners = new Set(); this.past = []; this.future = []; this.known = new Map(); this.explorations = new Map();
        this.components = Object.fromEntries(fs.readdirSync(path.join(ROOT,'components')).filter(f=>f.endsWith('.json')).map(f=>[f.slice(0,-5),JSON.parse(fs.readFileSync(path.join(ROOT,'components',f),'utf8'))]));
        const local = Project.local(this.root, this.project.components);
        if (fs.existsSync(local)) for (const f of fs.readdirSync(local).filter(f => f.endsWith('.json'))) {
            const c = JSON.parse(fs.readFileSync(path.join(local, f)));
            if (c.schema === 'dsm-component-v1') { assert(/^[a-z0-9_-]+$/.test(c.name) && f === c.name + '.json', 'Component filename must match its name'); this.components[c.name] = c; }
        }
        // The camera app: a card for each node of its catalog. A component file of the project with the same name wins.
        if (this.project.adapter === 'camera-app') {
            const built = require('./camera').fromCatalog(this.project.cameraCatalog, DSM, this.components);
            for (const [name, c] of Object.entries(built.components)) if (!fs.existsSync(path.join(local, name + '.json'))) this.components[name] = c;
            this.project.catalog = built.entries; this.m4l = built.entries; this.cameraProblems = built.problems;
            this.projectInfo = Project.info(this.root, this.project);
        }
        for (const name of Object.keys(this.components)) this.track(this.componentFile(name));
        const sysDir = Project.local(this.root, this.project.systems);
        const source = fs.existsSync(sysDir) ? sysDir : path.join(ROOT, 'design-systems');
        const systems = {};
        for (const f of fs.readdirSync(source).filter(f => f.endsWith('.json'))) {
            const s = JSON.parse(fs.readFileSync(path.join(source, f)));
            // A bundled system does not know the roles that a project adds: it uses their fallback colours. A project's own system must give them.
            if (source !== sysDir) for (const [role, r] of Object.entries(DSM.tokens.roles.roles)) if (s.roles[role] === undefined) s.roles[role] = r.fallback;
            validateSystem(s); assert(f === s.id + '.json', 'Design-system filename must match its id'); systems[s.id] = s;
        }
        assert(Object.keys(systems).length, 'No design-system files found');
        for (const s of Object.values(systems)) validateLayouts(s, this.components);
        const file = path.join(this.root, '.dsm/canvas.json');
        const first = Object.keys(systems)[0], second = systems.neomorphic ? 'neomorphic' : first;
        const document = read(file) ? JSON.parse(read(file)) : {
            schema: 'dsm-canvas-v1', revision: 0, name: path.basename(this.root), activeSystem: systems.ableton ? 'ableton' : first,
            boards: [
                { id: 'system-ableton', kind: 'system', name: systems[first].name + ' / Design system', systemId: first, x: 60, y: 60, width: 520, height: 450 },
                { id: 'system-neomorphic', kind: 'system', name: systems[second].name + ' / Design system', systemId: second, x: 630, y: 60, width: 520, height: 450 },
                { id: 'component-ableton', kind: 'component', name: 'Interaction study', component: 'chip-panel', systemId: first, x: 60, y: 570, width: 520, height: 330, story: 'Off' },
                { id: 'component-neomorphic', kind: 'component', name: 'Same behavior. Another surface.', component: 'chip-panel', systemId: second, x: 630, y: 570, width: 520, height: 330, story: 'Off' }
            ], selection: ['system-ableton']
        };
        assert(document.schema === 'dsm-canvas-v1' && systems[document.activeSystem], 'Invalid canvas document or active system');
        for (const b of document.boards) assert(systems[b.systemId], 'Missing design system: ' + b.systemId);
        if(this.project.configured){document.buildSystemId=document.buildSystemId||this.project.buildSystem||Object.keys(systems)[0];assert(systems[document.buildSystemId],'Missing build design system');}
        const visualPatterns=clone(defaultVisuals),visualDir=Project.local(this.root,this.project.visualPatterns);
        if(fs.existsSync(visualDir))for(const file of fs.readdirSync(visualDir).filter(f=>f.endsWith('.json'))){
            const recipe=JSON.parse(fs.readFileSync(path.join(visualDir,file),'utf8'));
            Visuals.validate(recipe,DSM.tokens.roles.roles);assert(file===recipe.id+'.json','Visual-pattern filename must match its id');visualPatterns[recipe.id]=recipe;
        }
        if(document.visualPatternsEnabled===undefined)document.visualPatternsEnabled=this.project.configured||this.root===ROOT;
        // A board whose component or visual pattern is missing (it moved to another project, or a person deleted its file) does not stop the editor.
        // It waits in document.missing: the canvas shows a placeholder, the file keeps the board, and it comes back when its source does.
        const missing=b=>b.kind==='component'?!this.components[b.component]:b.kind==='visual'&&!visualPatterns[b.patternId];
        document.missing=document.boards.filter(missing);document.boards=document.boards.filter(b=>!missing(b));
        if(document.missing.length){const ids=new Set(document.missing.map(b=>b.id));document.selection=(document.selection||[]).filter(key=>!ids.has(key));if(ids.has(document.selectionPart?.boardId))document.selectionPart=null;}
        else delete document.missing;
        this.state = { document, systems, visualPatterns, componentEdits: {} };
        this.originalComponents = new Map();
        if(this.project.configured)this.track('.dsm/project.json');
        this.track('.dsm/canvas.json');
        // The file keeps only the steps that made the generated boards (document.generated); the store makes those boards again on load.
        this.generatedBoards = new Map();
        for (const step of document.generated || []) this.regenerate(document, step, visualPatterns);
        for (const s of Object.values(systems)) this.track(this.systemFile(s.id));
        for (const key of Object.keys(visualPatterns))this.track(this.visualFile(key));
        if(!readOnly)this.persist(null, this.state);
    }
    reloadFromDisk() {
        const fresh=new Store(this.root,{readOnly:true});
        fresh.state.document.revision=Math.max(this.state.document.revision,fresh.state.document.revision)+1;
        try{require('./context').selectionContext(fresh);}catch{fresh.state.document.selectionPart=null;}
        fresh.persist(null,fresh.state);
        const listeners=this.listeners;Object.assign(this,fresh,{listeners,readOnly:false});
        for(const listener of this.listeners)listener(this.state.document.revision);
        return {revision:this.state.document.revision,undoReset:true};
    }
    componentFile(name){return this.project.components+'/'+name+'.json';}
    systemFile(name){return this.project.systems+'/'+name+'.json';}
    visualFile(name){return this.project.visualPatterns+'/'+name+'.json';}
    track(relative) { if (!this.known.has(relative)) this.known.set(relative, read(path.join(this.root, relative))); }
    // The size of a new board of a component. A component with variants shows one preview for each design, one above the other.
    // A board that opening a collection makes is not saved until a person changes it.
    regenerate(d, step, visualPatterns) {
        const boards = step === 'visuals' ? this.visualBoards(d, visualPatterns) : step.startsWith('collection:') ? this.collectionBoards(d, step.slice(11)) : [];
        for (const b of boards) this.generatedBoards.set(b.id, JSON.stringify(b));
        if (!(d.generated ||= []).includes(step)) d.generated.push(step);
        return boards;
    }
    collectionBoards(d, collection) {
        const catalog=this.navigationCatalog(),candidates=catalog.filter(item=>item.projectComponent&&item.collection===collection);
        const peers=d.boards.filter(b=>Navigation.boardCollection(b,catalog)===collection),ids=new Set([...d.boards,...d.missing||[]].map(b=>b.id));
        const startY=Math.max(0,...peers.map(b=>b.y+b.height));
        const cellW=Math.max(520,...candidates.map(c=>this.boardSize(c.name).width))+60;
        const cellH=Math.max(310,...candidates.map(c=>this.boardSize(c.name).height))+60;
        const added=[];
        for(const item of candidates){
            if(d.boards.some(b=>b.kind==='component'&&b.component===item.name&&Navigation.boardCollection(b,catalog)===collection))continue;
            const model=({...this.components,...this.state.componentEdits})[item.name];
            const {width,height}=this.boardSize(item.name);
            const n=added.length,base=collection+'-'+slug(item.name);let key=base;for(let k=2;ids.has(key);k++)key=base+'-'+k;ids.add(key);
            const b={id:key,kind:'component',collection,name:item.name,component:item.name,systemId:d.activeSystem,x:60+(n%3)*cellW,y:60+startY+Math.floor(n/3)*cellH,width,height,story:model.stories?.[0]?.name||null};
            d.boards.push(b);added.push(b);
        }
        return added;
    }
    visualBoards(d, visualPatterns) {
        d.visualPatternsEnabled=true;const added=[],ids=new Set([...d.boards,...d.missing||[]].map(b=>b.id));
        for(const recipe of Object.values(visualPatterns))if(!d.boards.some(b=>b.kind==='visual'&&b.patternId===recipe.id)){
            const n=d.boards.filter(b=>b.kind==='visual').length,base='visual-'+recipe.id;let key=base;for(let k=2;ids.has(key);k++)key=base+'-'+k;ids.add(key);
            const b={id:key,kind:'visual',page:'visuals',name:recipe.name,patternId:recipe.id,systemId:d.activeSystem,x:60+(n%3)*660,y:60+Math.floor(n/3)*440,width:600,height:380};
            d.boards.push(b);added.push(b);
        }
        let n=0;for(const b of d.boards.filter(b=>b.kind==='visual')){if(!b.page){b.page='visuals';b.x=60+(n%3)*660;b.y=60+Math.floor(n/3)*440;}n++;}
        return added;
    }
    stored(document) {
        const { missing = [], ...rest } = document;
        return { ...rest, boards: [...document.boards.filter(b => this.generatedBoards.get(b.id) !== JSON.stringify(b)), ...missing] };
    }
    boardSize(name) {
        const all={...this.components,...this.state.componentEdits},model=all[name],variants=Object.values(all).filter(c=>c.variantOf===name).length;
        const width=Math.max(420,Math.min(1100,model.size.w+80));
        const height=variants?Math.max(310,Math.min(1400,(model.size.h+60)*(variants+1)+80)):Math.max(310,Math.min(700,model.size.h+140));
        return {width,height};
    }
    navigationCatalog() {
        const all={...this.components,...this.state.componentEdits},native=['m4l-devices','camera-app'].includes(this.project.adapter);
        const devices=this.m4l.map(d=>d.component),used=new Set();
        const visit=name=>{if(used.has(name)||!all[name])return;used.add(name);for(const part of Object.values(all[name].parts))if(part.kind==='child')visit(part.component);};
        if(native){devices.forEach(visit);this.state.document.boards.filter(b=>b.kind==='component').forEach(b=>visit(b.component));}
        return Object.values(all).filter(c=>!c.composition?.owner&&!c.variantOf).map(c=>({name:c.name,category:c.category||'widget',description:c.description,collection:Navigation.classify(c,{native,devices}),projectComponent:!native||used.has(c.name),stories:(c.stories||[]).map(s=>s.name)}));
    }
    componentOrigins() {
        return Object.fromEntries(Object.keys({...this.components,...this.state.componentEdits}).map(name=>{
            const file=this.componentFile(name),local=!!this.state.componentEdits[name]||fs.existsSync(path.join(this.root,file));
            return [name,{kind:local?'project':'toolkit',file:local?path.join(this.root,file):path.join(ROOT,'components',name+'.json'),override:local&&this.root!==ROOT&&fs.existsSync(path.join(ROOT,'components',name+'.json'))}];
        }));
    }
    preview(nodeId){
        const b=this.state.document.boards.find(b=>b.id===nodeId);assert(b?.kind==='component','Choose a component board');
        const sources=this.sources(b.systemId),s=this.state.systems[b.systemId],Preview=require('./preview');
        return System.withSystem(DSM,DSM.tokens,s,sources,()=>{
            const inst=DSM.instance(sources[b.component]),Profile=require('./profile'),device=this.m4l.find(d=>d.id===b.deviceId);
            Profile.configure(DSM,inst,device);
            const story=Profile.stories(inst.component,device).find(st=>st.name===b.story);
            if(story)require('./scenarios').story(DSM,inst,story,e=>inst.send(e));
            const options=Preview.prepare(DSM,inst,b);
            options.slots={...device?.slots,...options.slots};options.values={...device?.values,...options.values};
            return {b,inst,options,tree:Preview.tree(DSM,inst,options)};
        });
    }
    composition(nodeId){
        const {b,tree}=this.preview(nodeId);
        return require('./composition').inspect(b.component,{...this.components,...this.state.componentEdits},this.componentOrigins(),this.state.document.boards,this.state.systems[b.systemId],tree);
    }
    propertySources(nodeId,part){
        const {b,inst,options}=this.preview(nodeId),sources=this.sources(b.systemId);
        return System.withSystem(DSM,DSM.tokens,this.state.systems[b.systemId],sources,()=>require('./preview').trace(DSM,{...this.components,...this.state.componentEdits},this.state.systems[b.systemId],inst,part,options));
    }
    snapshot() {
        return { ...clone(this.state), m4l: this.m4l, project: this.projectInfo, canUndo: !!this.past.length, canRedo: !!this.future.length, mcpEntry: path.join(ROOT, 'adapters/canvas/mcp.js'),
            origins: this.componentOrigins(), catalog: this.navigationCatalog() };
    }
    persist(before, next) {
        const files = new Map([['.dsm/canvas.json', json(this.stored(next.document))]]);
        for (const s of Object.values(next.systems)) files.set(this.systemFile(s.id), json(s));
        if(next.document.visualPatternsEnabled||before?.document.visualPatternsEnabled){
            for(const [key,recipe]of Object.entries(next.visualPatterns))files.set(this.visualFile(key),json(recipe));
            if(before)for(const key of Object.keys(before.visualPatterns))if(!next.visualPatterns[key])files.set(this.visualFile(key),null);
        }
        if (before) for (const key of Object.keys(before.systems)) if (!next.systems[key]) files.set(this.systemFile(key), null);
        for (const key of new Set([...Object.keys(before?.componentEdits || {}), ...Object.keys(next.componentEdits)])) {
            const file = this.componentFile(key);
            if (!this.originalComponents.has(key)) { this.track(file); this.originalComponents.set(key, this.known.get(file)); }
            files.set(file, next.componentEdits[key] ? json(next.componentEdits[key]) : this.originalComponents.get(key));
        }
        for (const file of files.keys()) {
            this.track(file);
            assert(read(path.join(this.root, file)) === this.known.get(file), file + ' changed outside the editor, and the editor did not load it yet. A running server loads a valid file in a moment; else restart the editor. No files were overwritten.');
        }
        const written = [];
        try {
            for (const [relative, content] of files) {
                if (content === this.known.get(relative)) continue;
                const file = path.join(this.root, relative); fs.mkdirSync(path.dirname(file), { recursive: true });
                if (content === null) fs.rmSync(file, { force: true });
                else { fs.writeFileSync(file + '.tmp', content); fs.renameSync(file + '.tmp', file); }
                written.push(relative);
            }
        } catch (e) {
            for (const relative of written.reverse()) {
                const previous = this.known.get(relative), file = path.join(this.root, relative);
                if (previous === null) fs.rmSync(file, { force: true }); else fs.writeFileSync(file, previous);
            }
            throw e;
        }
        for (const [relative, content] of files) this.known.set(relative, content);
    }
    dispatch(command, expectedRevision) {
        assert(!this.readOnly,'Read-only project store');
        safeObject(command);
        if (expectedRevision !== undefined) assert(expectedRevision === this.state.document.revision, 'Revision conflict. Reload and retry your edit.');
        const before = clone(this.state), next = clone(this.state);
        const d = next.document;
        const system = key => { assert(next.systems[key], 'Unknown design system'); return next.systems[key]; };
        const board = key => { const b = d.boards.find(b => b.id === key); assert(b, 'Unknown board'); return b; };
        const c = command;
        let result = {};
        if (c.type === 'undo' || c.type === 'redo') {
            const from = c.type === 'undo' ? this.past : this.future;
            const to = c.type === 'undo' ? this.future : this.past;
            assert(from.length, 'Nothing to ' + c.type);
            const restored = clone(from[from.length - 1]); restored.document.revision = d.revision + 1;
            this.persist(before, restored); from.pop(); to.push(before); this.state = restored;
        } else {
            switch (c.type) {
            case 'add_reference': case 'update_reference': case 'remove_reference':
                result=require('./references').apply(this,next,c);break;
            case 'set_layout': case 'set_item_constraints': case 'set_instance_override': case 'reset_instance_override': case 'expose_content_slot': case 'set_instance_content': case 'set_page_scenario': case 'delete_page_scenario': case 'set_page_viewport': case 'set_page_scenario_preview':
                result=require('./design-commands').apply(this,next,c);break;
            case 'create_page': case 'insert_page_item': case 'update_page_item': case 'move_page_item': case 'remove_page_item': case 'promote_page_item': case 'resize_page':
                result=require('./page-commands').apply(this,next,c,id);break;
            case 'ensure_collection_boards': {
                assert(['components','base','pages'].includes(c.collection),'Unknown component collection');
                result={added:this.regenerate(d,'collection:'+c.collection,next.visualPatterns).length};break;
            }
            case 'enable_visual_patterns': assert(typeof c.enabled==='boolean','Use a boolean to enable visual patterns');d.visualPatternsEnabled=c.enabled;break;
            case 'create_visual_pattern': {
                const source=next.visualPatterns[c.sourceId||'ribbon'];assert(source,'Unknown visual pattern');
                const key=slug(c.name);assert(key&&!next.visualPatterns[key],'Choose a unique visual-pattern name');
                next.visualPatterns[key]={...clone(source),id:key,name:c.name};d.visualPatternsEnabled=true;
                result={patternId:key};break;
            }
            case 'update_visual_pattern': {
                const recipe=next.visualPatterns[c.patternId];assert(recipe,'Unknown visual pattern');
                for(const [key,value]of Object.entries(c.patch)){assert(['name','description','renderer','role','params'].includes(key),'Unknown visual-pattern property');recipe[key]=key==='params'?{...recipe.params,...clone(value)}:clone(value);}
                Visuals.validate(recipe,DSM.tokens.roles.roles);d.visualPatternsEnabled=true;break;
            }
            case 'add_visual_board': {
                const recipe=next.visualPatterns[c.patternId];assert(recipe,'Unknown visual pattern');
                const systemId=c.systemId||d.activeSystem;system(systemId);d.visualPatternsEnabled=true;
                const n=d.boards.filter(b=>b.kind==='visual').length;const b={id:id(),kind:'visual',page:'visuals',name:recipe.name,patternId:recipe.id,systemId,x:c.x??(60+(n%3)*660),y:c.y??(60+Math.floor(n/3)*440),width:600,height:380};
                d.boards.push(b);d.selection=[b.id];result={nodeId:b.id};break;
            }
            case 'add_camera_nodes': {
                assert(this.project.adapter === 'camera-app', 'This project is not the camera app');
                const systemId = c.systemId || d.activeSystem; system(systemId);
                const boards = require('./camera').layout(d, this.components, systemId, this.m4l, 3200, !!c.relayout);
                d.boards.push(...boards); result = { added: boards.length, total: this.m4l.length, ...(c.relayout ? { relaid: this.m4l.length - boards.length } : {}) };
                break;
            }
            case 'add_m4l_devices': {
                const systemId = c.systemId || d.activeSystem; system(systemId);
                const boards = M4L.layout(d, this.components, systemId, this.m4l);
                d.boards.push(...boards); result = { added: boards.length, total: this.m4l.length };
                break;
            }
            case 'ensure_visual_boards': this.regenerate(d,'visuals',next.visualPatterns);break;
            case 'select': {
                d.selection = (c.ids || []).filter(key => d.boards.some(b => b.id === key));d.selectionPart=null;
                if(c.part){assert(d.selection.length===1,'Select one board for a part');const b=board(d.selection[0]);if(b.kind==='component')require('./context').resolvePart({...this.components,...next.componentEdits},b.component,c.part);else assert(b.kind==='visual'&&c.part==='visual','Unknown visual part');d.selectionPart={boardId:b.id,path:c.part};}break;
            }
            case 'set_build_system': assert(this.project.configured,'No project build adapter');system(c.systemId);d.buildSystemId=c.systemId;break;
            case 'set_active_system':
                system(c.systemId); d.activeSystem = c.systemId;
                for (const board of d.boards) if (board.kind === 'component'||board.kind==='visual') board.systemId = c.systemId;
                break;
            case 'create_system': {
                const key = slug(c.name); assert(key && !next.systems[key], 'Choose a unique design-system name');
                next.systems[key] = { ...clone(system(c.sourceId || d.activeSystem)), id: key, name: c.name };
                d.activeSystem = key;
                const b = { id: id(), kind: 'system', name: c.name + ' / Design system', systemId: key, x: 1200 + (Object.keys(next.systems).length - 3) * 570, y: 60, width: 520, height: 450 };
                d.boards.push(b); d.selection = [b.id]; result = { systemId: key, nodeId: b.id }; break;
            }
            case 'update_system': {
                const s = system(c.systemId);
                assert(['name','description','font','roles','scale','motion','patterns','surfaces','componentLooks','layouts'].includes(c.section), 'Unknown design-system section');
                if (c.section === 'layouts' && s.layouts === undefined) s.layouts = {};
                if (c.section === 'layouts' && c.key !== undefined && c.value === null) delete s.layouts[c.key];   // the component takes its own layout again
                else if (c.key !== undefined) { assert(s[c.section] && typeof s[c.section] === 'object', 'Section is not a map'); s[c.section][c.key] = clone(c.value); }
                else s[c.section] = clone(c.value);
                validateSystem(s);
                const all = { ...this.components, ...next.componentEdits };
                const errors = System.withSystem(DSM, DSM.tokens, s, all, () => Object.values(all).flatMap(comp => DSM.component.validate(System.component(comp, s))));
                assert(!errors.length, errors.slice(0, 8).join('\n')); break;
            }
            case 'create_board': {
                system(c.systemId || d.activeSystem);
                assert((next.componentEdits[c.component || 'chip-panel']||this.components[c.component || 'chip-panel']), 'Unknown component');
                const b = { id: id(), kind: c.kind === 'system' ? 'system' : 'component', name: c.name || c.component || 'Component', component: c.component || 'chip-panel', systemId: c.systemId || d.activeSystem, x: c.x ?? 60, y: c.y ?? 980, width: c.width ?? 520, height: c.height ?? 330, story: null, ...(c.collection?{collection:c.collection}:{}) };
                d.boards.push(b); d.selection = [b.id]; result = { nodeId: b.id }; break;
            }
            case 'update_board': {
                const b = board(c.id);
                for (const [key, value] of Object.entries(c.patch)) {
                    assert(['name','x','y','width','height','systemId','story','component','collection'].includes(key), 'Cannot edit board property ' + key);
                    if (key === 'systemId') system(value);
                    if (key === 'component') { assert(next.componentEdits[value]||this.components[value], 'Unknown component'); if (b.component !== value) {delete b.deviceId;if(d.selectionPart?.boardId===b.id)d.selectionPart=null;} }
                    b[key] = value;
                }
                break;
            }
            case 'duplicate_board': { const b = clone(board(c.id)); b.id = id(); b.name += ' copy'; b.x += 48; b.y += 48; d.boards.push(b); d.selection = [b.id]; result = { nodeId: b.id }; break; }
            case 'delete_boards': d.boards = d.boards.filter(b => !c.ids.includes(b.id)); d.selection = d.selection.filter(key => !c.ids.includes(key)); if (d.missing) { d.missing = d.missing.filter(b => !c.ids.includes(b.id)); if (!d.missing.length) delete d.missing; } break;
            case 'set_component_look': {
                assert(next.componentEdits[c.component]||this.components[c.component], 'Unknown component');
                const comp = clone(next.componentEdits[c.component] || this.components[c.component]);
                assert(comp.parts[c.part], 'Unknown component part');
                const when = c.when || undefined;
                const existing = comp.look.find(r => r.part === c.part && JSON.stringify(r.when) === JSON.stringify(when));
                if (existing) Object.assign(existing.set, c.set); else comp.look.push({ part: c.part, ...(when ? { when } : {}), set: c.set });
                const errors = System.withSystem(DSM, DSM.tokens, next.systems[d.activeSystem], {...this.components,...next.componentEdits,[comp.name]:comp}, () => DSM.component.validate(comp)); assert(!errors.length, errors.join('\n'));
                next.componentEdits[c.component] = comp; break;
            }
            default: throw new Error('Unknown command: ' + c.type);
            }
            for (const s of Object.values(next.systems)) { validateSystem(s); validateLayouts(s, { ...this.components, ...next.componentEdits }); }
            for (const recipe of Object.values(next.visualPatterns))Visuals.validate(recipe,DSM.tokens.roles.roles);
            for (const b of d.boards) {
                if(b.collection!==undefined)assert(b.kind==='component'&&['pages','components','base'].includes(b.collection),'Invalid component collection');
                for (const k of ['x','y','width','height']) assert(Number.isFinite(b[k]) && Math.abs(b[k]) <= 100000, 'Invalid board ' + k);
                assert(b.width >= 240 && b.height >= 200, 'Minimum board size is 240 × 200');
                assert(typeof b.name === 'string' && b.name.length <= 200, 'Invalid board name');
                if (b.deviceId) assert(this.m4l.some(d=>d.id===b.deviceId&&d.component===b.component), 'Invalid device identity');
                if (b.kind === 'component' && b.story) assert(((next.componentEdits[b.component]||this.components[b.component]).stories || []).some(s => s.name === b.story), 'Unknown story');
            }
            d.revision++;
            this.persist(before, next);
            if (c.type !== 'select') { this.past.push(before); if (this.past.length > 60) this.past.shift(); this.future = []; }
            this.state = next;
        }
        for (const listener of this.listeners) listener(this.state.document.revision);
        return { ...result, revision: this.state.document.revision };
    }
    sources(systemId) {
        const s = this.state.systems[systemId]; assert(s, 'Unknown design system');
        return System.sources({ ...this.components, ...this.state.componentEdits }, s);
    }
    model(name, systemId) {
        const sources = this.sources(systemId), c = sources[name]; assert(c, 'Unknown component');
        // The canvas server has one thread: a machine this large would block every board for minutes.
        const n = combinations(c.machine);
        assert(n <= EXPLORE_LIMIT, `${name} has ${n} combinations of states, more than ${EXPLORE_LIMIT}. The canvas does not explore it: its stories and its check are not available here. Check it outside the canvas (DSM.explore.check, or npm run check for a file in components/).`);
        const key = JSON.stringify(c.machine);
        if (!this.explorations.has(key)) this.explorations.set(key, DSM.explore(DSM.createMachine(c.machine)));
        return { component: c, exploration: this.explorations.get(key) };
    }
    validate(name, systemId) {
        const s = this.state.systems[systemId], sources = this.sources(systemId); assert(sources[name], 'Unknown component');
        return System.withSystem(DSM, DSM.tokens, s, sources, () => {
            const n = combinations(sources[name].machine);
            assert(n <= EXPLORE_LIMIT, `${name} has ${n} combinations of states, more than ${EXPLORE_LIMIT}. The canvas does not check it. Check it outside the canvas (DSM.explore.check, or npm run check for a file in components/).`);
            const schemaErrors = DSM.component.validate(sources[name]);
            if (schemaErrors.length) return { errors: schemaErrors.map(message => ({ code: 'schema', message })), warnings: [] };
            const result = DSM.explore.check(sources[name]);
            return { errors: result.errors, warnings: result.warnings, reachable: result.audit.reachable.length };
        });
    }
}
module.exports = { combinations, EXPLORE_LIMIT, Store, ROOT, validateSystem, validateLayouts, safeObject };
