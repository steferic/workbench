import sys, os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import *
# ---------------------------------------------------------------- lfo
fr=Frame('lfo','LFO',170,598,'Map','panel.open',("PANEL.OPEN","PANEL.CLOSE","PANEL.TOGGLE"))
MX=fr.MX
def T(target,guard=None,**kw):
    t={"target":target}
    if guard: t["guard"]=guard
    t.update(kw); return t
machine={"id":"lfo","type":"parallel","states":{
 "power":POWER_REGION,
 "mode":{"initial":"mod","states":{"mod":{"on":{"MODE.TOGGLE":"remap"}},"remap":{"on":{"MODE.TOGGLE":"mod"}}}},
 "polarity":{"initial":"bipolar","states":{"bipolar":{"on":{"POLARITY.TOGGLE":"unipolar"}},"unipolar":{"on":{"POLARITY.TOGGLE":"bipolar"}}}},
 "rate":{"initial":"hz","states":{"hz":{"on":{"RATE.SYNC":"sync"}},"sync":{"on":{"RATE.HZ":"hz"}}}},
 "hold":{"initial":"live","states":{"live":{"on":{"HOLD.TOGGLE":"held"}},"held":{"on":{"HOLD.TOGGLE":"live"}}}},
 "learn":{"initial":"idle","states":{
   "idle":{"on":{"MAP.TOGGLE":T("learning",IN(["power.on"]))}},
   "learning":{"on":{"MAP.TOGGLE":"idle","MAP.CANCEL":"idle","MAP.DONE":"idle","BYPASS":"idle"}}}},
 "panel":{"initial":"closed","states":{"closed":{"on":{"PANEL.OPEN":"open","PANEL.TOGGLE":"open"}},"open":{"on":{"PANEL.CLOSE":"closed","PANEL.TOGGLE":"closed"}}}},
 "maps":{"initial":"none","states":{
   "none":{"on":{"MAP.DONE":T("some",IN(["learn.learning"]),actions="add")}},
   "some":{"on":{"MAPS.CLEAR":"none","MAP.DONE":{"guard":IN(["learn.learning"]),"actions":"add"}}}}},
 "clock":{"initial":"stopped","states":{"stopped":{"on":{"CLOCK.START":"running"}},"running":{"on":{"CLOCK.STOP":"stopped"}}}}}}
add=fr.add
def text(slot,rect,align="left",size=10,on="lcd"): return ltext(slot,rect,size,align,on)
# the panel: the list of the mappings
add("mapsPlate",pchild("plate",[24,26],[162,16],{"label":"Mappings"}),True)
add("rowSel",sect([24,48,162,15],'compact'),True)
add("empty",ltext("empty",[28,50,154,60],8,"left","secPanel"),True)
for i,y in ((1,48),(2,64)):
    add(f"row{i}n",ltext(f"row{i}n",[28,y,18,15],9.5,"left","secPanel"),True)
    add(f"row{i}t",ltext(f"row{i}t",[48,y,98,15],10,"left","secPanel"),True)
    add(f"row{i}a",ltext(f"row{i}a",[148,y,36,15],9.5,"right","secPanel"),True)
ROWS=[f"row{i}{c}" for i in (1,2) for c in "nta"]
# the rate column
add("secRate",sect([MX,Y0,72,BH])); add("secDisplay",sect([MX+76,Y0,244,BH])); add("grpDepth",sect([MX+324,Y0,76,BH]))
add("rate",pchild("knob-lg",[MX+4,26],None,{"label":"Rate","value":"1.00 Hz"}))
add("hz",pchild("chip-panel",[MX+8,104],[26,16],{"label":"Hz"},[val("rate.hz")]))
add("sync",pchild("chip-panel",[MX+38,104],[26,16],{"label":"♩"},[val("rate.sync")]))
add("x10",child("chip-panel",[MX+22,124],[28,14],{"label":"×10"},[{"when":[],"any":["rate.sync","power.bypassed"],"send":"DISABLE","otherwise":"ENABLE"}]))
add("phaseLabel",ltext("phaseLabel",[MX+7,142,58,12],10,"center","secRate"))
add("phase",pchild("numbox-boxed",[MX+7,154],None,{"value":"0 %"}))
add("hold",pchild("chip-panel",[MX+4,172],[34,16],{"label":"Hold"},[val("hold.held")]))
add("retrig",pchild("chip-panel",[MX+42,172],[26,16],{"label":"R"}))
# the display section: the LCD with the scope, and a footer with the mapping controls
add("lcd",sect([MX+80,26,236,98]))
add("scope",child("scope",[MX+81,27],[234,72],None,[
   {"when":["power.bypassed"],"send":"POWER.OFF","otherwise":"POWER.ON"},
   {"when":["hold.held"],"send":"TRACE.HELD","otherwise":"TRACE.LIVE"},
   {"when":["learn.learning"],"send":"LEARN.ON","otherwise":"LEARN.OFF"},
   {"when":["rate.sync"],"send":"RATE.SYNC","otherwise":"RATE.HZ"},
   {"when":["clock.running"],"send":"CLOCK.START","otherwise":"CLOCK.STOP"}]))
add("footerLine",{"kind":"box","rect":[MX+80,100,236,1],"radius":"none"})
add("map",pchild("chip-lcd",[MX+114,104],[34,16],{"label":"Map"},[val("learn.learning")]))
add("mode",pchild("chip-lcd-mod",[MX+152,104],[44,16],{"label":"Mod"},[val("mode.mod",slot={"label":"Mod"},otherwiseSlot={"label":"Remap"})]))
add("polar",pchild("chip-lcd-mod",[MX+200,104],[16,16],{"label":"±"},[{"when":["polarity.bipolar"],"slot":{"label":"±"},"otherwiseSlot":{"label":"+"}}]))
add("amount",pchild("numbox-mod",[MX+220,104]))
add("amountMin",pchild("numbox-mod",[MX+220,104],[30,16]))
add("dash",ltext("dash",[MX+251,104,8,16],10,"center","lcd"))
add("amountMax",pchild("numbox-mod",[MX+261,104],[30,16]))
add("waveform",pchild("menu-wave",[MX+84,144],None,{"label":"Wave"}))
for k,(name,label) in enumerate((("shape","Shape"),("steps","Steps"),("jitter","Jitter"),("smooth","Smooth"))):
    add(name,pchild("knob-sm",[MX+146+42*k,132],None,{"label":label,"value":"0 %"}))
# the group
add("depth",pchild("knob-lg",[MX+330,26],None,{"label":"Depth","value":"100 %"}))
add("offset",pchild("knob",[MX+338,126],None,{"label":"Offset","value":"0 %"},[{"when":[],"send":"POLARITY.BIPOLAR"}]))
slots={"dash":"–","phaseLabel":"Phase","empty":"Nothing mapped: press Map, then click a parameter",
 "row1n":"01","row1t":"Camera · Zoom","row1a":"42 %","row2n":"02","row2t":"Blur · Amount","row2a":"18 %"}
look=[*[L(p,{"fill":"surface.section"}) for p in ("secRate","secDisplay")],
 L("grpDepth",{"fill":"surface.group"}),
 L("lcd",{"fill":"surface.display","stroke":"line.display"}),L("footerLine",{"fill":"line.display"}),
 L("dash",{"text":"text.display-label","hidden":True}),
 L("phaseLabel",{"text":"text.surface"}),
 L("amount",{"hidden":True}),L("amountMin",{"hidden":True}),L("amountMax",{"hidden":True}),
 L("rowSel",{"fill":"signal.secondary","alpha":0.16}),
 L("empty",{"text":"text.surface-quiet"}),
 *[L(p,{"text":"signal.secondary" if p[-1] in "ta" else "text.surface-quiet"}) for p in ROWS],
 # the amount of the mapping that is selected: one number in Mod, a range in Remap
 L("amount",{"hidden":False},["maps.some","mode.mod"]),
 L("amountMin",{"hidden":False},["maps.some","mode.remap"]),L("amountMax",{"hidden":False},["maps.some","mode.remap"]),L("dash",{"hidden":False},["maps.some","mode.remap"]),
 # the panel shows the list when something is mapped, and the way to map when nothing is
 L("empty",{"hidden":True},"maps.some"),
 *[L(p,{"hidden":True},"maps.none") for p in ["rowSel"]+ROWS],
 L("phaseLabel",{"text":"state.inactive"},"power.bypassed"),
 L("dash",{"text":"state.inactive"},"power.bypassed")]
motion=[M("dash","swap"),M("amount","hover"),M("amountMin","hover"),M("amountMax","hover"),M("scope","hover"),M("phaseLabel","hover"),
 M("rowSel","hover"),M("empty","swap")]+[M(p,"swap") for p in ROWS]
def st(name,why,state,children=None): return story(name,why,state,children)
stories=[
 st("Default","A wave in the display; Mod, bipolar, in Hz. The Map section is closed.",["power.on","mode.mod","polarity.bipolar","rate.hz","hold.live","learn.idle","panel.closed","maps.none","clock.stopped"]),
 st("Waiting to map","Map is on and the display asks for a parameter.",["learn.learning"]),
 st("Mapped, Mod","The amount of the mapping shows in cyan, in the footer.",["maps.some","mode.mod","panel.closed","learn.idle"]),
 st("Mapped, Remap","A minimum and a maximum show instead of one amount.",["maps.some","mode.remap","panel.closed","learn.idle"]),
 st("Mapping list","The strip opens the Map section to the left: the list of the mappings. The main sections do not move.",["panel.open","maps.some"]),
 st("Nothing mapped","The list explains how to map.",["panel.open","maps.none"]),
 st("Hold","The output is frozen: the line is flat and Hold is on.",["hold.held"]),
 st("Unipolar","The switch shows +: the output only goes up.",["polarity.unipolar","panel.closed"]),
 st("Synced to the clock","Rate is a division; the wave follows Live's tempo.",["rate.sync","clock.running"]),
 st("Synced, no clock","The display says that it runs at the Hz rate.",["rate.sync","clock.stopped","power.on","learn.idle"]),
 st("Off","The device is bypassed: every mark takes the inactive colour.",["power.bypassed"]),
 st("Dragging the Rate knob","The knob arc takes the accent colour.",["power.on"],{"rate":["interaction.drag"]}),
 st("Turning Shape","The small knob takes the accent colour.",["power.on"],{"shape":["interaction.drag"]}),
 st("Keyboard on Depth","The knob shows its focus ring.",["power.on"],{"depth":["focus.focused"]})]
dev('lfo',"An LFO, built on the structure of Ableton's Auto Filter (docs/ableton-reference.md, The structure of a device). A title bar has the power dot and the name. The Map section is on the left: its strip stays, and the panel that it opens holds the list of the mappings. The main sections: the rate column (a large knob, the Hz, note and x10 chips, the phase, and the Hold and R chips), the display section (the scope in the LCD, a footer with the Map, Mod, polarity and amount controls, and under it the waveform menu and four small knobs for shape, steps, jitter and smooth), and, inset as a group, the depth and the offset. The parent machine holds the modes that change the look of the device: power, Mod or Remap, polarity, Hz or Sync, Hold, mapping, the panel, the clock. Each widget has a machine of its own, and the parent drives it with binds. The values (the position of a knob, the wave) belong to the host. The maths is DSM.lfo, after the LFO node of a camera app.",
    machine,fr,slots,look,motion,stories)
