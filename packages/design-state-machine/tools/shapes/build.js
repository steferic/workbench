// Write a local, self-contained lab beside the stage page.
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '../..');
const DSM = require('../../kits/generative/motion.js');
const LOCAL = path.join(ROOT, '.local/book-of-shapes');
function catalog() {
    const file = path.join(LOCAL, 'catalog.json');
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).map(p=>({...p,family:DSM.generativeMotion.profile(p.id).name})) : [];
}
function build(out) {
    const entries = catalog();
    if (!entries.length) return;
    const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
    const data = { catalog: entries, glyphs: JSON.parse(fs.readFileSync(path.join(LOCAL, 'glyphs.json'))), recipes: {}, previews: {} };
    for (const item of entries) {
        data.recipes[item.id] = JSON.parse(fs.readFileSync(path.join(LOCAL, 'recipes', item.id + '.json')));
        data.previews[item.id] = 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(LOCAL, 'previews', item.id + '.svg')).toString('base64');
    }
    const files = ['kits/generative/geometry.js', 'kits/generative/operations.js', 'kits/generative/flow.js', 'kits/generative/player.js', 'kits/generative/motion.js', 'adapters/web/svg.js', 'adapters/web/shapes/render.js'];
    const scripts = ['var SHAPE_DATA = ' + JSON.stringify(data) + ';', ...files.map(read), read('adapters/web/shapes/client.js')].join('\n;\n').replace(/<\/script/gi, '<\\/script');
    const html = read('adapters/web/shapes/index.html').replace(/<script src=[\s\S]*?<\/html>/, () => '<script>' + scripts + '</script>\n</html>');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, html);
}
module.exports = { catalog, build };
