'use strict';
// The tools of the canvas: draw an artboard, a frame, a rectangle or a text; edit text in place; place an image;
// group and ungroup; copy and paste; nudge with the arrow keys. Each action is a tool call, as an agent makes it.
(function () {
    const D = () => window.Design;
    const DEFAULTS = { artboard: { width: 1440, height: 900 }, frame: { width: 200, height: 200 }, rectangle: { width: 100, height: 100 } };

    // The deepest Frame under a screen point (an artboard or a frame in it), for a new layer.
    function frameAt(p) {
        const v = document.getElementById('viewport').getBoundingClientRect(), D_ = D();
        for (const [id, h] of D_.hosts) {
            const stack = h.shadow.elementsFromPoint ? h.shadow.elementsFromPoint(p.x + v.left, p.y + v.top) : [];
            for (const e of stack) { const nid = e.getAttribute?.('data-node-id'); if (nid && D_.N(nid)?.type === 'Frame' && !D_.N(nid).locked) return nid; }
        }
        return null;
    }
    function startDraw(e, tool) {
        const D_ = D(), v = document.getElementById('viewport'), start = D_.viewportPoint(e), m = document.getElementById('marquee'); v.setPointerCapture(e.pointerId);
        let rect = null;
        const move = ev => { const p = D_.viewportPoint(ev); rect = { x: Math.min(p.x, start.x), y: Math.min(p.y, start.y), width: Math.abs(p.x - start.x), height: Math.abs(p.y - start.y) }; if (rect.width < 3 && rect.height < 3) { rect = null; m.hidden = true; return; } Object.assign(m.style, { left: rect.x + 'px', top: rect.y + 'px', width: rect.width + 'px', height: rect.height + 'px' }); m.hidden = false; };
        const end = async () => { v.removeEventListener('pointermove', move); v.removeEventListener('pointerup', end); m.hidden = true; D_.setTool('select'); await create(tool, start, rect); };
        v.addEventListener('pointermove', move); v.addEventListener('pointerup', end);
    }
    async function create(tool, start, rect) {
        const D_ = D(), z = D_.camera.zoom, w0 = D_.toWorld(rect ? { x: rect.x, y: rect.y } : start);
        const size = rect ? { width: Math.round(rect.width / z), height: Math.round(rect.height / z) } : DEFAULTS[tool] || { width: 100, height: 100 };
        const parent = tool === 'artboard' ? null : frameAt(rect ? { x: rect.x + 1, y: rect.y + 1 } : start);
        if (!parent && tool !== 'text') {
            const name = tool === 'artboard' ? (rect ? 'Artboard' : 'Desktop') : tool === 'rectangle' ? 'Rectangle' : 'Frame';
            const r = await D_.tool$('create_artboard', { name, styles: { width: size.width + 'px', height: size.height + 'px', left: Math.round(w0.x) + 'px', top: Math.round(w0.y) + 'px', backgroundColor: tool === 'rectangle' ? '#D9D9D9' : '#FFFFFF' } });
            await D_.tool$('finish_working_on_nodes', { nodeIds: [r.nodeId] }); await D_.reload(); return D_.select([r.nodeId]);
        }
        if (!parent) return D_.toast('Click in an artboard to add text.');
        const p = D_.N(parent), pr = D_.worldRect(parent), flex = (p.styles.display || (D_.isArtboard(p) ? 'flex' : '')).includes('flex');
        const place = flex ? '' : `position: absolute; left: ${Math.round(w0.x - pr.x)}px; top: ${Math.round(w0.y - pr.y)}px; `;
        const html = tool === 'text' ? `<div layer-name="Text" style="${place}font-size: 16px; line-height: 24px; color: #000000">Text</div>`
            : `<div layer-name="${tool === 'rectangle' ? 'Rectangle' : 'Frame'}" style="${place}width: ${size.width}px; height: ${size.height}px; flex-shrink: 0; ${tool === 'rectangle' ? 'background-color: #D9D9D9' : 'display: flex; flex-direction: column; background-color: #FFFFFF'}"></div>`;
        const r = await D_.tool$('write_html', { targetNodeId: parent, mode: 'insert-children', html });
        const art = D_.artboardOf(parent); await D_.tool$('finish_working_on_nodes', { nodeIds: [art.id] });
        await D_.reload(); await D_.select(r.createdNodeIds);
        if (tool === 'text') editText(r.createdNodeIds[0], true);
    }
    // Edit a Text node where it is: the element becomes editable; Enter (without Shift) or a click outside saves; Escape cancels.
    function editText(id, selectAll = true) {
        const D_ = D(), e = D_.elementOf(id), n = D_.N(id); if (!e || n.locked) return;
        const before = n.text; e.setAttribute('contenteditable', 'plaintext-only'); e.style.outline = '2px solid #3d8bff'; e.style.outlineOffset = '2px'; e.style.cursor = 'text'; e.focus();
        const range = document.createRange(); range.selectNodeContents(e); const s = e.getRootNode().getSelection ? e.getRootNode().getSelection() : window.getSelection(); s.removeAllRanges(); if (selectAll) s.addRange(range); else { range.collapse(false); s.addRange(range); }
        let done = false;
        const finish = async ok => {
            if (done) return; done = true; e.removeAttribute('contenteditable'); e.style.outline = ''; e.style.outlineOffset = ''; e.style.cursor = '';
            e.removeEventListener('keydown', key); e.removeEventListener('blur', blur);
            const text = e.innerText.replace(/\n$/, '');
            if (ok && text !== before) await D_.tool$('set_text_content', { updates: [{ nodeId: id, textContent: text }] }).then(() => D_.tool$('finish_working_on_nodes', { nodeIds: [D_.artboardOf(id).id] }));
            else { D_.hosts.get(D_.artboardOf(id).id).signature = null; D_.reload(); }
        };
        const key = ev => { ev.stopPropagation(); if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); finish(true); } if (ev.key === 'Escape') { ev.preventDefault(); finish(false); } };
        const blur = () => finish(true);
        e.addEventListener('keydown', key); e.addEventListener('blur', blur);
        e.addEventListener('pointerdown', ev => ev.stopPropagation(), { once: true });
    }
    // An image from this computer: it is sent to the server, which keeps it in the assets of the project.
    function pickImage() {
        const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml,image/avif' });
        input.onchange = async () => {
            const f = input.files[0]; if (!f) return; if (f.size > 15 * 1024 * 1024) return D().toast('Choose an image of 15 MB or less.');
            const data = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(f); });
            const D_ = D(), up = await fetch('/api/design/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: f.name, data }) }).then(r => r.json());
            if (up.error) return D_.toast(up.error);
            const size = await new Promise(r => { const img = new Image(); img.onload = () => r({ w: img.naturalWidth, h: img.naturalHeight }); img.onerror = () => r({ w: 400, h: 300 }); img.src = up.url; });
            const scale = Math.min(1, 800 / Math.max(size.w, size.h)), w = Math.round(size.w * scale), h = Math.round(size.h * scale);
            const sel = D_.selection()[0], target = sel && D_.N(sel).type === 'Frame' ? sel : null;
            const html = `<img layer-name="${f.name.replace(/[<>"&]/g, '')}" src="${up.url}" style="width: ${w}px; height: ${h}px; object-fit: cover; flex-shrink: 0">`;
            let ids;
            if (target) ids = (await D_.tool$('write_html', { targetNodeId: target, mode: 'insert-children', html })).createdNodeIds;
            else { const a = await D_.tool$('create_artboard', { name: f.name, styles: { width: w + 'px', height: h + 'px' } }); ids = (await D_.tool$('write_html', { targetNodeId: a.nodeId, mode: 'insert-children', html: html.replace(`width: ${w}px; height: ${h}px`, 'width: 100%; height: 100%') })).createdNodeIds; ids = [a.nodeId]; }
            await D_.tool$('finish_working_on_nodes', {}); await D_.reload(); D_.select(ids);
        };
        input.click();
    }
    // ⌘G puts the selection in a new flex frame at the place of the first layer; ⌘⇧G puts the children of a frame in its place.
    async function group(ungroup) {
        const D_ = D(), sel = D_.selection(); if (!sel.length) return;
        if (ungroup) {
            const g = D_.N(sel[0]); if (g.type !== 'Frame' || D_.isArtboard(g) || !g.children.length) return;
            const kids = [...g.children]; await D_.tool$('move_nodes', { moves: kids.map(id => ({ nodeId: id, before: g.id })) }); await D_.tool$('delete_nodes', { nodeIds: [g.id] }); await D_.reload(); return D_.select(kids);
        }
        const first = D_.N(sel[0]); if (D_.isArtboard(first)) return D_.toast('Select layers in an artboard to group them.');
        const parent = D_.N(first.parent), dir = parent.styles.flexDirection || (D_.isArtboard(parent) ? 'column' : 'row');
        const r = await D_.tool$('write_html', { targetNodeId: parent.id, mode: 'insert-children', html: `<div layer-name="Group" style="display: flex; flex-direction: ${dir.startsWith('row') ? 'row' : 'column'}; gap: ${parent.styles.gap || '0px'}"></div>` });
        const gid = r.createdNodeIds[0], order = parent.children.filter(id => sel.includes(id)).concat(sel.filter(id => !parent.children.includes(id)));
        await D_.tool$('move_nodes', { moves: [{ nodeId: gid, before: order[0] }, ...order.map(id => ({ nodeId: id, parentId: gid }))] });
        await D_.tool$('finish_working_on_nodes', {}); await D_.reload(); D_.select([gid]);
    }
    // Copy and paste use HTML: the server gives the HTML of the layers, and paste writes it with write_html.
    // It goes to the system clipboard too, so it pastes into another file or tab.
    let copied = null;
    async function clipboard(k, e) {
        const D_ = D(), sel = D_.selection();
        if (k === 'c' || k === 'x') {
            if (!sel.length) return; e.preventDefault();
            const r = await D_.command({ type: 'get_html', ids: sel }); copied = { html: r.result.html, artboards: r.result.artboards };
            try { await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([`<!--dsm-design:${copied.artboards ? 'artboards' : 'layers'}-->` + copied.html], { type: 'text/html' }), 'text/plain': new Blob([copied.html], { type: 'text/plain' }) })]); } catch {}
            if (k === 'x') { D_.S.file.selection = []; await D_.tool$('delete_nodes', { nodeIds: sel }); }
            return;
        }
        e.preventDefault();
        let html = null, artboards = false;
        try { for (const it of await navigator.clipboard.read()) { if (it.types.includes('text/html')) { html = await (await it.getType('text/html')).text(); break; } if (it.types.includes('text/plain')) { const t = await (await it.getType('text/plain')).text(); html = /^\s*</.test(t) ? t : `<div style="font-size: 16px">${t.replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c])}</div>`; } } } catch {}
        if (!html && copied) html = copied.html;
        if (!html) return;
        const mark = html.match(/<!--dsm-design:(artboards|layers)-->/); if (mark) artboards = mark[1] === 'artboards';
        html = html.replace(/^[\s\S]*?<body[^>]*>|<\/body>[\s\S]*$/gi, '').replace(/<meta[^>]*>/gi, '');
        const s0 = sel[0] && D_.N(sel[0]), target = artboards ? D_.page().rootId : s0 ? (s0.type === 'Frame' ? s0.id : s0.parent) : D_.N(D_.page().rootId).children[0];
        if (!target) return D_.toast('Add an artboard first.');
        const r = await D_.tool$('write_html', { targetNodeId: target, mode: 'insert-children', html });
        await D_.tool$('finish_working_on_nodes', {}); await D_.reload(); D_.select(r.createdNodeIds);
    }
    // Arrows: a free layer moves by 1px (10px with Shift); a layer in a flex layout moves to the place before or after its sibling.
    let nudgeTimer = null, pending = {};
    async function nudge(k, d) {
        const D_ = D(), sel = D_.selection(), dx = k === 'arrowleft' ? -d : k === 'arrowright' ? d : 0, dy = k === 'arrowup' ? -d : k === 'arrowdown' ? d : 0;
        const free = sel.filter(id => D_.isArtboard(D_.N(id)) || D_.N(id).styles.position === 'absolute');
        if (free.length) {
            for (const id of free) { const n = D_.N(id); n.styles.left = (D_.px(n.styles.left) + dx) + 'px'; n.styles.top = (D_.px(n.styles.top) + dy) + 'px'; pending[id] = { left: n.styles.left, top: n.styles.top }; const h = D_.hosts.get(id); if (h) { h.host.style.left = n.styles.left; h.host.style.top = n.styles.top; } else { const e = D_.elementOf(id); if (e) { e.style.left = n.styles.left; e.style.top = n.styles.top; } } }
            D_.drawOverlay(); clearTimeout(nudgeTimer);
            nudgeTimer = setTimeout(() => { const updates = Object.entries(pending).map(([id, styles]) => ({ nodeIds: [id], styles })); pending = {}; D_.tool$('update_styles', { updates }); }, 250);
            return;
        }
        if (sel.length !== 1) return;
        const n = D_.N(sel[0]), p = D_.N(n.parent), row = /^row/.test(p.styles.flexDirection || (D_.isArtboard(p) ? 'column' : 'row')), i = p.children.indexOf(n.id);
        const step = row ? Math.sign(dx) : Math.sign(dy); if (!step) return;
        const to = p.children[i + step]; if (!to) return;
        await D_.tool$('move_nodes', { moves: [step < 0 ? { nodeId: n.id, before: to } : { nodeId: n.id, after: to }] });
    }
    function renameArtboard(id) { const D_ = D(), h = D_.hosts.get(id); if (!h) return; D_.renameInline(h.label, D_.N(id).name, v => D_.tool$('rename_nodes', { updates: [{ nodeId: id, name: v }] })); }
    window.DesignTools = { startDraw, editText, pickImage, group, clipboard, nudge, renameArtboard };
})();
