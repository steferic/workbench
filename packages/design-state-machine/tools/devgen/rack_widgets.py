# The widgets of the group rack (group-rack.json of the camera app): rack-tab (a tab of the nav rail), rack-cost (the cost badge of the title bar),
# rack-target (one control that a macro turns, with its range) and rack-macro (one macro: a name, a knob,
# a Map chip and its targets). rack-tab has the machine, the look and the keys of chip-panel; the others are new.
#
#   python3 tools/devgen/rack_widgets.py
#
# The declarations (invariants, ignore, still) are in tools/devgen/decl/rack-*.decl.json. A new event needs an entry in `rules` below.
import json, os, subprocess, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
R = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))

def load(n): return json.load(open(ROOT + n + '.json'))
def save_decl(n, d):
    json.dump({k: d[k] for k in ("invariants", "ignore", "still")}, open(os.path.join(S, n + '.decl.json'), 'w'), indent=1)

# ---- the reason of an ignore entry: what the machine cannot show
def why(event, when):
    w = when if isinstance(when, str) else ','.join(when)
    if event == 'DISABLE': return 'The widget is already disabled.'
    if event == 'ENABLE': return 'The widget is already enabled.'
    if event in ('FOCUS',):
        return 'The widget already has focus.' if 'focused' in w else 'A disabled widget cannot take focus.'
    if event == 'BLUR': return 'The widget has no focus to lose.'
    if event == 'KEY_ACTIVATE': return 'A key acts only on the widget that has focus.'
    if event.startswith('POINTER'):
        if 'disabled' in w: return 'A disabled widget ignores the pointer.'
        if event == 'POINTER_ENTER': return 'The pointer is already over the widget.'
        if event == 'POINTER_LEAVE': return 'The pointer is not over the widget, so it cannot leave.'
        if event == 'POINTER_DOWN': return 'The adapter sends POINTER_ENTER before POINTER_DOWN, so a press starts from hover.' if 'rest' in w else 'The widget is already held down.'
        if event == 'POINTER_UP': return 'A release without a press does nothing.'
    if event == 'LIFT': return 'A disabled row cannot be lifted.' if 'disabled' in w else 'The row is already in a drag: one drag at a time.'
    if event == 'LAND': return 'The row is not the one that is dragged, so there is nothing to put down.'
    if event.startswith('OVER.'):
        if 'disabled' in w: return 'A disabled row is not a place to drop.'
        if 'lifted' in w: return 'The row that is dragged is not a place to drop on itself.'
        return 'The row already shows this drop mark, or none: the host sends the event on every pointer move.'
    if event.startswith('MAP.'): return 'The host reports the mapping on every change, so a repeat is normal and changes nothing.'
    if event.startswith('TARGETS.') or event.startswith('LOAD.') or event.startswith('VALUE_') or event.startswith('POWER.'):
        return 'The host reports this on every change, so a repeat is normal and changes nothing.'
    return 'TODO ' + event

def finish(name, comp, invariants, still=None):
    """Write the component with the invariants, ask the check for the ignore entries, write their reasons."""
    comp.update({"invariants": invariants, "ignore": [], "still": still or []})
    open(ROOT + name + '.json', 'w').write(json.dumps(comp, indent=2, ensure_ascii=False) + '\n')
    out = subprocess.run(['node', os.path.join(R, 'tools/check.js'), name, '--suggest'], capture_output=True, text=True, cwd=R)
    if out.returncode: print(out.stderr); raise SystemExit(name + ': the suggest failed')
    sug = json.loads(out.stdout)
    ig = []
    for e in sug['ignore']:
        ig.append({"event": e["event"], "when": e["when"], "why": why(e["event"], e["when"])})
    comp["ignore"] = ig
    open(ROOT + name + '.json', 'w').write(json.dumps(comp, indent=2, ensure_ascii=False) + '\n')
    save_decl(name, comp)
    print('wrote', name, len(ig), 'ignores')

def inv(a, b, w): return {"never": [a, b], "why": w}
DIS_PTR = "A disabled widget ignores the pointer: POINTER_ENTER is guarded on enabled, and DISABLE sends hover back to rest."

# ================================================================= rack-tab: a tab of the nav rail (chip-panel, 26 x 22)
c = load('chip-panel'); c["name"] = "rack-tab"; c["machine"]["id"] = "rack-tab"
c["description"] = "A tab of the nav rail of a rack: the chain of a region (CH, FG, BG, SCR, CAM), the settings (SET) or the macros (MAC). Filled in the accent colour when it is the tab that shows. Same machine, look and keys as `chip-panel`."
c["size"] = {"w": 26, "h": 22}; c["slots"] = {"label": "CH"}
c["parts"]["hit"]["rect"] = [0, 0, 26, 22]; c["parts"]["hit"]["radius"] = 3
c["parts"]["label"]["rect"] = [0, 0, 26, 22]; c["parts"]["label"]["size"] = 8
c["parts"]["ring"]["outset"] = 1.5
for s in c["stories"]: s["why"] = s["why"].replace("chip", "tab").replace("The tab", "The tab")
dd = json.load(open(os.path.join(S, 'chip-panel.decl.json')))
c.update({k: dd[k] for k in ("invariants", "ignore", "still")})
open(ROOT + 'rack-tab.json', 'w').write(json.dumps(c, indent=2, ensure_ascii=False) + '\n')
save_decl('rack-tab', c)

# ================================================================= rack-cost: the cost badge of the title bar
W, H = 46, 14
cost = {**BASE, "name": "rack-cost", "surround": "surface.device",
 "description": "The cost badge of a rack: the time of its chain in milliseconds. Its colour follows the load, as the badge of a card does: quiet when cheap, the signal colour when moderate, the alert colour when heavy. The host reports the load (LOAD.CHEAP, LOAD.MODERATE, LOAD.HEAVY) and the text. It has no pointer.",
 "machine": {"id": "rack-cost", "type": "parallel", "states": {
   "availability": AVAIL,
   "load": {"initial": "cheap", "states": {
      "cheap": {"on": {"LOAD.MODERATE": "moderate", "LOAD.HEAVY": "heavy"}},
      "moderate": {"on": {"LOAD.CHEAP": "cheap", "LOAD.HEAVY": "heavy"}},
      "heavy": {"on": {"LOAD.CHEAP": "cheap", "LOAD.MODERATE": "moderate"}}}}}},
 "size": {"w": W, "h": H}, "slots": {"label": "0.6 ms"},
 "parts": {"body": {"kind": "box", "rect": [0, 0, W, H], "radius": 7},
   "label": {"kind": "text", "slot": "label", "rect": [0, 0, W, H], "align": "center", "type": "caption", "size": 9, "on": "body"}},
 "look": [L("body", {"fill": "surface.group", "stroke": "line.surface"}), L("label", {"text": "text.surface-quiet"}),
   L("label", {"text": "signal.primary"}, "load.moderate"), L("label", {"text": "state.alert"}, "load.heavy"),
   L("label", {"text": "state.inactive"}, "availability.disabled")],
 "motion": [M("label", "hover"), *FADE],
 "stories": [story("Cheap", "The chain costs little: the time is quiet.", ["load.cheap", "availability.enabled"]),
   story("Moderate", "The chain costs a fair part of the frame: the time takes the signal colour.", ["load.moderate", "availability.enabled"]),
   story("Heavy", "The chain is expensive: the time is in the alert colour.", ["load.heavy", "availability.enabled"]),
   story("Off", "The rack is off: the time is inactive.", ["availability.disabled"])]}
finish('rack-cost', cost, [])

# ================================================================= rack-target: one control that a macro turns (95 x 23)
TW, TH = 95, 23
target = {**BASE, "name": "rack-target", "surround": "surface.group",
 "description": "One control that a macro turns: its name, and under it the value that it takes when the macro is at 0 (min) and at 1 (max), and a remove button. A max below the min runs the control backwards. For a choice, the ends are option names; for a switch, Off and On. The two numbers and the button are widgets of their own.",
 "machine": {"id": "rack-target", "type": "parallel", "states": {"availability": AVAIL}},
 "size": {"w": TW, "h": TH}, "slots": {"label": "Block Size"},
 "parts": {
   "label": {"kind": "text", "slot": "label", "rect": [1, 0, TW - 2, 9], "align": "left", "type": "caption", "size": 8, "on": "group"},
   "min": child("numbox-mod", [0, 9], [38, 14], {"value": "0.00"}, [{"when": ["availability.disabled"], "send": "DISABLE", "otherwise": "ENABLE"}]),
   "max": child("numbox-mod", [40, 9], [38, 14], {"value": "1.00"}, [{"when": ["availability.disabled"], "send": "DISABLE", "otherwise": "ENABLE"}]),
   "remove": child("icon-button", [TW - 15, 9], [14, 14], {"label": "×"}, [{"when": ["availability.disabled"], "send": "DISABLE", "otherwise": "ENABLE"}])},
 "look": [L("label", {"text": "text.surface-quiet"}), L("label", {"text": "state.inactive"}, "availability.disabled")],
 "motion": [M("label", "hover"), *FADE],
 "stories": [story("Enabled", "The name of the control, and the two ends of its range.", ["availability.enabled"]),
   story("Disabled", "The rack is off.", ["availability.disabled"])]}
# the name sits on the group ground of the macro: a box for the contrast check
target["parts"] = {"group": {"kind": "box", "rect": [0, 0, TW, TH], "radius": 2}, **target["parts"]}
target["look"].insert(0, L("group", {"fill": "surface.group"}))
finish('rack-target', target, [])

# ================================================================= rack-macro: one macro (101 x 166)
MW, MH = 101, 166
def tbind(): return [{"when": ["availability.disabled"], "send": "DISABLE", "otherwise": "ENABLE"}]
macro = {**BASE, "name": "rack-macro", "surround": "surface.section",
 "description": "One macro of a rack, a column of the macros view: its name, a knob (the value of the macro), a Map chip and the list of controls that it turns, each with its range (up to three; the count says how many there are). Map starts a wait: the rack shows its chain, and each control that a person clicks joins the list (a second click takes it off). While the macro waits, the column has an outline and the chip says Done. The knob, the chip and the rows are widgets of their own. The names, the numbers and the count belong to the host.",
 "machine": {"id": "rack-macro", "type": "parallel", "states": {
   "availability": AVAIL,
   "mapping": {"initial": "idle", "states": {"idle": {"on": {"MAP.ON": "mapping"}}, "mapping": {"tags": ["waiting"], "on": {"MAP.OFF": "idle"}}}},
   "targets": {"initial": "none", "states": {
      "none": {"on": {"TARGETS.ONE": "one", "TARGETS.TWO": "two", "TARGETS.THREE": "three"}},
      "one": {"on": {"TARGETS.NONE": "none", "TARGETS.TWO": "two", "TARGETS.THREE": "three"}},
      "two": {"on": {"TARGETS.NONE": "none", "TARGETS.ONE": "one", "TARGETS.THREE": "three"}},
      "three": {"on": {"TARGETS.NONE": "none", "TARGETS.ONE": "one", "TARGETS.TWO": "two"}}}}}},
 "size": {"w": MW, "h": MH}, "slots": {"name": "Macro 1", "count": "", "empty": "no controls", "emptyMapping": "click controls…"},
 "parts": {
   "body": {"kind": "box", "rect": [0, 0, MW, MH], "radius": 4},
   "mapRing": {"kind": "box", "rect": [0, 0, MW, MH], "radius": 4},
   "name": {"kind": "text", "slot": "name", "rect": [4, 1, MW - 8, 12], "align": "center", "type": "label", "size": 9, "on": "body"},
   "knob": child("knob", [(MW - 48) / 2, 14], None, {"label": "", "value": "0 %"}, tbind()),
   "map": child("chip-panel", [6, 76], [46, 15], {"label": "Map"},
      [{"when": ["mapping.mapping"], "send": "VALUE_ON", "otherwise": "VALUE_OFF", "slot": {"label": "Done"}, "otherwiseSlot": {"label": "Map"}}] + tbind()),
   "count": {"kind": "text", "slot": "count", "rect": [56, 76, MW - 60, 15], "align": "left", "type": "caption", "size": 8, "on": "body"},
   "empty": {"kind": "text", "slot": "empty", "rect": [4, 104, MW - 8, 12], "align": "center", "type": "caption", "size": 8, "on": "body"},
   "t1": child("rack-target", [3, 95], None, {"label": "Control"}, tbind()),
   "t2": child("rack-target", [3, 119], None, {"label": "Control"}, tbind()),
   "t3": child("rack-target", [3, 143], None, {"label": "Control"}, tbind())},
 "look": [
   L("body", {"fill": "surface.group", "stroke": "line.surface"}),
   L("mapRing", {"stroke": "signal.primary", "width": 1.5, "hidden": True}),
   L("name", {"text": "text.surface"}), L("count", {"text": "text.surface-quiet"}), L("empty", {"text": "text.surface-quiet"}),
   L("count", {"hidden": True}, "targets.none"),
   L("empty", {"hidden": True}), L("empty", {"hidden": False}, "targets.none"),
   L("t1", {"hidden": True}), L("t2", {"hidden": True}), L("t3", {"hidden": True}),
   L("t1", {"hidden": False}, "targets.one"), L("t1", {"hidden": False}, "targets.two"), L("t1", {"hidden": False}, "targets.three"),
   L("t2", {"hidden": False}, "targets.two"), L("t2", {"hidden": False}, "targets.three"), L("t3", {"hidden": False}, "targets.three"),
   L("mapRing", {"hidden": False}, "mapping.mapping"), L("name", {"text": "signal.primary"}, "mapping.mapping"), L("empty", {"slot": "emptyMapping"}, "mapping.mapping"),
   L("name", {"text": "state.inactive"}, "availability.disabled"), L("count", {"text": "state.inactive"}, "availability.disabled"), L("empty", {"text": "state.inactive"}, "availability.disabled")],
 "motion": [M("mapRing", "hover"), M("name", "hover"), M("count", "swap"), M("empty", "swap"),
   M("t1", "panel-reveal"), M("t2", "panel-reveal"), M("t3", "panel-reveal"), *FADE],
 "stories": [
   story("No controls", "A new macro: the knob, the Map chip, and a note that it turns nothing yet.", ["targets.none", "mapping.idle", "availability.enabled"]),
   story("One control", "A macro that turns one control.", ["targets.one", "mapping.idle"]),
   story("Three controls", "A macro that turns three controls (the column shows up to three).", ["targets.three", "mapping.idle"]),
   story("Mapping", "The macro waits for a click on a control of the rack: an outline, and the chip says Done.", ["mapping.mapping", "targets.two"], {"map": ["value.on"]}),
   story("Mapping, empty", "The macro waits, and has nothing yet.", ["mapping.mapping", "targets.none"]),
   story("Off", "The rack is off.", ["availability.disabled", "targets.two"])]}
finish('rack-macro', macro, [])
