// design-state-machine: colour contrast.
//
// WCAG 2 relative luminance and contrast ratio, with alpha composited over
// the background. The checks are pairs of roles from tokens/roles.json; a
// theme is any map from role to colour, so one check covers every platform.
var DSM = (function (DSM) {
    'use strict';

    // "#rgb", "#rrggbb" or "#rrggbbaa" to [r, g, b, a], each 0..1.
    function parse(hex) {
        if (Array.isArray(hex)) { return hex.length === 3 ? hex.concat(1) : hex.slice(0, 4); }
        let h = String(hex).trim().replace(/^#/, '');
        if (h.length === 3) { h = h.split('').map(c => c + c).join(''); }
        if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(h)) { throw new Error(`contrast: bad colour ${hex}`); }
        const n = i => parseInt(h.slice(i, i + 2), 16) / 255;
        return [n(0), n(2), n(4), h.length === 8 ? n(6) : 1];
    }

    function over(fg, bg) {
        const a = fg[3];
        return [0, 1, 2].map(i => fg[i] * a + bg[i] * (1 - a)).concat(1);
    }

    function luminance(c) {
        const lin = v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
        return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
    }

    function ratio(fg, bg) {
        const b = parse(bg);
        const f = over(parse(fg), b);
        const l1 = luminance(f), l2 = luminance(b);
        const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
        return (hi + 0.05) / (lo + 0.05);
    }

    // APCA-W3 (0.0.98G-4g) perceptual lightness contrast (Lc, signed roughly -108..+106).
    // Positive Lc = dark text on light background; negative Lc = light text on dark background.
    function apcaY(c) {
        const y = 0.2126729 * Math.pow(c[0], 2.4) + 0.7151522 * Math.pow(c[1], 2.4) + 0.0721750 * Math.pow(c[2], 2.4);
        return y > 0.022 ? y : y + Math.pow(0.022 - y, 1.414);
    }

    function apca(fg, bg) {
        const b = parse(bg);
        const f = over(parse(fg), b);
        const txtY = apcaY(f), bgY = apcaY(b);
        if (Math.abs(bgY - txtY) < 0.0005) { return 0; }
        let sapc;
        if (bgY > txtY) {
            sapc = (Math.pow(bgY, 0.56) - Math.pow(txtY, 0.57)) * 1.14;
            return sapc < 0.1 ? 0 : (sapc - 0.027) * 100;
        }
        sapc = (Math.pow(bgY, 0.65) - Math.pow(txtY, 0.62)) * 1.14;
        return sapc > -0.1 ? 0 : (sapc + 0.027) * 100;
    }

    // Minimum |Lc| for readable text at a given font size (px).
    function apcaMin(sizePx) {
        return (sizePx || 11) >= 18 ? 45 : 60;
    }

    // theme: { role: colour }; pairs: [{ fg, bg, min, use }].
    // Returns one row per pair; a missing role is a failure, not a skip.
    function check(theme, pairs) {
        return pairs.map(p => {
            if (theme[p.fg] === undefined || theme[p.bg] === undefined) {
                return Object.assign({}, p, { ratio: null, apca: null, pass: false, missing: [p.fg, p.bg].filter(r => theme[r] === undefined) });
            }
            const r = ratio(theme[p.fg], theme[p.bg]);
            const lc = Math.round(apca(theme[p.fg], theme[p.bg]) * 10) / 10;
            return Object.assign({}, p, { ratio: Math.round(r * 100) / 100, apca: lc, pass: r >= p.min });
        });
    }

    DSM.contrast = { parse, over, luminance, ratio, apca, apcaMin, check };
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('./machine.js') : {}));

if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
