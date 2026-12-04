# The size variants of the kit's widgets, and the widgets of the Auto Filter structure:
# knob-lg and knob-sm (a knob in three sizes), dot-button (the power dot), strip (a collapsible section),
# and plate (a title plate for a section).
import json, os, copy
S=os.path.join(os.path.dirname(os.path.abspath(__file__)),'decl')
ROOT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','components')+os.sep
def load(n):
    import common
    return json.load(open(common.component_file(n)))
def decl(n):
    if not n: return None
    f=os.path.join(S,n+'.decl.json')
    return json.load(open(f)) if os.path.exists(f) else None
def save(n,d,decl_from=None):
    from common import apply_styles
    apply_styles(d)
    d.pop('source',None)
    dd=decl(n) or decl(decl_from) or {"invariants":[],"ignore":[],"still":[]}
    d.update({k:dd[k] for k in ("invariants","ignore","still")})
    import common
    common.emit(n,d)
    if not os.path.exists(os.path.join(S,n+'.decl.json')): json.dump(dd,open(os.path.join(S,n+'.decl.json'),'w'))

# ---- knob sizes: the ring, the pointer and the hit circle scale; the label and the value keep their size
def knob(name,W,H,d,r,arcw,desc):
    k=copy.deepcopy(load('knob')); k["name"]=name; k["machine"]["id"]=name; k["description"]=desc
    cx=W/2; cy=15+d/2+0.5
    k["size"]={"w":W,"h":H}
    P=k["parts"]
    P["label"]["rect"]=[0,0,W,12]
    P["bg"]["rect"]=[cx-d/2,cy-d/2,d,d]; P["bg"]["radius"]=d/2
    for a in ("track","arc"): P[a]["center"]=[cx,cy]; P[a]["r"]=r
    P["needle"]["points"]=[[cx,cy],[cx,cy-r*0.85]]; P["needle"]["pivot"]=[cx,cy]
    P["readout"]["rect"]=[0,cy+d/2+3,W,12]
    P["hit"]["rect"]=[cx-d/2-0.5,cy-d/2-0.5,d+1,d+1]; P["hit"]["radius"]=(d+1)/2
    for rule in k["look"]:
        if rule.get("part") in ("track","arc") and "width" in rule["set"]: rule["set"]["width"]=arcw
    return k
save('knob-lg',knob('knob-lg',64,78,42,19,3.5,"A large panel knob, for the main control of a section (the Freq knob of Auto Filter): the same machine, look and keys as `knob`, with a ring 42 across. The parameter owns the value."),'knob')
save('knob-sm',knob('knob-sm',40,50,22,9.5,2.5,"A small panel knob, for a control of second rank (the SC Freq knob of Auto Filter): the same machine, look and keys as `knob`, with a ring 22 across. The parameter owns the value."),'knob')

# ---- dot-button: a round button (the power dot)
c=load('chip-panel'); c["name"]="dot-button"; c["machine"]["id"]="dot-button"
c["description"]="A round button on the title bar of a device: the power dot. Filled in the accent colour when on. Same machine, look and keys as `chip-panel`."
c["size"]={"w":14,"h":14}; c["slots"]={"label":""}
c["parts"]["hit"]["rect"]=[0,0,14,14]; c["parts"]["hit"]["radius"]=7
c["parts"]["label"]["rect"]=[0,0,14,14]; c["parts"]["label"]["size"]=8
c["parts"]["ring"]["outset"]=2
c["stories"]=[dict(s) for s in c["stories"]]
for s in c["stories"]: s["why"]=s["why"].replace("chip","dot")
save('dot-button',c,'chip-panel')

# ---- strip: the collapsible section strip
def L(part,set_,when=None):
    r={"part":part,"set":set_}
    if when: r={"when":when,**r}
    return r
def IN(state): return {"type":"in","params":{"state":state}}
def G(target,state): return {"target":target,"guard":IN([state] if isinstance(state,str) else state)}
SW,SH=16,166
strip={"schema":"dsm-component-v1","name":"strip","surround":"surface.group",
 "description":"The strip of a collapsible section, as the Sidechain strip of Auto Filter: a narrow, dark bar at the edge of a device with a triangle at the top, the name of the section turned on its side, and a light at the bottom. A click opens or closes the section. The strip does not draw the section: the device does.",
 "machine":{"id":"strip","type":"parallel","states":{
   "availability":{"initial":"enabled","states":{"enabled":{"on":{"DISABLE":"disabled"}},"disabled":{"tags":["inactive"],"on":{"ENABLE":"enabled"}}}},
   "value":{"initial":"off","states":{"off":{"on":{"VALUE_ON":"on"}},"on":{"on":{"VALUE_OFF":"off"}}}},
   "light":{"initial":"dark","states":{"dark":{"on":{"LIGHT_ON":"lit"}},"lit":{"on":{"LIGHT_OFF":"dark"}}}},
   "interaction":{"initial":"rest","states":{
      "rest":{"on":{"POINTER_ENTER":G("hover","availability.enabled")}},
      "hover":{"on":{"POINTER_LEAVE":"rest","POINTER_DOWN":"pressed","DISABLE":"rest"}},
      "pressed":{"on":{"POINTER_UP":"hover","POINTER_LEAVE":"rest","DISABLE":"rest"}}}},
   "focus":{"initial":"blurred","states":{"blurred":{"on":{"FOCUS":G("focused","availability.enabled")}},"focused":{"tags":["focused"],"on":{"BLUR":"blurred","DISABLE":"blurred","KEY_ACTIVATE":{"actions":"gesture"}}}}}}},
 "size":{"w":SW,"h":SH},"slots":{"label":"Sidechain","chevron":"▸","chevronOpen":"◂"},
 "parts":{
  "hit":{"kind":"box","rect":[0,0,SW,SH],"radius":4},
  "chevron":{"kind":"text","slot":"chevron","rect":[0,5,SW,14],"align":"center","type":"caption","size":12,"on":"hit"},
  "label":{"kind":"text","slot":"label","rect":[SW/2-60,SH-90-8,120,16],"align":"left","type":"caption","size":10,"angle":-90,"on":"hit"},
  "led":{"kind":"box","rect":[5,SH-14,6,6],"radius":3},
  "ring":{"kind":"ring","around":"hit","outset":1.5}},
 "look":[
  L("hit",{"fill":"surface.group","stroke":"line.surface"}),
  L("chevron",{"text":"text.surface-quiet"}),
  L("label",{"text":"text.surface-quiet"}),
  L("led",{"fill":"line.display"}),
  L("hit",{"fill":"surface.section"},"interaction.hover"),
  L("hit",{"fill":"surface.section","stroke":"line.control"},"interaction.pressed"),
  L("chevron",{"text":"text.surface"},"interaction.hover"),
  L("label",{"text":"text.surface"},"interaction.hover"),
  L("chevron",{"slot":"chevronOpen","text":"text.surface"},"value.on"),
  L("label",{"text":"text.surface"},"value.on"),
  L("led",{"fill":"signal.primary"},"light.lit"),
  {"part":"ring","set":{"stroke":"line.focus","width":"focus"},"when":"focus.focused"},
  L("chevron",{"text":"state.inactive"},"availability.disabled"),
  L("label",{"text":"state.inactive"},"availability.disabled"),
  L("led",{"fill":"state.inactive"},["availability.disabled","light.lit"])],
 "motion":[{"part":"hit","token":"hover"},{"part":"chevron","token":"swap"},{"part":"label","token":"hover"},{"part":"led","token":"hover"},{"part":"ring","token":"hover"},
   {"from":"availability.disabled","to":"availability.enabled","token":"fade-inactive"},{"to":"availability.disabled","token":"fade-inactive"}],
 "hit":"hit",
 "intents":[{"name":"toggle","pointer":["POINTER_UP"],"keyboard":["KEY_ACTIVATE"]}],
 "keys":[{"key":"Enter","event":"KEY_ACTIVATE"},{"key":" ","event":"KEY_ACTIVATE"}],
 "stories":[
  {"name":"Closed","why":"The section is closed: the triangle points to the section, the name is quiet.","state":["value.off","interaction.rest","focus.blurred","light.dark"]},
  {"name":"Open","why":"The section is open: the triangle turns, and the name is bright.","state":["value.on","interaction.rest","focus.blurred"]},
  {"name":"Light on","why":"The light at the bottom shows that the section holds something: a mapping, or a sidechain in use.","state":["light.lit","value.off"]},
  {"name":"Hover","why":"The pointer is over the strip.","state":["interaction.hover","value.off"]},
  {"name":"Pressed","why":"The pointer is down.","state":["interaction.pressed","value.off"]},
  {"name":"Focused","why":"The keyboard has focus.","state":["focus.focused","value.off","interaction.rest"]},
  {"name":"Disabled","why":"The device is off.","state":["availability.disabled"]}]}
save('strip',strip)

# ---- plate: a title plate for a section or a group
plate={"schema":"dsm-component-v1","name":"plate","surround":"surface.section",
 "description":"A title plate for a section or a group: a dark plate with a centred name, as the External and SC Filter plates of Auto Filter. It has no interaction. The device sets its width.",
 "machine":{"id":"plate","type":"parallel","states":{"availability":{"initial":"enabled","states":{"enabled":{"on":{"DISABLE":"disabled"}},"disabled":{"tags":["inactive"],"on":{"ENABLE":"enabled"}}}}}},
 "size":{"w":60,"h":16},"slots":{"label":"External"},
 "parts":{"body":{"kind":"box","rect":[0,0,60,16],"radius":2},
   "label":{"kind":"text","slot":"label","rect":[0,0,60,16],"align":"center","type":"caption","size":10,"on":"body"}},
 "look":[L("body",{"fill":"surface.display"}),L("label",{"text":"text.display"}),L("label",{"text":"state.inactive"},"availability.disabled")],
 "motion":[{"part":"label","token":"hover"},{"from":"availability.disabled","to":"availability.enabled","token":"fade-inactive"},{"to":"availability.disabled","token":"fade-inactive"}],
 "stories":[{"name":"Enabled","why":"A dark plate with the name of the section.","state":["availability.enabled"]},
   {"name":"Disabled","why":"The device is off.","state":["availability.disabled"]}]}
save('plate',plate)

# ---- menu-wave: a menu whose value is a small picture of a waveform
m=load('menu'); m["name"]="menu-wave"; m["machine"]["id"]="menu-wave"
m["description"]="A menu for a waveform, as in Ableton's LFO: a label above and, instead of the name of the choice, a small picture of the wave (the host fills the `icon` marks), and a chevron. Same machine, look and keys as `menu`: a click opens the list, which shows the pictures too."
m["size"]={"w":58,"h":27}; m["slots"]={"label":"Wave","chevron":"▾","chevronOpen":"▴"}
P=m["parts"]
P["hit"]["rect"]=[0,0,58,27]; P["label"]["rect"]=[0,1,58,12]
del P["readout"]
P["icon"]={"kind":"marks","rect":[4,14,36,11]}
P["chevron"]["rect"]=[44,13,12,14]
m["look"]=[r for r in m["look"] if r.get("part")!="readout"]
m["motion"]=[r for r in m["motion"] if r.get("part")!="readout"]
save('menu-wave',m,'menu')

# ---- the tabs of Ableton's Wavetable. tab-title: a folder tab on the title bar of a device, above the section that it
# switches (Osc 1 | Osc 2, Mod Sources | Matrix). The tab that is on has the colour of the section, so the two join.
# tab-line: a tab inside a section (Amp | Env 2 | LFO 1): a label, underlined in the modulation colour when on.
# Both have the machine, keys and stories of `chip-panel`.
def tab_widget(name, w, h, description, look, extra_parts):
    c = load('chip-panel'); c["name"] = name; c["machine"]["id"] = name; c["description"] = description
    c["size"] = {"w": w, "h": h}; c["slots"] = {"label": "Osc"}
    c["parts"] = {"hit": {"kind": "box", "rect": [0, 0, w, h], "radius": "compact", "boundary": True},
                  **extra_parts,
                  "label": {"kind": "text", "slot": "label", "rect": [0, 0, w, h], "align": "center", "type": "caption", "size": 10, "on": "hit"},
                  "ring": {"kind": "ring", "around": "hit", "outset": 1}}
    c["look"] = look + [{"when": "focus.focused", "part": "ring", "set": {"stroke": "line.focus", "width": "focus"}},
                        {"when": "availability.disabled", "part": "label", "set": {"text": "state.inactive"}}]
    c["stories"] = [dict(s, why=s["why"].replace("chip", "tab")) for s in c["stories"]]
    c["motion"] = c["motion"] + [{"part": p, "token": "hover"} for p in extra_parts]
    return c
# The tabs of Wavetable's title bar. A Max device cannot draw in Live's title bar, so its tabs are a row of their own right under it,
# in the same colour (surface.frame): each tab starts at the top of the row, against Live's bar. A tab that is off is a box in the
# colour of a section that stops 2 px over the section (the frame shows under it); the tab that is on has the colour of the display
# under it and runs down into it, so the two join.
TT_W, TT_H = 56, 18
save('tab-title', tab_widget('tab-title', TT_W, TT_H,
    "A folder tab on the title bar of a device, as in Ableton's Wavetable: it shows which page of the section under it is on view. Live draws its own title bar, so the tabs are a row right under it in the same colour, and each tab starts at the top of that row. A tab that is off is a box in the colour of a section; the tab that is on has the colour of the display under it and joins it.",
    [{"part": "hit", "set": {"fill": "surface.frame", "alpha": 0}},
     {"part": "face", "set": {"fill": "surface.section"}}, {"part": "faceOn", "set": {"fill": "surface.display", "hidden": True}}, {"part": "foot", "set": {"fill": "surface.display", "hidden": True}},
     {"part": "label", "set": {"text": "text.surface-quiet"}},
     {"when": "interaction.hover", "part": "face", "set": {"fill": "surface.raised"}},
     {"when": "interaction.pressed", "part": "face", "set": {"fill": "line.display"}},
     {"when": "value.on", "part": "face", "set": {"hidden": True}},
     {"when": "value.on", "part": "faceOn", "set": {"hidden": False}}, {"when": "value.on", "part": "foot", "set": {"hidden": False}},
     {"when": "value.on", "part": "label", "set": {"text": "text.display"}}],
    {"face": {"kind": "box", "rect": [0, 0, TT_W, TT_H - 2], "radius": "compact"},
     "faceOn": {"kind": "box", "rect": [0, 0, TT_W, TT_H], "radius": "compact"},
     "foot": {"kind": "box", "rect": [0, TT_H - 6, TT_W, 6], "radius": "none"}}), 'chip-panel')
save('tab-line', tab_widget('tab-line', 48, 18,
    "A tab inside a section, as in Ableton's Wavetable (Amp | Env 2 | LFO 1): a label on the section, underlined in the modulation colour when its page is on view.",
    [{"part": "hit", "set": {"fill": "surface.section", "alpha": 0}}, {"part": "label", "set": {"text": "text.surface-quiet"}},
     {"part": "line", "set": {"fill": "line.display"}},
     {"when": "interaction.hover", "part": "hit", "set": {"fill": "line.display", "alpha": 0.5}},
     {"when": "interaction.pressed", "part": "hit", "set": {"fill": "line.display", "alpha": 0.8}},
     {"when": "value.on", "part": "label", "set": {"text": "signal.secondary"}}, {"when": "value.on", "part": "line", "set": {"fill": "signal.secondary"}}],
    {"line": {"kind": "box", "rect": [0, 16, 48, 2], "radius": "none"}}), 'chip-panel')

