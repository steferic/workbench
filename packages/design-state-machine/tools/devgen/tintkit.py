import sys, os, json, copy
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
# ---------------------------------------------------------------- tintkit
# The widgets of the colour devices (Chem Set, Loop Lab, All-Pass), after the kentaro plug-ins: on a dark screen (tint.ground),
# a value written in the colour of what it changes (tint-tag), a round footswitch (tint-orb), a small switch
# (tint-pill) and a value on one line (tint-chip) and a value in a table (tint-cell). The colours are the fixed tint.* roles: mint, amber, sky and rose,
# with cream (ink) for the input and the ramp. Used by Chem Set, Loop Lab and All-Pass. Run: python3 tools/devgen/tintkit.py

TINTS = ("mint", "amber", "sky", "ink")


def strip(src):
    return copy.deepcopy({k: v for k, v in json.load(open(component_file(src))).items() if k not in ('source', 'invariants', 'ignore', 'still', 'stories')})


# ---------------------------------------------------------------- tint-tag: a value written on the screen
# A label in quiet ink over a large value in the colour of the channel; dragged like a numbox (up to raise it, Shift for
# fine, a double-click for the default). A mode (a menu of the pedal) uses the same widget: a click takes the next mode.
def tag(tint, align):
    W, H = 72, 26
    d = strip('numbox')
    role = 'tint.ink' if tint == 'ink' else 'tint.' + tint
    d.update(name=f'tint-tag-{tint}-{align}', surround='tint.ground', size={"w": W, "h": H}, slots={"label": "size", "value": "50 %"},
             description=f"A value of a colour device on its dark screen: a label in quiet ink over the value, {'in cream' if tint == 'ink' else 'in ' + tint}, aligned {align}. "
                         "It is dragged like a Live numbox (up, Shift for fine, a double-click for the default); a mode takes the next entry on a click.",
             parts={"hit": {"kind": "box", "rect": [0, 0, W, H], "radius": "compact"},
                    "label": {"kind": "text", "slot": "label", "rect": [0, 0, W, 10], "align": align, "type": "caption", "size": 8.5, "on": "hit"},
                    "readout": {"kind": "text", "slot": "value", "rect": [0, 10, W, 16], "align": align, "type": "value", "size": 13, "on": "hit"},
                    "ring": {"kind": "ring", "around": "hit", "outset": 1}},
             look=[L("label", {"text": "tint.ink-quiet"}), L("readout", {"text": role}),
                   L("label", {"text": "tint.ink"}, "interaction.hover"), L("hit", {"fill": "tint.ground"}, "interaction.hover"),
                   L("label", {"text": "tint.ink"}, "interaction.drag"),
                   L("ring", {"stroke": "line.focus", "width": "focus"}, "focus.focused"),
                   L("readout", {"text": "state.inactive"}, "availability.disabled"), L("label", {"text": "state.inactive"}, "availability.disabled")])
    d['stories'] = [story("Rest", "The label in quiet ink, the value in the colour of its channel.", ["interaction.rest", "focus.blurred", "availability.enabled"]),
                    story("Hover", "The pointer is over the value: the label brightens.", ["interaction.hover", "availability.enabled"]),
                    story("Drag", "The value follows the pointer.", ["interaction.drag", "availability.enabled"]),
                    story("Focused", "The keyboard has focus: arrows change the value.", ["focus.focused", "interaction.rest"]),
                    story("Disabled", "The value does not apply now (the routing while a channel is off).", ["availability.disabled", "interaction.rest"])]
    write(d['name'], d, decl_of='numbox')


# ---------------------------------------------------------------- tint-orb: a round switch (a footswitch of the pedal)
def orb(tint):
    W, D = 38, 30
    d = strip('chip-panel')
    role = 'tint.' + tint
    d.update(name=f'tint-orb-{tint}', surround='tint.ground', size={"w": W, "h": 44}, slots={"label": "wet"},
             description=f"A footswitch of a colour device: a round switch with its name under it. Off, it is an outline in quiet ink; on, a cream disc in a {tint} ring.",
             parts={"hit": {"kind": "box", "rect": [0, 0, W, 44], "radius": "compact"},
                    "halo": {"kind": "box", "rect": [(W - D) / 2 - 3, -3, D + 6, D + 6], "radius": D / 2 + 3},
                    "disc": {"kind": "box", "rect": [(W - D) / 2, 0, D, D], "radius": D / 2, "boundary": True},
                    "label": {"kind": "text", "slot": "label", "rect": [0, 33, W, 11], "align": "center", "type": "caption", "size": 9, "on": "hit"},
                    "ring": {"kind": "ring", "around": "hit", "outset": 1}},
             look=[L("hit", {"fill": None, "stroke": None}), L("halo", {"fill": None, "stroke": None}),
                   L("disc", {"fill": "tint.ground", "stroke": "tint.ink-quiet"}), L("label", {"text": "tint.ink-quiet"}),
                   L("disc", {"stroke": "tint.ink"}, "interaction.hover"),
                   L("disc", {"fill": "tint.ink", "stroke": role}, "value.on"), L("halo", {"stroke": role}, "value.on"),
                   L("label", {"text": role}, "value.on"),
                   L("disc", {"alpha": 0.85}, ["interaction.pressed", "value.on"]),
                   L("ring", {"stroke": "line.focus", "width": "focus"}, "focus.focused"),
                   L("disc", {"stroke": "state.inactive"}, "availability.disabled"), L("label", {"text": "state.inactive"}, "availability.disabled"),
                   L("disc", {"fill": "state.inactive"}, ["availability.disabled", "value.on"]), L("halo", {"stroke": None}, "availability.disabled")])
    d['look'].append(L("disc", {"stroke": "tint.ink", "alpha": 0.85}, "interaction.pressed"))
    d['look'].append(L("halo", {"stroke": "tint.ink"}, ["interaction.hover", "value.on"]))
    d['motion'] = [m for m in d['motion'] if m.get('part') != 'hit'] + [M("disc", "hover"), M("halo", "hover"), {"event": "VALUE_ON", "part": "disc", "token": "snap"}, {"event": "VALUE_OFF", "part": "disc", "token": "snap"},
                                 {"event": "VALUE_ON", "part": "halo", "token": "snap"}, {"event": "VALUE_OFF", "part": "halo", "token": "snap"}]
    d['stories'] = [story("Off", "An outline in quiet ink: the channel is off.", ["value.off", "interaction.rest", "focus.blurred"]),
                    story("On", f"A cream disc in a {tint} ring: the channel is on.", ["value.on", "interaction.rest", "focus.blurred"]),
                    story("Hover", "The pointer is over the switch: the outline brightens.", ["interaction.hover", "value.off"]),
                    story("Pressed", "The pointer is down.", ["interaction.pressed", "value.off"]),
                    story("Focused", "The keyboard has focus.", ["focus.focused", "value.off", "interaction.rest"])]
    write(d['name'], d, decl_of='chip-panel')


# ---------------------------------------------------------------- tint-pill: a small switch
def pill(tint):
    W, H = 40, 15
    d = strip('chip-panel')
    role = 'tint.ink' if tint == 'ink' else 'tint.' + tint
    d.update(name=f'tint-pill-{tint}', surround='tint.ground', size={"w": W, "h": H}, slots={"label": "freeze"},
             description=f"A small switch of a colour device on its dark ground: a rounded outline in quiet ink with its name {'in quiet ink' if tint == 'ink' else 'in ' + tint}; on, it fills with its colour. "
                         "The colour says what the switch changes: mint the wet channel, amber the loop, sky the clock, rose a hold, cream the ramp and the input.",
             parts={"hit": {"kind": "box", "rect": [0, 0, W, H], "radius": H / 2, "boundary": True},
                    "label": {"kind": "text", "slot": "label", "rect": [0, 0, W, H], "align": "center", "type": "caption", "size": 8.5, "on": "hit"},
                    "ring": {"kind": "ring", "around": "hit", "outset": 1}},
             look=[L("hit", {"fill": "tint.ground", "stroke": "tint.ink-quiet"}), L("label", {"text": 'tint.ink-quiet' if tint == 'ink' else role}),
                   L("hit", {"stroke": role}, "interaction.hover"),
                   L("label", {"text": "tint.ink"}, "interaction.hover"),
                   L("hit", {"fill": role, "stroke": role}, "value.on"), L("label", {"text": "tint.ground"}, "value.on"),
                   L("ring", {"stroke": "line.focus", "width": "focus"}, "focus.focused"),
                   L("hit", {"stroke": "state.inactive"}, "availability.disabled"), L("label", {"text": "state.inactive"}, "availability.disabled"),
                   L("hit", {"fill": "state.inactive"}, ["availability.disabled", "value.on"]), L("label", {"text": "tint.ground"}, ["availability.disabled", "value.on"])])
    d['look'].append(L("hit", {"alpha": 0.8}, "interaction.pressed"))
    d['look'].append(L("hit", {"alpha": 0.9}, ["interaction.hover", "value.on"]))
    d['stories'] = [story("Off", "An outline with the name.", ["value.off", "interaction.rest", "focus.blurred"]),
                    story("On", "The pill fills with its colour.", ["value.on", "interaction.rest", "focus.blurred"]),
                    story("Hover", "The pointer is over the switch: the name brightens.", ["interaction.hover", "value.off"]),
                    story("Pressed", "The pointer is down.", ["interaction.pressed", "value.off"]),
                    story("Disabled", "The switch does not apply now (Freeze while the wet channel is off).", ["availability.disabled", "value.off"])]
    write(d['name'], d, decl_of='chip-panel')


# ---------------------------------------------------------------- tint-chip: a value of the settings on one line
# The name in quiet ink at the left, the value in the colour at the right, in a rounded outline. Dragged like a numbox;
# a menu takes the next entry on a click.
def chip(tint, W=83):
    H = 15
    d = strip('numbox')
    role = 'tint.ink' if tint == 'ink' else 'tint.' + tint
    d.update(name=f'tint-chip-{tint}' + ('-wide' if W > 83 else ''), surround='tint.ground', size={"w": W, "h": H}, slots={"label": "rate", "value": "2.0 s"},
             description=f"A value of the settings of a colour device on one line: the name in quiet ink, the value {'in cream' if tint == 'ink' else 'in ' + tint}, in a rounded outline. "
                         "It is dragged like a Live numbox; a menu takes the next entry on a click.",
             parts={"hit": {"kind": "box", "rect": [0, 0, W, H], "radius": H / 2, "boundary": True},
                    "label": {"kind": "text", "slot": "label", "rect": [7, 0, 40, H], "align": "left", "type": "caption", "size": 8.5, "on": "hit"},
                    "readout": {"kind": "text", "slot": "value", "rect": [34, 0, W - 41, H], "align": "right", "type": "value", "size": 9, "on": "hit"},
                    "ring": {"kind": "ring", "around": "hit", "outset": 1}},
             look=[L("hit", {"fill": "tint.ground", "stroke": "tint.ink-quiet"}), L("label", {"text": "tint.ink-quiet"}), L("readout", {"text": role}),
                   L("hit", {"stroke": role}, "interaction.hover"), L("label", {"text": "tint.ink"}, "interaction.hover"),
                   L("hit", {"stroke": role, "fill": role, "alpha": 0.25}, "interaction.drag"), L("label", {"text": "tint.ink"}, "interaction.drag"),
                   L("ring", {"stroke": "line.focus", "width": "focus"}, "focus.focused"),
                   L("hit", {"stroke": "state.inactive"}, "availability.disabled"),
                   L("readout", {"text": "state.inactive"}, "availability.disabled"), L("label", {"text": "state.inactive"}, "availability.disabled")])
    d['stories'] = [story("Rest", "The name in quiet ink, the value in its colour.", ["interaction.rest", "focus.blurred", "availability.enabled"]),
                    story("Hover", "The pointer is over the value: the outline takes the colour.", ["interaction.hover", "availability.enabled"]),
                    story("Drag", "The value follows the pointer.", ["interaction.drag", "availability.enabled"]),
                    story("Focused", "The keyboard has focus: arrows change the value.", ["focus.focused", "interaction.rest"]),
                    story("Disabled", "The value does not apply now (the ramp rate while the ramp moves nothing).", ["availability.disabled", "interaction.rest"])]
    write(d['name'], d, decl_of='numbox')


# ---------------------------------------------------------------- tint-cell: a value in a table on the screen
# Only the value, in the colour, with no outline at rest (a table of many values stays quiet); the outline shows on a
# hover. The host may draw a picture under it (a wave, a dot) and leave the value empty: a click then takes the next entry.
# A part may stretch it to the width of its column; the text keeps its size.
def cell(tint):
    W, H = 28, 14
    d = strip('numbox')
    role = 'tint.ink' if tint == 'ink' else 'tint.' + tint
    d.update(name=f'tint-cell-{tint}', surround='tint.ground', size={"w": W, "h": H}, slots={"value": "0"},
             description=f"A value in a table on the dark screen of a colour device: only the value, {'in cream' if tint == 'ink' else 'in ' + tint}, with no outline until the pointer is over it. "
                         "It is dragged like a Live numbox; a menu or a switch takes the next entry on a click. With an empty value it is the place to click on a picture that the screen draws.",
             parts={"hit": {"kind": "box", "rect": [0, 0, W, H], "radius": H / 2, "boundary": True},
                    "readout": {"kind": "text", "slot": "value", "rect": [0, 0, W, H], "align": "center", "type": "value", "size": 9.5, "on": "hit"},
                    "ring": {"kind": "ring", "around": "hit", "outset": 1}},
             look=[L("hit", {"fill": None, "stroke": None}), L("readout", {"text": role}),
                   L("hit", {"stroke": role}, "interaction.hover"),
                   L("hit", {"stroke": role, "fill": role, "alpha": 0.25}, "interaction.drag"),
                   L("ring", {"stroke": "line.focus", "width": "focus"}, "focus.focused"),
                   L("readout", {"text": "state.inactive"}, "availability.disabled"), L("hit", {"stroke": None}, "availability.disabled")])
    d['motion'] = [m for m in d['motion'] if m.get('part') in (None, 'root', *d['parts'])]
    d['stories'] = [story("Rest", "Only the value, in its colour.", ["interaction.rest", "focus.blurred", "availability.enabled"]),
                    story("Hover", "The pointer is over the value: an outline in its colour.", ["interaction.hover", "availability.enabled"]),
                    story("Drag", "The value follows the pointer.", ["interaction.drag", "availability.enabled"]),
                    story("Focused", "The keyboard has focus: arrows change the value.", ["focus.focused", "interaction.rest"]),
                    story("Disabled", "The value does not apply now (a voice that the count removes).", ["availability.disabled", "interaction.rest"])]
    write(d['name'], d, decl_of='numbox')


# ---------------------------------------------------------------- tint-knob, tint-dial: the output knobs (Mix, Volume; Balance, Level) of a colour device
# The large knob with the colours of the screen: no raised cap, a quiet track, the arc in the colour, a cream pointer, the
# label in quiet ink and the value as large as a tag.
def knob(tint, base='knob-lg'):
    d = strip(base)
    role = 'tint.ink' if tint == 'ink' else 'tint.' + tint
    d['name'] = f'tint-knob-{tint}' if base == 'knob-lg' else f'tint-dial-{tint}'; d['surround'] = 'tint.ground'
    d['description'] = (f"The output knob of a colour device (Mix, Volume) on its dark ground: a quiet track, the arc in {'cream' if tint == 'ink' else tint}, "
                        "a cream pointer, the name in quiet ink and the value as large as a tag. The same machine and keys as `knob-lg`.")
    W = d['size']['w']
    d['parts']['label'].update(size=9, type='caption')
    if base == 'knob-lg': d['parts']['readout'].update(rect=[0, 59, W, 16], size=13, type='value')
    else: d['parts']['readout'].update(size=10, type='value')
    # Each part takes the tint colours: the label and the track quiet, the arc and the value in the colour, the pointer cream.
    rest = {'label': {'text': 'tint.ink-quiet'}, 'bg': {'fill': None}, 'track': {'stroke': 'tint.ink-quiet', 'width': 2}, 'arc': {'stroke': role},
            'needle': {'stroke': 'tint.ink'}, 'readout': {'text': role}}
    live = {'track': {'stroke': 'tint.ink'}, 'arc': {'stroke': 'tint.ink' if tint != 'ink' else 'tint.ink-quiet'}, 'readout': {'text': 'tint.ink'}, 'label': {'text': 'tint.ink'}}
    for rule in d['look']:
        when = rule.get('when')
        when = [when] if isinstance(when, str) else (when or [])
        part, st = rule['part'], rule.get('set', {})
        if not when: st.update({k: v for k, v in rest.get(part, {}).items()})
        elif any(w in ('interaction.hover', 'interaction.drag') for w in when):
            for k in list(st): 
                if k in ('stroke', 'text', 'fill') and part in live and k in live[part]: st[k] = live[part][k]
        elif 'polarity.bipolar' in when and part == 'needle': st['stroke'] = 'tint.ink'
    write(d['name'], d, decl_of=base)


# ---------------------------------------------------------------- tint-dice: the Random button of a colour device
def dice():
    d = copy.deepcopy({k: v for k, v in json.load(open(component_file('device-dice'))).items() if k not in ('source', 'stories')})
    d['name'] = 'tint-dice'; d['surround'] = 'tint.ground'
    d['description'] = "The Random button of a colour device: a die in quiet ink on the dark ground; cream under the pointer. The same machine as `device-dice`."
    remap = {'text.surface-quiet': 'tint.ink-quiet', 'text.surface': 'tint.ink', 'signal.primary': 'tint.ink'}
    for rule in d['look']:
        for k, v in list(rule.get('set', {}).items()):
            if isinstance(v, str) and v in remap: rule['set'][k] = remap[v]
    d['stories'] = [story("Rest", "A die in quiet ink.", ["interaction.rest", "focus.blurred"]), story("Hover", "The die turns cream.", ["interaction.hover"])]
    # device-dice keeps its declarations in the component; the die of the colour devices has the same machine, so the same ones.
    src = json.load(open(component_file('device-dice')))
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'decl', 'tint-dice.decl.json'), 'w') as f:
        json.dump({k: src.get(k, []) for k in ('invariants', 'ignore', 'still')}, f, indent=1)
    write(d['name'], d)


# ---------------------------------------------------------------- tint-menu: a choice of a list, on the screen or in the settings
# Looks like a tag (tint-menu-<tint>-<align>: the label ends with a small caret) or a chip (tint-menu-chip-<tint>, -wide: a
# caret after the value): a
# click opens the list of every value (in Live the native menu of the parameter opens over it; on the canvas a popup).
# The machine is the one of `menu` (popup open and closed).
def menu(tint, align):
    W, H = 72, 26
    d = strip('menu')
    role = 'tint.ink' if tint == 'ink' else 'tint.' + tint
    cx = {"left": W - 14, "center": W - 12, "right": W - 10}[align]
    d.update(name=f'tint-menu-{tint}-{align}', surround='tint.ground', size={"w": W, "h": H},
             slots={"label": "mode", "value": "tape"},
             description=f"A choice of a list on the dark screen of a colour device: a label in quiet ink over the value {'in cream' if tint == 'ink' else 'in ' + tint}, aligned {align}; the label ends with a small caret. "
                         "A click opens the list of every value (in Live, the native menu of the parameter).",
             parts={"hit": {"kind": "box", "rect": [0, 0, W, H], "radius": "compact", "boundary": True},
                    "label": {"kind": "text", "slot": "label", "suffix": " ▾", "rect": [0, 0, W, 10], "align": align, "type": "caption", "size": 8.5, "on": "hit"},
                    "readout": {"kind": "text", "slot": "value", "rect": [0, 10, W, 16], "align": align, "type": "value", "size": 13, "on": "hit"},
                    "ring": {"kind": "ring", "around": "hit", "outset": 1}},
             look=[L("hit", {"fill": None}), L("label", {"text": "tint.ink-quiet"}), L("readout", {"text": role}),
                   L("label", {"text": "tint.ink"}, "interaction.hover"),
                   L("label", {"text": "tint.ink-quiet"}, "interaction.rest"), L("hit", {"alpha": 0.85}, "interaction.pressed"),
                   L("label", {"text": role}, "popup.open"),
                   L("ring", {"stroke": "line.focus", "width": "focus"}, "focus.focused"),
                   L("readout", {"text": "state.inactive"}, "availability.disabled"), L("label", {"text": "state.inactive"}, "availability.disabled")])
    d['motion'] = [m for m in d['motion'] if m.get('part') in (None, 'root', *d['parts'])]
    d['stories'] = [story("Rest", "The label in quiet ink with a small caret, the value in its colour.", ["interaction.rest", "popup.closed", "availability.enabled"]),
                    story("Hover", "The pointer is over the choice: the label brightens.", ["interaction.hover", "popup.closed", "availability.enabled"]),
                    story("Open", "The list of every value is open: the label takes the colour.", ["popup.open", "availability.enabled"]),
                    story("Disabled", "The choice does not apply now.", ["availability.disabled", "popup.closed"])]
    write(d['name'], d, decl_of='menu')


def menuchip(tint, W=83):
    H = 15
    d = strip('menu')
    role = 'tint.ink' if tint == 'ink' else 'tint.' + tint
    d.update(name=f'tint-menu-chip-{tint}' + ('-wide' if W > 83 else ''), surround='tint.ground', size={"w": W, "h": H},
             slots={"label": "shape", "value": "sine", "chevron": "▾", "chevronOpen": "▴"},
             description=f"A choice of a list in the settings of a colour device, on one line: the name in quiet ink, the value {'in cream' if tint == 'ink' else 'in ' + tint} and a small caret, in a rounded outline. "
                         "A click opens the list of every value (in Live, the native menu of the parameter).",
             parts={"hit": {"kind": "box", "rect": [0, 0, W, H], "radius": H / 2, "boundary": True},
                    "label": {"kind": "text", "slot": "label", "rect": [7, 0, 40, H], "align": "left", "type": "caption", "size": 8.5, "on": "hit"},
                    "readout": {"kind": "text", "slot": "value", "rect": [30, 0, W - 46, H], "align": "right", "type": "value", "size": 9, "on": "hit"},
                    "chevron": {"kind": "text", "slot": "chevron", "rect": [W - 15, 1, 10, H - 2], "align": "center", "type": "value", "size": 7, "on": "hit"},
                    "ring": {"kind": "ring", "around": "hit", "outset": 1}},
             look=[L("hit", {"fill": "tint.ground", "stroke": "tint.ink-quiet"}), L("label", {"text": "tint.ink-quiet"}), L("readout", {"text": role}), L("chevron", {"text": "tint.ink-quiet"}),
                   L("hit", {"stroke": role}, "interaction.hover"), L("label", {"text": "tint.ink"}, "interaction.hover"),
                   L("label", {"text": "tint.ink-quiet"}, "interaction.rest"), L("hit", {"alpha": 0.85}, "interaction.pressed"),
                   L("hit", {"stroke": role}, "popup.open"), L("label", {"text": "tint.ink"}, "popup.open"), L("chevron", {"slot": "chevronOpen", "text": role}, "popup.open"),
                   L("ring", {"stroke": "line.focus", "width": "focus"}, "focus.focused"),
                   L("hit", {"stroke": "state.inactive"}, "availability.disabled"), L("readout", {"text": "state.inactive"}, "availability.disabled"),
                   L("label", {"text": "state.inactive"}, "availability.disabled"), L("chevron", {"text": "state.inactive"}, "availability.disabled")])
    d['stories'] = [story("Rest", "The name in quiet ink, the value in its colour, and a small caret.", ["interaction.rest", "popup.closed", "availability.enabled"]),
                    story("Hover", "The pointer is over the choice: the outline takes the colour.", ["interaction.hover", "popup.closed", "availability.enabled"]),
                    story("Open", "The list of every value is open.", ["popup.open", "availability.enabled"]),
                    story("Disabled", "The choice does not apply now.", ["availability.disabled", "popup.closed"])]
    write(d['name'], d, decl_of='menu')


ALL = ("mint", "amber", "sky", "ink", "rose")
for t in ALL:          # every colour, in every alignment
    for a in ("left", "center", "right"):
        tag(t, a)
for t in ALL:
    orb(t)
for t in ALL:
    pill(t)
for t in ALL:
    chip(t)
for t in ALL:
    chip(t, 169)
for t in ("mint", "amber", "sky", "ink", "rose"):
    cell(t)
for t in ALL:
    knob(t)
    knob(t, 'knob')     # tint-dial-*: the smaller knob (Balance, Level) beside the output knob
dice()
for t in ALL:
    for a in ("left", "center", "right"):
        menu(t, a)
    menuchip(t)
    menuchip(t, 169)
