import json, subprocess, re, os, sys
HERE=os.path.dirname(os.path.abspath(__file__)); S=os.path.join(HERE,'decl'); R=os.path.abspath(os.path.join(HERE,'..','..'))
NAMES=sys.argv[1:]
# Usage: python3 tools/devgen/decl.py <name>...   Writes the invariants of the device, runs its script, and adds the ignore entries
# that the check asks for (the reason of each comes from RULES). A TODO reason fails the check: an event that no rule explains prints NO WHY.
DIS_PTR="A disabled widget ignores the pointer: POINTER_ENTER is guarded on enabled, and DISABLE sends hover back to rest."
def inv(a,b,why): return {"never":[a,b],"why":why}
def std(states):
    out=[inv("availability.disabled","interaction."+states[0],DIS_PTR)]
    out.append(inv("availability.disabled","interaction."+states[1],"DISABLE sends "+states[1]+" back to rest, and a disabled widget cannot start it."))
    out.append(inv("availability.disabled","focus.focused","FOCUS is guarded on enabled, and DISABLE sends focus to blurred."))
    return out
INV={n:std(("hover","drag")) for n in ('knob','numbox','numbox-mod','numbox-boxed')}
INV.update({n:std(("hover","pressed")) for n in ('chip-lcd','chip-lcd-mod','chip-panel')})
INV['scope']=[]
for _n in ('knob-lg','knob-sm'): INV[_n]=std(('hover','drag'))
INV['dot-button']=std(('hover','pressed'))
INV['strip']=std(('hover','pressed'))
INV['plate']=[]
INV['menu']=std(('hover','pressed'))+[inv('availability.disabled','popup.open','OPEN is guarded on enabled, and DISABLE closes the list.')]
INV['just']=[inv('beating.fast','sound.silent','BEATING.FAST is guarded on sound.sounding, and SOUND.OFF ends it.')]
INV['step-grid']=std(('hover','editing'))
INV['chip-map']=std(('hover','pressed'))
INV['slot-row']=[]
INV['path-row']=[]
INV['lfocluster']=[inv('power.bypassed','learn.slot%d'%i,'SLOT%d.MAP is guarded on power.on, and BYPASS ends the mapping.'%i) for i in range(1,9)]
INV['lfoseq']=[inv('power.bypassed','learn.slot%d'%i,'SLOT%d.MAP is guarded on power.on, and BYPASS ends the mapping.'%i) for i in range(1,7)]
INV['lfo']=[inv('power.bypassed','learn.learning','MAP.TOGGLE is guarded on power.on, and BYPASS ends the mapping.')]
RULES=[
 ("SELECT","mapping.stable","There is no wait to end. SELECT ends a wait for a parameter."),
 ("CANCEL","mapping.stable","There is no wait to cancel."),
 ("TARGET_REMOVED","mapping.(learning|stable.(unmapped|unavailable))","Only a mapped slot can lose its target."),
 ("TARGET_RESTORED","mapping.(learning|stable.(unmapped|mapped))","Only a slot with a missing target can get it back."),
 ("RESTORE(_MISSING)?","mapping.learning","A restore does not interrupt a wait for a parameter."),
 ("TRIGGER_TOGGLE","interaction.rest","The pointer is not over the grid, so there is no cell to toggle."),
 ("TRIGGER_TOGGLE","interaction.editing","A drag is in progress. A shift-click starts from hover."),
 ("RUN\\.ON","run.playing","The grid already plays."),
 ("RUN\\.OFF","run.idle","The grid already rests."),
 ("CLEARED","mapping.(stable|settled).empty","The slot is already empty."),
 ("MAPPED","mapping.(stable|settled).mapped","The slot is already mapped."),
 ("LEARN\\.OFF","mapping.(stable|settled)","The slot does not wait for a parameter."),
 ("LEARN\\.ON","mapping.learning","The slot already waits for a parameter."),
 ("EDIT\\.START","edit.editing","The grid is already being edited."),
 ("EDIT\\.END","edit.idle","The grid is not being edited."),
 ("SLOT[1-8]\\.MAP","power.bypassed","A bypassed device cannot start mapping."),
 ("MAP\\.(CANCEL|DONE)","learn.none","No slot waits for a parameter."),
 ("TRANSPORT\\.START","transport.playing","Live is already playing."),
 ("TRANSPORT\\.STOP","transport.stopped","Live is already stopped."),
 ("PANEL\\.MAP\\.OPEN","panel.open","The panel is already open."),
 ("PANEL\\.MAP\\.CLOSE","panel.closed","The panel is already closed."),
 ("SIDE\\.CLOSE","side.closed","The panel is already closed."),
 ("TARGETS\\.MISSING","targets.missing","A target is already missing."),
 ("TARGETS\\.OK","targets.ok","No target is missing."),
 ("BYPASS","power.bypassed","The device is already off."),
 ("ENABLE","power.on","The device is already on."),
 ("MAP\\.TOGGLE","power.bypassed","A bypassed device cannot start mapping."),
 ("MAP\\.(CANCEL|DONE)","learn.idle","The device is not waiting for a parameter."),
 ("MAPS\\.CLEAR","maps.none","There are no mappings to clear."),
 ("BLUR","focus.blurred","The widget has no focus to lose."),
 ("DISABLE","availability.disabled","The widget is already disabled."),
 ("ENABLE","availability.enabled","The widget is already enabled."),
 ("FOCUS","focus.focused","The widget already has focus."),
 ("FOCUS","availability.disabled","A disabled widget cannot take focus."),
 ("KEY_[A-Z]+","focus.blurred","A key acts only on the widget that has focus."),
 ("POINTER_DOWN","interaction.rest","The adapter sends POINTER_ENTER before POINTER_DOWN, so a press starts from hover."),
 ("POINTER_DOWN","interaction\\.(pressed|drag|editing)","The widget is already held down."),
 ("POINTER_ENTER","availability.disabled","A disabled widget ignores the pointer."),
 ("POINTER_ENTER","interaction\\.(hover|pressed|drag|editing)","The pointer is already over the widget."),
 ("POINTER_LEAVE","interaction.rest","The pointer is not over the widget, so it cannot leave."),
 ("POINTER_LEAVE","interaction\\.(drag|editing)","A drag continues outside the widget until the pointer is released."),
 ("POINTER_UP","interaction\\.(rest|hover)","A release without a press or a drag does nothing."),
 ("CANCEL","","There is no drag to cancel."),
 ("VALUE_ON","value.on","The parameter reports its value on every change, so a repeat is normal and changes nothing."),
 ("VALUE_OFF","value.off","The parameter reports its value on every change, so a repeat is normal and changes nothing."),
 ("POLARITY\\.BIPOLAR","polarity.bipolar","The knob is already bipolar."),
 ("POLARITY\\.UNIPOLAR","polarity.unipolar","The knob is already unipolar."),
 ("POWER\\.ON","power.on","The display is already on."),
 ("POWER\\.OFF","power.off","The display is already off."),
 ("TRACE\\.LIVE","trace.live","The trace is already live."),
 ("TRACE\\.HELD","trace.held","The trace is already held."),
 ("LEARN\\.ON","learn.learning","The display is already waiting for a parameter."),
 ("LEARN\\.OFF","learn.idle","The display is not waiting for a parameter."),
 ("RATE\\.SYNC","rate.sync","The rate is already synced."),
 ("RATE\\.HZ","rate.hz","The rate is already in Hz."),
 ("CLOCK\\.START","clock.running","The clock is already running."),
 ("CLOCK\\.STOP","clock.stopped","The clock is already stopped."),
 ("OPEN","popup.open","The list is already open."),
 ("OPEN","availability.disabled","A disabled menu does not open."),
 ("(CLOSE|CHOOSE|POINTER_OUTSIDE)","popup.closed","There is no open list to close."),
 ("SOUND\\.ON","sound.sounding","Notes already sound."),
 ("SOUND\\.OFF","sound.silent","No note sounds."),
 ("TUNING\\.EQUAL","tuning.equal","The tuning is already equal temperament."),
 ("TUNING\\.ADAPTIVE","tuning.adaptive","The tuning is already adaptive."),
 ("TUNING\\.FIXED","tuning.fixed","The tuning is already a fixed one."),
 ("TUNING\\.SCALA","tuning.scala","The tuning already comes from a Scala file."),
 ("ANCHOR\\.CHORD","anchor.chord","The anchor is already the chord."),
 ("ANCHOR\\.KEY","anchor.key","The anchor is already the key."),
 ("ANCHOR\\.HELD","anchor.held","The anchor is already the held note."),
 ("RETUNE\\.PLAIN","retune.plain","Retune already moves every note."),
 ("RETUNE\\.SPLIT","retune.split","Retune already uses the split."),
 ("RETUNE\\.MELODY","retune.melody","Retune already treats the melody gently."),
 ("BEATING\\.FAST","beating.fast","The beating is already too fast."),
 ("BEATING\\.FAST","sound.silent","No note sounds, so nothing beats."),
 ("BEATING\\.OK","beating.ok","The beating is already slow enough."),
 ("PANEL\\.OPEN","panel.open","The panel is already open."),
 ("PANEL\\.CLOSE","panel.closed","The panel is already closed."),
 ("LIGHT_ON","light.lit","The host reports the light on every change, so a repeat is normal and changes nothing."),
 ("LIGHT_OFF","light.dark","The host reports the light on every change, so a repeat is normal and changes nothing."),
 ("SIDE\\.(TUNE|NOTES)","","")
]
def why(event, when):
    w=json.dumps(when)
    for ev,wh,text in RULES:
        if re.fullmatch(ev,event) and re.search(wh,w): return text
def run(c): return subprocess.run(c,cwd=R,capture_output=True,text=True)
import importlib.util
def device_module(n):
    """The attributes INV, RULES and STILL of devices/<n>.py, if it has any (the script builds the device when it loads)."""
    f=os.path.join(HERE,'devices',n+'.py')
    if not os.path.exists(f): return {}
    src=open(f).read()
    out={}
    for k in ('INV','RULES','STILL'):
        m=re.search(r'^'+k+r'\s*=',src,re.M)
        if m: out[k]=None
    if not out: return {}
    # run only the declarations: everything above the first call of dev(...) / write(...)
    cut=re.search(r'^(dev|write)\(',src,re.M)
    ns={'__file__':f,'__name__':'declprobe'}
    exec(compile(src[:cut.start()] if cut else src,f,'exec'),ns)
    return {k:ns[k] for k in ('INV','RULES','STILL') if k in ns}
LEGACY=('widgets.py','seq.py','menu.py','variants.py')
def build(n):
    if os.path.exists(os.path.join(HERE,'devices',n+'.py')): run(['python3',os.path.join(HERE,'devices',n+'.py')])
    else:
        for _f in LEGACY: run(['python3',os.path.join(HERE,_f)])
mods={n:device_module(n) for n in NAMES}
for n in NAMES:
    inv=mods[n].get('INV', INV.get(n))
    if inv is None: print('NO INVARIANTS for',n,'(add INV = [...] to devices/%s.py)'%n); inv=[]
    f=os.path.join(S,n+'.decl.json')
    json.dump({"invariants":inv,"ignore":[],"still":mods[n].get('STILL',[])},open(f,'w'),indent=1)
for rnd in range(6):
    for n in NAMES: build(n)
    added=0
    for n in NAMES:
        r=run(['node','tools/check.js',n,'--suggest'])
        sug=json.loads(r.stdout or '{"ignore":[],"invariants":[]}')
        if not sug['ignore'] and not sug['invariants']: continue
        f=os.path.join(S,n+'.decl.json'); d=json.load(open(f))
        for e in sug['ignore']:
            w=None
            for ev,wh,text in mods[n].get('RULES',[])+RULES:
                if re.fullmatch(ev,e['event']) and re.search(wh,json.dumps(e['when'])): w=text; break
            if not w: print('NO WHY',n,e['event'],e['when']); w=e['why']
            d['ignore'].append({"event":e['event'],"when":e['when'],"why":w}); added+=1
        for i in sug['invariants']:
            print('UNEXPECTED INVARIANT',n,i['never'])
        json.dump(d,open(f,'w'),indent=1)
    print('round',rnd,'added',added)
    if not added: break
for n in NAMES: build(n)
