#!/usr/bin/env node
'use strict';
// Bring a copy of the DSM in another project (for example zeta-studio/packages/design-state-machine) up to a commit of this repo.
// The copy's UPSTREAM.json names the commit of the last sync (baseCommit). For each file that changed upstream since then:
// a copy file with no local edit takes the new version; a copy file with a local edit gets a 3-way merge (git merge-file).
// A merge with a conflict changes nothing in that file and keeps baseCommit, so a second run after the fix is safe.
// After a person merges a conflict by hand, --keep <file> keeps the copy's file as it is.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { execFileSync, spawnSync } = require('node:child_process');

const EXCLUDE = ['.dsm/', 'visual-patterns/', 'CLAUDE.md', 'AGENTS.local.md', 'CLAUDE.local.md', 'package-lock.json', 'UPSTREAM.json'];

function findCopy(dir) {
    for (const d of [dir, path.join(dir, 'packages/design-state-machine')]) if (fs.existsSync(path.join(d, 'UPSTREAM.json'))) return d;
    throw new Error(`No UPSTREAM.json in ${dir} or in ${path.join(dir, 'packages/design-state-machine')}`);
}

function sync({ copy, upstream, rev = 'HEAD', dryRun = false, keep = [] }) {
    const git = (...args) => execFileSync('git', args, { cwd: upstream, maxBuffer: 1 << 28 });
    const show = (commit, file) => { try { return execFileSync('git', ['show', `${commit}:${file}`], { cwd: upstream, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; } };
    const manifestFile = path.join(copy, 'UPSTREAM.json'), manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    if (!manifest.baseCommit) throw new Error('UPSTREAM.json has no baseCommit');
    const base = git('rev-parse', manifest.baseCommit + '^{commit}').toString().trim(), target = git('rev-parse', rev + '^{commit}').toString().trim();
    const exclude = manifest.exclude || EXCLUDE, managed = f => !exclude.some(e => e.endsWith('/') ? f.startsWith(e) : f === e);
    const report = { base, target, updated: [], merged: [], added: [], deleted: [], kept: [], conflicts: [] };
    if (base === target) return report;
    const changes = git('diff', '--no-renames', '--name-status', '-z', base, target).toString().split('\0').filter(Boolean);
    for (let i = 0; i < changes.length; i += 2) {
        const status = changes[i], file = changes[i + 1];
        if (!managed(file)) continue;
        const where = path.join(copy, file), C = fs.existsSync(where) ? fs.readFileSync(where) : null;
        const B = show(base, file), U = show(target, file), same = (a, b) => a && b && Buffer.compare(a, b) === 0;
        const write = (content, list) => { report[list].push(file); if (dryRun) return; if (content === null) fs.rmSync(where, { force: true }); else { fs.mkdirSync(path.dirname(where), { recursive: true }); fs.writeFileSync(where, content); } };
        if (status === 'D') {
            if (C === null) continue;
            if (same(C, B)) write(null, 'deleted'); else report.conflicts.push({ file, why: 'deleted upstream, edited in the copy' });
        } else if (C === null) {
            if (status === 'A') write(U, 'added'); else report.conflicts.push({ file, why: 'changed upstream, deleted in the copy' });
        } else if (same(C, U)) report.kept.push(file);
        else if (same(C, B)) write(U, 'updated');
        else if (B === null) report.conflicts.push({ file, why: 'added upstream, and the copy has a different file' });
        else {
            const merged = merge(C, B, U);
            if (merged === null) { if (keep.includes(file)) report.kept.push(file); else report.conflicts.push({ file, why: 'edited upstream and in the copy; the edits overlap' }); }
            else if (same(merged, C)) report.kept.push(file);
            else write(merged, 'merged');
        }
    }
    if (!dryRun && !report.conflicts.length) {
        manifest.baseCommit = target; manifest.syncDate = new Date().toISOString().slice(0, 10);
        fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
    }
    return report;
}

// A 3-way merge of buffers. It returns null on a conflict or for a binary file.
// A minified file holds many edits on 1 line, so a conflict gets a second merge with smaller pieces: a piece ends after ; { } > , or a line end.
const SEP = '\u001e';
const split = s => (s.match(/[^;{}>,\n]*[;{}>,\n]|[^;{}>,\n]+$/g) || []).map(t => t.endsWith('\n') ? t.slice(0, -1) + SEP : t).join('\n') + '\n';
const unsplit = s => s.slice(0, -1).split('\n').map(t => t.endsWith(SEP) ? t.slice(0, -1) + '\n' : t).join('');
function merge(mine, base, theirs) {
    if ([mine, base, theirs].some(b => b.includes(0))) return null;
    const lines = mergeLines(mine, base, theirs);
    if (lines !== null) return lines;
    const texts = [mine, base, theirs].map(b => b.toString('utf8'));
    if (texts.some(t => t.includes(SEP))) return null;
    const pieces = mergeLines(...texts.map(t => Buffer.from(split(t))));
    return pieces === null ? null : Buffer.from(unsplit(pieces.toString('utf8')));
}
// Both sides inserted lines at the same place (the base of the conflict is empty), and one insert holds the other: keep the larger one.
// This happens when the copy took an upstream change by hand next to its own edits. Any other conflict stays a conflict.
function resolve(text) {
    const out = [], lines = text.split(/(?<=\n)/);
    for (let i = 0; i < lines.length; i++) {
        if (lines[i] !== '<<<<<<< mine\n') { out.push(lines[i]); continue; }
        const part = { mine: [], base: [], theirs: [] }; let at = 'mine';
        for (i++; i < lines.length && lines[i] !== '>>>>>>> theirs\n'; i++) {
            if (lines[i] === '||||||| base\n') at = 'base'; else if (lines[i] === '=======\n') at = 'theirs'; else part[at].push(lines[i]);
        }
        if (i >= lines.length || part.base.length) return null;
        const [m, t] = [part.mine.join(''), part.theirs.join('')];
        if (m.includes(t)) out.push(m); else if (t.includes(m)) out.push(t); else return null;
    }
    return Buffer.from(out.join(''));
}
function mergeLines(mine, base, theirs) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-vendor-')), file = n => path.join(dir, n);
    try {
        fs.writeFileSync(file('mine'), mine); fs.writeFileSync(file('base'), base); fs.writeFileSync(file('theirs'), theirs);
        const r = spawnSync('git', ['merge-file', '-p', '--diff3', '-L', 'mine', '-L', 'base', '-L', 'theirs', file('mine'), file('base'), file('theirs')], { maxBuffer: 1 << 28 });
        return r.status === 0 ? r.stdout : r.status > 0 ? resolve(r.stdout.toString('utf8')) : null;
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

module.exports = { sync, findCopy, merge };

if (require.main === module) {
    const args = process.argv.slice(2), flag = n => { const i = args.indexOf(n); return i < 0 ? undefined : args.splice(i, 2)[1]; };
    const dryRun = args.includes('--dry-run'); if (dryRun) args.splice(args.indexOf('--dry-run'), 1);
    const keep = []; for (let k; (k = flag('--keep'));) keep.push(k);
    const rev = flag('--rev') || 'HEAD', dir = args[0];
    if (!dir) { console.error('Use: npm run vendor -- <project or copy directory> [--rev <commit>] [--keep <file>]... [--dry-run]'); process.exit(2); }
    const copy = findCopy(path.resolve(dir)), r = sync({ copy, upstream: path.join(__dirname, '..'), rev, dryRun, keep });
    const short = s => s.slice(0, 7);
    console.log(`${dryRun ? 'Dry run: ' : ''}${copy}\n${short(r.base)} → ${short(r.target)}${r.base === r.target ? ' (already up to date)' : ''}`);
    for (const key of ['updated', 'merged', 'added', 'deleted']) if (r[key].length) console.log(`${key} (${r[key].length}):\n  ${r[key].join('\n  ')}`);
    if (r.kept.length) console.log(`already the same (${r.kept.length})`);
    if (r.conflicts.length) {
        console.log(`conflicts (${r.conflicts.length}); these files did not change, and baseCommit stays at ${short(r.base)}:`);
        for (const c of r.conflicts) console.log(`  ${c.file}: ${c.why}`);
        console.log('Merge the upstream change into each file by hand, then run again with --keep <file> for each one.');
        process.exit(1);
    }
    if (!dryRun && r.base !== r.target) console.log(`UPSTREAM.json: baseCommit is now ${short(r.target)}. Run the tests of the copy.`);
}
