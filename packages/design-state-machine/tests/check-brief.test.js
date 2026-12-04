const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { formatBrief, formatResult, cut } = require('../tools/check.js');

const TOOL = path.join(__dirname, '..', 'tools', 'check.js');

test('--brief prints 1 line for a component that passes, and exits 0', () => {
    const out = execFileSync(process.execPath, [TOOL, 'send-button', '--brief'], { encoding: 'utf8' });
    const lines = out.trim().split('\n');
    assert.equal(lines[0], 'ok send-button');
    for (const l of lines.slice(1)) { assert.match(l, /^ {2}\d+ warnings?: /); }
});

test('--brief prints 1 cut line for each error, and exits 1', () => {
    let status = 0, out = '';
    try { execFileSync(process.execPath, [TOOL, 'no-such-component', '--brief'], { encoding: 'utf8' }); } catch (e) { status = e.status; out = e.stdout; }
    assert.equal(status, 1);
    assert.match(out, /^FAIL no-such-component: 1 error\n {2}no-file: .* -> Check the name\.\n$/);
});

const long = 'x'.repeat(3000);
const failing = {
    name: 'demo',
    errors: [
        { code: 'unreached', message: 'The state a.b is not reachable.', fix: 'Add a transition.' },
        { code: 'contrast', part: 'label', message: long, fix: 'Use another role.' }
    ],
    warnings: [
        { code: 'twin-states', message: long, fix: 'Check it.' },
        { code: 'twin-states', message: long, fix: 'Check it.' },
        { code: 'motion-dead', message: 'The rule matches no transition.', fix: 'Delete it.' }
    ]
};

test('formatBrief gives a status line, 1 line of 200 characters or fewer for each error, and 1 line of warning counts', () => {
    const lines = formatBrief(failing).split('\n');
    assert.deepEqual(lines.length, 4);
    assert.equal(lines[0], 'FAIL demo: 2 errors');
    assert.equal(lines[1], '  unreached: The state a.b is not reachable. -> Add a transition.');
    assert.match(lines[2], /^ {2}contrast label: x+… \(\d+ more\)$/);
    assert.equal(lines[2].length, 200);
    assert.equal(lines[3], '  3 warnings: twin-states x2, motion-dead x1');
});

test('the default output cuts a long warning to 400 characters, but keeps each error in full', () => {
    const out = formatResult(failing);
    const warns = out.split('\n').filter(l => l.startsWith('  warn  '));
    assert.equal(warns.length, 3);
    assert.equal(warns[0].length, 400);
    assert.match(warns[0], /… \(\d+ more\)$/);
    assert.ok(out.includes(long), 'an error message is not cut');
});

test('cut keeps a short text and counts the characters that it removes', () => {
    assert.equal(cut('abc', 10), 'abc');
    const c = cut('y'.repeat(1000), 100);
    assert.equal(c.length, 100);
    const n = Number(c.match(/\((\d+) more\)$/)[1]);
    assert.equal(c.indexOf('…') + n, 1000);
});

test('--theme=<name> and --themes test the contrast in more themes, and 1 line for each theme counts the components that fail', () => {
    const { themesOf, formatThemes, checkFile } = require('../tools/check.js'), DSM = require('../index.js');
    assert.equal(themesOf(['toggle', '--brief']), null);
    assert.deepEqual(Object.keys(themesOf(['--theme=light', '--theme=ember'])), ['light', 'ember']);
    assert.deepEqual(Object.keys(themesOf(['--themes'])), Object.keys(DSM.tokens.themes));
    assert.throws(() => themesOf(['--theme=nope']), /There is no theme nope\. The themes are: /);
    const grey = Object.fromEntries(Object.keys(DSM.tokens.roles.roles).map(r => [r, '#777777']));
    const themes = { midnight: DSM.tokens.themes.midnight.roles, grey };
    const results = ['toggle', 'action'].map(name => checkFile(name, undefined, { themes }));
    assert.ok(results.every(r => r.errors.length && r.errors.every(e => e.theme === 'grey')));
    assert.equal(formatThemes(results, themes), 'theme midnight: 0 of 2 components fail\ntheme grey: 2 of 2 components fail (toggle, action)');
    let status = 0, out = '';
    try { execFileSync(process.execPath, [TOOL, 'toggle', '--theme=nope'], { encoding: 'utf8', stdio: 'pipe' }); } catch (e) { status = e.status; out = e.stderr; }
    assert.equal(status, 1); assert.match(out, /There is no theme nope/);
    assert.match(execFileSync(process.execPath, [TOOL, 'toggle', '--brief', '--theme=midnight'], { encoding: 'utf8' }), /^ok toggle\n(.*\n)?theme midnight: 0 of 1 components fail\n$/);
});

