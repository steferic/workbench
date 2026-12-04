# Widgets of the camera-node kit: icon-button (a small square button with a glyph: info, reset, dice) and swatch (a colour).
# Both have the machine, the look and the keys of chip-panel. Run: python3 tools/devgen/camera_widgets.py
import json, os, copy
HERE=os.path.dirname(os.path.abspath(__file__)); ROOT=os.path.join(HERE,'..','..','components')+os.sep; S=os.path.join(HERE,'decl')
def load(n): return json.load(open(ROOT+n+'.json'))
def save(n,d,decl_from):
    dd=json.load(open(os.path.join(S,decl_from+'.decl.json')))
    d.update({k:dd[k] for k in ("invariants","ignore","still")})
    open(ROOT+n+'.json','w').write(json.dumps(d,indent=2,ensure_ascii=False)+'\n')
    json.dump(dd,open(os.path.join(S,n+'.decl.json'),'w'))

c=load('chip-panel'); c["name"]="icon-button"; c["machine"]["id"]="icon-button"
c["description"]="A bare icon in the title bar of a camera node: info, reset, randomize. It is only a glyph (no border, no fill), so the glyph is large (16); it brightens under the pointer. Same machine and keys as `chip-panel`."
c["size"]={"w":20,"h":18}; c["slots"]={"label":"?"}
c["parts"]={
 "hit":{"kind":"box","rect":[0,0,20,18],"radius":3},
 "label":{"kind":"text","slot":"label","rect":[0,0,20,18],"align":"center","type":"label","size":16,"on":"hit"},
 "ring":{"kind":"ring","around":"hit","outset":1}}
def L(part,set_,when=None):
    r={"part":part,"set":set_}
    if when: r={"when":when,**r}
    return r
c["look"]=[
 L("label",{"text":"text.surface-quiet"}),
 L("label",{"text":"signal.primary"},"value.on"),
 L("label",{"text":"text.surface"},"interaction.hover"),
 L("label",{"text":"signal.primary"},"interaction.pressed"),
 L("ring",{"stroke":"line.focus","width":"focus"},"focus.focused"),
 L("label",{"text":"state.inactive"},"availability.disabled")]
c["motion"]=[{"part":"label","token":"hover"},{"part":"ring","token":"hover"},{"event":"VALUE_ON","part":"label","token":"hover"},{"event":"VALUE_OFF","part":"label","token":"hover"},
 {"from":"availability.disabled","to":"availability.enabled","token":"fade-inactive"},{"to":"availability.disabled","token":"fade-inactive"}]
save('icon-button',c,'chip-panel')

s=load('chip-panel'); s["name"]="swatch"; s["machine"]["id"]="swatch"
s["description"]="A colour control of a camera node: the name of the colour above, and a well that shows it. The host draws the colour in the `color` marks (a literal colour, the user's data, not a role). A click opens the picker. Same machine, look and keys as `chip-panel`."
s["size"]={"w":106,"h":27}; s["slots"]={"label":"Paper"}
s["parts"]={
 "hit":{"kind":"box","rect":[0,0,106,27],"radius":2,"boundary":True},
 "label":{"kind":"text","slot":"label","rect":[4,1,98,10],"align":"left","type":"caption","size":9,"on":"hit"},
 "color":{"kind":"marks","rect":[4,12,98,11]},
 "ring":{"kind":"ring","around":"hit","outset":1.5}}
s["look"]=[r for r in s["look"] if r.get("part") in ("hit","label","ring")]
s["motion"]=[m for m in s["motion"] if m.get("part") in ("hit","label","ring") or m.get("part") is None or m.get("part")=="root"]
save('swatch',s,'chip-panel')

# ---- icons drawn as shapes, all in the same 14 x 14 box, with the same stroke, so that they have the same size:
# icon-info (a circle and an i), icon-reset (an arc with an arrow head), icon-dice (a die). Same machine and keys as icon-button.
import math
def icon(name,desc,parts):
    d=copy.deepcopy(load('icon-button')); d["name"]=name; d["machine"]["id"]=name; d["description"]=desc
    d["size"]={"w":20,"h":18}; d["slots"]={}
    P={"hit":{"kind":"box","rect":[0,0,20,18],"radius":3}}
    P.update(parts)
    P["ring"]={"kind":"ring","around":"hit","outset":1}
    d["parts"]=P
    shapes=[k for k in parts]
    W=1.5
    def rule(role,when=None): return [ {**({"when":when} if when else {}),"part":k,"set":{"stroke":role,"width":W}} for k in shapes]
    d["look"]=[*rule("text.surface-quiet"),*rule("signal.primary","value.on"),*rule("text.surface","interaction.hover"),*rule("signal.primary","interaction.pressed"),
        {"part":"ring","set":{"stroke":"line.focus","width":"focus"},"when":"focus.focused"},*rule("state.inactive","availability.disabled")]
    d["motion"]=[*[{"part":k,"token":"hover"} for k in shapes],{"part":"ring","token":"hover"},
        *[{"event":ev,"part":k,"token":"hover"} for ev in ("VALUE_ON","VALUE_OFF") for k in shapes],
        {"from":"availability.disabled","to":"availability.enabled","token":"fade-inactive"},{"to":"availability.disabled","token":"fade-inactive"}]
    d["stories"]=[dict(x,why=x["why"].replace("chip","icon")) for x in d["stories"]]
    save(name,d,'chip-panel')
CX,CY=10,9
# the die: a rounded square and five pips
icon('icon-dice',"The randomize icon of a camera node: a die, drawn as shapes in a 14 x 14 box. Same machine and keys as `icon-button`.",
 {"die":{"kind":"box","rect":[CX-6.5,CY-6.5,13,13],"radius":3},
  **{f"pip{i}":{"kind":"path","points":[[CX+dx,CY+dy],[CX+dx+0.01,CY+dy]]} for i,(dx,dy) in enumerate([(-3,-3),(3,-3),(0,0),(-3,3),(3,3)])}})
# the reset: an arc of three quarters and an arrow head at its end
r=5.5; start=-50; sweep=0.74
th=math.radians(start+sweep*360)
ex,ey=CX+r*math.sin(th),CY-r*math.cos(th)
tx,ty=math.cos(th),math.sin(th)          # the direction of the arc at its end (clockwise)
def head(sign):
    a=math.radians(28)*sign
    bx,by=-tx,-ty
    rx,ry=bx*math.cos(a)-by*math.sin(a),bx*math.sin(a)+by*math.cos(a)
    return [ex+rx*3.4,ey+ry*3.4]
icon('icon-reset',"The reset icon of a camera node: an arc with an arrow head, drawn as shapes in a 14 x 14 box. Same machine and keys as `icon-button`.",
 {"arc":{"kind":"arc","center":[CX,CY],"r":r,"start":start,"sweep":sweep},
  "head":{"kind":"path","points":[head(1),[ex,ey],head(-1)]}})
# the info: a circle and an i
icon('icon-info',"The info icon of a camera node: a circle and an i, drawn as shapes in a 14 x 14 box. Same machine and keys as `icon-button`.",
 {"ring1":{"kind":"arc","center":[CX,CY],"r":6.5,"start":0,"sweep":0.999},
  "stem":{"kind":"path","points":[[CX,CY-0.5],[CX,CY+3]]},
  "dot":{"kind":"path","points":[[CX,CY-3.2],[CX+0.01,CY-3.2]]}})
