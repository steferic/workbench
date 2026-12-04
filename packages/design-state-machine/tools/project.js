// A project that uses DSM from outside this repository: its vocabulary
// (tokens/vocabulary.js) and its components folder, as .dsm/project.json names them.
//
//   const { useProject } = require('./project.js');
//   const { componentsDir } = useProject(DSM, '/path/to/app');
//
// The project's components are added to DSM.components (a name of the project
// wins over a bundled one), so that a child part can name either.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

function useProject(DSM, dir) {
    const root = path.resolve(dir);
    const manifestFile = path.join(root, '.dsm', 'project.json');
    const manifest = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')) : {};
    DSM.useVocabulary({ project: root });
    const componentsDir = path.resolve(root, manifest.components || 'components');
    if (!componentsDir.startsWith(root + path.sep) && componentsDir !== root) { throw new Error(`project: ${manifest.components} is outside the project`); }
    if (fs.existsSync(componentsDir)) {
        for (const f of fs.readdirSync(componentsDir).filter(f => f.endsWith('.json')).sort()) {
            DSM.components[f.slice(0, -5)] = JSON.parse(fs.readFileSync(path.join(componentsDir, f), 'utf8'));
        }
    }
    return { root, componentsDir, manifest };
}

// Takes --project <dir> out of a list of arguments.
function projectArg(argv) {
    const i = argv.indexOf('--project');
    if (i < 0) { return { project: null, rest: argv }; }
    if (!argv[i + 1]) { throw new Error('--project needs a folder'); }
    return { project: argv[i + 1], rest: argv.slice(0, i).concat(argv.slice(i + 2)) };
}

module.exports = { useProject, projectArg };
