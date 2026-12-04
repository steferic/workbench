"""Check that each generated component is what its generator writes.

    python3 tools/devgen/verify.py            # fail on a difference
    python3 tools/devgen/verify.py --write    # write the generator output into components/
    python3 tools/devgen/verify.py --project <project>   # the generators of a project (docs/projects.md)

A generated component has "source": the script that writes it (common.write()
adds it). This tool runs every generator into a temporary folder
(DSM_DEVGEN_OUT) and compares each output with components/<name>.json. A
difference means that someone edited the JSON by hand (the next generation
loses that edit) or did not generate after a generator edit. Edit the script
named in "source", then run this tool with --write.

A component without "source" is hand-written: edit its JSON. The legacy
scripts camera_widgets.py, neu_widgets.py and rack_widgets.py
derive components from other components and are not checked here.
"""
import json, os, subprocess, sys, tempfile, shutil
from concurrent.futures import ThreadPoolExecutor
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
COMPONENTS = os.path.join(REPO, 'components')
SCRIPTS = [os.path.join(HERE, f) for f in ('widgets.py', 'seq.py', 'menu.py', 'variants.py', 'tintkit.py')] + sorted(
    os.path.join(HERE, 'devices', f) for f in os.listdir(os.path.join(HERE, 'devices'))
    if f.endswith('.py') and f != 'quatro_family.py')
# --project <dir>: check the generators of a project (tools/sources.js) instead: every <generators>/*.py whose name does
# not start with "_" (a helper), against the project's components.
if '--project' in sys.argv:
    PROJECT = os.path.abspath(sys.argv[sys.argv.index('--project') + 1])
    MANIFEST = json.load(open(os.path.join(PROJECT, '.dsm', 'project.json')))
    REPO, COMPONENTS = PROJECT, os.path.join(PROJECT, MANIFEST['components'])
    GEN = os.path.join(PROJECT, MANIFEST['generators'])
    SCRIPTS = sorted(os.path.join(GEN, f) for f in os.listdir(GEN) if f.endswith('.py') and not f.startswith('_'))


def run(script, out):
    os.makedirs(out)
    r = subprocess.run([sys.executable, script], cwd=REPO, capture_output=True, text=True,
                       env=dict(os.environ, DSM_DEVGEN_OUT=out, PYTHONDONTWRITEBYTECODE='1'))
    if r.returncode:
        return script, None, r.stderr.strip().splitlines()[-1:] or ['exit %d' % r.returncode]
    rel = os.path.relpath(script, REPO)
    own = {}
    for f in os.listdir(out):
        d = json.load(open(os.path.join(out, f)))
        if d.get('source') == rel:        # skip what the script writes as a side effect (shared widgets)
            own[f[:-5]] = os.path.join(out, f)
    return script, own, None


def first_difference(a, b, path=''):
    if type(a) != type(b) and not (isinstance(a, (int, float)) and isinstance(b, (int, float))):
        return path or '/'
    if isinstance(a, dict):
        for k in sorted(set(a) | set(b)):
            if k not in a or k not in b:
                return '%s/%s' % (path, k)
            d = first_difference(a[k], b[k], '%s/%s' % (path, k))
            if d:
                return d
        return None
    if isinstance(a, list):
        if len(a) != len(b):
            return '%s (length %d, generator %d)' % (path, len(a), len(b))
        for i, (x, y) in enumerate(zip(a, b)):
            d = first_difference(x, y, '%s/%d' % (path, i))
            if d:
                return d
        return None
    return None if a == b else (path or '/')


def main():
    write = '--write' in sys.argv
    tmp = tempfile.mkdtemp(prefix='dsm-devgen-')
    try:
        with ThreadPoolExecutor(8) as pool:
            results = list(pool.map(lambda s: run(s, os.path.join(tmp, os.path.basename(s)[:-3])), SCRIPTS))
        failed, generated = [], {}
        for script, own, err in results:
            if err:
                failed.append('%s: %s' % (os.path.relpath(script, REPO), err[0]))
            else:
                generated.update(own)
        problems = []
        for name, f in sorted(generated.items()):
            dest = os.path.join(COMPONENTS, name + '.json')
            gen = json.load(open(f))
            if write:
                shutil.copyfile(f, dest)
                continue
            if not os.path.exists(dest):
                problems.append('%s: not in components/ (run with --write)' % name)
                continue
            have = json.load(open(dest))
            d = first_difference(have, gen)
            if d:
                problems.append('%s: differs from %s at %s' % (name, gen['source'], d))
        hand, stale = [], []
        for f in sorted(os.listdir(COMPONENTS)):
            if not f.endswith('.json'):
                continue
            name, c = f[:-5], json.load(open(os.path.join(COMPONENTS, f)))
            if name in generated:
                continue
            if c.get('source'):
                stale.append('%s: names %s, which does not write it' % (name, c['source']))
            else:
                hand.append(name)
        problems += stale
        print('%d generated components %s, %d hand-written or legacy components.' % (
            len(generated), 'written' if write else 'checked', len(hand)))
        for p in failed + problems:
            print('  ' + p)
        sys.exit(1 if failed or (problems and not write) else 0)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    main()
