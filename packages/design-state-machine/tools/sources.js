// Where the DSM and a project keep each kind of file (Node only).
//
// The DSM holds the engine, the adapters, the tools and the shared widgets. A project (m4l-devices, the camera app)
// holds its own devices or nodes: their components, the code of their screens (kits), their hosts, their generators
// and their tests, in the folders that its .dsm/project.json names:
//
//   {
//     "schema": "dsm-project-v2", "adapter": "m4l-devices",
//     "components": "dsm/components",                 the component JSON files
//     "kits": "dsm/kits",                             the screens: one classic script each (DSM.<name> = ...)
//     "hosts": { "max": "dsm/hosts/max", "web": "dsm/hosts/web" },
//     "generators": "dsm/devgen",                     the generators (python3 <file>; they use tools/devgen/common.py)
//     "decl": "dsm/devgen/decl",                      the declarations of the generated components
//     "tests": "dsm/tests",                           the tests (*.test.js; they load the DSM with tests/_dsm.js)
//     "catalog": "dsm/catalog.json",                  the devices of the project, in groups, for the canvas (m4l); the
//                                                     script that prints the nodes (the camera app)
//     "nodes": "dsm/nodes",                           the options of the tuned node cards (<id>.js, DSM.nodekit.build)
//     "effects": "dsm/camera-effects.json",           the definitions of the nodes, for the tools that build one card
//     "systems": "design/canvas/systems", "buildSystem": "ableton"
//   }
//
// A version 1 manifest names only components and systems. A tool finds the project from an argument (--project), or
// from the environment: DSM_PROJECT=<folder>. With no project, the lists hold the DSM's own files only.
//
//   project(dir)        the project in dir: { root, manifest, dirs: { components, kits, hostsMax, hostsWeb, generators,
//                       decl, tests, catalog } } (absolute paths; null for a folder that the manifest does not name)
//   current()           the project of DSM_PROJECT, or null
//   files(dir, ext)     the files of a folder with that extension, sorted (none if the folder does not exist)
//   lists(p)            { sharedKits, kits, maxKits, webHosts, maxHosts, components, tests }: the DSM's files, then the
//                       project's. kits: the audio kits, the camera-node kit, then the project's (so that a project kit
//                       finds DSM.nodekit); maxKits: the same without the camera-node kit (the Max bundle)
//   nodeFile(id, p)     the options file of a tuned node of the project (or null)
//   effectsFile(p)      the definitions of the nodes of the project (or null)
//   componentFile(n, p), componentOut(n, p), webHostFile(n, p)   a component to read, where to write one, a web host
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
// The kit files that every device can use. They load first, in this order; every other kit file loads after them.
const SHARED_KITS = ['kits/audio-device/compose.js', 'kits/audio-device/mapping.js'];

function inside(root, rel, key) {
    if (typeof rel !== 'string' || !rel || path.isAbsolute(rel)) throw new Error(`project: ${key} must be a relative path`);
    const full = path.resolve(root, rel);
    if (full !== root && !full.startsWith(root + path.sep)) throw new Error(`project: ${key} (${rel}) is outside the project`);
    return full;
}

function project(dir) {
    if (!dir) return null;
    const root = path.resolve(dir);
    if (root === path.resolve(ROOT)) return null;          // the DSM itself is not a project
    const file = path.join(root, '.dsm', 'project.json');
    const manifest = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    const at = key => { const v = key.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), manifest); return v === undefined ? null : inside(root, v, key); };
    return { root, manifest, dirs: { components: at('components'), kits: at('kits'), hostsMax: at('hosts.max'), hostsWeb: at('hosts.web'),
        generators: at('generators'), decl: at('decl'), tests: at('tests'), catalog: at('catalog'), nodes: at('nodes'), effects: at('effects') } };
}

const current = () => project(process.env.DSM_PROJECT);

function files(dir, ext) {
    if (!dir || !fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter(f => f.endsWith(ext) && !f.startsWith('.')).sort().map(f => path.join(dir, f));
}

// The files of each kind: the DSM's, then the project's. A project file with the name of a DSM file replaces it.
function lists(p) {
    p = p === undefined ? current() : p;
    const own = (rel, ext, skip) => files(path.join(ROOT, rel), ext).filter(f => !(skip || []).includes(path.relative(ROOT, f)));
    const merge = (a, b) => { const names = new Set(b.map(f => path.basename(f))); return [...a.filter(f => !names.has(path.basename(f))), ...b]; };
    const audio = own('kits/audio-device', '.js', SHARED_KITS), camera = own('kits/camera-node', '.js'), project = p ? files(p.dirs.kits, '.js') : [];
    return {
        sharedKits: SHARED_KITS.map(f => path.join(ROOT, f)),
        kits: merge([...audio, ...camera], project),
        maxKits: merge(audio, project),
        webHosts: merge(own('adapters/web/stage/hosts', '.js'), p ? files(p.dirs.hostsWeb, '.js') : []),
        maxHosts: merge(own('adapters/max/hosts', '.js'), p ? files(p.dirs.hostsMax, '.js') : []),
        components: merge(own('components', '.json'), p ? files(p.dirs.components, '.json') : []),
        tests: p ? files(p.dirs.tests, '.test.js') : own('tests', '.test.js'),
    };
}

function nodeFile(id, p) {
    p = p === undefined ? current() : p;
    const f = p && p.dirs.nodes && path.join(p.dirs.nodes, id + '.js');
    return f && fs.existsSync(f) ? f : null;
}
function effectsFile(p) {
    p = p === undefined ? current() : p;
    return p && p.dirs.effects && fs.existsSync(p.dirs.effects) ? p.dirs.effects : null;
}

// A component to read (the project's, else the DSM's), and where a tool writes one (the project's components folder
// when there is a project).
function componentFile(name, p) {
    p = p === undefined ? current() : p;
    const own = p && p.dirs.components && path.join(p.dirs.components, name + '.json');
    return own && fs.existsSync(own) ? own : path.join(ROOT, 'components', name + '.json');
}
function componentOut(name, p) {
    p = p === undefined ? current() : p;
    return p && p.dirs.components ? path.join(p.dirs.components, name + '.json') : path.join(ROOT, 'components', name + '.json');
}
// The web host of a component (the project's, else the DSM's), or null.
function webHostFile(name, p) {
    p = p === undefined ? current() : p;
    for (const f of [p && p.dirs.hostsWeb && path.join(p.dirs.hostsWeb, name + '.js'), path.join(ROOT, 'adapters/web/stage/hosts', name + '.js')]) if (f && fs.existsSync(f)) return f;
    return null;
}

module.exports = { ROOT, SHARED_KITS, project, current, files, lists, nodeFile, effectsFile, componentFile, componentOut, webHostFile };
