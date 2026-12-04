// Inspect the local recipes. This audit does not change their rendering.
const fs = require('node:fs');
const path = require('node:path');
const DSM = require('../../kits/generative/player.js');
const root = path.resolve(__dirname, '../..');
const local = path.join(root, '.local/book-of-shapes');
const catalog = JSON.parse(fs.readFileSync(path.join(local, 'catalog.json')));
DSM.generativeOps.glyphs = JSON.parse(fs.readFileSync(path.join(local, 'glyphs.json')));
const G = DSM.generativeGeometry;
const groups = [
    {id:'flow', name:'Flow paths', motion:'Keep seed points and path identities fixed. Move dots along paths. For field motion, keep a fixed sample count and handle path births explicitly.', ids:['flow_dots','flow_lines','flow_poles']},
    {id:'tiles', name:'Tiles and masks', motion:'Keep tile assignments fixed. Animate local rotation, offset, size and mask position with a phase per tile.', ids:['chevron_blocks','triangular_mosaic','concentric_arc_truchet_2','concentric_arc_truchet_3','backpack-grid','hiding-squares','jittery_squares_grid','quarter_circles_grid','arcs_1','masked_letter_grid']},
    {id:'mesh', name:'Connected meshes', motion:'Keep vertices and edges fixed. Deform coordinates with a continuous field, travelling wave, twist or radial envelope.', ids:['node_garden','interference-mesh','spiral_morph','nested_polygons_filled','isometric_ribbon_grid','joy_division_mesh','deformed_grid_mesh','deformed_grid_mesh_2','nested_polygons','polar_mesh','rose_mesh','spiral_mesh','wavy_fabric']},
    {id:'contours', name:'Wave lines and contours', motion:'Keep line count and samples fixed. Advance phase or noise coordinates. Change amplitude and envelope slowly.', ids:['wavy_lines_converging','joy_division','chaos_circles','concentric_noise_rings','noise_circle_1','noise_landscape_1','resonance_field','signal_decay']},
    {id:'marks', name:'Fields of separate marks', motion:'Keep a persistent index for each mark. Animate phase, radius, orientation and length with a smooth spatial field.', ids:['wave-field','brockmann_arcs','halftone_sphere','line_based_circles','lissajous_field','modular_circle','phyllotaxis-bloom','radial_harmony','radial_spokes','rect_field_void','ripple_grid','spiral_dot_field']},
    {id:'volume', name:'Isometric volumes and cube assemblies', motion:'Keep cube membership fixed. Animate gap, height and displacement in model coordinates. Preserve coherent occlusion before projection.', ids:['iso-cross','scattered-cube-grid-v3','iso-cube-wireframe','iso-sphere','scattered-cube-grid','dna_helix','iso_test_noise_field','isometric-cube-grid','iso_test_noise_field_2','isometric_cubes','sine-cube']}
];
const assigned=groups.flatMap(g=>g.ids);
if(new Set(assigned).size!==catalog.length || catalog.some(p=>!assigned.includes(p.id)))throw Error('Each recipe must have one motion family.');
// Use all shapes for structure and up to 256 evenly distributed shapes for coordinates.
// These measurements indicate local sensitivity, not a proof of visual continuity.
function sample(frame) {
    const leaves=[];
    G.walk(frame.shape,(shape,matrix)=>leaves.push({shape,matrix}));
    const points=[],stride=Math.max(1,Math.floor(leaves.length/256));
    for(let i=0;i<leaves.length;i+=stride){const {shape,matrix}=leaves[i],ps=shape.points||[];for(const k of [0,Math.floor(ps.length/2),ps.length-1])if(ps[k])points.push(...G.point(ps[k],matrix));}
    return {leaves:leaves.length,vertices:leaves.reduce((sum,l)=>sum+(l.shape.points?.length||0),0),points,width:frame.width,height:frame.height};
}
function difference(a,b){
    if(a.leaves!==b.leaves||a.vertices!==b.vertices||a.points.length!==b.points.length)return {structureChanged:true,leaves:[a.leaves,b.leaves],vertices:[a.vertices,b.vertices]};
    const unit=Math.max(a.width,a.height,b.width,b.height,1);
    return {structureChanged:false,maxCoordinateDelta:Math.max(0,...a.points.map((v,i)=>Math.abs(v-b.points[i])))/unit,frameSizeDelta:Math.max(Math.abs(a.width-b.width),Math.abs(a.height-b.height))/unit};
}
const patterns=[];
for(const item of catalog){
    const recipe=JSON.parse(fs.readFileSync(path.join(local,'recipes',item.id+'.json'))), player=DSM.generative.create(recipe), family=groups.find(g=>g.ids.includes(item.id));
    const baseline=sample(player.frame(0)), controls=[];
    for(const c of recipe.controls){
        const step=recipe.steps.find(s=>s.parameter===c.key);
        const row={key:c.key,label:c.label,value:c.value,range:[c.min,c.max],uiStep:c.step,roundsToInteger:!!(c.integer||step?.integer)};
        if(typeof c.value==='number'){
            const delta=Math.max(1e-5,(c.max-c.min)*1e-5),sign=c.value+2*delta<=c.max?1:-1;
            try{
                const a=sample(player.frame(0,{[c.key]:c.value+sign*delta})), b=sample(player.frame(0,{[c.key]:c.value+sign*2*delta}));
                row.probe={delta:sign*delta,first:difference(baseline,a),second:difference(a,b)};
            }catch(error){row.probe={error:error.message};}
        }
        controls.push(row);
    }
    const native=difference(sample(player.frame(0)),sample(player.frame(1/60)));
    patterns.push({id:item.id,name:item.name,family:family.id,representation:family.id==='volume'?'Projected polygons; no camera or volume scene':'Planar geometry',controls,nativeOneFrame:native,cropsEveryFrame:recipe.steps.some(s=>s.op==='crop'),operations:[...new Set(recipe.steps.map(s=>s.op))]});
    process.stderr.write('.');
}
const out=path.join(root,'.local/motion-review/audit.json');
fs.mkdirSync(path.dirname(out),{recursive:true});
fs.writeFileSync(out,JSON.stringify({scope:'All 57 local recipes at current defaults. Tiny parameter probes hold host time at zero. Geometry changes are not a perceptual or performance certification.',groups,patterns},null,2)+'\n');
const controls=patterns.flatMap(p=>p.controls);
console.log('\n'+JSON.stringify({patterns:patterns.length,controls:controls.length,integerControls:controls.filter(c=>c.roundsToInteger).length,croppedPatterns:patterns.filter(p=>p.cropsEveryFrame).length,groups:groups.map(g=>({name:g.name,count:g.ids.length})),probeErrors:controls.filter(c=>c.probe?.error).map(c=>[c.label,c.probe.error]),out},null,2));
