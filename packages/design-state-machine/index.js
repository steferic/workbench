// Node entry point. Every file adds to one shared DSM namespace.
const DSM = require('./core/machine.js');
// pmndrs/math, vendored (tools/vendor-pmath.js); the core reads it as DSM.pm.
DSM.pm = require('./vendor/pmath.js');
require('./core/motion.js');
require('./core/contrast.js');
require('./core/layout.js');
require('./core/component.js');
require('./core/instance.js');
require('./core/explore.js');
require('./core/geometry.js');
require('./core/draw.js');
require('./kits/generative/motion.js');
const kitData = { regionData: {}, sections: require('./kits/audio-device/sections.json') };
for (const f of require('node:fs').readdirSync(require('node:path').join(__dirname, 'kits/audio-device/regions'))) {
    if (f.endsWith('.json')) { kitData.regionData[f.slice(0, -5)] = require(`./kits/audio-device/regions/${f}`); }
}
DSM.audioDevice = kitData;
// A project (DSM_PROJECT=<folder>, tools/sources.js) adds its own kits, components and vocabulary. Its kit files end
// with require('design-state-machine'), as the DSM's end with require('../../core/machine.js'): both give this object.
const Sources = require('./tools/sources.js'), project = Sources.current();
{
    const Module = require('node:module'), machine = require.resolve('./core/machine.js'), resolve = Module._resolveFilename;
    if (!Module._resolveFilename.dsmAlias) {
        Module._resolveFilename = function (request, ...rest) { return request === 'design-state-machine' ? machine : resolve.call(this, request, ...rest); };
        Module._resolveFilename.dsmAlias = true;
    }
}
const lists = Sources.lists(project);
for (const f of lists.sharedKits) { require(f); }
// Every other file of the kits (an engine and the display of one device or node) registers itself on DSM: the audio
// kits, the camera-node kit (DSM.nodekit), then the project's. Add a file, and it loads.
for (const f of lists.kits) { require(f); }

// The vocabulary: the base tokens and every kit's roles (tokens/vocabulary.js). A project loads its own with DSM.useVocabulary.
const vocabulary = require('./tokens/vocabulary.js');
DSM.tokens = vocabulary.load();
DSM.useVocabulary = options => { DSM.tokens = vocabulary.load(options); return DSM.tokens; };
if (project) { DSM.useVocabulary({ project: project.root }); }
DSM.project = project ? { root: project.root, manifest: project.manifest, dirs: project.dirs } : null;
require('./adapters/web/svg.js');
require('./adapters/web/animator.js');
require('./adapters/web/dom.js');
// Every file of components/ is a component. Add a file, and it loads.
DSM.components = {};
for (const f of lists.components) { DSM.components[require('node:path').basename(f, '.json')] = require(f); }
module.exports = DSM;
