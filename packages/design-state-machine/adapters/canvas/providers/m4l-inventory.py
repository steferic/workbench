"""Read native generator outputs without writing patches or build files."""
import sys, json, runpy, contextlib, io, subprocess, hashlib
from pathlib import Path
sys.dont_write_bytecode = True
root = Path(sys.argv[1]).resolve()
if not (root/'lib/amxd.py').is_file() or not (root/'devices').is_dir():
    raise SystemExit('This is not an m4l-devices project.')
sys.path.insert(0, str(root/'lib'))
import amxd
records = []
current = ''
def capture(name, kind, patch):
    p = patch.get('patcher', patch)
    controls = []
    for entry in p.get('boxes', []):
        b = entry['box']
        if b.get('varname') and b.get('parameter_enable'):
            controls.append({'name':b['varname'], 'kind':b['maxclass'], 'parameter':b.get('saved_attribute_attributes', {}).get('valueof', {})})
    records.append({'device':Path(name).stem, 'generator':current, 'kind':kind, 'controls':controls,
                    'sourceHash':hashlib.sha256((root/'devices'/(current+'.py')).read_bytes()).hexdigest()})
    return 0
amxd.write = capture
amxd.write_maxpat = lambda *a, **k: 0
for file in sorted((root/'devices').glob('*.py')):
    if file.stem in ('dsmprobe','dsmshapes','mpeprobe','rackprobe'):
        continue
    current = file.stem
    with contextlib.redirect_stdout(io.StringIO()):
        runpy.run_path(str(file))
def git(*args):
    try:
        return subprocess.check_output(['git','-C',str(root),*args],text=True,stderr=subprocess.DEVNULL).strip()
    except subprocess.CalledProcessError:
        return ''
print(json.dumps({'devices':records,'revision':git('rev-parse','HEAD'),'dirty':bool(git('status','--porcelain'))}))
