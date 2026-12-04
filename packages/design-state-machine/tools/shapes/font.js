// Convert the local reference font into geometry. No font parser runs per frame.
const fs = require('node:fs');
const path = require('node:path');
const opentype = require('opentype.js');
const dir = path.resolve(__dirname, '../../.local/book-of-shapes');
const buffer = fs.readFileSync(path.join(dir, 'reference-font.ttf'));
const font = opentype.parse(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
const glyphs = {};
function samples(commands) {
    let current = [0, 0], start = current;
    const points = [], paths = []; let contour = [];
    const add = p => { points.push(p); contour.push(p); };
    for (const c of commands) {
        if (c.type === 'M' || c.type === 'L') { current = [c.x, c.y]; if (c.type === 'M') { start = current; contour = []; paths.push(contour); } add(current); }
        else if (c.type === 'Q' || c.type === 'C') {
            const from = current;
            for (let i = 1; i <= 12; i++) {
                const t = i / 12, u = 1 - t;
                add([0, 1].map(axis => {
                    const end = axis ? c.y : c.x, a = axis ? c.y1 : c.x1, b = axis ? c.y2 : c.x2;
                    return c.type === 'Q' ? u*u*from[axis] + 2*u*t*a + t*t*end : u*u*u*from[axis] + 3*u*u*t*a + 3*u*t*t*b + t*t*t*end;
                }));
            }
            current = [c.x, c.y];
        } else if (c.type === 'Z') { current = start; add(start); }
    }
    return { points, paths };
}
for (const code of Object.keys(font.tables.cmap.glyphIndexMap).map(Number)) {
    const char = String.fromCodePoint(code), glyph = font.charToGlyph(char), outline = glyph.getPath(0, 0, 100, {}, font), box = outline.getBoundingBox();
    const cx = (box.x1 + box.x2) / 2, cy = (box.y1 + box.y2) / 2;
    const centred = glyph.getPath(-cx, -cy, 100, {}, font);
    glyphs[char] = { d: centred.toPathData(6), paths: samples(centred.commands).paths, width: box.x2-box.x1, height: box.y2-box.y1, advance: font.charToGlyph(char).advanceWidth/font.unitsPerEm*100 };
}
fs.writeFileSync(path.join(dir, 'glyphs.json'), JSON.stringify(glyphs, (_, value) => typeof value === 'number' ? Math.round(value * 10000) / 10000 : value));
console.log(`Prepared ${Object.keys(glyphs).length} Inter Bold glyphs for the local lettering study.`);
