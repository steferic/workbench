// A project keeps its own devices (tools/sources.js): the DSM loads its components and kits, bundles its kits and Max
// hosts, runs its generators and its tests. The sample project (examples/project) has one device of each part.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const Sources = require('../tools/sources.js');

const ROOT = path.join(__dirname, '..'), SAMPLE = path.join(ROOT, 'examples', 'project');
const node = (code, env) => spawnSync(process.execPath, ['-e', code], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, DSM_TRACK_DIR: '', ...env } });

test('the manifest names the folders of the project; the DSM itself is not a project', () => {
    const p = Sources.project(SAMPLE);
    assert.equal(p.dirs.kits, path.join(SAMPLE, 'dsm/kits')); assert.equal(p.dirs.hostsMax, path.join(SAMPLE, 'dsm/hosts/max'));
    assert.equal(p.dirs.tests, path.join(SAMPLE, 'dsm/tests')); assert.equal(p.dirs.catalog, null);
    assert.equal(Sources.project(ROOT), null);
    const lists = Sources.lists(p);
    assert.ok(lists.kits.includes(path.join(SAMPLE, 'dsm/kits/sample-meter.js')) && lists.maxHosts.some(f => f.endsWith('hosts/max/sample-meter.js')));
    assert.ok(!Sources.lists(null).kits.some(f => f.startsWith(SAMPLE)), 'no project: the DSM\'s files only');
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'dsm-project-'));
    fs.mkdirSync(path.join(dir, '.dsm')); fs.writeFileSync(path.join(dir, '.dsm/project.json'), JSON.stringify({ schema: 'dsm-project-v2', kits: '../outside' }));
    assert.throws(() => Sources.project(dir), /outside the project/);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('with DSM_PROJECT the DSM loads the project\'s components and kits; without it, it does not', () => {
    const probe = "const D=require('./index.js');console.log(JSON.stringify([!!D.components['sample-meter'],!!D.sampleMeter,!!D.components.knob,D.project&&D.project.root]))";
    assert.deepEqual(JSON.parse(node(probe, { DSM_PROJECT: SAMPLE }).stdout), [true, true, true, SAMPLE]);
    assert.deepEqual(JSON.parse(node(probe, { DSM_PROJECT: '' }).stdout), [false, false, true, null]);
});

test('the Max bundle holds the project\'s kits, Max hosts and components', () => {
    const B = require('../adapters/max/tools/bundle.js'), vm = require('node:vm');
    const ctx = vm.createContext({ max: { getcolor: () => null }, post() {} });
    vm.runInContext(B.build(undefined, { project: Sources.project(SAMPLE) }), ctx);
    assert.ok(ctx.DSM.max.hosts['sample-meter'] && ctx.DSM.sampleMeter && ctx.DSM.components['sample-meter']);
    const plain = vm.createContext({ max: { getcolor: () => null }, post() {} });
    vm.runInContext(B.build(undefined, { project: null }), plain);
    assert.equal(plain.DSM.sampleMeter, undefined);
});

test('a project generator writes into the project, and verify checks it there', () => {
    const r = spawnSync('python3', [path.join(ROOT, 'tools/devgen/verify.py'), '--project', SAMPLE], { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /1 generated components checked/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(SAMPLE, 'dsm/components/sample-meter.json'))).source, 'dsm/devgen/sample-meter.py');
    assert.ok(!fs.existsSync(path.join(ROOT, 'components/sample-meter.json')), 'not into the DSM');
});

test('the runner runs the project\'s tests and the loops over its components', () => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'tools/test.js'), '--project', SAMPLE, '--list'], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /sample-meter\.test\.js/); assert.match(r.stdout, /completeness\.test\.js#0of/); assert.match(r.stdout, /model\.test\.js#0of/);
});
