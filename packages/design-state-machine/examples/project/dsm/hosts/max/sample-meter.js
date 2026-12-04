// The Max host of the sample device: Gain on its knob, and the level (the selector "level") on the screen.
var DSM = (function (DSM) {
    'use strict';
    DSM.max.hosts['sample-meter'] = function (specs, contract, write) {
        const bindings = {};
        for (const c of contract.controls) if (c.param && specs[c.param]) bindings[c.path] = { param: c.param };
        const ui = DSM.max.device('sample-meter', specs, bindings, write, contract), box = DSM.components['sample-meter'].parts.view.rect;
        let level = 0;
        return { ui, sync() {}, receive(selector, a) { if (selector === 'level') level = Number(a[0]) || 0; }, tick() {},
            data: () => ({ view: { marks: DSM.sampleMeter.marks({ w: box[2], h: box[3], level, inactive: ui.inst.matches('power.bypassed') }) } }) };
    };
    return DSM;
})(DSM);
