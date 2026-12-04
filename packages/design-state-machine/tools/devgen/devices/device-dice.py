import sys, os, json, copy
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import *
# ---------------------------------------------------------------- device-dice: the Random button of every device
# The machine, the intents, the keys and the declarations of icon-dice; the pips are small filled boxes, because the
# Max drawing has no round line caps (the zero-length strokes of icon-dice draw nothing there).
src = json.load(open(COMPONENTS + 'icon-dice.json'))
d = copy.deepcopy({k: v for k, v in src.items() if k != 'source'})
d['name'] = 'device-dice'
d['description'] = "The Random button of a device: a die. A click gives every visible parameter of the device a random value (the Max adapter does it). The pips are small filled boxes, so they draw in Max."
PIPS = {'pip0': (7, 6), 'pip1': (13, 6), 'pip2': (10, 9), 'pip3': (7, 12), 'pip4': (13, 12)}
for k, (x, y) in PIPS.items():
    d['parts'][k] = {"kind": "box", "rect": [x - 1.25, y - 1.25, 2.5, 2.5], "radius": 1}
for r in d['look']:
    if r['part'] in PIPS and 'stroke' in r['set']:
        r['set'] = {"fill": r['set']['stroke'], **{k: v for k, v in r['set'].items() if k not in ('stroke', 'width')}}
emit('device-dice', d)
