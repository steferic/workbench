// Canvas design-system resolver. Classic script for both the editor and Node.
(function (root) {
    'use strict';
    const clone = value => JSON.parse(JSON.stringify(value));
    const baseScale = typeof module === 'object' ? require('../../tokens/scale.json') : root.DSM.tokens.scale;
    function tokens(base, system) {
        return { ...base, scale: {...clone(baseScale),...clone(system.scale),space:{...baseScale.space,...system.scale.space},breakpoints:{...baseScale.breakpoints,...system.scale.breakpoints}}, motion: clone(system.motion),
            styles: { schema: 'dsm-styles-v1', patterns: clone(system.patterns) },
            themes: { ...base.themes, 'canvas-system': { roles: system.roles, font: system.font } } };
    }
    function component(source, system) {
        const c = clone(source);
        c.theme = 'canvas-system';
        const defaults = [];
        for (const [id, p] of Object.entries(c.parts || {})) {
            if (p.kind === 'text' && p.type && system.scale.type[p.type]) {
                const base = baseScale.type[p.type]?.size || system.scale.type[p.type].size;
                p.size = (typeof p.size === 'number' ? p.size : base) * system.scale.type[p.type].size / base;
            }
            const recipe = system.surfaces[p.style] || (p.kind === 'box' && p.boundary ? system.surfaces.control : null);
            if (recipe) defaults.push({ part: id, set: clone(recipe) });
        }
        // A trailing * shares one treatment across a component family.
        const familyLooks = Object.entries(system.componentLooks)
            .filter(([name]) => name.endsWith('*') && c.name.startsWith(name.slice(0, -1)))
            .flatMap(([, rules]) => rules);
        c.look = [...defaults, ...(c.look || []), ...familyLooks, ...(system.componentLooks[c.name] || [])];
        return c;
    }
    // Every component in the system. "layouts" maps a component to one of its variants: in this system the variant takes
    // the place of the component and keeps its own name, so its host and its own component looks follow it.
    function sources(all, system) {
        const out = {};
        for (const [name, c] of Object.entries(all)) out[name] = component(c, system);
        for (const [name, variant] of Object.entries(system.layouts || {})) if (all[name] && all[variant]?.variantOf === name) out[name] = out[variant];
        return out;
    }
    function withSystem(DSM, base, system, sources, fn) {
        const previous = { tokens: DSM.tokens, components: DSM.components };
        try {
            DSM.tokens = tokens(base, system);
            DSM.components = sources;
            return fn();
        } finally { DSM.tokens = previous.tokens; DSM.components = previous.components; }
    }
    const api = { tokens, component, sources, withSystem };
    if (typeof module === 'object') module.exports = api;
    else root.CanvasSystem = api;
})(typeof window === 'object' ? window : {});
