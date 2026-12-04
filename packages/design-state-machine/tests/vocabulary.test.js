'use strict';
// The vocabulary of a project: base roles, kit roles, and the roles, themes and components of a project.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const DSM = require('../index');
const vocabulary = require('../tokens/vocabulary.js');
const { useProject, projectArg } = require('../tools/project.js');

function project(t, manifest, files) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-project-'));
    t.after(() => { fs.rmSync(root, { recursive: true, force: true }); DSM.useVocabulary(); });
    fs.mkdirSync(path.join(root, '.dsm'));
    fs.writeFileSync(path.join(root, '.dsm/project.json'), JSON.stringify(manifest));
    for (const [rel, body] of Object.entries(files || {})) {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), JSON.stringify(body));
    }
    return root;
}

const success = { schema: 'dsm-roles-v1', roles: { 'feedback.success': { use: 'A task that ended well', fallback: '#2E7D32' } }, contrast: [{ fg: 'feedback.success', bg: 'surface.device', min: 3, use: 'a success mark' }] };

test('the default vocabulary is the base roles and the roles of every kit', () => {
    const v = vocabulary.load();
    assert.ok(vocabulary.kits().includes('audio-device'));
    assert.deepEqual(Object.keys(v.roles.roles).sort(), Object.keys(DSM.tokens.roles.roles).sort());
    assert.ok(v.roles.roles['signal.primary'], 'the audio kit adds its roles');
    // Every bundled theme gives a colour to every role.
    for (const [name, theme] of Object.entries(v.themes)) { assert.deepEqual(vocabulary.themeGaps(v, theme).missing, [], name); }
});

test('a project can leave the kits out, and then it has only the base roles', () => {
    const v = vocabulary.load({ kits: [] });
    assert.equal(v.roles.roles['signal.primary'], undefined);
    assert.ok(v.roles.roles['text.surface']);
    assert.ok(v.roles.contrast.every(c => v.roles.roles[c.fg] && v.roles.roles[c.bg]), 'no contrast pair names a role of a kit that is left out');
});

test('a project adds roles and themes, and a role defined twice is an error', t => {
    const root = project(t, { schema: 'dsm-project-v1', adapter: 'web', vocabulary: { kits: [], roles: 'design/roles.json', themes: 'design/themes' } }, {
        'design/roles.json': success,
        'design/themes/brand.json': { schema: 'dsm-theme-v1', name: 'brand', roles: { 'feedback.success': '#1B5E20' } }
    });
    const v = vocabulary.load({ project: root });
    assert.equal(v.roles.roles['feedback.success'].fallback, '#2E7D32');
    assert.equal(v.roles.roles['signal.primary'], undefined);
    assert.ok(v.themes.brand && v.themes.light, 'the project theme joins the base themes');
    assert.ok(vocabulary.themeGaps(v, v.themes.brand).missing.includes('text.surface'));
    fs.writeFileSync(path.join(root, 'design/roles.json'), JSON.stringify({ roles: { 'text.surface': { use: 'x', fallback: '#000' } } }));
    assert.throws(() => vocabulary.load({ project: root }), /text.surface .* already defined/);
});

test('replace keeps only the files of the project, and a path outside the project is refused', t => {
    const root = project(t, { schema: 'dsm-project-v1', adapter: 'web', vocabulary: { replace: true, roles: 'roles.json' } }, { 'roles.json': success });
    assert.deepEqual(Object.keys(vocabulary.load({ project: root }).roles.roles), ['feedback.success']);
    const out = project(t, { schema: 'dsm-project-v1', adapter: 'web', vocabulary: { roles: '../roles.json' } });
    assert.throws(() => vocabulary.load({ project: out }), /outside the project/);
});

test('the check of a project uses its vocabulary and its components', t => {
    const button = JSON.parse(fs.readFileSync(path.join(__dirname, '../components/send-button.json'), 'utf8'));
    button.name = 'save-button';
    button.look.push({ when: 'job.sending', part: 'spinner', set: { fill: 'feedback.success' } });
    const root = project(t, { schema: 'dsm-project-v1', adapter: 'web', components: 'ui', vocabulary: { roles: 'design/roles.json' } }, {
        'design/roles.json': success, 'ui/save-button.json': button
    });
    assert.deepEqual(projectArg(['a', '--project', root, '--json']), { project: root, rest: ['a', '--json'] });
    const unknown = DSM.component.validate(button, { roles: DSM.tokens.roles.roles, motion: DSM.tokens.motion.tokens });
    assert.ok(unknown.some(p => /feedback.success/.test(p)), 'without the project the role is unknown');
    const check = require('../tools/check.js');
    const { componentsDir } = useProject(DSM, root);
    assert.equal(componentsDir, path.join(root, 'ui'));
    assert.ok(DSM.components['save-button']);
    const r = check.checkFile('save-button', componentsDir);
    assert.deepEqual(r.errors, []);
});

test('the canvas opens a web project with its vocabulary', t => {
    const root = project(t, { schema: 'dsm-project-v1', adapter: 'web', vocabulary: { roles: 'design/roles.json' } }, { 'design/roles.json': success });
    const { Store } = require('../adapters/canvas/store');
    const s = new Store(root);
    assert.equal(s.project.adapter, 'web');
    assert.deepEqual(s.m4l, []);
    assert.ok(DSM.tokens.roles.roles['feedback.success']);
});
