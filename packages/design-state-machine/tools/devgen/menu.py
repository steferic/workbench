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
def child(comp,at,size=None,slots=None,bind=None):
    d={"kind":"child","component":comp,"at":at}
    if size: d["size"]=size
    if slots: d["slots"]=slots
    d["bind"]=bind or []
    return d

# ------------------------------------------------------------------ menu
# A menu, as Live draws it on a device: a label above, the chosen value in amber below, a chevron.
# Live draws the list of choices itself, over the device; this machine holds the trigger and
# whether the list is open. The parameter owns the value.
MW,MH=100,27
menu={**BASE,"name":"menu","surround":"surface.display",
 "description":"A menu on the LCD display, as Live draws it: a label above, the chosen value in the amber signal colour below, and a chevron. A click opens the list of choices, which Live draws over the device, so this machine holds only the trigger and whether the list is open. Up and Down change the choice without opening the list. The parameter owns the value and the list. Its `hit` part is what the pointer touches.",
 "machine":{"id":"menu","type":"parallel","states":{
   "availability":AVAIL,"interaction":press(),
   "popup":{"initial":"closed","states":{
     "closed":{"on":{"OPEN":G("open","availability.enabled"),"KEY_ACTIVATE":G("open",["availability.enabled","focus.focused"])}},
     "open":{"tags":["open"],"on":{"CLOSE":"closed","CHOOSE":"closed","KEY_ACTIVATE":G("closed","focus.focused"),"KEY_ESCAPE":G("closed","focus.focused"),"DISABLE":"closed","POINTER_OUTSIDE":"closed"}}}},
   "focus":focus({"KEY_ADJUST":{"actions":"gesture"},"KEY_ACTIVATE":{"actions":"gesture"},"KEY_ESCAPE":{"actions":"gesture"}})}},
 "size":{"w":MW,"h":MH},"slots":{"label":"Tuning","value":"5-limit","chevron":"▾","chevronOpen":"▴"},
 "parts":{
  "hit":{"kind":"box","rect":[0,0,MW,MH],"radius":2,"boundary":True},
  "label":{"kind":"text","slot":"label","rect":[0,1,MW,12],"align":"left","type":"caption","size":9.5,"on":"hit"},
  "readout":{"kind":"text","slot":"value","rect":[0,13,MW-14,14],"align":"left","type":"value","size":11,"on":"hit"},
  "chevron":{"kind":"text","slot":"chevron","rect":[MW-14,13,12,14],"align":"center","type":"value","size":10,"on":"hit"},
  "ring":{"kind":"ring","around":"hit","outset":1}},
 "look":[
  L("hit",{"fill":"surface.display"}),
  L("label",{"text":"text.display-label"}),
  L("readout",{"text":"signal.primary"}),
  L("chevron",{"text":"text.display-label"}),
  L("label",{"text":"text.display"},"interaction.hover"),
  L("hit",{"fill":"line.display"},"interaction.pressed"),
  L("hit",{"fill":"line.display"},"popup.open"),
  L("label",{"text":"text.display"},"popup.open"),
  L("chevron",{"slot":"chevronOpen","text":"signal.primary"},"popup.open"),
  FOCUS_LOOK("ring"),
  L("readout",{"text":"state.inactive"},"availability.disabled"),
  L("chevron",{"text":"state.inactive"},"availability.disabled")],
 "motion":[M("label","hover"),M("hit","hover"),M("readout","hover"),M("ring","hover"),M("chevron","swap")]+FADE,
 "hit":"hit",
 "intents":[{"name":"open","pointer":["OPEN"],"keyboard":["KEY_ACTIVATE"]},
   {"name":"adjust","pointer":[],"keyboard":["KEY_ADJUST"]},
   {"name":"dismiss","pointer":["POINTER_OUTSIDE"],"keyboard":["KEY_ESCAPE"]}],
 "keys":[{"key":"Enter","event":"KEY_ACTIVATE"},{"key":" ","event":"KEY_ACTIVATE"},{"key":"ArrowUp","event":"KEY_ADJUST"},{"key":"ArrowDown","event":"KEY_ADJUST"},{"key":"Escape","event":"KEY_ESCAPE"}],
 "stories":[story("Rest","The label above, the chosen value in amber below.",["interaction.rest","popup.closed","focus.blurred"]),
   story("Hover","The pointer is over the menu: the label brightens.",["interaction.hover","popup.closed"]),
   story("Open","The list is open: the field takes a lighter well and the chevron turns up.",["popup.open","focus.blurred"]),
   story("Focused","The keyboard has focus.",["focus.focused","popup.closed","interaction.rest"]),
   story("Disabled","The choice does not apply now: every mark takes the inactive colour.",["availability.disabled"])]}
write('menu',menu)


