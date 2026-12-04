#!/usr/bin/env node
// Generates the app's group-rack.json (the group rack of the camera app, in its components folder) from its nodes/group-rack.js (DSM_PROJECT).
// The members that it nests are rack variants of the tuned cards (the app's rack-member-datamosh.json and -risograph.json): the options of
// the app's nodes/<id>.js, with minHeight of the tallest member. The tuned components themselves are not touched.
//
//   node tools/gen-group-rack.js
//
// The widgets of the rack (rack-tab, rack-cost, rack-target, rack-macro) come from tools/devgen/rack_widgets.py.
// The ignore entries need a reason that the machine cannot show: they are written here, by the event. Then: node tools/check.js group-rack
const fs = require('node:fs');
const path = require('node:path');
const DSM = require('../index.js');

// The project's options and components (DSM_PROJECT: tools/sources.js), else the DSM's.
const Sources = require('./sources.js');
const out = (name, c) => fs.writeFileSync(Sources.componentOut(name), JSON.stringify(c, null, 2) + '\n');
const { component, members } = require(Sources.nodeFile('group-rack'))(DSM);
Object.assign(DSM.components, members);
for (const [name, c] of Object.entries(members)) { out(name, c); console.log(`wrote components/${name}.json (${c.size.w} x ${c.size.h})`); }

// The reasons of the ignore entries
const list = (a, b, w) => `${a} ${w}`;
const why = (event, when) => {
    const w = [].concat(when).join(', ');
    if (event === 'BYPASS') { return 'The rack is already bypassed.'; }
    if (event === 'ENABLE') { return 'The rack is already on.'; }
    if (/^SPLIT\./.test(event)) { return 'The rack already has this split type: the host sends the event on every change of the type, so a repeat changes nothing.'; }
    if (/^(REGION|PRESET)\./.test(event)) {
        return /spatial/.test(w) && /^REGION/.test(event) ? 'A rack with one region has no region tabs: the tab of its only chain is always the one that shows.'
            : 'The class of the region (full frame, drawn, object, fixed, hands) belongs to a spatial rack: a Mask Rack and a Screen Rack have no Region setting.';
    }
    if (/^INFO\./.test(event)) { return /open/.test(event.toLowerCase()) ? 'The description is already open.' : 'The description is already closed.'; }
    if (/^SHOW\./.test(event)) { return 'The card of this kind of member already shows: the host sends the event on every change of the viewed member, so a repeat changes nothing.'; }
    if (event === 'MAP.DONE') { return 'No macro waits for a control, so there is nothing to finish.'; }
    if (/^MAP\./.test(event)) { return 'The rack is bypassed, so a macro cannot start to wait for a control.'; }
    return `TODO ${event}`;
};
component.ignore = DSM.explore.suggestIgnores(component).map(e => ({ event: e.event, when: e.when, why: why(e.event, e.when) }));
const layout = component._layout;
delete component._layout;
out('group-rack', component);
console.log(`wrote group-rack.json (${component.size.w} x ${component.size.h}, ${Object.keys(component.parts).length} parts, ${component.look.length} look rules, ${component.ignore.length} ignores)`);
console.log(`the body is ${layout.Wbase} wide with Datamosh and Risograph, and up to ${layout.Wmax}; ${layout.H} high`);
