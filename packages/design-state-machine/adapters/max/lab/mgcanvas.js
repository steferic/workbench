// Max's mgraphics (the v8ui drawing API) on a browser Canvas2D context.
//
// It implements the calls that device scripts use: paths, rectangles, rounded
// rectangles, ellipses, arcs, text and colour. The semantics follow Max:
// fill() and stroke() consume the current path, set_source_rgba() sets the
// colour for both, show_text() draws at the current point on the baseline,
// and rectangle_rounded() takes the corner OVAL size, so the radius is half
// of it. redraw() only asks for a paint; the lab paints once per frame, as
// Max coalesces redraws.
//
// A font that the browser does not have (Ableton Sans ships only inside
// Live) falls back to the lab's substitute; text metrics then differ a
// little from Live.
(function (root) {
    'use strict';

    const FALLBACK = '"Ableton Sans Medium", "DSM Lab Sans", Inter, system-ui, sans-serif';

    function family(name) {
        if (!name) { return FALLBACK; }
        const n = String(name);
        if (/mono/i.test(n)) { return `"${n}", "IBM Plex Mono", ui-monospace, monospace`; }
        return `"${n}", ${FALLBACK}`;
    }

    class MGCanvas {
        constructor(canvas, width, height, scale) {
            this.canvas = canvas;
            this.ctx = canvas.getContext('2d');
            this.relative_coords = 0;
            this.autofill = 0;
            this.dirty = true;
            this.paints = 0;
            this.resize(width, height, scale);
        }

        resize(width, height, scale) {
            this.w = width;
            this.h = height;
            this.pxScale = scale || 1;
            this.canvas.width = Math.max(1, Math.round(width * this.pxScale));
            this.canvas.height = Math.max(1, Math.round(height * this.pxScale));
            this.dirty = true;
        }

        get size() { return [this.w, this.h]; }

        // Called by the lab before each paint(): a clean surface and state.
        begin() {
            const c = this.ctx;
            c.setTransform(this.pxScale, 0, 0, this.pxScale, 0, 0);
            c.clearRect(0, 0, this.w, this.h);
            c.beginPath();
            this.color = 'rgba(0,0,0,1)';
            this.lineWidth = 1;
            this.fontFace = null;
            this.fontSize = 10;
            this.x = 0;
            this.y = 0;
            this.applyFont();
        }

        // ---- the Max API

        init() {}
        redraw() { this.dirty = true; }

        set_source_rgba(r, g, b, a) {
            if (Array.isArray(r)) { [r, g, b, a] = r; }
            const k = v => Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * 255);
            this.color = `rgba(${k(r)},${k(g)},${k(b)},${a === undefined ? 1 : Math.max(0, Math.min(1, a))})`;
        }
        set_source_rgb(r, g, b) { this.set_source_rgba(r, g, b, 1); }
        set_line_width(w) { this.lineWidth = Number(w) || 0; }

        move_to(x, y) { this.ctx.moveTo(x, y); this.x = x; this.y = y; }
        line_to(x, y) { this.ctx.lineTo(x, y); this.x = x; this.y = y; }
        rel_line_to(dx, dy) { this.line_to(this.x + dx, this.y + dy); }
        close_path() { this.ctx.closePath(); }
        new_path() { this.ctx.beginPath(); }

        rectangle(x, y, w, h) { this.ctx.rect(x, y, w, h); }
        rectangle_rounded(x, y, w, h, ow, oh) {
            const rx = Math.max(0, Math.min(w / 2, (ow || 0) / 2));
            const ry = Math.max(0, Math.min(h / 2, (oh === undefined ? ow : oh) / 2));
            this.ctx.roundRect(x, y, w, h, [{ x: rx, y: ry }]);
        }
        ellipse(x, y, w, h) {
            this.ctx.moveTo(x + w, y + h / 2);
            this.ctx.ellipse(x + w / 2, y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2);
        }
        arc(xc, yc, r, a1, a2) { this.ctx.arc(xc, yc, Math.abs(r), a1, a2, false); }
        arc_negative(xc, yc, r, a1, a2) { this.ctx.arc(xc, yc, Math.abs(r), a1, a2, true); }
        curve_to(x1, y1, x2, y2, x3, y3) { this.ctx.bezierCurveTo(x1, y1, x2, y2, x3, y3); this.x = x3; this.y = y3; }

        fill() { this.fill_preserve(); this.ctx.beginPath(); }
        fill_preserve() { this.ctx.fillStyle = this.color; this.ctx.fill(); }
        stroke() { this.stroke_preserve(); this.ctx.beginPath(); }
        stroke_preserve() {
            this.ctx.strokeStyle = this.color;
            this.ctx.lineWidth = this.lineWidth;
            this.ctx.lineJoin = 'round';
            this.ctx.stroke();
        }
        paint() { this.ctx.fillStyle = this.color; this.ctx.fillRect(0, 0, this.w, this.h); }

        select_font_face(name) { this.fontFace = name; this.applyFont(); }
        set_font_size(s) { this.fontSize = Number(s) || 10; this.applyFont(); }
        applyFont() { this.ctx.font = `${this.fontSize}px ${family(this.fontFace)}`; }
        text_measure(s) { return [this.ctx.measureText(String(s)).width, this.fontSize * 1.2]; }
        show_text(s) {
            this.ctx.fillStyle = this.color;
            this.ctx.fillText(String(s), this.x, this.y);
            this.x += this.ctx.measureText(String(s)).width;
            this.ctx.beginPath();
        }

        save() { this.ctx.save(); }
        restore() { this.ctx.restore(); this.applyFont(); }
        translate(x, y) { this.ctx.translate(x, y); }
        scale(x, y) { this.ctx.scale(x, y); }
        rotate(a) { this.ctx.rotate(a); }
        identity_matrix() { this.ctx.setTransform(this.pxScale, 0, 0, this.pxScale, 0, 0); }
    }

    root.MGCanvas = MGCanvas;
})(typeof window !== 'undefined' ? window : globalThis);
