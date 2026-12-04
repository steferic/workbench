import json, os
S=os.path.join(os.path.dirname(os.path.abspath(__file__)),'decl')
ROOT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','components')+os.sep
def IN(state=None, not_=None):
    p={}
    if state: p["state"]=state
    if not_: p["not"]=not_
    return {"type":"in","params":p}
def G(target,state): return {"target":target,"guard":IN([state] if isinstance(state,str) else state)}
def load_decl(name):
    f=os.path.join(S,name+'.decl.json')
    return json.load(open(f)) if os.path.exists(f) else {"invariants":[],"ignore":[],"still":[]}
def write(name,d):
    import common
    common.write(name,d)
def L(part,set_,when=None):
    r={"part":part,"set":set_}
    if when: r={"when":when,**r}
    return r
def M(part,token,**kw): return {**kw,"part":part,"token":token}
def story(name,why,state,children=None):
    d={"name":name,"why":why,"state":state}
    if children: d["children"]=children
    return d
BASE={"schema":"dsm-component-v1"}
AVAIL={"initial":"enabled","states":{"enabled":{"on":{"DISABLE":"disabled"}},"disabled":{"tags":["inactive"],"on":{"ENABLE":"enabled"}}}}
def press():
    return {"initial":"rest","states":{
      "rest":{"on":{"POINTER_ENTER":G("hover","availability.enabled")}},
      "hover":{"on":{"POINTER_LEAVE":"rest","POINTER_DOWN":"pressed","DISABLE":"rest"}},
      "pressed":{"on":{"POINTER_UP":"hover","POINTER_LEAVE":"rest","DISABLE":"rest"}}}}
def focus(extra):
    on={"BLUR":"blurred","DISABLE":"blurred"}; on.update(extra)
    return {"initial":"blurred","states":{"blurred":{"on":{"FOCUS":G("focused","availability.enabled")}},"focused":{"tags":["focused"],"on":on}}}
FOCUS_LOOK=lambda part:L(part,{"stroke":"line.focus","width":"focus"},"focus.focused")
FADE=[{"from":"availability.disabled","to":"availability.enabled","token":"fade-inactive"},{"to":"availability.disabled","token":"fade-inactive"}]

# ------------------------------------------------------------------ step-grid
grid_machine={"id":"step-grid","type":"parallel","states":{
  "availability":AVAIL,
  "interaction":{"initial":"rest","states":{
    "rest":{"on":{"POINTER_ENTER":G("hover","availability.enabled")}},
    "hover":{"on":{"POINTER_LEAVE":"rest","POINTER_DOWN":"editing","TRIGGER_TOGGLE":{"actions":"trigger"},"DISABLE":"rest"}},
    "editing":{"on":{"POINTER_UP":"hover","CANCEL":"hover","DISABLE":"rest"}}}},
  "focus":focus({"KEY_MOVE":{"actions":"gesture"},"KEY_ADJUST":{"actions":"gesture"},"KEY_TRIGGER":{"actions":"gesture"}}),
  "run":{"initial":"idle","states":{"idle":{"on":{"RUN.ON":"playing"}},"playing":{"on":{"RUN.OFF":"idle"}}}}}}
step_grid={**BASE,"name":"step-grid","surround":"surface.display",
 "description":"The step grid of LFO-Seq: up to 8 x 8 cells, each with a value (the size of its square) and a trigger (a square, or a dot when it has none). A drag on a cell sets its value, a shift-click toggles its trigger, and the playhead outlines the current step. The cells are data that the host owns (a `cells` part); this machine owns the interaction: hover, editing, focus, and whether the sequencer runs.",
 "machine":grid_machine,"size":{"w":140,"h":132},"slots":{"hint":"drag: value · shift-click: trigger"},
 "parts":{
  "well":{"kind":"box","rect":[0,0,140,132],"radius":3},
  "cells":{"kind":"cells","rect":[0,0,140,132],"pad":5,"bottom":11,"maxCols":8,"maxRows":8},
  "hint":{"kind":"text","slot":"hint","rect":[6,120,128,10],"align":"left","type":"caption","size":8,"on":"well"},
  "ring":{"kind":"ring","around":"well","outset":2},
  "hit":{"kind":"box","rect":[0,0,140,132],"radius":3}},
 "look":[
  L("well",{"fill":"surface.display"}),
  L("cells",{"stroke":"line.display","fill":"signal.primary","dot":"line.control","edit":"signal.secondary"}),
  L("hint",{"text":"text.display-label"}),
  L("well",{"stroke":"line.display"},"interaction.hover"),
  L("well",{"stroke":"signal.secondary"},"interaction.editing"),
  L("cells",{"current":"text.display"},"run.playing"),
  FOCUS_LOOK("ring"),
  L("cells",{"fill":"state.inactive","dot":"state.inactive","edit":None,"current":None},"availability.disabled"),
  L("hint",{"text":"state.inactive"},"availability.disabled")],
 "motion":[M("well","hover"),M("cells","hover"),M("hint","hover"),M("ring","hover")]+FADE,
 "hit":"hit",
 "intents":[{"name":"edit","pointer":["POINTER_DOWN"],"keyboard":["KEY_ADJUST"]},{"name":"trigger","pointer":["TRIGGER_TOGGLE"],"keyboard":["KEY_TRIGGER"]},{"name":"select","pointer":[],"keyboard":["KEY_MOVE"]}],
 "keys":[{"key":"ArrowLeft","event":"KEY_MOVE"},{"key":"ArrowRight","event":"KEY_MOVE"},{"key":"ArrowUp","event":"KEY_ADJUST"},{"key":"ArrowDown","event":"KEY_ADJUST"},{"key":" ","event":"KEY_TRIGGER"}],
 "stories":[story("Rest","Each cell shows its value and its trigger.",["interaction.rest","run.idle","focus.blurred"]),
   story("Hover","The pointer is over the grid.",["interaction.hover"]),
   story("Editing a cell","The dragged cell takes the cyan colour, and the well an outline.",["interaction.editing"]),
   story("Playing","The playhead outlines the current step.",["run.playing","interaction.rest","focus.blurred"]),
   story("Focused","The keyboard has focus: arrows move and change, Space toggles the trigger.",["focus.focused","interaction.rest"]),
   story("Disabled","The device is off.",["availability.disabled"])]}
write('step-grid',step_grid)

# ------------------------------------------------------------------ chip-map
KIT_SLOT=json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','kits','audio-device','regions','slot.json')))
KIT_SLOT.pop('description',None)
def mapping_region(prefix=""):
    return json.loads(json.dumps(KIT_SLOT))
def _old_mapping_region(prefix=""):
    return {"initial":"stable","states":{
      "stable":{"initial":"empty","on":{"LEARN.ON":"learning"},"states":{
        "empty":{"on":{"MAPPED":"mapped"}},"mapped":{"on":{"CLEARED":"empty"}},"last":{"type":"history"}}},
      "learning":{"on":{"LEARN.OFF":"stable.last","MAPPED":"stable.mapped","CLEARED":"stable.empty"}}}}
chip_map={**BASE,"name":"chip-map",
 "description":"The Map chip of a mapping slot: 'Map' when unmapped, the name of the target when mapped (cut to fit: 5 characters and an ellipsis; the devices themselves cut to 12), the name in red with a line under it when the target is missing, and breathing while it waits for the user to pick a parameter. Its states are the kit's slot region (kits/audio-device/regions/slot.json), and so are its events: MAP, SELECT, CANCEL, CLEAR, RESTORE, RESTORE_MISSING, TARGET_REMOVED, TARGET_RESTORED. Cancelling a wait returns to the state before it (a history state).",
 "machine":{"id":"chip-map","type":"parallel","states":{"availability":AVAIL,"mapping":mapping_region(),"interaction":press(),"focus":focus({"KEY_ACTIVATE":{"actions":"gesture"}})}},
 "size":{"w":38,"h":15},"slots":{"label":"Map","target":"Frequ…","map":"Map"},
 "parts":{
  "hit":{"kind":"box","rect":[0,0,38,15],"radius":2},
  "label":{"kind":"text","slot":"label","rect":[3,0,34,15],"align":"left","type":"caption","size":9,"on":"hit"},
  "blink":{"kind":"text","slot":"map","rect":[3,0,34,15],"align":"left","type":"caption","size":9,"on":"hit","pulse":"blink-learn"},
  "warn":{"kind":"box","rect":[3,13.3,32,1.2],"radius":0},
  "ring":{"kind":"ring","around":"hit","outset":1.5}},
 "look":[
  L("label",{"text":"signal.primary"}),
  L("blink",{"text":"signal.primary","hidden":True}),
  L("warn",{"fill":"state.alert","hidden":True}),
  L("label",{"slot":"target"},"mapping.stable.mapped"),
  L("label",{"slot":"target","text":"state.alert"},"mapping.stable.unavailable"),
  L("warn",{"hidden":False},"mapping.stable.unavailable"),
  L("label",{"hidden":True},"mapping.learning"),
  L("blink",{"hidden":False},"mapping.learning"),
  L("hit",{"fill":"line.display","alpha":0.5},"interaction.hover"),
  L("hit",{"fill":"line.display"},"interaction.pressed"),
  FOCUS_LOOK("ring"),
  L("label",{"text":"state.inactive"},"availability.disabled"),
  L("blink",{"text":"state.inactive"},"availability.disabled")],
 "motion":[M("hit","hover"),M("label","swap"),M("blink","swap"),M("warn","hover"),M("ring","hover")]+FADE,
 "hit":"hit",
 "intents":[{"name":"map","pointer":["POINTER_UP"],"keyboard":["KEY_ACTIVATE"]}],
 "keys":[{"key":"Enter","event":"KEY_ACTIVATE"},{"key":" ","event":"KEY_ACTIVATE"}],
 "stories":[story("Unmapped","It says Map.",["mapping.stable.unmapped","interaction.rest","focus.blurred"]),
   story("Mapped","It says the name of the target, cut to 5 characters and an ellipsis.",["mapping.stable.mapped","interaction.rest","focus.blurred"]),
   story("Target missing","The name turns red and a line shows under it: the target was deleted.",["mapping.stable.unavailable","interaction.rest","focus.blurred"]),
   story("Waiting for a parameter","The text breathes until the user picks a parameter.",["mapping.learning"]),
   story("Hover","The pointer is over the chip.",["interaction.hover","mapping.stable.unmapped"]),
   story("Focused","The keyboard has focus.",["focus.focused","interaction.rest","mapping.stable.unmapped"]),
   story("Disabled","The device is off.",["availability.disabled"])]}
write('chip-map',chip_map)

# ------------------------------------------------------------------ slot-row
# A slot row keeps the chip inside it in the same state (the events are the kit's).
MAP_BINDS=[{"when":["mapping.learning"],"send":"MAP","otherwise":"CANCEL"},
           {"when":["mapping.stable.mapped"],"send":"RESTORE"},
           {"when":["mapping.stable.unavailable"],"send":"RESTORE_MISSING"},
           {"when":["mapping.stable.unmapped"],"send":"CLEAR"}]
DIS_BIND={"when":["availability.disabled"],"send":"DISABLE","otherwise":"ENABLE"}
def child(comp,at,size=None,slots=None,bind=None):
    d={"kind":"child","component":comp,"at":at}
    if size: d["size"]=size
    if slots: d["slots"]=slots
    d["bind"]=bind or []
    return d
UNMAPPED_OR_OFF={"when":[],"any":["availability.disabled","mapping.stable.unmapped","mapping.learning"],"send":"DISABLE","otherwise":"ENABLE"}
slot_row={**BASE,"name":"slot-row",
 "description":"One mapping slot of LFO-Seq: a source (V, the value, or T, the gate), the slot number, the Map chip, a floor and a ceiling (min and max, in percent of the target range: a min above the max inverts the slot), and a clear button. The floor, the ceiling and the clear button work only when the slot is mapped. The slot is one of six; the device says which of them waits for a parameter.",
 "machine":{"id":"slot-row","type":"parallel","states":{
   "availability":AVAIL,
    "mapping":mapping_region(),
   "source":{"initial":"v","states":{"v":{"on":{"SOURCE.TOGGLE":"t"}},"t":{"on":{"SOURCE.TOGGLE":"v"}}}}}},
 "size":{"w":154,"h":15},"slots":{"num":"1"},
 "parts":{
  "src":child("chip-panel",[0,0],[22,15],{"label":"V"},[{"when":["source.t"],"slot":{"label":"T"},"otherwiseSlot":{"label":"V"}},DIS_BIND]),
  "numtext":{"kind":"text","slot":"num","rect":[24,3,8,9],"align":"left","type":"caption","size":9},
  "map":child("chip-map",[34,0],None,None,MAP_BINDS+[DIS_BIND]),
  "min":child("numbox-mod",[75,0],[30,15],{"value":"0%"},[UNMAPPED_OR_OFF]),
  "max":child("numbox-mod",[106,0],[30,15],{"value":"100%"},[UNMAPPED_OR_OFF]),
  "clear":child("chip-panel",[139,0],[15,15],{"label":"×"},[UNMAPPED_OR_OFF])},
 "look":[L("numtext",{"text":"text.surface-quiet"}),L("numtext",{"text":"state.inactive"},"availability.disabled")],
 "motion":[M("numtext","hover")],
 "stories":[story("Empty","The Map chip says Map; min, max and clear are off.",["mapping.stable.unmapped","availability.enabled","source.v"]),
   story("Waiting for a parameter","The Map chip breathes.",["mapping.learning"]),
   story("Mapped","The chip names the target; min, max and clear work.",["mapping.stable.mapped","source.v"]),
   story("Source T","The source switch says T: the slot follows the gate.",["source.t","mapping.stable.mapped"]),
   story("Disabled","The device is off.",["availability.disabled"])]}
write('slot-row',slot_row)


# ------------------------------------------------------------------ path-row (LFO-Cluster)
NUMTEXT_LOOK=[L("numtext",{"text":"text.surface-quiet"}),
  L("numtext",{"text":"signal.primary"},"mapping.stable.mapped"),
  L("numtext",{"text":"signal.primary"},"mapping.learning"),
  L("numtext",{"text":"state.alert"},"mapping.stable.unavailable"),
  L("numtext",{"text":"state.inactive"},"availability.disabled")]
path_row={**BASE,"name":"path-row",
 "description":"One mapping path of LFO-Cluster: the number of the path (in the colour of its state), the Map chip, a floor and a ceiling (min and max, in percent of the target range), and a clear button. The floor, the ceiling and the clear button work only when the path is mapped. Its states are the kit's slot region: unmapped, mapped, unavailable (the target is missing) and learning.",
 "machine":{"id":"path-row","type":"parallel","states":{"availability":AVAIL,"mapping":mapping_region()}},
 "size":{"w":130,"h":15},"slots":{"num":"1"},
 "parts":{
  "numtext":{"kind":"text","slot":"num","rect":[0,3,8,9],"align":"left","type":"caption","size":9},
  "map":child("chip-map",[10,0],None,None,MAP_BINDS+[DIS_BIND]),
  "min":child("numbox-mod",[51,0],[30,15],{"value":"0%"},[UNMAPPED_OR_OFF]),
  "max":child("numbox-mod",[82,0],[30,15],{"value":"100%"},[UNMAPPED_OR_OFF]),
  "clear":child("chip-panel",[115,0],[15,15],{"label":"×"},[UNMAPPED_OR_OFF])},
 "look":NUMTEXT_LOOK,
 "motion":[M("numtext","hover")],
 "stories":[story("Unmapped","The Map chip says Map; min, max and clear are off.",["mapping.stable.unmapped","availability.enabled"]),
   story("Waiting for a parameter","The number and the chip breathe.",["mapping.learning"]),
   story("Mapped","The chip names the target; min, max and clear work.",["mapping.stable.mapped"]),
   story("Target missing","The number and the name are red: the target was deleted.",["mapping.stable.unavailable"]),
   story("Disabled","The device is off.",["availability.disabled"])]}
write('path-row',path_row)


