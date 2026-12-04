const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('./_dsm.js');

test('the sample device: its component and its screen load with the DSM', () => {
    assert.ok(DSM.components['sample-meter'], 'the component');
    assert.ok(DSM.components.knob, 'and the DSM\'s own widgets');
    const marks = DSM.sampleMeter.marks({ w: 100, h: 100, level: 0.5 });
    assert.equal(marks[0].role, 'signal.primary');
    assert.equal(DSM.sampleMeter.marks({ inactive: true })[0].role, 'state.inactive');
});
