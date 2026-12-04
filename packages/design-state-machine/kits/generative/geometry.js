// Geometry for local pattern studies. The host supplies the clock and colours.
var DSM = (function (DSM) {
    'use strict';
    const TAU = 2 * Math.PI, RAD = Math.PI / 180;
    const identity = [1, 0, 0, 1, 0, 0];
    const number = x => Number.isFinite(x) ? Math.round(x * 1e6) / 1e6 : 0;
    const escape = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    function matrix(x = 0, y = 0, sx = 1, sy = sx, angle = 0) {
        const c = Math.cos(angle * RAD), s = Math.sin(angle * RAD);
        return [c * sx, s * sy, -s * sx, c * sy, x, y];
    }
    function multiply(a, b) {
        return [a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1], a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3], a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5]];
    }
    const point = (p, m) => [m[0]*p[0]+m[2]*p[1]+m[4], m[1]*p[0]+m[3]*p[1]+m[5]];
    const group = (children, transform = identity, clip = null) => ({ children: (Array.isArray(children) ? children : [children]).filter(Boolean), transform, clip });
    function path(points, options = {}) {
        const o = Object.assign({ closed: false, fill: false, stroke: true, width: 2 }, options);
        return Object.assign({ points, tag: 'path' }, o);
    }
    function circle(radius, options = {}) {
        const n = 96;
        return Object.assign(path(Array.from({ length: n }, (_, i) => [radius * Math.cos(TAU*i/n), radius * Math.sin(TAU*i/n)]), Object.assign({ closed: true }, options)), { tag: 'circle', radius });
    }
    function rect(w, h, radius, options) {
        const r = Math.max(0, Math.min(radius, Math.abs(w)/2, Math.abs(h)/2));
        const points = [];
        for (let corner = 0; corner < 4; corner++) {
            const cx = (corner === 0 || corner === 3 ? 1 : -1) * (w/2-r);
            const cy = (corner < 2 ? 1 : -1) * (h/2-r);
            for (let i = 0; i <= 8; i++) { const a = (corner*90 + i*90/8)*RAD; points.push([cx+r*Math.cos(a), cy+r*Math.sin(a)]); }
        }
        return Object.assign(path(points, Object.assign({ closed: true }, options)), { tag: 'rect', w, h, radius: r });
    }
    function walk(shape, visit, m = identity) {
        if (!shape) return;
        if (Array.isArray(shape)) { shape.forEach(s => walk(s, visit, m)); return; }
        if (shape.children) { const next = multiply(m, shape.transform); shape.children.forEach(s => walk(s, visit, next)); }
        else visit(shape, m);
    }
    function bounds(shape) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        const add = (points,m) => { for (const p of points) { const [x,y] = point(p,m); x0=Math.min(x0,x); y0=Math.min(y0,y); x1=Math.max(x1,x); y1=Math.max(y1,y); } };
        const visit = (s,m) => {
            if (!s) return;
            if (Array.isArray(s)) { s.forEach(c=>visit(c,m)); return; }
            if (s.children) {
                const next=multiply(m,s.transform);
                if(s.clip) {const b=s.clip;add([[b.x,b.y],[b.x+b.w,b.y],[b.x+b.w,b.y+b.h],[b.x,b.y+b.h]],next);}
                else s.children.forEach(c=>visit(c,next));
            } else add(s.points||[],m);
        };
        visit(shape,identity);
        return Number.isFinite(x0) ? { x: x0, y: y0, w: x1-x0, h: y1-y0 } : { x: 0, y: 0, w: 0, h: 0 };
    }
    function markup(shape, options = {}) {
        let clipId = 0;
        const colour = role => escape(options[role] || (role === 'occlusion' ? 'var(--shape-ground)' : 'currentColor'));
        const draw = s => {
            if (!s) return '';
            if (Array.isArray(s)) return s.map(draw).join('');
            if (s.children) {
                const inside = s.children.map(draw).join('');
                let clip = '', defs = '';
                if (s.clip) { const id = 'shape-clip-' + (options.id || 'local') + '-' + (++clipId), b = s.clip; clip=` clip-path="url(#${id})"`; defs=`<defs><clipPath id="${id}"><rect x="${number(b.x)}" y="${number(b.y)}" width="${number(b.w)}" height="${number(b.h)}"/></clipPath></defs>`; }
                return `${defs}<g transform="matrix(${s.transform.map(number).join(' ')})"${clip}>${inside}</g>`;
            }
            const fill = s.fill ? colour(s.fill === 'occlusion' ? 'occlusion' : 'fill') : 'none';
            const style = `fill="${fill}" stroke="${s.stroke ? colour('stroke') : 'none'}" stroke-width="${number(s.width)}" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"`;
            if (s.tag === 'circle') return `<circle r="${number(Math.max(0,s.radius))}" ${style}/>`;
            if (s.tag === 'rect') return `<rect x="${number(-s.w/2)}" y="${number(-s.h/2)}" width="${number(Math.max(0,s.w))}" height="${number(Math.max(0,s.h))}" rx="${number(s.radius)}" ${style}/>`;
            if (s.tag === 'text') return `<text x="0" y="0" text-anchor="middle" dominant-baseline="central" font-family="sans-serif" font-weight="700" font-size="${number(s.fontSize)}" ${style}>${escape(s.text)}</text>`;
            const d = s.d || s.points.map((p,i) => (i ? 'L' : 'M') + p.map(number).join(' ')).join(' ') + (s.closed ? ' Z' : '');
            return `<path d="${escape(d)}" ${style}/>`;
        };
        return draw(shape);
    }
    function marks(shape, { w, h, pad = 6, role = 'signal.primary', ground = 'surface.display', width = 1, maxPoints = 300000, viewport = null } = {}) {
        const b = viewport || bounds(shape), scale = Math.min((w-2*pad)/Math.max(1,b.w), (h-2*pad)/Math.max(1,b.h));
        const fit = matrix(w/2-(b.x+b.w/2)*scale,h/2-(b.y+b.h/2)*scale,scale);
        const result = []; let count = 0;
        const visit = (s, m = fit, clip = null) => {
            if (!s) return;
            if (Array.isArray(s)) { s.forEach(c=>visit(c,m,clip)); return; }
            if (s.children) {
                const next=multiply(m,s.transform);
                if(s.clip){const b=s.clip,corners=[[b.x,b.y],[b.x+b.w,b.y],[b.x+b.w,b.y+b.h],[b.x,b.y+b.h]].map(p=>point(p,next)),xs=corners.map(p=>p[0]),ys=corners.map(p=>p[1]);let left=Math.min(...xs),top=Math.min(...ys),right=Math.max(...xs),bottom=Math.max(...ys);if(clip){left=Math.max(left,clip[0]);top=Math.max(top,clip[1]);right=Math.min(right,clip[0]+clip[2]);bottom=Math.min(bottom,clip[1]+clip[3]);}clip=[left,top,Math.max(0,right-left),Math.max(0,bottom-top)];}
                s.children.forEach(c=>visit(c,next,clip));return;
            }
            const paint=s.fill==='occlusion'?ground:role;
            const sx=Math.hypot(m[0],m[1]),sy=Math.hypot(m[2],m[3]);
            if(s.tag==='circle'&&Math.abs(sx-sy)<1e-6){result.push({t:'dot',x:m[4],y:m[5],r:Math.abs(s.radius*sx),fill:s.fill?paint:null,stroke:s.stroke?role:null,width,alpha:1,...(clip?{clip}:{})});return;}
            count += (s.points || []).length;
            if (count > maxPoints) throw new RangeError('The marks point budget was exceeded. Reduce pattern density.');
            if (s.points?.length) {
                const paths=(s.paths||[s.points]).map(ps=>ps.map(p=>point(p,m)));
                result.push({t:'path',paths,closed:!!s.closed,fill:s.fill?paint:null,stroke:s.stroke?role:null,width,alpha:1,...(clip?{clip}:{})});
            }
        };
        visit(shape);
        return result;
    }
    DSM.generativeGeometry = { TAU, RAD, number, escape, identity, matrix, multiply, point, group, path, circle, rect, walk, bounds, markup, marks };
    return DSM;
})(typeof DSM === 'object' && DSM ? DSM : (typeof require === 'function' ? require('../../core/machine.js') : {}));
if (typeof module === 'object' && module && module.exports) { module.exports = DSM; }
