// The web host of the sample device: demo data, a level that breathes.
(function () {
    'use strict';
    (DSM.stageHosts = DSM.stageHosts || {})['sample-meter'] = function (c, api, K) {
        return { live: true, hint: 'Demo data: a level that breathes.', mount() {}, reset() {}, after() {},
            tick(t) { const box = c.component.parts.view.rect; c.data = { view: { marks: DSM.sampleMeter.marks({ w: box[2], h: box[3], level: 0.5 + 0.4 * Math.sin(t / 400), inactive: c.actor.matches('power.bypassed') }) } }; c.inst.motionFor(); c.anim.go(c.sceneNow(), [], t); } };
    };
})();
