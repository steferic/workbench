'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const DSM = require('../index.js');

const clone = x => JSON.parse(JSON.stringify(x));

test('explore.graph produces layered statechart nodes, story tags, twin groups and edge motion tokens', () => {
    const g = DSM.explore.graph(DSM.components['send-button']);
    assert.equal(g.nodes.length, 14);
    assert.ok(g.unreachableCount > 0);
    const start = g.nodes.find(n => n.depth === 0);
    assert.ok(start, 'initial state is at depth 0');
    assert.ok(start.stories.includes('Rest'));
    assert.ok(g.nodes.some(n => n.stories.includes('Sending')));
    const hoverEdge = g.edges.find(e => e.event === 'POINTER_ENTER' && !e.selfLoop);
    assert.ok(hoverEdge);
    assert.ok(hoverEdge.motionTokens.length > 0, 'edge carries its motion tokens');
});

test('explore.check attaches reproducible state, via and part metadata to findings', () => {
    const broken = clone(DSM.components['send-button']);
    // Break contrast on label
    broken.look = broken.look.map(r => r.part === 'label' && !r.when ? { ...r, set: { text: 'surface.section' } } : r);
    // Remove motion rule for hover to trigger motion-undeclared
    broken.motion = broken.motion.filter(r => r.to !== 'interaction.hover');
    const r = DSM.explore.check(broken);
    const contrastErr = r.errors.find(e => e.code === 'contrast-text');
    assert.ok(contrastErr);
    assert.equal(contrastErr.part, 'label');
    assert.ok(typeof contrastErr.state === 'string' && contrastErr.state.length > 0);
    assert.ok(Array.isArray(contrastErr.via));

    const motionErr = r.errors.find(e => e.code === 'motion-undeclared');
    assert.ok(motionErr);
    assert.ok(motionErr.part);
    assert.equal(motionErr.event, 'POINTER_ENTER');
    assert.ok(typeof motionErr.state === 'string');
    assert.ok(Array.isArray(motionErr.via));
});
