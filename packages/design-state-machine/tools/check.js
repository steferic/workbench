#!/usr/bin/env node
// The completeness check for components. It exits 1 if any component has an
// error, so it can gate a commit or a CI job.
//
//   node tools/check.js                 every file in components/
//   node tools/check.js toggle action   only these
//   node tools/check.js --json          machine-readable output (the full text of every warning)
//   node tools/check.js --brief         1 line for each component and each error; 1 summary line of the warnings
//   node tools/check.js select --suggest  the invariants and ignore entries that would cover the undeclared ones (with TODO reasons)
//   node tools/check.js --project ../app  the components of another project, with its vocabulary (tools/project.js)
//   node tools/check.js --themes        the contrast checks in every theme of tokens/themes/ too, not only in the
//                                       theme of each component and in the themes that its `themes` field names
//   node tools/check.js --theme=light   the same, for 1 theme (give the flag again for each more theme)
//   node tools/check.js --apca          run APCA perceptual contrast alongside WCAG (or --contrast=apca for APCA only)
//   node tools/check.js --targets=aa    check interactive hit-target sizes (aa = 24px, touch = 44px; add --strict-targets to fail)
//   node tools/check.js --focus-order   check composite child focus order against visual reading order
//   node tools/check.js --prune [names]   delete the ignore entries whose reason the check derives (from the
//                                         component file and from its tools/devgen/decl file). It does not
//                                         change a file that a rewrite would reformat, unless --reformat is given
//
// Each problem has a code, a message and a fix. See docs/spec.md, section 7.
const fs = require('node:fs');
const path = require('node:path');
const DSM = require('../index.js');
const { useProject, projectArg } = require('./project.js');

let DIR = path.join(__dirname, '..', 'components');
const vocabOf = () => ({ roles: DSM.tokens.roles.roles, motion: DSM.tokens.motion.tokens });

// A component file: in the folder given, else the DSM's or the project's (DSM_PROJECT: tools/sources.js).
const known = () => new Map(require('./sources.js').lists().components.map(f => [path.basename(f, '.json'), f]));
function checkFile(name, dir, options) {
    const file = dir || DIR !== path.join(__dirname, '..', 'components') ? path.join(dir || DIR, name + '.json') : (known().get(name) || path.join(DIR, name + '.json'));
    if (!fs.existsSync(file)) { return { name, errors: [{ code: 'no-file', message: `${path.relative(process.cwd(), file)} does not exist.`, fix: 'Check the name.' }], warnings: [] }; }
    let component;
    try { component = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
        return { name, errors: [{ code: 'bad-json', message: e.message, fix: 'Fix the JSON.' }], warnings: [] };
    }
    const invalid = DSM.component.validate(component, vocabOf()).map(message => ({ code: 'invalid', message, fix: 'Fix the file so that it matches docs/spec.md, sections 2 and 7.' }));
    if (invalid.length) { return { name, errors: invalid, warnings: [] }; }
    const r = DSM.explore.check(component, options);
    const a = r.audit;
    return {
        name, file, errors: r.errors, warnings: r.warnings, derived: r.derived, derivable: r.derivable,
        summary: { combinations: a.product.length, reachable: a.reachable.length, events: a.events.length, ignored: a.ignored.length,
            invariants: (component.invariants || []).length, ignores: (component.ignore || []).length, stills: (component.still || []).length,
            derived: r.derived.length, derivable: r.derivable.length }
    };
}

// Rewrites a JSON file without the given ignore entries. A file that a rewrite would
// reformat (other spacing, other number forms) is left as it is, unless `reformat` is true: the result says so.
function pruneFile(file, entries, reformat) {
    const text = fs.readFileSync(file, 'utf8');
    const m = text.match(/\n( +)"/);
    const indent = m ? m[1].length : 0;
    const data = JSON.parse(text);
    const asText = d => JSON.stringify(d, null, indent) + (text.endsWith('\n') ? '\n' : '');
    const keepsFormat = asText(data) === text;
    if (!keepsFormat && !reformat) { return 'skipped: a rewrite would change its format (give --reformat)'; }
    const same = (a, b) => JSON.stringify(a.event) === JSON.stringify(b.event) && JSON.stringify(a.when) === JSON.stringify(b.when);
    const before = (data.ignore || []).length;
    data.ignore = (data.ignore || []).filter(ig => !entries.some(e => same(ig, e)));
    if (data.ignore.length === before) { return 'no change'; }
    fs.writeFileSync(file, asText(data));
    return `${before - data.ignore.length} removed${keepsFormat ? '' : ', reformatted'}`;
}

function prune(names, reformat) {
    let failed = false;
    for (const name of names) {
        const r = checkFile(name);
        if (!r.derivable || !r.derivable.length) { continue; }
        const decl = path.join(__dirname, 'devgen', 'decl', name + '.decl.json');
        const outcome = [`${path.relative(process.cwd(), r.file)}: ${pruneFile(r.file, r.derivable, reformat)}`];
        if (fs.existsSync(decl)) { outcome.push(`${path.relative(process.cwd(), decl)}: ${pruneFile(decl, r.derivable, reformat)}`); }
        // The check must still pass: a derived reason replaces each entry that went.
        const after = checkFile(name);
        if (after.errors.length > r.errors.length) { failed = true; outcome.push(`ERROR: the check now has ${after.errors.length} error(s)`); }
        console.log(`${name}  ${outcome.join('; ')}`);
    }
    return failed ? 1 : 0;
}

// The themes that --themes and --theme=<name> ask for, as the `themes` option of the check: { name: roles }.
// null when no flag asks for one. An unknown name throws.
function themesOf(argv) {
    const known = DSM.tokens.themes || {};
    const names = argv.includes('--themes') ? Object.keys(known) : argv.filter(a => a.startsWith('--theme=')).map(a => a.slice('--theme='.length));
    if (!names.length) { return null; }
    const out = {};
    for (const n of names) {
        if (!known[n]) { throw new Error(`There is no theme ${n}. The themes are: ${Object.keys(known).join(', ')}.`); }
        out[n] = known[n].roles;
    }
    return out;
}

// 1 line for each theme that --themes or --theme asked for: the number of components that fail in it.
function formatThemes(results, themes) {
    return Object.keys(themes).map(t => {
        const failed = results.filter(r => r.errors.some(e => e.theme === t)).map(r => r.name);
        return `theme ${t}: ${failed.length} of ${results.length} components fail${failed.length ? ` (${failed.join(', ')})` : ''}`;
    }).join('\n');
}

function main(args) {
    const { project, rest: argv } = projectArg(args);
    if (project) { DIR = useProject(DSM, project).componentsDir; }
    if (argv.includes('--suggest')) {
        const name = argv.filter(a => !a.startsWith('--'))[0];
        const component = JSON.parse(fs.readFileSync(path.join(DIR, name + '.json'), 'utf8'));
        console.log(JSON.stringify({ invariants: DSM.explore.suggestInvariants(component), ignore: DSM.explore.suggestIgnores(component) }, null, 1));
        return 0;
    }
    const json = argv.includes('--json');
    const names = argv.filter(a => !a.startsWith('--'));
    // With no names: every component of the folder, or with DSM_PROJECT every component of the project.
    const own = DSM.project && DSM.project.dirs.components && DIR === path.join(__dirname, '..', 'components') ? DSM.project.dirs.components : DIR;
    const all = names.length ? names : fs.readdirSync(own).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).sort();
    if (argv.includes('--prune')) { return prune(all, argv.includes('--reformat')); }
    const brief = argv.includes('--brief');
    let themes;
    try { themes = themesOf(argv); } catch (e) { console.error(e.message); return 1; }
    const checkOpts = {};
    if (themes) { checkOpts.themes = themes; }
    if (argv.includes('--apca')) { checkOpts.contrastMode = 'both'; }
    const cmArg = argv.find(a => a.startsWith('--contrast='));
    if (cmArg) { checkOpts.contrastMode = cmArg.slice('--contrast='.length); }
    const tgArg = argv.find(a => a.startsWith('--targets='));
    if (tgArg) {
        const val = tgArg.slice('--targets='.length);
        checkOpts.targetProfile = val === 'aa' ? 'wcag-aa' : val;
    }
    if (argv.includes('--strict-targets')) { checkOpts.strictTargets = true; }
    if (argv.includes('--focus-order')) { checkOpts.checkFocusOrder = true; }
    const optsArg = Object.keys(checkOpts).length ? checkOpts : undefined;
    const results = [];
    for (const name of all) {
        const r = checkFile(name, undefined, optsArg);
        results.push(r);
        // Print each component when it is done: a check of all components takes minutes.
        if (!json) { console.log((brief ? formatBrief : formatResult)(r)); }
    }
    if (json) { console.log(JSON.stringify(results, null, 2)); }
    else if (themes) { console.log(formatThemes(results, themes)); }
    return results.some(r => r.errors.length) ? 1 : 0;
}

// Cuts a text to `max` characters. The cut text tells how many characters it lost.
function cut(text, max) {
    text = String(text);
    if (text.length <= max) { return text; }
    const tail = n => `… (${n} more)`;
    let keep = max - tail(text.length).length;
    // The count can have fewer digits than the length: keep 1 more character while the line fits.
    while (keep + 1 + tail(text.length - keep - 1).length <= max) { keep++; }
    return text.slice(0, keep) + tail(text.length - keep);
}

const WARN_MAX = 400, BRIEF_MAX = 200;

// The default output of 1 component. A warning is cut to WARN_MAX characters; --json has the full text.
function formatResult(r) {
    const s = r.summary;
    const lines = [`${r.errors.length ? 'FAIL' : 'ok  '} ${r.name}${s ? `  ${s.reachable}/${s.combinations} combinations reachable, ${s.events} events, ${s.invariants} invariants, ${s.ignores} ignores${s.derivable ? ` (${s.derivable} derivable: --prune)` : ''}, ${s.derived} derived, ${s.stills} stills` : ''}`];
    for (const e of r.errors) { lines.push(`  error ${e.code}: ${e.message}\n        fix: ${e.fix}`); }
    for (const w of r.warnings) { lines.push(cut(`  warn  ${w.code}: ${w.message}`, WARN_MAX)); }
    return lines.join('\n');
}

// The --brief output of 1 component: 1 status line, 1 line for each error (cut to BRIEF_MAX
// characters) and 1 line that counts the warnings by code.
function formatBrief(r) {
    const lines = [r.errors.length ? `FAIL ${r.name}: ${r.errors.length} error${r.errors.length === 1 ? '' : 's'}` : `ok ${r.name}`];
    for (const e of r.errors) {
        const subject = e.part || e.state || e.path;
        lines.push(cut(`  ${e.code}${subject ? ' ' + subject : ''}: ${e.message} -> ${e.fix}`.replace(/\s*\n\s*/g, ' '), BRIEF_MAX));
    }
    if (r.warnings && r.warnings.length) {
        const count = new Map();
        for (const w of r.warnings) { count.set(w.code, (count.get(w.code) || 0) + 1); }
        lines.push(`  ${r.warnings.length} warning${r.warnings.length === 1 ? '' : 's'}: ${[...count].map(([c, n]) => `${c} x${n}`).join(', ')}`);
    }
    return lines.join('\n');
}

if (require.main === module) { process.exitCode = main(process.argv.slice(2)); }
module.exports = { checkFile, main, pruneFile, formatBrief, formatResult, cut, themesOf, formatThemes };
