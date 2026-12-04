import json, os, sys
S=os.path.join(os.path.dirname(os.path.abspath(__file__)),'decl')
COMPONENTS=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','components','')  # the DSM's components, to read from
REPO=os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..'))
# A generator of a project (tools/sources.js): its components, its declarations and its "source" paths are the
# project's. The project is the folder of the nearest .dsm/project.json above the script (the DSM's own folder is not a
# project); else DSM_PROJECT, for a script outside the DSM.
def _project():
    d=os.path.dirname(os.path.abspath(sys.argv[0] or '.'))
    start=d
    while d!=os.path.dirname(d):
        if os.path.exists(os.path.join(d,'.dsm','project.json')): return None if d==REPO else d
        if d==REPO: break
        d=os.path.dirname(d)
    if os.environ.get('DSM_PROJECT') and not (start==REPO or start.startswith(REPO+os.sep)): return os.path.abspath(os.environ['DSM_PROJECT'])
    return None
PROJECT=_project()
MANIFEST=json.load(open(os.path.join(PROJECT,'.dsm','project.json'))) if PROJECT else {}
HOME=PROJECT or REPO          # the root that "source" paths are relative to
S_PROJECT=os.path.join(PROJECT,MANIFEST['decl']) if PROJECT and MANIFEST.get('decl') else None
# DSM_DEVGEN_OUT: write the components to another folder (tools/devgen/verify.py).
ROOT=os.environ.get('DSM_DEVGEN_OUT') or (os.path.join(PROJECT,MANIFEST.get('components','components')) if PROJECT else os.path.join(REPO,'components'))
ROOT=os.path.join(ROOT,'')
def component_file(name):
    """The file of a component: the project's (its components folder), else the DSM's."""
    if PROJECT:
        own=os.path.join(PROJECT,MANIFEST.get('components','components'),name+'.json')
        if os.path.exists(own): return own
    return os.path.join(COMPONENTS,name+'.json')
def IN(state=None, not_=None):
    p={}
    if state: p["state"]=state
    if not_: p["not"]=not_
    return {"type":"in","params":p}
def G(target,state): return {"target":target,"guard":IN([state] if isinstance(state,str) else state)}
def load_decl(name):
    f=os.path.join(S,name+'.decl.json')
    if S_PROJECT and os.path.exists(os.path.join(S_PROJECT,name+'.decl.json')): f=os.path.join(S_PROJECT,name+'.decl.json')
    return json.load(open(f)) if os.path.exists(f) else {"invariants":[],"ignore":[],"still":[]}
def apply_styles(d):
    """Keep shared surface values in the style and scale vocabularies."""
    style_file=os.path.join(os.path.dirname(__file__),'..','..','tokens','styles.json')
    patterns=json.load(open(style_file))['patterns']
    for name,part in d.get('parts',{}).items():
        if part.get('kind')!='box': continue
        rules=[r for r in d.get('look',[]) if r.get('part')==name and not r.get('when')]
        base={k:v for r in rules for k,v in r.get('set',{}).items()}
        role=base.get('fill')
        pattern={'surface.section':'audio.section','surface.group':'audio.group','surface.display':'audio.display'}.get(role)
        # The colour devices (after the kentaro plug-ins) are one dark ground: their screen and sections take the tint family.
        if role=='tint.ground' and part.get('radius') in ('section',None): pattern='tint.display' if name=='lcd' else 'tint.section'
        if name=='body' and d.get('category')=='device': pattern='audio.body'
        if min(part.get('rect',[0,0,10,10])[2:])<=2:
            pattern={'line.surface':'audio.divider','line.display':'audio.display-divider'}.get(role,pattern)
        if pattern and d.get('category')=='device':
            part['style']=pattern
            # Geometry has no local copy of a surface radius.
            part.pop('radius',None)
            for r in rules:
                r['set']={k:v for k,v in r['set'].items() if patterns[pattern].get(k)!=v}
        elif isinstance(part.get('radius'),(int,float)):
            r=part['radius'];rect=part.get('rect',[0,0,0,0])
            if r==3 and rect[2:]==[6,6]: part['radius']='indicator'
            elif r in (0,2,3,4): part['radius']={0:'none',2:'compact',3:'control',4:'section'}[r]
    d['look']=[r for r in d.get('look',[]) if r.get('set')]
    return d

def source_of(name):
    """The script that writes components/<name>.json: devices/<name>.py if it
    exists, else the file that called write() (or dev()). In a project: the path from the project's root."""
    own=os.path.join(PROJECT,MANIFEST['generators'],name+'.py') if PROJECT and MANIFEST.get('generators') else os.path.join(os.path.dirname(os.path.abspath(__file__)),'devices',name+'.py')
    if os.path.exists(own): return os.path.relpath(own,HOME)
    f=sys._getframe(1)
    while f and os.path.abspath(f.f_code.co_filename)==os.path.abspath(__file__): f=f.f_back
    return os.path.relpath(os.path.abspath(f.f_code.co_filename),HOME)
def write(name,d,decl_of=None):
    apply_styles(d)
    d.update(load_decl(decl_of or name))
    emit(name,d)
def emit(name,d):
    """Write components/<name>.json. A generated component names its script, so
    that a hand edit is not lost at the next generation (tools/devgen/verify.py
    fails on a difference)."""
    d={'schema':d['schema'],'source':source_of(name),**{k:v for k,v in d.items() if k not in ('schema','source')}}
    open(ROOT+name+'.json','w').write(json.dumps(ints(d),indent=2,ensure_ascii=False)+'\n')
def ints(v):
    if isinstance(v,float) and v.is_integer(): return int(v)
    if isinstance(v,dict): return {k:ints(x) for k,x in v.items()}
    if isinstance(v,list): return [ints(x) for x in v]
    return v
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

# Helpers for the parts of a device.
POWER={"when":["power.bypassed"],"send":"DISABLE","otherwise":"ENABLE"}
def pchild(comp,at,size=None,slots=None,bind=None):
    return child(comp,at,size,slots,(bind or [])+[POWER])
def val(path,**kw): return {"when":[path],"send":"VALUE_ON","otherwise":"VALUE_OFF",**kw}
def ltext(slot,rect,size=8,align="left",on="lcd",**kw):
    return {"kind":"text","slot":slot,"rect":rect,"align":align,"type":"caption","size":size,"on":on,**kw}
def lcd(rect): return {"kind":"box","rect":rect,"radius":"display"}
def learn_region(n):
    states={"none":{"on":{f"SLOT{i}.MAP":G(f"slot{i}","power.on") for i in range(1,n+1)}}}
    for i in range(1,n+1):
        on={"MAP.DONE":"none","MAP.CANCEL":"none","BYPASS":"none",f"SLOT{i}.MAP":"none"}
        on.update({f"SLOT{j}.MAP":f"slot{j}" for j in range(1,n+1) if j!=i})
        states[f"slot{i}"]={"on":on}
    return {"initial":"none","states":states}
POWER_REGION={"initial":"on","states":{"on":{"on":{"BYPASS":"bypassed"}},"bypassed":{"tags":["inactive"],"on":{"ENABLE":"on"}}}}

CATEGORY="device"          # the stage lists the devices apart from the other components

# ---------------------------------------------------------------- the structure of a device (Auto Filter)
# Level 0 the body, with a title bar (the power dot and the name). Level 1 sections on it: the strip and the panel
# of a collapsible section on the left (the sidechain of Auto Filter), then the main sections. Level 2 a group
# inset in a section. The LCD is the darkest. The panel opens to the left: the body grows to the left and what is
# on the left moves by `dx`; the main sections do not move. A part of the panel is cut to the body (`clip`), so the
# panel is a wipe. Everything that moves with the body uses the token panel-slide.
def sect(rect,radius="section"): return {"kind":"box","rect":rect,"radius":radius}
Y0=22          # the sections start under the title bar
BH=166         # and are this high
class Frame:
    """The frame of a device: the body, the title bar, and the panels that open at its sides.
    A panel is OPTIONAL. Give one only when the device has something that does not belong in the main sections (a list, a browser,
    settings that are used once). There is at most one panel on each side: `PW` > 0 makes the left one (the strip, and a panel that
    opens to the left), `right={...}` makes the right one. A panel has parts (plates, dividers, rows), so one panel can hold several
    groups of controls. With no panel, use PW=0, strip_label=None, open_path=None, and the sections start at fr.MX (6).
      PW           width of the left panel (0: none). Its parts are in x 20 .. 20+PW.
      main_right   the right edge of the body when the right panel is closed and the left one is open. The last section ends at
                   main_right-4 (main_right-24 if there is a right panel: its strip is there).
      right        None, or { "PW": width, "label": "...", "open_path": "help.open", "events": ("HELP.OPEN", "HELP.CLOSE", "HELP.TOGGLE") }.
                   Its parts are in x main_right-20 .. main_right-20+PW-4 (fr.RX = main_right-16 is where its content starts).
    fr.add(name, part, panel): panel is False (a part of the main sections), True (of the left panel) or "R" (of the right panel)."""
    def __init__(f,name,title,PW,main_right,strip_label,open_path,open_events,H=190,right=None):
        f.name=name; f.title=title; f.PW=PW; f.H=H
        f.has_left=PW>0
        f.LEFT=PW if f.has_left else 0
        f.MX=PW+24 if f.has_left else 6
        f.STRIPX=PW+4
        f.right=right; f.PWR=right["PW"] if right else 0
        f.MR=main_right; f.RX=main_right-16
        f.W_OPEN_L=main_right
        f.W_OPEN=main_right+f.PWR                     # everything open
        f.W_CLOSED=main_right-f.LEFT
        f.open_path=open_path; f.open_events=open_events; f.strip_label=strip_label
        f.parts={}; f.panel=[]; f.panelR=[]
        f.parts["body"]={"kind":"box","rect":[f.LEFT,0,f.W_CLOSED,H],"radius":"panel"}
        f.parts["power"]=child("dot-button",[f.LEFT+6,3],[14,14],{"label":""},[{"when":["power.on"],"send":"VALUE_ON","otherwise":"VALUE_OFF"}])
        f.parts["title"]=ltext("title",[f.LEFT+26,3,140,14],10,"left","body")
        if f.has_left:
            f.parts["strip"]=pchild("strip",[f.STRIPX,Y0],[16,BH],{"label":strip_label},[val(open_path)])
            f.parts["secPanel"]=sect([20,Y0,PW,BH]); f.panel.append("secPanel")
        if right:
            f.parts["secPanelR"]=sect([main_right-20,Y0,f.PWR-4,BH]); f.panelR.append("secPanelR")
            f.parts["stripR"]=pchild("strip",[main_right-20,Y0],[16,BH],{"label":right["label"]},[val(right["open_path"])])
        f.slots={"title":title}
    def add(f,name,part,panel=False):
        f.parts[name]=part
        if panel=="R": f.panelR.append(name)
        elif panel: f.panel.append(name)
    def look(f):
        L_=[L("body",{"fill":"surface.device","stroke":"line.surface"}),L("title",{"text":"text.surface"})]
        if f.has_left: L_.append(L("secPanel",{"fill":"surface.section"}))
        if f.right: L_.append(L("secPanelR",{"fill":"surface.section"}))
        L_+=[L(p,{"hidden":True}) for p in f.panel+f.panelR]
        lo=f.open_path; ro=f.right["open_path"] if f.right else None
        if f.has_left: L_.append(L("body",{"rect":[0,0,f.W_OPEN_L,f.H]},lo))
        if f.right: L_.append(L("body",{"rect":[f.LEFT,0,f.MR+f.PWR-f.LEFT,f.H]},ro))
        if f.has_left and f.right: L_.append(L("body",{"rect":[0,0,f.W_OPEN,f.H]},[lo,ro]))
        if f.has_left:
            L_+=[L("strip",{"dx":-f.STRIPX},lo),*[L(p,{"dx":-f.LEFT},lo) for p in ("power","title")],*[L(p,{"hidden":False},lo) for p in f.panel]]
        if f.right:
            L_+=[L("stripR",{"dx":f.PWR},ro),*[L(p,{"hidden":False},ro) for p in f.panelR]]
        L_.append(L("title",{"text":"state.inactive"},"power.bypassed"))
        return L_
    def motion(f):
        for p in f.panel+f.panelR: f.parts[p]["clip"]=True
        out=[]
        if f.has_left: out+=[{"event":ev,"part":p,"token":"panel-slide"} for ev in f.open_events for p in ("body","strip","power","title")]
        if f.right: out+=[{"event":ev,"part":p,"token":"panel-slide"} for ev in f.right["events"] for p in ("body","stripR")]
        out+=[{"event":ev,"part":"title","token":"hover"} for ev in ("BYPASS","ENABLE")]
        out+=[M(p,"panel-reveal") for p in f.panel+f.panelR]
        return out
    def size(f): return {"w":f.W_OPEN,"h":f.H}
# ---------------------------------------------------------------- the Random button of every device
RANDOM_SIZE=(20,18)
def _part_rect(part):
    """The rect of a part in device coordinates: a box, a text or marks by their rect; a child by `at` and its size."""
    if part.get("rect"): return part["rect"]
    if part.get("kind")=="child":
        size=part.get("size")
        if not size:
            f=component_file(part["component"])
            c=json.load(open(f))["size"]; size=[c["w"],c["h"]]
        return [part["at"][0],part["at"][1],size[0],size[1]]
    return None
def place_random(fr):
    """Find a free 20 x 18 place for the Random button (a dice) in the main sections: the corners of each section
    (top right first), then along its bottom, its top and its right edge; from the right-most section to the left. A place is free when it overlaps no part but
    the section and group grounds (a widget, a text, an LCD, a divider). The panels are skipped: they can close."""
    W,H=RANDOM_SIZE
    panel=set(fr.panel+fr.panelR)
    grounds=[k for k,p in fr.parts.items() if p.get("kind")=="box" and k not in panel and (k.startswith("sec") or k.startswith("grp")) and k not in ("secPanel","secPanelR")]
    solid=[(k,_part_rect(p)) for k,p in fr.parts.items() if k not in panel and k!="body" and k not in grounds and k not in ("power","title") and _part_rect(p)]
    over=lambda a,b:a[0]<b[0]+b[2] and b[0]<a[0]+a[2] and a[1]<b[1]+b[3] and b[1]<a[1]+a[3]
    secs=sorted((fr.parts[k]["rect"] for k in grounds if fr.parts[k]["rect"][1]<=Y0+2 and fr.parts[k]["rect"][3]>=BH-2),key=lambda r:-r[0])
    def spots(r):
        x0,x1,y0,y1=r[0]+2,r[0]+r[2]-W-2,r[1]+2,r[1]+r[3]-H-2
        yield from ((x1,y0),(x1,y1),(x0,y1),(x0,y0))                      # the corners first
        yield from ((x,y1) for x in range(x1,x0-1,-2))                     # then along the bottom, right to left
        yield from ((x,y0) for x in range(x1,x0-1,-2))                     # the top
        yield from ((x1,y) for y in range(y1,y0-1,-2))                     # and the right edge
        yield from ((x,y) for y in range(y1,y0-1,-2) for x in range(x1,x0-1,-2))   # last, anywhere in it
    for r in secs:
        for x,y in spots(r):
            cand=[x,y,W,H]
            if all(not over(cand,q) for _,q in solid): return [x,y]
    raise SystemExit(f"{fr.name}: no free place for the Random button; give one with fr.random_at=[x, y]")
def add_random(fr):
    """Every device has a Random button: it sets each visible parameter to a random value (the Max adapter does it)."""
    if "randomize" in fr.parts: return
    at=getattr(fr,"random_at",None) or place_random(fr)
    fr.parts["randomize"]=child("device-dice",at,list(RANDOM_SIZE),{},[POWER])
def dev(name,description,machine,fr,slots,parts_look,motion,stories,variant=None,variant_of=None):
    """Write a device. `variant` names a design of it (a short label); a variant of another component gives `variant_of`, the name of
    that component. The canvas shows a component and its variants on one board (docs/spec.md, "Variants"). A variant uses the
    declarations (invariants, ignore, still) of the component that it is a variant of."""
    add_random(fr)
    d={**BASE,"name":name,"category":CATEGORY,"description":description,
       **({"variant":variant} if variant else {}),**({"variantOf":variant_of} if variant_of else {}),
       "machine":machine,"size":fr.size(),"frame":"body",
       "slots":{**fr.slots,**slots},"parts":fr.parts,"look":fr.look()+parts_look,"motion":fr.motion()+motion,"stories":stories}
    write(name,d,decl_of=variant_of)
