'use strict';
const DSM = require('../../index.js');
const System = require('./system.js');
const Profile = require('./profile.js');
const Summary = require('./summary.js');
const Visuals = require('../../kits/visual-patterns/engine.js').visualPatterns;
const str = { type: 'string' }, num = { type: 'number' };
const READ = /^(get_|find_|validate_|export$|finish_)/;
const tool = (name, description, properties = {}, required = []) => ({ name, description, annotations: READ.test(name) ? { readOnlyHint: true, openWorldHint: false } : { destructiveHint: false, openWorldHint: false }, inputSchema: { type: 'object', properties, required } });
const op = (...values) => ({ type: 'string', enum: values });
const rev = num;
// The flow that every agent follows. The MCP bridge sends it at initialize, and the canvas chat puts it in each prompt.
const WORKFLOW = [
    'Work in this order, so that the token cost stays low:',
    '1. Do not read a whole component file. get_component gives an outline; get_component {part} gives one part, its rules and its look in each story. Use full: true only when you must.',
    '2. Do not read docs/spec.md in full. Section 7 has the error codes. Read only the section that you need.',
    '3. Use the errors of validate_component (npm run check -- <name> --brief in a shell) as the task list. Each error has a fix. Do not use a screenshot to find what the check finds.',
    '4. Look at the result. After the check passes, call get_screenshot for each component or page that you changed. Do this before you report the work as done.',
    '   Judge what the check cannot judge: spacing, alignment, the hierarchy of the text, and the balance of the board. Give a verdict of 1 line, and fix a problem before you continue.',
    '5. Take 1 screenshot for each board after each change, at the default scale. Do not export SVG text to look at a board.'
].join('\n');
// This is an explicit subset. Do not advertise unimplemented Paper operations.
// MCP lists this short set. call() also takes the older names that the browser client, the tests and the Paper habit use
// (LEGACY below), so that a merged tool breaks no caller.
const tools = [
    tool('get_basic_info', 'Read the project, its revision, the count of boards of each kind and the design systems. Start here.'),
    tool('get_tree_summary', 'List boards, one line each: id | name | component | story. filter matches the id, name or component; limit (default 80) and offset page the list.', { filter: str, limit: num, offset: num }),
    tool('get_node_info', 'Read one board.', { nodeId: str }, ['nodeId']),
    tool('get_selection', 'Read the boards that the person selected in the editor.'),
    tool('get_selection_context', 'Read the selected board, the exact nested part, its component definition and the source paths.'),
    tool('get_project_info', 'Read the project adapter, source paths, preview capabilities and build design system.'),
    tool('get_component', 'Read a component. By default: an outline (axes, events, one line for each part, stories, counts). part: one part, with its look, motion and still rules and its look in each story. full: true gives the whole definition and its state space (a device is 100 KB to 1.6 MB: avoid it).', { component: str, part: str, full: { type: 'boolean' }, systemId: str }, ['component']),
    tool('validate_component', 'Run the completeness and contrast checks. The errors are the task list: each has a fix. Run it after each edit.', { component: str, systemId: str }, ['component']),
    tool('get_screenshot', 'Look at a board as a PNG, in its story, scenario and viewport. Take one after each change that a person can see. scale multiplies the size; the long side stays at 1568 px or less.', { nodeId: str, scale: num }, ['nodeId']),
    tool('get_property_sources', 'Trace the state rules, tokens, design-system rules and instance overrides that give one part its look.', { nodeId: str, part: str }, ['nodeId', 'part']),
    tool('get_composition', 'Read the anatomy of a page or component board: items, reference counts, source files, local overrides.', { nodeId: str }, ['nodeId']),
    tool('get_tokens', 'Read a design-system file: roles, scales, motion and surface patterns.', { systemId: str }),
    tool('get_references', 'List the reference images of a component or page, or of the project (component @project).', { component: str }, ['component']),
    tool('get_reference_image', 'View one reference image.', { referenceId: str }, ['referenceId']),
    tool('get_visual_patterns', 'Read the visual recipes, their renderers and controls.'),
    tool('export', 'Export a board as SVG text, or its design-system file as JSON. To look at a board, use get_screenshot.', { nodeId: str, format: op('svg', 'json') }, ['nodeId']),
    tool('set_component_look', 'Edit a look rule in the component file. It applies in every design system.', { component: str, part: str, when: { anyOf: [str, { type: 'array', items: str }] }, set: { type: 'object' }, expectedRevision: rev }, ['component', 'part', 'set']),
    tool('set_tokens', 'Edit one section or key of a design system. Every linked board changes.', { systemId: str, section: op('roles', 'scale', 'motion', 'patterns', 'surfaces', 'font', 'componentLooks', 'name', 'description'), key: str, value: {}, expectedRevision: rev }, ['systemId', 'section', 'value']),
    tool('create_design_system', 'Fork a design system and place its board.', { name: str, sourceId: str, expectedRevision: rev }, ['name']),
    tool('set_build_design_system', 'Choose the design system that the native build exports.', { systemId: str, expectedRevision: rev }, ['systemId']),
    tool('create_artboard', 'Create a component board.', { name: str, component: str, collection: op('pages', 'components', 'base'), systemId: str, x: num, y: num, width: num, height: num, expectedRevision: rev }),
    tool('update_board', 'Change one board: name, left, top, width, height, story, systemId (its design system) or collection. Give only the fields to change.', { nodeId: str, name: str, left: num, top: num, width: num, height: num, story: str, systemId: str, collection: op('pages', 'components', 'base'), expectedRevision: rev }, ['nodeId']),
    tool('delete_nodes', 'Delete boards. The component definitions stay.', { nodeIds: { type: 'array', items: str }, expectedRevision: rev }, ['nodeIds']),
    tool('duplicate_nodes', 'Duplicate one board.', { nodeId: str, expectedRevision: rev }, ['nodeId']),
    tool('add_project_boards', 'Add a board for each node of the camera app (source camera; relayout: true sizes and places all node boards again) or each M4L device (source m4l). Existing boards stay.', { source: op('camera', 'm4l'), systemId: str, relayout: { type: 'boolean' }, expectedRevision: rev }, ['source']),
    tool('edit_page', 'Edit a page. op create: name, width, height. insert: kind (component|text|image|box|group|slot), component, name, text, src (embedded PNG/JPEG/WebP), fit (contain|cover), parentPath, x, y, width, height. update: path, patch (geometry, text, slots, tokens). move: path, parentPath, index (1 = after the background). remove: path. promote: path, name (a page-only item becomes a shared definition). resize: width, height.', { op: op('create', 'insert', 'update', 'move', 'remove', 'promote', 'resize'), nodeId: str, path: str, parentPath: str, kind: op('component', 'text', 'image', 'box', 'group', 'slot'), component: str, name: str, text: str, src: str, fit: op('contain','cover'), patch: { type: 'object' }, index: num, x: num, y: num, width: num, height: num, systemId: str, expectedRevision: rev }, ['op']),
    tool('set_layout', 'Set a free, row or column layout on a page, a definition or a page group. Gap and padding are spacing tokens.', { nodeId: str, path: str, layout: { type: 'object' }, expectedRevision: rev }, ['nodeId', 'layout']),
    tool('set_item_constraints', 'Set fixed/fill/hug sizes, min and max, and pins on a composition item.', { nodeId: str, path: str, constraints: { type: 'object' }, expectedRevision: rev }, ['nodeId', 'path', 'constraints']),
    tool('edit_instance', 'Edit a linked instance. op slot: expose path as a content slot (enabled). content: put component (or null) in slot. override: set one look property (tokens only). reset: remove an override.', { op: op('slot', 'content', 'override', 'reset'), nodeId: str, path: str, enabled: { type: 'boolean' }, slot: str, component: { type: ['string', 'null'] }, part: str, property: str, value: {}, expectedRevision: rev }, ['op', 'nodeId', 'path']),
    tool('page_scenario', 'Page previews. op set: scenario {name, why, targets}. delete: name. preview: name (null = default). viewport: width (null = authored size), height.', { op: op('set', 'delete', 'preview', 'viewport'), nodeId: str, scenario: { type: 'object' }, name: { type: ['string', 'null'] }, width: { type: ['number', 'null'] }, height: num, expectedRevision: rev }, ['op', 'nodeId']),
    tool('edit_reference', 'Edit reference images. op add: component, name, data (base64, 12 MB or less), notes, sourceUrl. update: referenceId and the fields. remove: referenceId.', { op: op('add', 'update', 'remove'), component: str, referenceId: str, name: str, data: str, notes: str, sourceUrl: str, expectedRevision: rev }, ['op', 'component']),
    tool('edit_visual_pattern', 'Edit visual recipes. op create: name, sourceId. update: patternId, patch (params merge). board: patternId, x, y. enable: enabled.', { op: op('create', 'update', 'board', 'enable'), name: str, sourceId: str, patternId: str, patch: { type: 'object' }, systemId: str, x: num, y: num, enabled: { type: 'boolean' }, expectedRevision: rev }, ['op']),
    tool('promote_design_to_component', 'Promote 1 or more DSM Design artboards/frames (.dsm/design) into a verified dsm-component-v1 definition with inferred state look diffs and check results.', { designFileId: str, nodeIds: { type: 'array', items: str }, name: str, theme: str, save: { type: 'boolean' } }, ['nodeIds']),
    tool('undo', 'Undo the last edit.', { expectedRevision: rev }),
    tool('redo', 'Redo the last undone edit.', { expectedRevision: rev })
];
// The older names, with the merged tool and op that replace them
const LEGACY = {
    get_children: null, find_nodes: null, finish_working_on_nodes: null, set_story: null, set_collection: null, set_design_system: null, rename_nodes: null, update_styles: null,
    add_camera_nodes: ['add_project_boards', { source: 'camera' }], add_m4l_devices: ['add_project_boards', { source: 'm4l' }],
    create_page: ['edit_page', { op: 'create' }], insert_page_item: ['edit_page', { op: 'insert' }], update_page_item: ['edit_page', { op: 'update' }], move_page_item: ['edit_page', { op: 'move' }], remove_page_item: ['edit_page', { op: 'remove' }], promote_page_item: ['edit_page', { op: 'promote' }], resize_page: ['edit_page', { op: 'resize' }],
    expose_content_slot: ['edit_instance', { op: 'slot' }], set_instance_content: ['edit_instance', { op: 'content' }], set_instance_override: ['edit_instance', { op: 'override' }], reset_instance_override: ['edit_instance', { op: 'reset' }],
    set_page_scenario: ['page_scenario', { op: 'set' }], delete_page_scenario: ['page_scenario', { op: 'delete' }], set_page_scenario_preview: ['page_scenario', { op: 'preview' }], set_page_viewport: ['page_scenario', { op: 'viewport' }],
    add_reference: ['edit_reference', { op: 'add' }], update_reference: ['edit_reference', { op: 'update' }], remove_reference: ['edit_reference', { op: 'remove' }],
    create_visual_pattern: ['edit_visual_pattern', { op: 'create' }], update_visual_pattern: ['edit_visual_pattern', { op: 'update' }], add_visual_pattern_board: ['edit_visual_pattern', { op: 'board' }], enable_visual_patterns: ['edit_visual_pattern', { op: 'enable' }]
};
const known = name => tools.some(t => t.name === name) || Object.prototype.hasOwnProperty.call(LEGACY, name);
// The store's command type for each op of a merged tool
const OPS = {
    edit_page: { create: 'create_page', insert: 'insert_page_item', update: 'update_page_item', move: 'move_page_item', remove: 'remove_page_item', promote: 'promote_page_item', resize: 'resize_page' },
    edit_instance: { slot: 'expose_content_slot', content: 'set_instance_content', override: 'set_instance_override', reset: 'reset_instance_override' },
    page_scenario: { set: 'set_page_scenario', delete: 'delete_page_scenario', preview: 'set_page_scenario_preview', viewport: 'set_page_viewport' },
    edit_reference: { add: 'add_reference', update: 'update_reference', remove: 'remove_reference' },
    edit_visual_pattern: { create: 'create_visual_pattern', update: 'update_visual_pattern', board: 'add_visual_board', enable: 'enable_visual_patterns' }
};
function call(store, name, a = {}) {
    const d = store.state.document;
    if (a.fileId && a.fileId !== 'project') throw new Error('This server owns fileId "project". Start another server for another project.');
    const mutate = c => store.dispatch(c, a.expectedRevision);
    const node = () => { const b = d.boards.find(b => b.id === a.nodeId); if (!b) throw new Error('Unknown artboard'); return b; };
    const systemId = a.systemId || d.activeSystem;
    if (LEGACY[name]) { const [to, fixed] = LEGACY[name]; return call(store, to, { ...a, ...fixed }); }
    if (OPS[name]) {
        const type = OPS[name][a.op]; if (!type) throw new Error(`${name}: op must be one of ${Object.keys(OPS[name]).join(', ')}`);
        const { op: _op, ...rest } = a;
        return mutate({ ...rest, type });
    }
    switch (name) {
    case 'update_board': {
        const patch = {};
        for (const [k, v] of Object.entries(a)) if (['name', 'story', 'systemId', 'collection'].includes(k)) patch[k] = v; else if (['left', 'top', 'width', 'height'].includes(k)) patch[k === 'left' ? 'x' : k === 'top' ? 'y' : k] = v;
        if (!Object.keys(patch).length) throw new Error('update_board: give at least one of name, left, top, width, height, story, systemId, collection');
        node(); return mutate({ type: 'update_board', id: a.nodeId, patch });
    }
    case 'add_project_boards': return mutate(a.source === 'm4l' ? { type: 'add_m4l_devices', systemId } : { type: 'add_camera_nodes', systemId, relayout: !!a.relayout });
    case 'get_references': return {references:require('./references').list(store,a.component)};
    case 'get_reference_image': {const {reference,data}=require('./references').bytes(store,a.referenceId);return {reference,mimeType:reference.mimeType,data:data.toString('base64')};}
    case 'add_reference': case 'update_reference': case 'remove_reference': return mutate({...a,type:name});
    case 'get_property_sources': return store.propertySources(a.nodeId,a.part);
    case 'set_layout': case 'set_item_constraints': case 'expose_content_slot': case 'set_instance_content': case 'set_instance_override': case 'reset_instance_override': case 'set_page_scenario': case 'delete_page_scenario': case 'set_page_scenario_preview': case 'set_page_viewport': return mutate({...a,type:name});
    case 'get_composition': return store.composition(a.nodeId);
    case 'create_page': case 'insert_page_item': case 'update_page_item': case 'move_page_item': case 'remove_page_item': case 'promote_page_item': case 'resize_page': return mutate({...a,type:name});
    case 'set_collection': return mutate({type:'update_board',id:a.nodeId,patch:{collection:a.collection}});
    case 'get_visual_patterns': return {enabled:d.visualPatternsEnabled,patterns:store.state.visualPatterns,renderers:Visuals.renderers,controls:Visuals.controls,path:store.project.visualPatterns};
    case 'create_visual_pattern': return mutate({...a,type:'create_visual_pattern'});
    case 'update_visual_pattern': return mutate({...a,type:'update_visual_pattern'});
    case 'add_visual_pattern_board': return mutate({...a,type:'add_visual_board'});
    case 'enable_visual_patterns': return mutate({...a,type:'enable_visual_patterns'});
    case 'get_project_info': return {...store.projectInfo,buildSystemId:d.buildSystemId||null};
    case 'set_build_design_system': return mutate({type:'set_build_system',systemId:a.systemId});
    case 'add_m4l_devices': return mutate({ type: 'add_m4l_devices', systemId });
    case 'add_camera_nodes': return mutate({ type: 'add_camera_nodes', systemId, relayout: !!a.relayout });
    case 'get_basic_info': return Summary.basic(store);
    case 'get_selection_context': return require('./context').selectionContext(store);
    case 'get_selection': return { nodes: d.boards.filter(b => d.selection.includes(b.id)), part:d.selectionPart||null };
    case 'get_tree_summary': return Summary.tree(d, a);
    case 'get_children': if (a.nodeId && a.nodeId !== 'canvas') return { children: [] }; return Summary.tree(d, a);
    case 'get_node_info': return node();
    case 'find_nodes': return Summary.tree(d, { ...a, filter: a.name });
    case 'create_artboard': return mutate({ ...a, type: 'create_board' });
    case 'delete_nodes': return mutate({ type: 'delete_boards', ids: a.nodeIds });
    case 'duplicate_nodes': return mutate({ type: 'duplicate_board', id: a.nodeId });
    case 'rename_nodes': return mutate({ type: 'update_board', id: a.nodeId, patch: { name: a.name } });
    case 'update_styles': {
        const patch = {}; for (const [k,v] of Object.entries(a.styles)) { if (!['left','top','width','height'].includes(k)) throw new Error('Unsupported artboard style: ' + k); patch[k === 'left' ? 'x' : k === 'top' ? 'y' : k] = v; }
        return mutate({ type: 'update_board', id: a.nodeId, patch });
    }
    case 'get_tokens': if (!store.state.systems[systemId]) throw new Error('Unknown design system'); return store.state.systems[systemId];
    case 'set_tokens': return mutate({ ...a, type: 'update_system' });
    case 'create_design_system': return mutate({ ...a, type: 'create_system' });
    case 'set_design_system': return mutate({ type: 'update_board', id: a.nodeId, patch: { systemId: a.systemId } });
    case 'get_component': return a.full ? store.model(a.component, systemId) : a.part ? Summary.part(store, a.component, a.part, systemId) : Summary.component(store, a.component, systemId);
    case 'set_component_look': return mutate({ ...a, type: 'set_component_look' });
    case 'set_story': return mutate({ type: 'update_board', id: a.nodeId, patch: { story: a.story } });
    case 'validate_component': return store.validate(a.component, systemId);
    case 'promote_design_to_component': {
        const { DesignStore } = require('../design/store.js');
        const { promote } = require('../design/promote.js');
        const root = (store.project && store.project.root) || process.cwd();
        const designStore = new DesignStore(root);
        const file = designStore.file(a.designFileId || undefined);
        return promote(file, a.nodeIds, { name: a.name, theme: a.theme, save: !!a.save, projectRoot: root });
    }
    case 'undo': case 'redo': return mutate({ type: name });
    case 'get_screenshot': { const b = node(); if (b.kind === 'system') throw new Error('A design-system board has no picture: use get_tokens'); return require('./screenshot').png(call(store, 'export', { nodeId: b.id, format: 'svg' }).text, { scale: a.scale }).then(shot => ({ nodeId: b.id, name: b.name, story: b.story || null, ...shot })); }
    case 'finish_working_on_nodes': return { saved: true, revision: d.revision };
    case 'export': {
        const b = node(), s = store.state.systems[b.systemId];
        if(b.kind==='visual'){
            const recipe=store.state.visualPatterns[b.patternId];
            return a.format==='json'?{mimeType:'application/json',text:JSON.stringify(recipe,null,2)}:{mimeType:'image/svg+xml',text:DSM.web.svg(Visuals.frame(recipe),{color:role=>s.roles[role]})};
        }
        if (a.format === 'json' || b.kind === 'system') return { mimeType: 'application/json', text: JSON.stringify(s, null, 2) };
        const sources = store.sources(b.systemId);
        return System.withSystem(DSM, DSM.tokens, s, sources, () => {
            const inst = DSM.instance(sources[b.component]);
            const device = store.m4l.find(d=>d.id===b.deviceId);
            Profile.configure(DSM, inst, device);
            const model = store.model(b.component, b.systemId), story = Profile.stories(model.component,device).find(st => st.name === b.story);
            const cfg = story && DSM.explore.resolveStory(model.exploration, story);
            if (cfg) {
                const key = inst.actor.atomics().map(n=>n.path.join('.')).sort().join('|');
                const route = DSM.explore.route(model.exploration,key,cfg.key);
                if (route) for (const e of route) inst.send(e);
            }
            for (const [childId, state] of Object.entries(story?.children || {})) {
                const child = inst.child(childId), exploration = DSM.explore(child.machine), target = DSM.explore.resolveStory(exploration, { state });
                const key = child.actor.atomics().map(n => n.path.join('.')).sort().join('|');
                const route = target && DSM.explore.route(exploration, key, target.key);
                if (route) for (const e of route) inst.sendTo(childId, e);
            }
            const options=require('./preview').prepare(DSM,inst,b);
            return { mimeType: 'image/svg+xml', text: DSM.web.svg(b.scenario||b.viewport||inst.component.category==='page'?inst.scene(options):Profile.scene(DSM,inst,device), { color: role => s.roles[role], font: s.font, idPrefix: b.id }) };
        });
    }
    default: throw new Error('Unknown tool: ' + name);
    }
}
module.exports = { tools, call, known, WORKFLOW };
