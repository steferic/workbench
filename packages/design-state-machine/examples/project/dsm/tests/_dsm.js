// Load the DSM with this project (tools/sources.js): the DSM is DSM_ROOT, or a folder above the project that holds
// index.js and tools/sources.js, or design-state-machine beside the project. The project is DSM_PROJECT, or the folder of
// the .dsm/project.json above this file.
'use strict';
const fs = require('node:fs'), path = require('node:path');
function up(from, test) { let d = from; while (d !== path.dirname(d)) { if (test(d)) return d; d = path.dirname(d); } return null; }
const project = process.env.DSM_PROJECT || up(__dirname, d => fs.existsSync(path.join(d, '.dsm', 'project.json')));
const root = process.env.DSM_ROOT || up(project, d => fs.existsSync(path.join(d, 'tools', 'sources.js')) && fs.existsSync(path.join(d, 'index.js')))
    || path.join(path.dirname(project), 'design-state-machine');
process.env.DSM_PROJECT = project;
module.exports = require(path.join(root, 'index.js'));
