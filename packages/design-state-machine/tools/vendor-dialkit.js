#!/usr/bin/env node
// Copy the browser build of DialKit (npm "dialkit", MIT, vanilla adapter: no runtime dependencies) to vendor/dialkit.js and vendor/dialkit.css.
// The stage embeds them to tune values live (the Tune panel). The core, the Max bundle and the tests do not use them. The version is pinned in
// package.json (devDependencies, exact). To update: change the version, run `npm run vendor:dialkit`, run the tests, commit.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const pkgDir = path.join(ROOT, 'node_modules/dialkit');
const pkg = require(path.join(pkgDir, 'package.json'));
const license = fs.readFileSync(path.join(pkgDir, 'LICENSE'), 'utf8').split('\n').map(l => `// ${l}`).join('\n');
const header = `// DialKit ${pkg.version} (npm "dialkit"), vanilla browser build copied by tools/vendor-dialkit.js. Do not edit.\n${license}\n`;
const js = fs.readFileSync(path.join(pkgDir, 'dist/vanilla/browser.global.js'), 'utf8').replace(/\n\/\/# sourceMappingURL=.*\n?$/, '\n');
fs.writeFileSync(path.join(ROOT, 'vendor/dialkit.js'), header + js);
fs.copyFileSync(path.join(pkgDir, 'dist/vanilla/styles.css'), path.join(ROOT, 'vendor/dialkit.css'));
console.log(`wrote vendor/dialkit.js and vendor/dialkit.css (dialkit ${pkg.version})`);
