import json, os
S=os.path.join(os.path.dirname(os.path.abspath(__file__)),'decl')
ROOT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','components')+os.sep
def IN(state=None, not_=None):
    p={}
    if state: p["state"]=state
    if not_: p["not"]=not_
    return {"type":"in","params":p}
def G(target,state): return {"target":target,"guard":IN([state] if isinstance(state,str) else state)}
ENABLED=IN(["availability.enabled"])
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

AVAIL={"initial":"enabled","states":{"enabled":{"on":{"DISABLE":"disabled"}},"disabled":{"tags":["inactive"],"on":{"ENABLE":"enabled"}}}}
def drag_interaction():
    return {"initial":"rest","states":{
      "rest":{"on":{"POINTER_ENTER":G("hover","availability.enabled")}},
      "hover":{"on":{"POINTER_LEAVE":"rest","POINTER_DOWN":"drag","DISABLE":"rest"}},
      "drag":{"on":{"POINTER_UP":"hover","CANCEL":"hover","DISABLE":"rest"}}}}
def press_interaction():
    return {"initial":"rest","states":{
      "rest":{"on":{"POINTER_ENTER":G("hover","availability.enabled")}},
      "hover":{"on":{"POINTER_LEAVE":"rest","POINTER_DOWN":"pressed","DISABLE":"rest"}},
      "pressed":{"on":{"POINTER_UP":"hover","POINTER_LEAVE":"rest","DISABLE":"rest"}}}}
def focus(extra):
    on={"BLUR":"blurred","DISABLE":"blurred"}; on.update(extra)
    return {"initial":"blurred","states":{"blurred":{"on":{"FOCUS":G("focused","availability.enabled")}},"focused":{"tags":["focused"],"on":on}}}
FOCUS_LOOK=lambda part:L(part,{"stroke":"line.focus","width":"focus"},"focus.focused")
FOCUS_MOTION=lambda part:[M(part,"hover")]
FADE=[{"from":"availability.disabled","to":"availability.enabled","token":"fade-inactive"},{"to":"availability.disabled","token":"fade-inactive"}]
ADJUST_KEYS=[{"key":k,"event":"KEY_ADJUST"} for k in ("ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Home","End")]
def story(name,why,state): return {"name":name,"why":why,"state":state}
BASE={"schema":"dsm-component-v1"}

# ------------------------------------------------------------------ knob
KX,KY=24,30
knob={**BASE,"name":"knob",
 "description":"A panel knob, as on Ableton's device panel: a label above, a ring with the value arc and a pointer, the value below. A vertical drag changes the value (Shift for fine). The parameter owns the value; this machine owns the interaction and the polarity. Its `hit` part is what the pointer touches.",
 "machine":{"id":"knob","type":"parallel","states":{
   "availability":AVAIL,"interaction":drag_interaction(),
   "focus":focus({"KEY_ADJUST":{"actions":"gesture"}}),
   "polarity":{"initial":"unipolar","states":{"unipolar":{"on":{"POLARITY.BIPOLAR":"bipolar"}},"bipolar":{"on":{"POLARITY.UNIPOLAR":"unipolar"}}}}}},
 "size":{"w":48,"h":60},"slots":{"label":"Rate","value":"1.00 Hz"},"values":{"value":{"min":0,"max":1,"default":0.5}},
 "parts":{
  "label":{"kind":"text","slot":"label","rect":[0,0,48,12],"align":"center","type":"caption","size":10},
  "bg":{"kind":"box","rect":[9.5,15.5,29,29],"radius":14.5},
  "track":{"kind":"arc","center":[KX,KY],"r":13,"start":-135,"sweep":0.75},
  "arc":{"kind":"arc","center":[KX,KY],"r":13,"start":-135,"sweep":0},
  "needle":{"kind":"path","points":[[KX,KY],[KX,19]],"pivot":[KX,KY]},
  "readout":{"kind":"text","slot":"value","rect":[0,47,48,12],"align":"center","type":"caption","size":10},
  "ring":{"kind":"ring","around":"bg","outset":2},
  "hit":{"kind":"box","rect":[9,15,30,30],"radius":15}},
 "look":[
  L("label",{"text":"text.surface"}),
  L("bg",{"fill":"surface.raised"}),
  L("track",{"stroke":"line.display","width":3}),
  L("arc",{"stroke":"signal.secondary","width":3,"start":-135,"sweep":{"input":"value","scale":0.75,"min":0}}),
  L("needle",{"stroke":"signal.secondary","width":1.5,"rotate":{"input":"value","scale":270,"offset":-135}}),
  L("readout",{"text":"text.surface-quiet"}),
  L("arc",{"start":0,"sweep":{"input":"value","scale":0.375}},"polarity.bipolar"),
  L("needle",{"stroke":"text.surface","rotate":{"input":"value","scale":135}},"polarity.bipolar"),
  L("track",{"stroke":"line.control"},"interaction.hover"),
  L("track",{"stroke":"line.control"},"interaction.drag"),
  L("arc",{"stroke":"signal.primary"},"interaction.drag"),
  L("readout",{"text":"text.surface"},"interaction.drag"),
  FOCUS_LOOK("ring"),
  L("arc",{"stroke":"state.inactive"},"availability.disabled"),
  L("needle",{"stroke":"state.inactive"},"availability.disabled"),
  L("label",{"text":"state.inactive"},"availability.disabled"),
  L("readout",{"text":"state.inactive"},"availability.disabled")],
 "motion":[M("track","hover"),M("arc","spring-morph"),M("needle","spring-morph"),M("readout","hover"),M("ring","hover"),M("label","hover")]+FADE,
 "hit":"hit",
 "intents":[{"name":"adjust","pointer":["POINTER_DOWN"],"keyboard":["KEY_ADJUST"]}],
 "keys":ADJUST_KEYS,
 "stories":[story("Rest","The default look.",["interaction.rest","polarity.unipolar","focus.blurred"]),
   story("Hover","The pointer is over the knob: the ring brightens.",["interaction.hover"]),
   story("Dragging","The value arc takes the accent colour.",["interaction.drag"]),
   story("Focused","The keyboard has focus. The ring must show.",["focus.focused","interaction.rest"]),
   story("Bipolar","The arc runs from 12 o'clock to the value, either way: Offset.",["polarity.bipolar","interaction.rest","focus.blurred"]),
   story("Disabled","The device is off: every mark takes the inactive colour.",["availability.disabled"])]}
write('knob',knob)

# ------------------------------------------------------------------ numbox (LCD value: label above, value below)
def numbox(name,accent,label_default,desc):
    d={**BASE,"name":name,"surround":"surface.display","description":desc,
     "machine":{"id":name,"type":"parallel","states":{
       "availability":AVAIL,"interaction":drag_interaction(),"focus":focus({"KEY_ADJUST":{"actions":"gesture"}})}},
     "size":{"w":56,"h":30},"slots":{"label":label_default,"value":"50 %"},
     "parts":{
      "hit":{"kind":"box","rect":[0,0,56,30],"radius":2},
      "label":{"kind":"text","slot":"label","rect":[0,1,56,12],"align":"left","type":"caption","size":9.5,"on":"hit"},
      "readout":{"kind":"text","slot":"value","rect":[0,13,56,15],"align":"left","type":"value","size":11,"on":"hit"},
      "ring":{"kind":"ring","around":"hit","outset":1}},
     "look":[
      L("label",{"text":"text.display-label"}),
      L("readout",{"text":accent}),
      L("label",{"text":"text.display"},"interaction.hover"),
      L("hit",{"fill":"line.display"},"interaction.drag"),
      L("label",{"text":"text.display"},"interaction.drag"),
      FOCUS_LOOK("ring"),
      L("readout",{"text":"state.inactive"},"availability.disabled")],
     "motion":[M("label","hover"),M("hit","hover"),M("readout","hover"),M("ring","hover")]+FADE,
     "intents":[{"name":"adjust","pointer":["POINTER_DOWN"],"keyboard":["KEY_ADJUST"]}],
     "keys":ADJUST_KEYS,
     "stories":[story("Rest","The label above, the value in the accent colour below.",["interaction.rest","focus.blurred"]),
       story("Hover","The pointer is over the value: the label brightens.",["interaction.hover"]),
       story("Dragging","A vertical drag changes the value; the field takes a lighter well.",["interaction.drag"]),
       story("Focused","The keyboard has focus.",["focus.focused","interaction.rest"]),
       story("Disabled","The device is off.",["availability.disabled"])]}
    return d
write('numbox',numbox('numbox',"signal.primary","Shape","A value on the LCD display: a label above, the value below in the amber signal colour. It is dragged like a Live numbox: up to raise it, Shift for fine, a double-click for the default. Its `hit` part is what the pointer touches."))
def numbox_mod():
    d=numbox('numbox-mod',"signal.secondary","","A modulation amount on the LCD display, in the cyan that Live uses for modulation: the mapping amount of an LFO. It has no label. Same interaction as `numbox`.")
    d["size"]={"w":40,"h":16}; d["slots"]={"value":"42 %"}
    d["parts"]={"hit":{"kind":"box","rect":[0,0,40,16],"radius":2},
      "readout":{"kind":"text","slot":"value","rect":[2,0,36,16],"align":"left","type":"value","size":10,"on":"hit"},
      "ring":{"kind":"ring","around":"hit","outset":1}}
    d["look"]=[L("readout",{"text":"signal.secondary"}),L("hit",{"fill":"line.display","alpha":0.5},"interaction.hover"),L("hit",{"fill":"line.display"},"interaction.drag"),FOCUS_LOOK("ring"),L("readout",{"text":"state.inactive"},"availability.disabled")]
    d["motion"]=[M("hit","hover"),M("readout","hover"),M("ring","hover")]+FADE
    d["stories"]=[story("Rest","The mapping amount, in cyan.",["interaction.rest","focus.blurred"]),story("Hover","The pointer is over the value.",["interaction.hover"]),
      story("Dragging","A vertical drag changes the amount.",["interaction.drag"]),story("Focused","The keyboard has focus.",["focus.focused","interaction.rest"]),
      story("Disabled","The device is off.",["availability.disabled"])]
    return d
write('numbox-mod',numbox_mod())

# ------------------------------------------------------------------ numbox-boxed (the light numbox on the panel: Phase)
nb={**BASE,"name":"numbox-boxed",
 "description":"A light numbox on the device panel, in a raised box with a border: the Phase field of the LFO. A vertical drag changes the value. The box is its own `hit` part.",
 "machine":{"id":"numbox-boxed","type":"parallel","states":{
   "availability":AVAIL,"interaction":drag_interaction(),"focus":focus({"KEY_ADJUST":{"actions":"gesture"}})}},
 "size":{"w":58,"h":16},"slots":{"value":"0 %"},
 "parts":{
  "body":{"kind":"box","rect":[0,0,58,16],"radius":2,"boundary":True},
  "readout":{"kind":"text","slot":"value","rect":[0,0,58,16],"align":"center","type":"caption","size":10,"on":"body"},
  "ring":{"kind":"ring","around":"body","outset":1.5}},
 "look":[
  L("body",{"fill":"surface.raised","stroke":"line.control"}),
  L("readout",{"text":"text.surface"}),
  L("body",{"stroke":"text.surface-quiet"},"interaction.hover"),
  L("body",{"stroke":"signal.secondary"},"interaction.drag"),
  FOCUS_LOOK("ring"),
  L("body",{"stroke":"line.surface"},"availability.disabled"),
  L("readout",{"text":"state.inactive"},"availability.disabled")],
 "motion":[M("body","hover"),M("readout","hover"),M("ring","hover")]+FADE,
 "hit":"body",
 "intents":[{"name":"adjust","pointer":["POINTER_DOWN"],"keyboard":["KEY_ADJUST"]}],"keys":ADJUST_KEYS,
 "stories":[story("Rest","A raised box with a value in percent.",["interaction.rest","focus.blurred"]),story("Hover","The border lightens.",["interaction.hover"]),
   story("Dragging","The border takes the cyan modulation colour.",["interaction.drag"]),story("Focused","The keyboard has focus.",["focus.focused","interaction.rest"]),
   story("Disabled","The device is off.",["availability.disabled"])]}
write('numbox-boxed',nb)

# ------------------------------------------------------------------ chips
def chip(name,desc,surround,base,stroke,text,on_fill,on_text,hover_fill,label,w,extra_look=None):
    d={**BASE,"name":name,"description":desc,
     "machine":{"id":name,"type":"parallel","states":{
       "availability":AVAIL,
       "value":{"initial":"off","states":{"off":{"on":{"VALUE_ON":"on"}},"on":{"on":{"VALUE_OFF":"off"}}}},
       "interaction":press_interaction(),
       "focus":focus({"KEY_ACTIVATE":{"actions":"gesture"}})}},
     "size":{"w":w,"h":16},"slots":{"label":label},
     "parts":{
      "hit":{"kind":"box","rect":[0,0,w,16],"radius":2,"boundary":True},
      "label":{"kind":"text","slot":"label","rect":[0,0,w,16],"align":"center","type":"caption","size":10,"on":"hit"},
      "ring":{"kind":"ring","around":"hit","outset":2}},
     "look":[
      L("hit",{"fill":base,"stroke":stroke}),
      L("label",{"text":text}),
      L("hit",{"fill":on_fill,"stroke":stroke},"value.on"),
      L("label",{"text":on_text},"value.on"),
      L("hit",{"fill":hover_fill},"interaction.hover"),
      L("hit",{"fill":hover_fill,"stroke":"text.display"},"interaction.pressed"),
      L("hit",{"fill":on_fill,"alpha":0.9},["interaction.hover","value.on"]),
      L("hit",{"fill":on_fill,"alpha":0.75},["interaction.pressed","value.on"]),
      FOCUS_LOOK("ring"),
      L("hit",{"stroke":"state.inactive"},"availability.disabled"),
      L("label",{"text":"state.inactive"},"availability.disabled"),
      L("hit",{"fill":"state.inactive"},["availability.disabled","value.on"]),
      L("label",{"text":on_text},["availability.disabled","value.on"])],
     "motion":[M("hit","hover"),M("label","hover"),M("ring","hover"),{"event":"VALUE_ON","part":"hit","token":"snap"},{"event":"VALUE_OFF","part":"hit","token":"snap"}]+FADE,
     "hit":"hit",
     "intents":[{"name":"toggle","pointer":["POINTER_UP"],"keyboard":["KEY_ACTIVATE"]}],
     "keys":[{"key":"Enter","event":"KEY_ACTIVATE"},{"key":" ","event":"KEY_ACTIVATE"}],
     "stories":[story("Off","Outlined, in the accent colour.",["value.off","interaction.rest","focus.blurred"]),
       story("On","Filled with the accent colour, the label in the display colour.",["value.on","interaction.rest","focus.blurred"]),
       story("Hover","The pointer is over the chip.",["interaction.hover","value.off"]),
       story("Pressed","The pointer is down.",["interaction.pressed","value.off"]),
       story("Focused","The keyboard has focus.",["focus.focused","value.off","interaction.rest"]),
       story("Disabled, on","The device is off; a chip still shows its value.",["availability.disabled","value.on"])]}
    if surround: d["surround"]=surround
    return d
write('chip-lcd',chip('chip-lcd',"A small button on the LCD display, outlined in the amber signal colour and filled when on: Map, and the mapping list. Its width is set by the device that holds it.","surface.display","surface.display","signal.primary","signal.primary","signal.primary","surface.display","line.display","Map",58))
write('chip-lcd-mod',chip('chip-lcd-mod',"A small button on the LCD display in the cyan modulation colour, filled when on: Mod / Remap and the polarity switch.","surface.display","surface.display","signal.secondary","signal.secondary","signal.secondary","surface.display","line.display","Mod",48))
write('chip-panel',chip('chip-panel',"A small button on the device panel: a raised box with a border, filled in the amber signal colour when on. Hz, the tempo sync switch, ×10, Hold and Retrigger.",None,"surface.raised","line.control","text.surface-quiet","signal.primary","surface.display","line.display","Hold",34))

# ------------------------------------------------------------------ scope
scope={**BASE,"name":"scope","surround":"surface.display",
 "description":"The LFO's display, after Ableton's: the output scrolling from right to left, newest at the right edge. The line is a `plot` that the host fills from the LFO's own output function, so the picture is the value that the engine applies. Text appears only for a state that needs attention: off, waiting for a parameter to map, or no clock.",
 "machine":{"id":"scope","type":"parallel","states":{
   "power":{"initial":"on","states":{"on":{"on":{"POWER.OFF":"off"}},"off":{"tags":["inactive"],"on":{"POWER.ON":"on"}}}},
   "trace":{"initial":"live","states":{"live":{"on":{"TRACE.HELD":"held"}},"held":{"on":{"TRACE.LIVE":"live"}}}},
   "learn":{"initial":"idle","states":{"idle":{"on":{"LEARN.ON":"learning"}},"learning":{"on":{"LEARN.OFF":"idle"}}}},
   "rate":{"initial":"hz","states":{"hz":{"on":{"RATE.SYNC":"sync"}},"sync":{"on":{"RATE.HZ":"hz"}}}},
   "clock":{"initial":"stopped","states":{"stopped":{"on":{"CLOCK.START":"running"}},"running":{"on":{"CLOCK.STOP":"stopped"}}}}}},
 "size":{"w":260,"h":44},"slots":{"off":"off","learn":"click a parameter to map","noclock":"no clock — running at the Hz rate"},
 "parts":{
  "bg":{"kind":"box","rect":[0,0,260,44]},
  "centre":{"kind":"box","rect":[0,21.5,260,1]},
  "wave":{"kind":"plot","rect":[0,0,260,44],"samples":130,"pad":3},
  "status":{"kind":"text","slot":"off","rect":[4,31,252,10],"align":"left","type":"caption","size":9,"on":"bg"},
  "hint":{"kind":"text","slot":"learn","rect":[4,31,252,10],"align":"left","type":"caption","size":9,"on":"bg","pulse":"blink-learn"}},
 "look":[
  L("bg",{"fill":"surface.display"}),
  L("centre",{"fill":"line.display"}),
  L("wave",{"stroke":"signal.primary","width":1.75}),
  L("status",{"text":"text.display-label","hidden":True}),
  L("hint",{"text":"signal.primary","hidden":True}),
  L("centre",{"fill":"line.control"},"trace.held"),
  L("status",{"slot":"noclock","hidden":False},["rate.sync","clock.stopped"]),
  L("hint",{"hidden":False},"learn.learning"),
  L("status",{"hidden":True},"learn.learning"),
  L("wave",{"stroke":"state.inactive"},"power.off"),
  L("status",{"slot":"off","text":"state.inactive","hidden":False},"power.off"),
  L("hint",{"hidden":True},"power.off")],
 "motion":[M("centre","hover"),M("wave","hover"),M("status","swap"),M("hint","swap")],
 "stories":[story("Running","The wave scrolls at the Hz rate.",["power.on","trace.live","learn.idle","rate.hz"]),
   story("Held","Hold freezes the output: the line is flat.",["trace.held","power.on"]),
   story("Waiting to map","The status text breathes until the user clicks a parameter.",["learn.learning","power.on"]),
   story("Synced, no clock","Sync waits for Live's clock, and the wave runs at the Hz rate.",["rate.sync","clock.stopped","power.on","learn.idle"]),
   story("Synced","The wave is locked to the clock.",["rate.sync","clock.running","power.on"]),
   story("Off","The device is bypassed: the line freezes and takes the inactive colour.",["power.off"])]}
write('scope',scope)
