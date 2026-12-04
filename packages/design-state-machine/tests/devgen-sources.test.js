'use strict';
// A generated component is what the script in its "source" writes: a hand edit
// of the JSON would be lost at the next generation (tools/devgen/verify.py).
const test = require('node:test'), assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process'), path = require('node:path');
test('each generated component equals the output of its source script', () => {
    const r = spawnSync('python3', [path.join(__dirname, '../tools/devgen/verify.py')], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
});
