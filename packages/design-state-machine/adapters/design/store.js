'use strict';
// The design files of a project, in .dsm/design/<fileId>.json, and their images in .dsm/design/assets/.
// Each change goes through mutate(): it works on a copy, saves the file through a temporary file, keeps an undo step and tells the listeners.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const M = require('./model.js');

const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif' };
const UNDO_DEPTH = 60;

class DesignStore {
    constructor(root) {
        this.root = path.resolve(root); this.dir = path.join(this.root, '.dsm/design'); this.assets = path.join(this.dir, 'assets');
        this.files = new Map(); this.history = new Map(); this.listeners = new Set(); this.open = []; this.activeFileId = null;
        if (fs.existsSync(this.dir)) for (const f of fs.readdirSync(this.dir).filter(f => f.endsWith('.json') && f !== 'workspace.json')) {
            const file = JSON.parse(fs.readFileSync(path.join(this.dir, f), 'utf8'));
            if (file.schema === 'dsm-design-file-v1' && f === file.id + '.json') { file.working = []; this.files.set(file.id, file); }
        }
        const ws = this.read(path.join(this.dir, 'workspace.json'));
        this.open = (ws?.open || []).filter(id => this.files.has(id)); this.activeFileId = this.files.has(ws?.active) ? ws.active : null;
        if (!this.files.size) { const f = M.emptyFile(this.newFileId(), 'Untitled'); this.files.set(f.id, f); this.save(f); }
        if (!this.activeFileId) this.activeFileId = [...this.files.values()].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))[0].id;
        if (!this.open.includes(this.activeFileId)) this.open.push(this.activeFileId);
    }
    read(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
    newFileId() { let id; do id = 'F' + crypto.randomBytes(4).toString('hex').toUpperCase(); while (this.files.has(id)); return id; }
    write(file, content) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + '.tmp', content); fs.renameSync(file + '.tmp', file); }
    save(file) { const { working, ...stored } = file; this.write(path.join(this.dir, file.id + '.json'), JSON.stringify(stored, null, 1) + '\n'); }
    saveWorkspace() { this.write(path.join(this.dir, 'workspace.json'), JSON.stringify({ open: this.open, active: this.activeFileId }, null, 2) + '\n'); }
    notify(file, kind = 'change') { for (const l of this.listeners) l({ fileId: file.id, revision: file.revision, kind }); }

    // The file that a tool works on: the one it names, else the one that the person looks at.
    file(fileId) {
        if (fileId === undefined || fileId === null || fileId === '') return this.files.get(this.activeFileId);
        const id = String(fileId).match(/F[0-9A-F]{8}/)?.[0] || fileId, f = this.files.get(id);
        if (!f) throw new Error(`File ${fileId} does not exist. Call list_resources to see the files.`);
        return f;
    }
    tokensHash(file) { return crypto.createHash('sha1').update(JSON.stringify(file.tokens)).digest('hex').slice(0, 10); }
    header(file) { return { fileId: file.id, fileName: file.name, tokensContentHash: this.tokensHash(file) }; }

    // fn gets a copy of the file. If fn throws, nothing changes. It returns what fn returns.
    mutate(fileId, fn, { undoable = true, kind = 'change' } = {}) {
        const file = this.file(fileId), draft = M.clone(file);
        const result = fn(draft);
        draft.revision = file.revision + 1; draft.updatedAt = new Date().toISOString();
        this.save(draft); this.files.set(draft.id, draft);
        if (undoable) { const h = this.historyOf(draft.id); h.past.push(file); if (h.past.length > UNDO_DEPTH) h.past.shift(); h.future = []; }
        this.notify(draft, kind);
        return result;
    }
    historyOf(id) { if (!this.history.has(id)) this.history.set(id, { past: [], future: [] }); return this.history.get(id); }
    undo(fileId, redo = false) {
        const file = this.file(fileId), h = this.historyOf(file.id), from = redo ? h.future : h.past, to = redo ? h.past : h.future;
        if (!from.length) throw new Error('Nothing to ' + (redo ? 'redo' : 'undo'));
        const restored = M.clone(from.pop()); to.push(file);
        restored.revision = file.revision + 1; restored.working = file.working; restored.activePageId = restored.pages.some(p => p.id === file.activePageId) ? file.activePageId : restored.activePageId;
        this.save(restored); this.files.set(restored.id, restored); this.notify(restored);
        return { revision: restored.revision };
    }
    // A change that is not a design edit (the working indicators, the selection, the active page): no undo step.
    touch(fileId, fn) { const file = this.file(fileId); const r = fn(file); file.revision += 1; if (fn.persist) this.save(file); this.notify(file, 'view'); return r; }

    list() {
        const files = [...this.files.values()].map(f => ({ type: 'file', id: f.id, name: f.name, open: this.open.includes(f.id), active: f.id === this.activeFileId, updatedAt: f.updatedAt || null }));
        return files.sort((a, b) => (b.open - a.open) || (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    }
    create({ name, cloneFileId } = {}) {
        const id = this.newFileId(), file = cloneFileId ? { ...M.clone(this.file(cloneFileId)), id, revision: 0, working: [] } : M.emptyFile(id, 'Untitled');
        file.name = String(name || (cloneFileId ? file.name + ' copy' : 'Untitled')).trim().slice(0, 500) || 'Untitled'; file.updatedAt = new Date().toISOString();
        this.files.set(id, file); this.save(file); this.notify(file, 'files');
        return file;
    }
    openFile(fileId, pageId) {
        const file = this.file(fileId), already = this.open.includes(file.id);
        if (!already) this.open.push(file.id);
        if (!already && pageId && file.pages.some(p => p.id === pageId && p.type === 'page')) file.activePageId = pageId;
        this.activeFileId = file.id; this.saveWorkspace(); this.notify(file, 'files');
        return file;
    }
    closeFile(fileId) {
        const file = this.file(fileId); this.open = this.open.filter(id => id !== file.id);
        if (this.activeFileId === file.id) this.activeFileId = this.open[this.open.length - 1] || [...this.files.keys()][0];
        if (!this.open.includes(this.activeFileId)) this.open.push(this.activeFileId);
        this.saveWorkspace(); this.notify(file, 'files');
    }
    rename(resourceId, name) {
        const n = String(name ?? '').trim().slice(0, 500);
        if (n) this.mutate(resourceId, f => { f.name = n; }, { kind: 'files' });
        return { name: this.file(resourceId).name, type: 'file' };
    }

    // A local image (an absolute path, file:// or paper-asset://) is copied into the assets folder: the design keeps working when the source moves.
    importAsset(src) {
        const s = String(src || '').trim();
        if (/^(https?:|data:image\/)/i.test(s) || s.startsWith('/api/design/assets/')) return s;
        if (/^paper-gen:/i.test(s)) throw new Error('AI image generation (paper-gen://) is not available in DSM Design. Use a solid fill, an SVG shape or a local image.');
        const local = s.replace(/^paper-asset:\/\//i, '').replace(/^file:\/\//i, '');
        if (!path.isAbsolute(local)) throw new Error(`Image source "${s}" is not an absolute path or an http(s) URL`);
        const ext = path.extname(local).slice(1).toLowerCase();
        if (!IMAGE_TYPES[ext]) throw new Error(`"${local}" is not an image (${Object.keys(IMAGE_TYPES).join(', ')})`);
        if (!fs.existsSync(local)) throw new Error(`Image "${local}" does not exist`);
        return this.importData(fs.readFileSync(local), ext);
    }
    importData(data, ext) {
        ext = ext === 'jpeg' ? 'jpg' : ext; if (!IMAGE_TYPES[ext]) throw new Error('Not an image type: ' + ext);
        if (ext === 'svg' && /<script|\son\w+\s*=|javascript:/i.test(data.toString('utf8'))) throw new Error('The SVG holds a script. Remove it first.');
        const name = crypto.createHash('sha1').update(data).digest('hex').slice(0, 16) + '.' + ext;
        if (!fs.existsSync(path.join(this.assets, name))) this.write(path.join(this.assets, name), data);
        return '/api/design/assets/' + name;
    }
    asset(name) {
        if (!/^[0-9a-f]{16}\.[a-z]+$/.test(name)) throw new Error('Unknown asset');
        const file = path.join(this.assets, name); if (!fs.existsSync(file)) throw new Error('Unknown asset');
        return { data: fs.readFileSync(file), type: IMAGE_TYPES[path.extname(name).slice(1)] };
    }
    assetPath(url) { const m = String(url).match(/^\/api\/design\/assets\/([0-9a-f]{16}\.[a-z]+)$/); return m ? path.join(this.assets, m[1]) : null; }
}
module.exports = { DesignStore, IMAGE_TYPES };
