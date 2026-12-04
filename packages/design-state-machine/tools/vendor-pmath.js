#!/usr/bin/env node
// Build vendor/pmath.js: the parts of pmndrs/math (npm "math", MIT) that DSM
// uses, as one classic script that defines the global PMATH.
//
// Max's v8 loads classic scripts only, and the DSM core has no runtime
// dependencies, so the library is bundled here once and committed. The
// version is pinned in package.json (devDependencies, exact). To update:
// change the version, run `npm run vendor:pmath`, run the tests, commit.
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..');
const pkg = require(path.join(ROOT, 'node_modules/math/package.json'));
const entry = `
export { spring, spring2, spring3, easing } from 'math/time';
export { simplex2d, simplex3d, simplex4d, worley2d, worley3d, fbm, ridged, billow, domainWarp2, domainWarp3, curl2, curl3 } from 'math/noise';
export { mulberry32 } from 'math/random';
export { quat, vec3 } from 'math';
`;
const out = esbuild.buildSync({
    stdin: { contents: entry, resolveDir: ROOT, sourcefile: 'pmath-entry.js' },
    bundle: true, minify: true, format: 'iife', globalName: 'PMATH', write: false,
    target: 'es2020', legalComments: 'none'
}).outputFiles[0].text;
const license = fs.readFileSync(path.join(ROOT, 'node_modules/math/LICENSE'), 'utf8').split('\n').map(l => `// ${l}`).join('\n');
const header = `// pmndrs/math ${pkg.version} (npm "math"), subset bundled by tools/vendor-pmath.js. Do not edit.\n${license}\n`;
// `var PMATH` from the IIFE is a global in a classic script; in Node it is also exported.
const text = `${header}${out.replace(/^var PMATH=/, 'var PMATH=')}if (typeof module === 'object' && module && module.exports) { module.exports = PMATH; }\n`;
fs.writeFileSync(path.join(ROOT, 'vendor/pmath.js'), text);
console.log(`wrote vendor/pmath.js (${text.length} bytes, math ${pkg.version})`);
