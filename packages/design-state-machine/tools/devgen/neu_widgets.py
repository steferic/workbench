# The widgets of the neumorphic theme (tokens/themes/neumorphic.json), derived from the widgets of the kit. A shape is the same grey as
# the page and stands out of it (elevation raised) or sinks into it (elevation inset), by the look property `elevation`.
#   neu-knob, neu-knob-sm, neu-knob-lg   from knob      a raised cap, a carved groove, a thin value arc and a pointer
#   neu-key                               from chip-panel  a raised key: label at the top left, a LED at the bottom left; dark while pressed or selected
#   neu-chip                              from chip-panel  a small raised key with a centred label (toggle or action)
#   neu-dot-button                        from dot-button  a raised round power dot with a LED in it
#   neu-icon-info, neu-icon-reset, neu-icon-dice   from the icons   bare dark line icons
#   neu-well                              from chip-lcd    a sunken well that holds a text value (a file name, a text)
#   neu-swatch                            from swatch      a raised key with the name of a colour and a sunken well that shows it
# Every widget has the machine, the intents and the keys of its source, and the declarations of its source (tools/devgen/decl/).
# Run: python3 tools/devgen/neu_widgets.py     (then: node tools/check.js neu-knob neu-key ...)
import json, os, copy, math
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.join(HERE, '..', '..', 'components') + os.sep; S = os.path.join(HERE, 'decl')
def load(n): return json.load(open(ROOT + n + '.json'))
def save(n, d, decl_from):
    dd = json.load(open(os.path.join(S, decl_from + '.decl.json')))
    d.update({k: dd[k] for k in ("invariants", "ignore", "still")})
    open(ROOT + n + '.json', 'w').write(json.dumps(d, indent=2, ensure_ascii=False) + '\n')
    json.dump(dd, open(os.path.join(S, n + '.decl.json'), 'w'))
def L(part, set_, when=None):
    r = {"part": part, "set": set_}
    if when: r = {"when": when, **r}
    return r
FADE = [{"from": "availability.disabled", "to": "availability.enabled", "token": "fade-inactive"}, {"to": "availability.disabled", "token": "fade-inactive"}]
THEME = "neumorphic"
def base(name, source, desc):
    d = copy.deepcopy(load(source)); d["name"] = name; d["machine"]["id"] = name; d["description"] = desc; d["theme"] = THEME
    return d

# ---------------------------------------------------------------- knobs
# W, H: the size of the widget; cy: the centre of the cap; rc: the radius of the cap; rg: the radius of the groove; gw: its width.
def knob(name, W, H, cy, rc, rg, gw, desc):
    k = base(name, 'knob', desc)
    cx = W / 2
    lh = 11 if W < 60 else 13
    ry = round(cy + 0.707 * rg + gw / 2 + 3, 1)
    hit = rg + gw / 2 + 1.5
    k["size"] = {"w": W, "h": H}
    k["parts"] = {
        "label": {"kind": "text", "slot": "label", "rect": [0, 0, W, lh], "align": "center", "type": "caption", "size": 8},
        "bg": {"kind": "box", "rect": [cx - rc, cy - rc, 2 * rc, 2 * rc], "radius": rc, "surface": "button"},
        "track": {"kind": "arc", "center": [cx, cy], "r": rg, "start": -135, "sweep": 0.75, "surface": "button"},
        "arc": {"kind": "arc", "center": [cx, cy], "r": rg, "start": -135, "sweep": 0},
        "needle": {"kind": "path", "points": [[cx, cy - rc * 0.3], [cx, cy - rc * 0.82]], "pivot": [cx, cy]},
        "readout": {"kind": "text", "slot": "value", "rect": [0, ry, W, 11], "align": "center", "type": "caption", "size": 8},
        "hit": {"kind": "box", "rect": [cx - hit, cy - hit, 2 * hit, 2 * hit], "radius": hit},
        "ring": {"kind": "ring", "around": "hit", "outset": 1.5}}
    k["look"] = [
        L("label", {"text": "text.surface"}),
        L("bg", {"fill": "surface.raised", "elevation": "raised"}),
        L("track", {"stroke": "surface.group", "width": gw, "elevation": "inset"}),
        L("arc", {"stroke": "signal.primary", "width": 1.4, "start": -135, "sweep": {"input": "value", "scale": 0.75, "min": 0}}),
        L("needle", {"stroke": "signal.primary", "width": 1.6, "rotate": {"input": "value", "scale": 270, "offset": -135}}),
        L("readout", {"text": "text.surface-quiet"}),
        L("arc", {"start": 0, "sweep": {"input": "value", "scale": 0.375}}, "polarity.bipolar"),
        L("needle", {"stroke": "text.surface", "rotate": {"input": "value", "scale": 135}}, "polarity.bipolar"),
        L("bg", {"elevation": "raised-lg"}, "interaction.hover"),
        L("bg", {"elevation": "raised-sm"}, "interaction.drag"),
        L("readout", {"text": "text.surface"}, "interaction.drag"),
        L("ring", {"stroke": "line.focus", "width": "focus"}, "focus.focused"),
        L("bg", {"elevation": "raised-sm"}, "availability.disabled"),
        L("arc", {"stroke": "state.inactive"}, "availability.disabled"),
        L("needle", {"stroke": "state.inactive"}, "availability.disabled"),
        L("label", {"text": "state.inactive"}, "availability.disabled"),
        L("readout", {"text": "state.inactive"}, "availability.disabled")]
    k["motion"] = [
        {"part": "bg", "token": "hover"}, {"to": "interaction.drag", "part": "bg", "token": "press"}, {"from": "interaction.drag", "part": "bg", "token": "press"},
        {"part": "arc", "token": "spring-morph"}, {"part": "needle", "token": "spring-morph"}, {"part": "readout", "token": "hover"}, {"part": "ring", "token": "hover"}, {"part": "label", "token": "hover"}] + FADE
    k["stories"] = [dict(s) for s in load('knob')["stories"]]
    return k
save('neu-knob', knob('neu-knob', 48, 60, 31, 10.5, 15.5, 3.2, "A panel knob in the neumorphic style, for a node of the camera app: a raised round cap with two soft shadows, a groove carved into the page for the track, a thin orange-red value arc and a pointer. Same machine, intents and keys as `knob`. The parameter owns the value."), 'knob')
save('neu-knob-sm', knob('neu-knob-sm', 40, 50, 26, 8.5, 12.5, 2.8, "A small knob in the neumorphic style (compact density of a camera node): the same machine, look and keys as `neu-knob`, with a cap 17 across."), 'knob-sm')
save('neu-knob-lg', knob('neu-knob-lg', 64, 78, 37, 14, 20, 3.6, "A large knob in the neumorphic style (spacious density of a camera node): the same machine, look and keys as `neu-knob`, with a cap 28 across."), 'knob-lg')

# ---------------------------------------------------------------- keys and chips
# A key: a raised body. Selected (value on) or pressed, it is dark and low, and the LED lights. Hover lifts it a little.
def key(name, W, H, desc, led):
    k = base(name, 'chip-panel', desc)
    k["size"] = {"w": W, "h": H}; k["slots"] = {"label": "Melt"}
    P = {"hit": {"kind": "box", "rect": [0, 0, W, H], "radius": 0, "surface": "button", "boundary": True}}
    if led:
        P["label"] = {"kind": "text", "slot": "label", "rect": [6, 2, W - 10, 10], "align": "left", "type": "caption", "size": 8, "on": "hit"}
        P["led"] = {"kind": "path", "points": [[7, H - 5.5], [7.01, H - 5.5]]}
    else:
        P["label"] = {"kind": "text", "slot": "label", "rect": [0, 0, W, H], "align": "center", "type": "caption", "size": 8, "on": "hit"}
    P["ring"] = {"kind": "ring", "around": "hit", "outset": 2}
    k["parts"] = P
    look = [L("hit", {"fill": "surface.raised", "elevation": "raised"}), L("label", {"text": "text.surface"})]
    if led: look.append(L("led", {"stroke": "line.display", "width": 4}))
    look += [L("hit", {"elevation": "raised-lg"}, "interaction.hover"),
             L("hit", {"fill": "surface.display", "elevation": "inset-sm"}, "interaction.pressed"),
             L("label", {"text": "text.display"}, "interaction.pressed"),
             L("hit", {"fill": "surface.display", "elevation": "inset-sm"}, "value.on"),
             L("label", {"text": "text.display"}, "value.on")]
    if led:
        look += [L("led", {"stroke": "state.on"}, "value.on"), L("led", {"stroke": "state.on"}, "interaction.pressed")]
    look += [L("hit", {"elevation": "inset-sm"}, ["interaction.hover", "value.on"]),
             L("ring", {"stroke": "line.focus", "width": "focus"}, "focus.focused"),
             L("hit", {"elevation": "raised-sm"}, "availability.disabled"),
             L("hit", {"elevation": "inset-sm"}, ["availability.disabled", "value.on"]),
             L("label", {"text": "state.inactive"}, "availability.disabled")]
    if led: look.append(L("led", {"stroke": "line.display"}, ["availability.disabled", "value.on"]))
    look.append(L("hit", {"fill": "surface.raised"}, ["availability.disabled", "value.off"]))
    k["look"] = look
    k["motion"] = [{"part": "hit", "token": "hover"}, {"to": "interaction.pressed", "part": "hit", "token": "press"}, {"from": "interaction.pressed", "part": "hit", "token": "press"},
                   {"event": "VALUE_ON", "part": "hit", "token": "press"}, {"event": "VALUE_OFF", "part": "hit", "token": "press"},
                   {"part": "label", "token": "hover"}, {"part": "ring", "token": "hover"}]
    if led: k["motion"] += [{"part": "led", "token": "hover"}, {"event": "VALUE_ON", "part": "led", "token": "hover"}, {"event": "VALUE_OFF", "part": "led", "token": "hover"}]
    k["motion"] += FADE
    what = "key" if led else "chip"
    k["stories"] = [
        {"name": "Off", "why": f"A raised {what}, the same grey as the page, with two soft shadows." + (" The LED is grey." if led else ""), "state": ["value.off", "interaction.rest", "focus.blurred"]},
        {"name": "On", "why": f"Selected: the {what} is sunken and dark" + (", and the LED is orange-red." if led else "."), "state": ["value.on", "interaction.rest", "focus.blurred"]},
        {"name": "Hover", "why": f"The pointer is over the {what}: it lifts a little.", "state": ["interaction.hover", "value.off"]},
        {"name": "Pressed", "why": f"The pointer is down: the {what} sinks and turns dark.", "state": ["interaction.pressed", "value.off"]},
        {"name": "Focused", "why": "The keyboard has focus: an orange-red ring.", "state": ["focus.focused", "value.off", "interaction.rest"]},
        {"name": "Disabled, on", "why": f"The node is off; a {what} still shows its value.", "state": ["availability.disabled", "value.on"]}]
    return k
save('neu-key', key('neu-key', 50, 20, "A key in the neumorphic style, one of a group that replaces a menu: a raised tile in the colour of the page with a label at the top left and a small LED at the bottom left. The LED is grey when the key is off and orange-red when it is selected; a selected or pressed key is sunken and dark. Same machine, intents and keys as `chip-panel`.", True), 'chip-panel')
save('neu-chip', key('neu-chip', 50, 16, "A small key in the neumorphic style for a toggle or an action of a camera node: a raised pill with a centred label. On, or pressed, it is low and dark. Same machine, intents and keys as `chip-panel`.", False), 'chip-panel')

# ---------------------------------------------------------------- the power dot
d = base('neu-dot-button', 'dot-button', "The power dot of a camera node in the neumorphic style: a small raised round button with a LED in it, orange-red when the node is on. Same machine, intents and keys as `dot-button`.")
d["size"] = {"w": 14, "h": 14}; d["slots"] = {"label": ""}
d["parts"] = {"hit": {"kind": "box", "rect": [0, 0, 14, 14], "radius": 7, "surface": "button", "boundary": True},
              "led": {"kind": "path", "points": [[7, 7], [7.01, 7]]},
              "label": {"kind": "text", "slot": "label", "rect": [0, 0, 14, 14], "align": "center", "type": "caption", "size": 8, "on": "hit"},
              "ring": {"kind": "ring", "around": "hit", "outset": 2}}
d["look"] = [L("hit", {"fill": "surface.raised", "elevation": "raised"}), L("led", {"stroke": "line.display", "width": 4}),
             L("led", {"stroke": "state.on"}, "value.on"),
             L("hit", {"elevation": "raised-lg"}, "interaction.hover"), L("hit", {"elevation": "raised-sm"}, "interaction.pressed"),
             L("ring", {"stroke": "line.focus", "width": "focus"}, "focus.focused"),
             L("hit", {"elevation": "raised-sm"}, "availability.disabled"), L("led", {"stroke": "state.inactive"}, "availability.disabled")]
d["motion"] = [{"part": "hit", "token": "hover"}, {"to": "interaction.pressed", "part": "hit", "token": "press"}, {"from": "interaction.pressed", "part": "hit", "token": "press"},
               {"part": "led", "token": "hover"}, {"event": "VALUE_ON", "part": "led", "token": "hover"}, {"event": "VALUE_OFF", "part": "led", "token": "hover"}, {"part": "ring", "token": "hover"}] + FADE
d["stories"] = [dict(s, why=s["why"].replace("chip", "dot")) for s in load('dot-button')["stories"]]
d["stories"][0]["why"] = "Off: a raised dot with a grey LED."; d["stories"][1]["why"] = "On: the LED is orange-red."
save('neu-dot-button', d, 'dot-button')

# ---------------------------------------------------------------- icons: the icons of the kit, bare, in the dark grey of the theme, with a thin stroke
for n in ('info', 'reset', 'dice'):
    i = copy.deepcopy(load('icon-' + n)); i["name"] = 'neu-icon-' + n; i["machine"]["id"] = 'neu-icon-' + n; i["theme"] = THEME
    i["description"] = i["description"].replace("The ", "The ", 1).replace(" Same machine and keys as `icon-button`.", "") + " In the neumorphic style it is bare (no shadow, no fill): a thin dark grey line that turns orange-red under a press. Same machine, intents and keys as `icon-button`."
    for r in i["look"]:
        if r["part"] != "ring" and "width" in r["set"]: r["set"]["width"] = 1.3
        if r["part"] != "ring" and r["set"].get("stroke") == "text.surface-quiet": r["set"]["stroke"] = "text.surface"
        elif r["part"] != "ring" and r["set"].get("stroke") == "text.surface" and r.get("when") == "interaction.hover": r["set"]["stroke"] = "signal.primary"
    # hover: the line turns orange-red; pressed: the same (a press needs no other sign on a bare icon)
    save('neu-icon-' + n, i, 'icon-' + n)

# ---------------------------------------------------------------- the well: a sunken box for a text value, and the swatch
w = base('neu-well', 'chip-lcd', "A sunken well for a text value of a camera node (a file name, a text): it is carved into the page, and the text is in the colour of a display. A click edits the value. Same machine, intents and keys as `chip-lcd`. Its width is set by the node that holds it.")
w["size"] = {"w": 58, "h": 16}
w["parts"] = {"hit": {"kind": "box", "rect": [0, 0, 58, 16], "radius": 2, "boundary": True},
              "label": {"kind": "text", "slot": "label", "rect": [5, 0, 48, 16], "align": "left", "type": "caption", "size": 8, "on": "hit"},
              "ring": {"kind": "ring", "around": "hit", "outset": 2}}
w["look"] = [L("hit", {"fill": "surface.display", "elevation": "inset"}), L("label", {"text": "text.display-label"}),
             L("hit", {"elevation": "inset-sm"}, "interaction.hover"), L("hit", {"elevation": "inset"}, "interaction.pressed"),
             L("hit", {"fill": "surface.display"}, "value.on"), L("label", {"text": "text.display"}, "value.on"),
             L("ring", {"stroke": "line.focus", "width": "focus"}, "focus.focused"),
             L("label", {"text": "state.inactive"}, "availability.disabled")]
w["motion"] = [{"part": "hit", "token": "hover"}, {"part": "label", "token": "hover"}, {"part": "ring", "token": "hover"}] + FADE
w["stories"] = [{"name": "Empty", "why": "A sunken well with the name of the control.", "state": ["value.off", "interaction.rest", "focus.blurred"]},
                {"name": "Set", "why": "The well holds a value: the text is in the dark colour of a display (an empty well shows the name of the control in a quieter grey).", "state": ["value.on", "interaction.rest", "focus.blurred"]},
                {"name": "Hover", "why": "The pointer is over the well.", "state": ["interaction.hover", "value.off"]},
                {"name": "Pressed", "why": "The pointer is down.", "state": ["interaction.pressed", "value.off"]},
                {"name": "Focused", "why": "The keyboard has focus.", "state": ["focus.focused", "value.off", "interaction.rest"]},
                {"name": "Disabled, on", "why": "The node is off; the well still shows its value.", "state": ["availability.disabled", "value.on"]}]
save('neu-well', w, 'chip-lcd')

s = base('neu-swatch', 'swatch', "A colour control of a camera node in the neumorphic style: a raised key with the name of the colour and a sunken well that shows it. The host draws the colour in the `color` marks (a literal colour, the user's data, not a role). A click opens the picker. Same machine, intents and keys as `swatch`.")
s["size"] = {"w": 106, "h": 27}
s["parts"] = {"hit": {"kind": "box", "rect": [0, 0, 106, 27], "radius": 0, "surface": "button", "boundary": True},
              "label": {"kind": "text", "slot": "label", "rect": [6, 1, 98, 10], "align": "left", "type": "caption", "size": 8, "on": "hit"},
              "well": {"kind": "box", "rect": [5, 13, 96, 10], "radius": 2},
              "color": {"kind": "marks", "rect": [6, 14, 94, 8]},
              "ring": {"kind": "ring", "around": "hit", "outset": 2}}
s["look"] = [L("hit", {"fill": "surface.raised", "elevation": "raised"}), L("label", {"text": "text.surface"}), L("well", {"fill": "surface.display", "elevation": "inset-sm"}),
             L("hit", {"elevation": "raised-lg"}, "interaction.hover"), L("hit", {"elevation": "raised-sm"}, "interaction.pressed"),
             L("label", {"text": "text.surface"}, "value.off"), L("label", {"text": "text.surface"}, "value.on"),
             L("ring", {"stroke": "line.focus", "width": "focus"}, "focus.focused"),
             L("hit", {"elevation": "raised-sm"}, "availability.disabled"), L("label", {"text": "state.inactive"}, "availability.disabled")]
s["motion"] = [{"part": "hit", "token": "hover"}, {"to": "interaction.pressed", "part": "hit", "token": "press"}, {"from": "interaction.pressed", "part": "hit", "token": "press"},
               {"part": "label", "token": "hover"}, {"part": "ring", "token": "hover"}] + FADE
s["stories"] = [dict(x) for x in load('swatch')["stories"]]
s["stories"][0]["why"] = "A raised key with a sunken well for the colour."; s["stories"][1]["why"] = "The colour is on: the key looks the same (the colour is the user's data)."
save('neu-swatch', s, 'swatch')
print('wrote the neu-* widgets')
