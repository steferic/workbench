'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { execFileSync } = require('node:child_process');
const { sync, findCopy } = require('../tools/vendor');

function fixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-vendor-test-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const upstream = path.join(root, 'dsm'), project = path.join(root, 'project'), copy = path.join(project, 'packages/design-state-machine');
    const git = (...a) => execFileSync('git', a, { cwd: upstream }).toString().trim();
    const put = (dir, files) => { for (const [f, v] of Object.entries(files)) { const p = path.join(dir, f); if (v === null) fs.rmSync(p); else { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, v); } } };
    const commit = files => { put(upstream, files); git('add', '-A'); git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'c'); return git('rev-parse', 'HEAD'); };
    fs.mkdirSync(upstream, { recursive: true }); git('init', '-q');
    const lines = n => Array.from({ length: n }, (_, i) => 'line ' + i).join('\n') + '\n';
    const base = commit({ 'core/a.js': lines(20), 'core/b.js': 'b\n', 'core/gone.js': 'gone\n', 'core/edited.js': 'one\n', '.dsm/canvas.json': '{}\n' });
    put(copy, { 'core/a.js': lines(20).replace('line 2\n', 'line 2 local\n'), 'core/b.js': 'b\n', 'core/gone.js': 'gone\n', 'core/edited.js': 'one local\n', 'core/own.js': 'own\n', 'UPSTREAM.json': JSON.stringify({ baseCommit: base }) });
    return { upstream, project, copy, commit, lines, base };
}

test('a sync takes upstream changes, merges them with local edits and keeps the files of the copy', t => {
    const f = fixture(t);
    const target = f.commit({ 'core/a.js': f.lines(20).replace('line 15\n', 'line 15 upstream\n'), 'core/b.js': 'b2\n', 'core/gone.js': null, 'core/new.js': 'new\n', '.dsm/canvas.json': '{"x":1}\n' });
    assert.equal(findCopy(f.project), f.copy);
    const r = sync({ copy: f.copy, upstream: f.upstream });
    const read = n => fs.readFileSync(path.join(f.copy, n), 'utf8');
    assert.deepEqual([r.updated, r.merged, r.added, r.deleted, r.conflicts], [['core/b.js'], ['core/a.js'], ['core/new.js'], ['core/gone.js'], []]);
    assert.match(read('core/a.js'), /line 2 local\n[\s\S]*line 15 upstream\n/);
    assert.equal(read('core/edited.js'), 'one local\n'); assert.equal(read('core/own.js'), 'own\n');
    assert.ok(!fs.existsSync(path.join(f.copy, '.dsm/canvas.json')), 'an excluded path stays out of the copy');
    assert.equal(JSON.parse(read('UPSTREAM.json')).baseCommit, target);
    assert.equal(sync({ copy: f.copy, upstream: f.upstream }).updated.length, 0, 'a second run does nothing');
});

test('a conflict leaves the file and baseCommit as they were; a dry run writes nothing', t => {
    const f = fixture(t);
    f.commit({ 'core/edited.js': 'one upstream\n', 'core/b.js': 'b2\n' });
    const dry = sync({ copy: f.copy, upstream: f.upstream, dryRun: true });
    assert.deepEqual(dry.updated, ['core/b.js']); assert.equal(fs.readFileSync(path.join(f.copy, 'core/b.js'), 'utf8'), 'b\n');
    const r = sync({ copy: f.copy, upstream: f.upstream });
    assert.deepEqual(r.conflicts.map(c => c.file), ['core/edited.js']);
    assert.equal(fs.readFileSync(path.join(f.copy, 'core/edited.js'), 'utf8'), 'one local\n');
    assert.equal(JSON.parse(fs.readFileSync(path.join(f.copy, 'UPSTREAM.json'), 'utf8')).baseCommit, f.base);
    const kept = sync({ copy: f.copy, upstream: f.upstream, keep: ['core/edited.js'] });
    assert.deepEqual(kept.conflicts, []); assert.equal(fs.readFileSync(path.join(f.copy, 'core/edited.js'), 'utf8'), 'one local\n');
    assert.notEqual(JSON.parse(fs.readFileSync(path.join(f.copy, 'UPSTREAM.json'), 'utf8')).baseCommit, f.base);
});

test('the merge takes the same change on both sides of a minified line, and an insert that the copy already holds', () => {
    const { merge } = require('../tools/vendor'), B = Buffer.from;
    assert.equal(String(merge(B('<a><b><c><n>\n'), B('<a><c>\n'), B('<a><c><n>\n'))), '<a><b><c><n>\n');
    assert.equal(String(merge(B('x\nlocal\nnew\n'), B('x\n'), B('x\nnew\n'))), 'x\nlocal\nnew\n');
    assert.equal(merge(B('a;1;\n'), B('a;0;\n'), B('a;2;\n')), null);
});
