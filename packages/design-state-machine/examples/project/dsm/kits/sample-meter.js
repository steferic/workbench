// The screen of the sample device: a bar as high as the level, in the main signal colour. A kit of a project ends with
// require('design-state-machine'): in Node it gives the DSM that loads the project (index.js); in a bundle DSM is global.
var DSM = (function (DSM) {
    'use strict';
    function marks(o) {
        const w = o.w || 118, h = o.h || 164, level = Math.max(0, Math.min(1, o.level || 0)), role = o.inactive ? 'state.inactive' : 'signal.primary';
        return [{ t: 'line', points: [[w / 2, h - 4], [w / 2, h - 4 - level * (h - 8)]], role, alpha: 1, width: 12 }];
    }
    DSM.sampleMeter = { marks };
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('design-state-machine') : {}));
if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
