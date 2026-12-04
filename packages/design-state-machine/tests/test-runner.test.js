// tools/test.js: the choice of test files for a component, and the names from changed paths.
const test = require('node:test');
const assert = require('node:assert/strict');
const { pick, fromChanged, closeNames, kitUsers } = require('../tools/test.js');

const files = [
    { file: 'completeness.test.js', text: 'DSM.components' },
    { file: 'model.test.js', text: 'DSM.components' },
    { file: 'risograph-node.test.js', text: 'nothing' },
    { file: 'quoted.test.js', text: "DSM.components['risograph']" },
    { file: 'path.test.js', text: "require('../adapters/web/stage/hosts/risograph.js')" },
    { file: 'json.test.js', text: 'read components/risograph.json' },
    { file: 'longer.test.js', text: 'risographic and risograph-neu and risograph_x' },
    { file: 'other.test.js', text: 'datamosh' },
];

test('pick takes the loop files, the files that mention the name, and the files that start with it', () => {
    assert.deepEqual(pick(['risograph'], files), [
        'completeness.test.js', 'json.test.js', 'model.test.js', 'path.test.js', 'quoted.test.js', 'risograph-node.test.js',
    ]);
});

test('pick does not take a file that names a longer name only', () => {
    assert.ok(!pick(['risograph'], files).includes('longer.test.js'));
    assert.ok(pick(['datamosh'], files).includes('other.test.js'));
    assert.deepEqual(pick(['send-button'], files), ['completeness.test.js', 'model.test.js']);
});

test('fromChanged maps changed paths to component names, tests and shared files', () => {
    const r = fromChanged([
        'components/risograph.json', 'adapters/web/stage/hosts/chemset.js',
        'tools/devgen/devices/euclid.py', 'tests/canvas.test.js', 'core/explore.js', 'kits/camera-node/nodekit.js',
        'docs/spec.md', 'tests/fixtures/a.json',
    ]);
    assert.deepEqual(r.names, ['risograph', 'chemset', 'euclid']);
    assert.deepEqual(r.tests, ['canvas.test.js']);
    assert.deepEqual(r.shared, ['core/explore.js', 'kits/camera-node/nodekit.js']);
});

test('closeNames lists names near a wrong name', () => {
    assert.deepEqual(closeNames('risograf', ['risograph', 'datamosh', 'toggle']), ['risograph']);
    assert.deepEqual(closeNames('datamosh', ['datamosh-neu', 'toggle']), ['datamosh-neu']);
});

// Small files in place of the repo: a kit that two hosts use, a kit that another kit uses, a device kit, a shared kit
const kitFiles = [
    { path: 'kits/camera-node/tone.js', text: 'DSM.toneDisplay = { marks };' },
    { path: 'kits/camera-node/stage.js', text: 'DSM.stage = {};' },
    { path: 'kits/camera-node/object.js', text: 'DSM.objectNodes = { draw: () => DSM.stage };' },
    { path: 'kits/camera-node/unused.js', text: 'DSM.nothing = {};' },
    { path: 'kits/audio-device/lfocluster.js', text: 'DSM.lfocluster = {};' },
    { path: 'adapters/web/stage/hosts/thermal.js', text: 'display: () => DSM.toneDisplay.marks()' },
    { path: 'adapters/web/stage/hosts/shader-sepia.js', text: 'DSM.toneDisplay.marks()' },
    { path: 'adapters/web/stage/hosts/_camera-node.js', text: 'DSM.toneDisplay' },
    { path: 'adapters/web/stage/hosts/model3d.js', text: 'DSM.objectNodes.draw()' },
    { path: 'tests/tone.test.js', text: "require('../kits/camera-node/tone.js')" },
    { path: 'tests/other.test.js', text: 'nothing here' },
];

test('kitUsers maps a kit file to the devices and nodes that use it, through other kits', () => {
    assert.deepEqual(kitUsers('kits/camera-node/tone.js', kitFiles), { names: ['shader-sepia', 'thermal'], tests: ['tone.test.js'] });
    assert.deepEqual(kitUsers('kits/camera-node/stage.js', kitFiles).names, ['model3d']);
    assert.deepEqual(kitUsers('kits/audio-device/lfocluster.js', kitFiles).names, ['lfocluster']);
    // A shared kit file and a kit file that nothing uses give the full run
    assert.equal(kitUsers('kits/camera-node/nodekit.js', kitFiles), null);
    assert.equal(kitUsers('kits/audio-device/compose.js', kitFiles), null);
    assert.equal(kitUsers('kits/camera-node/unused.js', kitFiles), null);
});

test('fromChanged gives the users of a changed kit file, and keeps a shared kit file shared', () => {
    const r = fromChanged(['kits/camera-node/tone.js', 'kits/camera-node/nodekit.js'], kitFiles);
    assert.deepEqual(r.names, ['shader-sepia', 'thermal']);
    assert.deepEqual(r.tests, ['tone.test.js']);
    assert.deepEqual(r.shared, ['kits/camera-node/nodekit.js']);
    assert.deepEqual(Object.keys(r.kits), ['kits/camera-node/tone.js']);
});
