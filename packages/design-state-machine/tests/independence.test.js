// The DSM names no project: a project keeps its own devices and nodes (docs/projects.md), and the DSM gives the
// engine, the adapters, the tools and the shared widgets. So no file of the DSM names a project's repository or a path
// on one machine, and every path that a file names in the folders of devices, kits, hosts and generators is a file of
// the DSM. The adapter kinds of a manifest ("m4l-devices", "camera-app") are platforms, not projects: they may appear.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const TEXT = /\.(js|mjs|cjs|json|py|md|css|html|txt|ya?ml)$/;
// The sample project is a project; the runner's own test names paths that are only text in it.
const SKIP = [/^examples\//, /^tests\/test-runner\.test\.js$/, /^tests\/independence\.test\.js$/];
const files = execSync('git ls-files -co --exclude-standard', { cwd: ROOT, encoding: 'utf8' }).split('\n')
    .filter(f => f && TEXT.test(f) && !SKIP.some(r => r.test(f)) && fs.existsSync(path.join(ROOT, f)));

test('no file names a project repository or a path on one machine', () => {
    const NAMES = /remotion|~\/Code\/|\/Users\/[a-z]+\/|\.\.\/m4l-devices|m4l-devices\//i;
    const found = [];
    for (const f of files) {
        fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').forEach((line, i) => { if (NAMES.test(line)) found.push(`${f}:${i + 1}: ${line.trim().slice(0, 100)}`); });
    }
    assert.deepEqual(found, []);
});

// The tests are not read here: a fixture names files of a project that it makes, and a test of a missing file fails anyway.
test('every path that a file names in the folders of devices, kits, hosts and generators is a file of the DSM', () => {
    const PATHS = /(?<![\w/.-])(kits\/(?:audio-device|camera-node)\/[\w.-]+\.(?:js|json)|adapters\/(?:max|web\/stage)\/hosts\/[\w.-]+\.js|tools\/devgen\/(?:devices|decl)\/[\w.-]+\.(?:py|json)|tools\/camera-nodes\/[\w.-]*|data\/[\w.-]+\.json|components\/[\w-]+\.json)\b/g;
    const missing = [];
    for (const f of files.filter(f => !f.startsWith('tests/'))) {
        const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
        for (const m of text.matchAll(PATHS)) if (!fs.existsSync(path.join(ROOT, m[1]))) missing.push(`${f}: ${m[1]}`);
    }
    assert.deepEqual([...new Set(missing)], []);
});
