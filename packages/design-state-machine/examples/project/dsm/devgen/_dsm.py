"""Put the DSM's generator library (tools/devgen) on the path of a project's generator. The DSM is DSM_ROOT, or a
folder above the project that holds tools/devgen/common.py, or design-state-machine beside the project."""
import os, sys

def _root():
    if os.environ.get('DSM_ROOT'): return os.environ['DSM_ROOT']
    d = os.path.dirname(os.path.abspath(__file__))
    while d != os.path.dirname(d):
        if os.path.exists(os.path.join(d, 'tools', 'devgen', 'common.py')): return d
        if os.path.exists(os.path.join(d, '.dsm', 'project.json')):
            sibling = os.path.join(os.path.dirname(d), 'design-state-machine')
            if os.path.exists(os.path.join(sibling, 'tools', 'devgen', 'common.py')): return sibling
        d = os.path.dirname(d)
    raise SystemExit('Cannot find the design-state-machine checkout: set DSM_ROOT')

ROOT = _root()
sys.path.insert(0, os.path.join(ROOT, 'tools', 'devgen'))
