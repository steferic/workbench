import _dsm
from common import *
# ---------------------------------------------------------------- sample-meter
# A sample device of a project: a level meter with a gain knob. Its screen is DSM.sampleMeter (dsm/kits/sample-meter.js).
fr = Frame('sample-meter', 'Sample Meter', 0, 200, None, None, ())
MX = fr.MX
machine = {"id": "sample-meter", "type": "parallel", "states": {"power": POWER_REGION}}
add = fr.add
add("lcd", sect([MX, Y0, 120, BH]))
add("view", {"kind": "marks", "rect": [MX + 1, Y0 + 1, 118, BH - 2]})
add("secOut", sect([MX + 124, Y0, 64, BH]))
add("gain", pchild("knob", [MX + 132, 30], None, {"label": "Gain", "value": "0.0 dB"}))
fr.random_at = [MX + 146, 168]
look = [L("lcd", {"fill": "surface.display", "stroke": "line.display"}), L("secOut", {"fill": "surface.section"}),
        L("lcd", {"stroke": "state.inactive"}, "power.bypassed")]
motion = [M("lcd", "hover")]
stories = [story("On", "The meter shows the level; Gain sets it.", ["power.on"]), story("Off", "The device is bypassed: the screen is inactive.", ["power.bypassed"])]
dev('sample-meter', "Sample Meter: the sample device of a project (examples/project): a level meter on a screen, and a Gain knob. What is modelled: the states, the layout and the screen (DSM.sampleMeter).",
    machine, fr, {}, look, motion, stories)
