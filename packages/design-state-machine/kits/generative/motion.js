// Continuous motion over a stable drawing. Time comes from the host.
var DSM = (function (DSM) {
    'use strict';
    const G = DSM.generativeGeometry;
    const families = {
        flow: {name:'Flow paths', modes:['current','breathe'], ids:'flow_dots flow_lines flow_poles'},
        tiles: {name:'Tiles and masks', modes:['ripple','turn'], ids:'chevron_blocks triangular_mosaic concentric_arc_truchet_2 concentric_arc_truchet_3 backpack-grid hiding-squares jittery_squares_grid quarter_circles_grid arcs_1 masked_letter_grid'},
        mesh: {name:'Connected meshes', modes:['wave','twist'], ids:'node_garden interference-mesh spiral_morph nested_polygons_filled isometric_ribbon_grid joy_division_mesh deformed_grid_mesh deformed_grid_mesh_2 nested_polygons polar_mesh rose_mesh spiral_mesh wavy_fabric'},
        contours: {name:'Wave lines and contours', modes:['drift','breathe'], ids:'wavy_lines_converging joy_division chaos_circles concentric_noise_rings noise_circle_1 noise_landscape_1 resonance_field signal_decay'},
        marks: {name:'Fields of marks', modes:['orbit','pulse'], ids:'wave-field brockmann_arcs halftone_sphere line_based_circles lissajous_field modular_circle phyllotaxis-bloom radial_harmony radial_spokes rect_field_void ripple_grid spiral_dot_field'},
        volume: {name:'Isometric assemblies', modes:['breathe','wave'], ids:'iso-cross scattered-cube-grid-v3 iso-cube-wireframe iso-sphere scattered-cube-grid dna_helix iso_test_noise_field isometric-cube-grid iso_test_noise_field_2 isometric_cubes sine-cube'}
    };
    // These controls change geometry without resampling or replacing its elements.
    // An empty list means that the family deformation supplies the motion.
    const form = {
        flow_dots:['dot-size'],flow_lines:[],flow_poles:[],
        chevron_blocks:['taper','band-ratio'],triangular_mosaic:[],
        node_garden:['displacement','node-size'], 'interference-mesh':['spacing','source-sep','frequency','amplitude'],
        spiral_morph:['turns','radius','morph'],nested_polygons_filled:['inner-radius','warp-amount'],
        concentric_arc_truchet_2:['arc-ratio'],concentric_arc_truchet_3:['arc-ratio'],
        'iso-cross':['gap'],'scattered-cube-grid-v3':['gap','displacement'],
        'iso-cube-wireframe':['gap'],'iso-sphere':['gap'],'scattered-cube-grid':['gap'],
        'backpack-grid':['gap','corner-radius'],'wave-field':['flow-scale'],
        brockmann_arcs:['growth-exponent','min-thickness','max-thickness','gap','start-radius'],
        'hiding-squares':['rotation-intensity','translate-intensity','scale-intensity'],
        isometric_ribbon_grid:[],jittery_squares_grid:['size','spacing','max-pos-jitter','max-rot-jitter'],
        quarter_circles_grid:['gap'],wavy_lines_converging:['width','amplitude','freq-start','freq-end','line-spacing'],
        joy_division:['y-spread','wave-width','amplitude','vertical-fade','envelope-sharpness'],
        joy_division_mesh:['spacing-x','spacing-y','h-sharpness','v-sharpness','amplitude'],
        arcs_1:['spacing'],chaos_circles:['min-radius','noise'],concentric_noise_rings:['min-radius','max-radius','amplitude'],
        deformed_grid_mesh:['warp-amount'],deformed_grid_mesh_2:['warp-amount','circle-size'],
        dna_helix:['cube-size','cube-height','frequency','amplitude'],halftone_sphere:['spacing','falloff-radius'],
        iso_test_noise_field:['block-size','space','height-factor'],'isometric-cube-grid':['cube-size','gap'],
        iso_test_noise_field_2:['cube-size','cube-spacing','noise-strength'],isometric_cubes:[],
        line_based_circles:['transformer'],lissajous_field:['line-length','x-frequency','y-frequency'],
        modular_circle:['inner-radius'],masked_letter_grid:[],nested_polygons:['inner-radius','warp-amount','rotate'],
        noise_circle_1:['inner-radius','noise-amplitude'],noise_landscape_1:['strength','width'],
        'phyllotaxis-bloom':['line-length-scale'],polar_mesh:['inner-radius','warp-amount'],
        radial_harmony:['inner-radius','frequency','amplitude'],radial_spokes:['inner-radius','outer-radius','base-jitter-amount','jittern-inner-amount'],
        rect_field_void:['void-radius','void-sharpness'],resonance_field:['max-amplitude'],
        ripple_grid:['circle-radius','dot-spacing','falloff-radius','falloff-strength'],
        rose_mesh:['inner-radius','outer-radius','petal-depth','warp-amount'],
        'sine-cube':['cube-size','frequency','amplitude','noise'],signal_decay:['wave-width','amplitude','fade-sharpness'],
        spiral_dot_field:['min-dot','max-dot','turns','max-radius'],spiral_mesh:['inner-radius','outer-radius','twist','warp-amount'],
        wavy_fabric:['scale','wave-frequency','wave-amplitude','warp-amount']
    };
    function profile(id) {
        const family = Object.keys(families).find(k=>families[k].ids.split(' ').includes(id));
        if (!family) throw new Error('No motion profile for '+id);
        return {family,...families[family],form:form[id]||[]};
    }
    function prepare(recipe) {
        const p=profile(recipe.id),copy=JSON.parse(JSON.stringify(recipe));
        copy.controls.forEach(c=>{if(p.form.includes(c.key)){c.integer=false;c.step=Math.min(c.step||0.01,0.01);}c.motion=p.form.includes(c.key)?'form':'structure';});
        copy.steps.forEach(s=>{if(p.form.includes(s.parameter))s.integer=false;if(recipe.id==='isometric_cubes'&&s.op==='stack')s.args.solid=true;});
        return copy;
    }
    const wave=(phase,offset=0)=>Math.sin(phase+offset)-Math.sin(offset);
    function deform(shape, family, mode, phase, depth, extent) {
        const size=Math.max(1,extent),amplitude=size*0.045*depth;
        const field=([x,y])=>{
            const u=x/size,v=y/size,r=Math.hypot(u,v);
            if(mode==='twist'){const a=depth*0.24*Math.sin(phase)*Math.exp(-r*r*3);return [x*Math.cos(a)-y*Math.sin(a),x*Math.sin(a)+y*Math.cos(a)];}
            if(mode==='breathe'){const s=1+depth*0.08*Math.sin(phase);return [x*s,y*s];}
            if(family==='contours'&&mode==='drift')return [x,y+amplitude*(wave(phase,u*6+v*2)+0.25*wave(phase*2,u*3-v*4))];
            return [x+amplitude*0.6*wave(phase,v*5+u),y+amplitude*(wave(phase,u*5-v*2)+0.2*wave(phase*2,v*3))];
        };
        function visit(s,m=G.identity){
            if(!s)return s;
            if(Array.isArray(s))return s.map(c=>visit(c,m));
            if(s.children){
                const next=G.multiply(m,s.transform);
                // A cube moves as one solid. All of its faces retain their common edges.
                if(s.solid&&family==='volume'){
                    const centre=G.point([0,0],next),u=centre[0]/size,v=centre[1]/size;
                    const target=mode==='breathe'?[centre[0]*(1+depth*0.12*(1-Math.cos(phase))/2),centre[1]*(1+depth*0.12*(1-Math.cos(phase))/2)]:[centre[0],centre[1]+amplitude*wave(phase,u*6+v*2)];
                    return G.group(s,G.multiply(G.matrix(target[0]-centre[0],target[1]-centre[1]),m));
                }
                // Keep the clip rectangle fixed while its contents move.
                if(s.clip){
                    const [a,b,c,d,x,y]=next,det=a*d-b*c;
                    if(Math.abs(det)<1e-12)return G.group(s,m);
                    const inverse=[d/det,-b/det,-c/det,a/det,(c*y-d*x)/det,(b*x-a*y)/det];
                    return G.group(G.group(s.children.map(child=>visit(child,next)),inverse),next,s.clip);
                }
                return G.group(s.children.map(c=>visit(c,next)));
            }
            const ps=s.points||[],centre=ps.length?G.point(ps.reduce((a,p)=>[a[0]+p[0]/ps.length,a[1]+p[1]/ps.length],[0,0]),m):[m[4],m[5]];
            if(family==='marks'||family==='tiles'||(family==='volume'&&!s.solid)||s.tag==='circle'||s.tag==='rect'||s.d){
                const [x,y]=centre,u=x/size,v=y/size;
                let x1=x,y1=y,angle=0,scale=1;
                if(mode==='pulse')scale=1+depth*0.22*wave(phase,u*4+v*3);
                else if(mode==='turn')angle=depth*18*wave(phase,u*4+v*3);
                else {[x1,y1]=field(centre);if(mode==='orbit'||mode==='ripple')angle=depth*8*wave(phase,u*3+v*2);}
                const change=G.multiply(G.matrix(x1,y1,scale,scale,angle),G.matrix(-x,-y));
                return G.group(s,G.multiply(change,m));
            }
            const points=ps.map(p=>field(G.point(p,m)));
            return {...s,points,paths:s.paths?.map(ps=>ps.map(p=>field(G.point(p,m))))};
        }
        return visit(shape);
    }
    function create(recipe,options={}) {
        const p=profile(recipe.id),prepared=prepare(recipe),player=DSM.generative.create(prepared,{...options,fixedFrame:true});
        let signature='',base=null,viewport=null,lastKey='',lastFrame=null;
        const defaults=Object.fromEntries(prepared.controls.map(c=>[c.key,c.value]));
        function frame(seconds=0,parameters={},motion={}) {
            if(!Number.isFinite(seconds))throw new TypeError('Time must be finite.');
            const values={...defaults,...parameters},key=JSON.stringify(values);
            if(key!==signature){player.clearCache();base=player.frame(0,values);const side=Math.max(base.width,base.height);viewport={x:-base.width/2-side*0.16,y:-base.height/2-side*0.16,w:base.width+side*0.32,h:base.height+side*0.32};signature=key;}
            const depth=motion.depth??0.65,bpm=motion.bpm??60,beats=motion.beats??16,mode=motion.mode||p.modes[0];
            if(![depth,bpm,beats].every(Number.isFinite)||depth<0||depth>1||bpm<0||beats<=0)throw new RangeError('Motion needs finite depth (0–1), tempo (0 or more), and beats (greater than zero).');
            const frameKey=JSON.stringify([signature,seconds,depth,bpm,beats,mode]);
            if(frameKey===lastKey)return lastFrame;
            const phase=seconds*bpm/60/beats*G.TAU;
            let f=base;
            if(mode.startsWith('form:')){
                const control=prepared.controls.find(c=>c.key===mode.slice(5));
                if(!control||!p.form.includes(control.key))throw new Error('This control changes structure and cannot drive continuous motion.');
                const centre=values[control.key],span=(control.max-control.min)*0.1*depth,lo=Math.max(0,centre-control.min),hi=Math.max(0,control.max-centre);
                const offset=Math.min(lo,hi)>span*0.1?Math.min(span,lo,hi)*Math.sin(phase):(hi>lo?1:-1)*Math.min(span,Math.max(lo,hi))*(1-Math.cos(phase))/2;
                f=player.frame(0,{...values,[control.key]:centre+offset});
            }else if(mode!=='still'){
                if(!p.modes.includes(mode))throw new Error('Unknown motion mode: '+mode);
                f={...base,shape:deform(base.shape,p.family,mode,phase,depth,Math.max(base.width,base.height))};
            }
            lastKey=frameKey;lastFrame={...f,time:seconds,viewport};return lastFrame;
        }
        return {profile:p,controls:prepared.controls,frame,
            svg(time,parameters,motion){const f=frame(time,parameters,motion),v=f.viewport;return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${v.x} ${v.y} ${v.w} ${v.h}">${G.markup(f.shape,{...f.colours,id:recipe.id})}</svg>`;},
            marks(time,parameters,options,motion){const f=frame(time,parameters,motion);return G.marks(f.shape,{...options,viewport:f.viewport});}
        };
    }
    DSM.generativeMotion={families,profile,prepare,create};return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('./player.js') : {}));
if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
