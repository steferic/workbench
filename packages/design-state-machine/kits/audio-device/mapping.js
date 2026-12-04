// design-state-machine / audio-device kit: the words of a mapping slot.
//
// A slot shows "Map" when it is empty and the name of its target when it is mapped. The
// chip has room for a few characters, so the name is cut. Two rules, from the devices of
// m4l-devices (LFO-Seq, LFO-Cluster):
//   chipName   the parameter's own name says more than the device name in front of it
//              ("Auto Filter: Frequency" -> "Frequency")
//   legend     "Map" when empty, else the name cut to `max` characters and an ellipsis
//              (the devices cut to 12 and "..."; a narrow chip cuts sooner)
//
// A classic script with no imports, like the core files.
var DSM = (function (DSM) {
    'use strict';

    function chipName(full) {
        const s = String(full || '');
        const k = s.lastIndexOf(': ');
        return k >= 0 ? s.slice(k + 2) : s;
    }

    function legend(label, options) {
        const o = Object.assign({ max: 12, ellipsis: '...' }, options || {});
        if (!label || label === '--') { return 'Map'; }
        const s = String(label);
        return s.length > o.max ? s.slice(0, o.max) + o.ellipsis : s;
    }

    DSM.mapping = { chipName, legend };
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('../../core/machine.js') : {}));

if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
