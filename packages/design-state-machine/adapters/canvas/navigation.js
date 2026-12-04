/* Shared collection rules. A collection does not change a component's behavior. */
(function(root){
    const ids=['pages','components','base','visuals','systems'];
    const labels={pages:'Pages',components:'Components',base:'Base components',visuals:'Visuals',systems:'Design systems'};
    function classify(component,{native=false,devices=[]}={}){
        if(component.category==='page')return 'pages';
        if(component.category==='component')return 'components';
        if(component.category==='base')return 'base';
        if(devices.includes(component.name)||['device','camera-node'].includes(component.category))return 'components';
        if(native)return 'base';
        return Object.values(component.parts||{}).some(p=>p.kind==='child')?'components':'base';
    }
    function boardCollection(board,catalog){
        if(board.kind==='system')return 'systems';
        if(board.kind==='visual')return 'visuals';
        if(['pages','components','base'].includes(board.collection))return board.collection;
        if(board.deviceId)return 'components';
        return catalog.find(c=>c.name===board.component)?.collection||'components';
    }
    // Readable component links and existing board links share one resolver.
    // Prefer an exact board id when both fields are present.
    function resolveTarget(params, boards, catalog) {
        const item = params.get('item'), name = params.get('component');
        const board = (item && boards.find(b => b.id === item)) || (name && boards.find(b => b.component === name));
        return board ? { page: boardCollection(board, catalog), view: 'one', item: board.id } : null;
    }
    function adjacent(boards,currentId,direction){
        if(!boards.length)return null;
        const index=boards.findIndex(b=>b.id===currentId);
        return boards[Math.max(0,Math.min(boards.length-1,index<0?0:index+direction))].id;
    }
    function arrowDirection(event){
        if(event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return 0;
        return event.key==='ArrowLeft'?-1:event.key==='ArrowRight'?1:0;
    }
    const api={ids,labels,classify,boardCollection,resolveTarget,adjacent,arrowDirection};
    if(typeof module==='object'&&module.exports)module.exports=api;else root.CanvasNavigation=api;
})(typeof globalThis==='object'?globalThis:this);
