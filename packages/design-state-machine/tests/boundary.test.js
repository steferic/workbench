// The core, the tokens, the components and the kits must not know any
// platform. If a platform name appears here, it belongs in an adapter.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const NEUTRAL = ['core', 'tokens', 'components', 'kits'];
const FORBIDDEN = [
    /\bmgraphics\b/, /\bLiveAPI\b/, /\blive\.[a-z]/, /\blive_[a-z]/, /\bthemecolor\b/,
    /\boutlet\s*\(/, /\bpost\s*\(/, /\bmax\.[a-z]/, /\bjsui\b/, /\bv8ui\b/,
    /\bdocument\./, /\bwindow\./, /\bgetComputedStyle\b/, /\bReact\b/, /\bcanvas\b/i
];

function files(dir) {
    const out = [];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { out.push(...files(p)); } else if (/\.(js|json)$/.test(e.name)) { out.push(p); }
    }
    return out;
}

test('neutral layers contain no platform names', () => {
    const hits = [];
    for (const d of NEUTRAL) {
        for (const f of files(path.join(ROOT, d))) {
            const lines = fs.readFileSync(f, 'utf8').split('\n');
            lines.forEach((line, i) => {
                for (const re of FORBIDDEN) {
                    if (re.test(line)) { hits.push(`${path.relative(ROOT, f)}:${i + 1}: ${re}`); }
                }
            });
        }
    }
    assert.deepEqual(hits, []);
});

test('core files have no import or export statements (they must run as classic scripts)', () => {
    for (const f of files(path.join(ROOT, 'core')).concat(files(path.join(ROOT, 'kits')))) {
        if (!f.endsWith('.js')) { continue; }
        const src = fs.readFileSync(f, 'utf8');
        assert.doesNotMatch(src, /^\s*(import|export)\s/m, f);
    }
});
