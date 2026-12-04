#!/usr/bin/env node
// design-state-machine / web adapter: role and motion tokens as CSS custom
// properties. A page overrides the role variables to follow its own theme;
// the fallback palette is the default.
//
//   node adapters/web/tokens-css.js > tokens.css
const DSM = require('../../index.js');

const CUBIC = {
    linear: 'linear', 'out-quad': 'cubic-bezier(0.5, 1, 0.89, 1)', 'out-cubic': 'cubic-bezier(0.33, 1, 0.68, 1)',
    'in-out-cubic': 'cubic-bezier(0.65, 0, 0.35, 1)', 'out-expo': 'cubic-bezier(0.16, 1, 0.3, 1)', step: 'steps(1, end)'
};

function varName(prefix, name) { return `--dsm-${prefix}-${name.replace(/\./g, '-')}`; }

function css() {
    const out = [':root {'];
    for (const [role, r] of Object.entries(DSM.tokens.roles.roles)) { out.push(`  ${varName('color', role)}: ${r.fallback};`); }
    for (const [name, t] of Object.entries(DSM.tokens.motion.tokens)) {
        const full = DSM.motion.resolve(t, 'full');
        if (full.unit !== 'ms' || full.period) { continue; }
        out.push(`  ${varName('duration', name)}: ${full.duration}ms;`);
        if (CUBIC[full.curve]) { out.push(`  ${varName('ease', name)}: ${CUBIC[full.curve]};`); }
    }
    const s = DSM.tokens.scale;
    for (const [k, v] of Object.entries(s.space)) { out.push(`  ${varName('space', k)}: ${v}px;`); }
    for (const [k, v] of Object.entries(s.type)) { out.push(`  ${varName('text', k)}: ${v.size}px;`); }
    out.push('}');
    // Reduced and Static modes: the same names, other values.
    for (const mode of ['reduced', 'static']) {
        out.push(`[data-dsm-motion="${mode}"] {`);
        for (const [name, t] of Object.entries(DSM.tokens.motion.tokens)) {
            const m = DSM.motion.resolve(t, mode);
            if (m.unit !== 'ms' || m.period) { continue; }
            out.push(`  ${varName('duration', name)}: ${m.duration}ms;`);
        }
        out.push('}');
    }
    return out.join('\n') + '\n';
}

if (require.main === module) { process.stdout.write(css()); }
module.exports = { css, varName };
