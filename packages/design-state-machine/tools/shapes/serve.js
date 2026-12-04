// Serve only the local shape lab and its inputs, on the loopback interface.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '../..');
const LOCAL = path.join(ROOT, '.local/book-of-shapes');
if (!fs.existsSync(path.join(LOCAL, 'catalog.json'))) {
    console.error('Run python3 tools/shapes/import.py first.');
    process.exit(1);
}
const port = Number(process.env.SHAPES_PORT || 4177);
const allowed = new Map([
    ['/', path.join(ROOT, 'adapters/web/shapes/index.html')],
    ['/client.js', path.join(ROOT, 'adapters/web/shapes/client.js')],
    ['/catalog.json', path.join(LOCAL, 'catalog.json')]
]);
allowed.set('/stage.html', path.join(ROOT, 'dist/stage.html'));
allowed.set('/shapes.html', path.join(ROOT, 'dist/shapes.html'));
allowed.set('/render.js', path.join(ROOT, 'adapters/web/shapes/render.js'));
allowed.set('/glyphs.json', path.join(LOCAL, 'glyphs.json'));
allowed.set('/engine/web-svg.js', path.join(ROOT, 'adapters/web/svg.js'));
for (const name of ['geometry', 'operations', 'flow', 'player', 'motion']) allowed.set('/engine/' + name + '.js', path.join(ROOT, 'kits/generative/' + name + '.js'));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
    const url = new URL(req.url, 'http://127.0.0.1');
    let file = allowed.get(url.pathname);
    const match = url.pathname.match(/^\/(recipes|previews)\/([a-z0-9_-]+)\.(json|svg)$/);
    if (match && ((match[1] === 'recipes' && match[3] === 'json') || (match[1] === 'previews' && match[3] === 'svg'))) file = path.join(LOCAL, match[1], match[2] + '.' + match[3]);
    if (!file || !fs.existsSync(file)) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    if (req.method === 'HEAD') res.end(); else fs.createReadStream(file).pipe(res);
});
server.listen(port, '127.0.0.1', () => console.log(`Shape lab: http://127.0.0.1:${port}`));
