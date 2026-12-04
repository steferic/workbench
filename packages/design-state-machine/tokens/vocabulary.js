// The vocabulary of a project: its roles, motion tokens, scale, part styles and themes.
//
// The base files of tokens/ hold what any product needs. A kit adds its own
// roles (kits/<kit>/roles.json). A project adds to them, or replaces them,
// from its manifest (.dsm/project.json):
//
//   "vocabulary": {
//     "kits": ["audio-device"],          the kits to include ([] for none; the default is every kit)
//     "roles": "design/roles.json",      roles that the project adds (dsm-roles-v1)
//     "motion": "design/motion.json",    motion tokens that it adds (dsm-motion-v1)
//     "scale": "design/scale.json",      scale entries that it adds or changes
//     "themes": "design/themes",         a folder of themes, added to the base themes
//     "replace": false                   true: the project's files replace the base files
//   }
//
// Node only. A role that a kit or a project defines twice is an error, so
// that one name keeps one meaning.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const KITS = () => fs.readdirSync(path.join(ROOT, 'kits')).filter(k => fs.existsSync(path.join(ROOT, 'kits', k, 'roles.json'))).sort();

function themesIn(dir) {
    if (!dir || !fs.existsSync(dir)) { return {}; }
    return Object.fromEntries(fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort().map(f => [f.slice(0, -5), json(path.join(dir, f))]));
}

function addRoles(into, doc, source) {
    for (const [name, role] of Object.entries(doc.roles || {})) {
        if (into.roles[name]) { throw new Error(`vocabulary: the role ${name} of ${source} is already defined`); }
        into.roles[name] = role;
    }
    into.contrast = into.contrast.concat(doc.contrast || []);
}

// options: { kits: [names] (default: every kit), project: root folder of a project (reads its .dsm/project.json) }
function load(options) {
    const o = options || {};
    const manifestFile = o.project && path.join(o.project, '.dsm', 'project.json');
    const manifest = manifestFile && fs.existsSync(manifestFile) ? json(manifestFile) : {};
    const v = Object.assign({}, manifest.vocabulary, o.vocabulary);
    const from = rel => {
        const full = path.resolve(o.project || ROOT, rel);
        if (o.project && !full.startsWith(path.resolve(o.project) + path.sep)) { throw new Error(`vocabulary: ${rel} is outside the project`); }
        return full;
    };
    const kits = v.kits || o.kits || KITS();
    const base = json(path.join(ROOT, 'tokens/roles.json'));
    const roles = { schema: base.schema, description: base.description, roles: {}, contrast: [] };
    let motion = json(path.join(ROOT, 'tokens/motion.json'));
    let scale = json(path.join(ROOT, 'tokens/scale.json'));
    let themes = themesIn(path.join(ROOT, 'tokens/themes'));
    if (!v.replace) {
        addRoles(roles, base, 'tokens/roles.json');
        for (const kit of kits) {
            const file = path.join(ROOT, 'kits', kit, 'roles.json');
            if (!fs.existsSync(file)) { throw new Error(`vocabulary: the kit ${kit} has no roles.json`); }
            addRoles(roles, json(file), `kits/${kit}/roles.json`);
        }
    } else {
        motion = { schema: motion.schema, tokens: {} };
        themes = {};
    }
    if (v.roles) { addRoles(roles, json(from(v.roles)), v.roles); }
    if (v.motion) {
        const m = json(from(v.motion));
        for (const name of Object.keys(m.tokens || {})) { if (motion.tokens[name]) { throw new Error(`vocabulary: the motion token ${name} of ${v.motion} is already defined`); } }
        motion = Object.assign({}, motion, { tokens: Object.assign({}, motion.tokens, m.tokens) });
    }
    if (v.scale) {
        const s = json(from(v.scale));
        scale = v.replace ? s : Object.fromEntries(Object.keys(Object.assign({}, scale, s)).map(k => [k, scale[k] && s[k] && typeof s[k] === 'object' && !Array.isArray(s[k]) ? Object.assign({}, scale[k], s[k]) : (s[k] !== undefined ? s[k] : scale[k])]));
    }
    if (v.themes) { themes = Object.assign({}, themes, themesIn(from(v.themes))); }
    return { styles: json(path.join(ROOT, 'tokens/styles.json')), roles, motion, scale, themes, kits };
}

// The colours of a theme that are not roles of the vocabulary, and the roles that the theme leaves out.
function themeGaps(vocabulary, theme) {
    const names = Object.keys(vocabulary.roles.roles), given = Object.keys(theme.roles || {});
    return { missing: names.filter(n => !given.includes(n)), unknown: given.filter(n => !names.includes(n)) };
}

module.exports = { load, themeGaps, kits: KITS };
