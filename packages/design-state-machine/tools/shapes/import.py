#!/usr/bin/env python3
"""Read public pattern parameters into a private local study catalogue."""
import concurrent.futures
import base64
import hashlib
import html
import json
from pathlib import Path
import re
import urllib.request
import urllib.parse
import subprocess

ROOT = Path(__file__).resolve().parents[2]
DEST = ROOT / '.local' / 'book-of-shapes'
BASE = 'https://bookofshapes.com'
DEFAULTS = json.loads((ROOT / 'kits/generative/defaults.json').read_text())


def get(url):
    request = urllib.request.Request(url, headers={'User-Agent': 'DSM-local-pattern-study/1.0'})
    with urllib.request.urlopen(request, timeout=30) as response:
        return response.read()


def decode(value):
    if isinstance(value, list) and len(value) == 2 and isinstance(value[0], int):
        kind, data = value
        if kind == 0:
            return {k: decode(v) for k, v in data.items()} if isinstance(data, dict) else data
        if kind == 1:
            return [decode(v) for v in data]
    return value


def compile_recipe(data, url):
    graph = data['graphData']
    nodes = {n['id']: n for n in graph['nodes']}
    incoming = {}
    for edge in graph['connections']:
        target, source = edge['target'], edge['source']
        incoming.setdefault(target['nodeId'], {})[target['portId']] = (source['nodeId'], source['portId'])
    canvas = next(n['id'] for n in graph['nodes'] if n['type'] == 'canvas')
    order, visiting, seen = [], set(), set()

    def visit(node):
        if node in seen:
            return
        if node in visiting:
            raise ValueError('The pattern has a cyclic dependency.')
        visiting.add(node)
        for source, _ in incoming.get(node, {}).values():
            visit(source)
        visiting.remove(node)
        seen.add(node)
        order.append(node)

    visit(canvas)
    index = {node: i for i, node in enumerate(order)}
    steps, controls = [], []
    for node_id in order:
        node = nodes[node_id]
        operation = 'drawing' if node['type'] == 'canvas' else node['type']
        args = dict(DEFAULTS[operation])
        for key, value in node.get('inputs', {}).items():
            args[key] = value.get('value') if isinstance(value, dict) and 'value' in value else value
        step = {'op': operation, 'args': args}
        if node.get('integer'):
            step['integer'] = True
        links = incoming.get(node_id, {})
        if links:
            step['refs'] = {key: [index[source], port] for key, (source, port) in links.items()}
        if node.get('exposed'):
            label = node.get('label', node['type'])
            key = re.sub(r'[^a-z0-9]+', '-', label.lower()).strip('-')
            if any(c['key'] == key for c in controls):
                key += '-' + str(len(controls))
            port = 'value' if 'value' in args else 'text'
            raw = node.get('inputs', {}).get(port, {})
            raw = raw if isinstance(raw, dict) else {}
            value = args.get(port, 0)
            control = {'key': key, 'label': label, 'value': value, 'integer': bool(node.get('integer'))}
            if isinstance(value, (int, float)):
                control.update(min=raw.get('min', 0), max=raw.get('max', max(500, value)), step=raw.get('step', 1 if node.get('integer') else 0.01))
            controls.append(control)
            step.update(parameter=key, parameterPort=port)
        steps.append(step)
    # Keep equations and numeric parameters. Drop editor positions, IDs, notes,
    # preview settings, source code, and the rest of the website.
    return {'id': data['patternId'], 'name': data['name'], 'source': url, 'controls': controls, 'steps': steps, 'output': index[canvas]}


def acquire(path):
    raw = get(BASE + path)
    text = raw.decode()
    props = re.search(r'<astro-island[^>]*component-url="[^"]*PatternPlayer[^>]*props="([^"]*)"', text)
    if not props:
        raise ValueError('No public pattern data at ' + path)
    data = decode([0, json.loads(html.unescape(props[1]))])
    recipe = compile_recipe(data, BASE + path)
    slug = recipe['id']
    (DEST / 'recipes' / (slug + '.json')).write_text(json.dumps(recipe, separators=(',', ':')) + '\n')
    preview = re.search(r'<img[^>]+src="([^"]+)"[^>]+alt="' + re.escape(html.escape(recipe['name'], quote=True)) + '"', text)
    if preview:
        (DEST / 'previews' / (slug + '.svg')).write_bytes(get(BASE + preview[1]))
    return {'id': slug, 'name': recipe['name'], 'source': recipe['source'], 'sha256': hashlib.sha256(raw).hexdigest(), 'operations': len(recipe['steps']), 'controls': len(recipe['controls']), 'referencePreview': bool(preview)}


def main():
    for name in ['recipes', 'previews']:
        (DEST / name).mkdir(parents=True, exist_ok=True)
    homepage = get(BASE).decode()
    paths = list(dict.fromkeys(re.findall(r'href="(/patterns/[^"/]+)"', homepage)))
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        catalog = list(pool.map(acquire, paths))
    (DEST / 'catalog.json').write_text(json.dumps(catalog, indent=2) + '\n')
    (DEST / 'provenance.json').write_text(json.dumps({'source': BASE, 'author': 'Nikolaj Sokolowski', 'license': BASE + '/license', 'scope': 'Local personal studies. No redistribution permission is asserted.', 'count': len(catalog)}, indent=2) + '\n')
    # The lettering pattern embeds an Inter Bold font. Keep the font local.
    page = get(BASE + paths[0]).decode()
    player_path = re.search(r'component-url="([^"]*PatternPlayer[^"]*)"', page)[1]
    player_url = urllib.parse.urljoin(BASE, player_path)
    player = get(player_url).decode()
    for dependency in re.findall(r'from"([^"]+)"', player):
        if 'RemoveButton' not in dependency:
            continue
        module = get(urllib.parse.urljoin(player_url, dependency)).decode()
        font = re.search(r'["\'](AAEA[A-Za-z0-9+/=]{1000,})["\']', module)
        if font:
            (DEST / 'reference-font.ttf').write_bytes(base64.b64decode(font[1]))
            subprocess.run(['node', str(ROOT / 'tools/shapes/font.js')], check=True)
            break
    if not (DEST / 'glyphs.json').exists():
        raise RuntimeError('The reference font could not be read. The lettering study is incomplete.')
    print(f'Imported {len(catalog)} local pattern studies to {DEST}')


if __name__ == '__main__':
    main()
