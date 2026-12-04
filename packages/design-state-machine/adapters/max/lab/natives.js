// Approximate drawings of Max for Live's native live.* controls.
//
// Live draws these itself; the lab only needs them to be recognisable, in
// the right place, with the right value and colours. Colours come from the
// box: its literal colour, or the Live theme role it binds. A control
// without a colour attribute uses Live's default role for that job.
(function (root) {
    'use strict';

    const css = (c, a) => root.DSMHost.rgbaCss(c, a);
    const FONT = '"Ableton Sans Medium", "DSM Lab Sans", Inter, system-ui, sans-serif';

    function col(dev, b, attr, fallbackRole) {
        const v = dev.colorOf(b, attr);
        if (v) { return v; }
        return dev.theme[fallbackRole] || [0.8, 0.8, 0.8, 1];
    }

    function unitText(b, v) {
        const p = (b.saved_attribute_attributes && b.saved_attribute_attributes.valueof) || {};
        if (p.parameter_enum) { return String(p.parameter_enum[Math.round(v)] === undefined ? v : p.parameter_enum[Math.round(v)]); }
        const u = p.parameter_unitstyle;
        const int = p.parameter_type === 1;
        const f = (x, d) => (int ? String(Math.round(x)) : Number(x).toFixed(d));
        switch (u) {
            case 0: return String(Math.round(v));
            case 1: return f(v, 2);
            case 2: return v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${f(v, v < 10 ? 2 : 0)} ms`;
            case 3: return v >= 1000 ? `${(v / 1000).toFixed(2)} kHz` : `${f(v, v < 100 ? 1 : 0)} Hz`;
            case 4: return `${Number(v).toFixed(1)} dB`;
            case 5: return `${f(v, 1)} %`;
            case 6: return v === 0 ? 'C' : (v < 0 ? `${Math.round(-v)}L` : `${Math.round(v)}R`);
            case 7: return `${v > 0 ? '+' : ''}${Math.round(v)} st`;
            case 8: { const n = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']; const k = Math.round(v); return `${n[((k % 12) + 12) % 12]}${Math.floor(k / 12) - 2}`; }
            case 9: return String(p.parameter_units || '%').replace('%ld', Math.round(v)).replace('%.2f', Number(v).toFixed(2)).replace('%0.2f', Number(v).toFixed(2));
            default: return int ? String(Math.round(v)) : Number(v).toFixed(2);
        }
    }

    function text(c, s, x, y, w, h, color, size, justify) {
        c.save();
        c.beginPath(); c.rect(x, y, w, h); c.clip();
        c.fillStyle = css(color);
        c.font = `${size}px ${FONT}`;
        c.textBaseline = 'middle';
        c.textAlign = justify === 1 ? 'center' : justify === 2 ? 'right' : 'left';
        const tx = justify === 1 ? x + w / 2 : justify === 2 ? x + w - 2 : x + 2;
        c.fillText(String(s), tx, y + h / 2 + 0.5);
        c.restore();
    }

    function draw(c, b, dev) {
        const [x, y, w, h] = b.presentation_rect || [0, 0, 0, 0];
        const v = dev.patch.values[b.id];
        const size = b.fontsize || 10;
        switch (b.maxclass) {
            case 'live.comment':
            case 'comment':
                text(c, b.text || '', x, y, w, h, col(dev, b, 'textcolor', 'live_control_fg'), size, b.textjustification || 0);
                return;
            case 'live.numbox':
            case 'live.menu': {
                const bg = dev.colorOf(b, 'bgcolor');
                if (bg && bg[3] > 0) { c.fillStyle = css(bg); c.fillRect(x, y, w, h); }
                let s = unitText(b, v);
                text(c, s, x, y, w - (b.maxclass === 'live.menu' ? 8 : 0), h, col(dev, b, 'textcolor', 'live_control_fg'), size, b.textjustification === undefined ? 0 : b.textjustification);
                if (b.maxclass === 'live.menu') {
                    const tri = col(dev, b, 'tricolor', 'live_numbox_triangle');
                    if (tri[3] > 0) {
                        c.fillStyle = css(tri);
                        c.beginPath(); c.moveTo(x + w - 7, y + h / 2 - 1.5); c.lineTo(x + w - 2, y + h / 2 - 1.5); c.lineTo(x + w - 4.5, y + h / 2 + 1.5); c.fill();
                    }
                }
                return;
            }
            case 'live.text': {
                const on = !!v && b.mode === 1;
                const bg = on ? col(dev, b, 'bgoncolor', 'live_control_selection') : col(dev, b, 'bgcolor', 'live_control_bg');
                const fg = on ? col(dev, b, 'textoncolor', 'live_control_fg_on') : col(dev, b, 'textcolor', 'live_control_fg');
                const r = Math.min(h / 2, (b.rounded === undefined ? 2 : b.rounded));
                c.beginPath(); c.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, r);
                if (bg[3] > 0) { c.fillStyle = css(bg); c.fill(); }
                const bc = dev.colorOf(b, 'bordercolor');
                if (bc && bc[3] > 0) { c.strokeStyle = css(bc); c.lineWidth = 1; c.stroke(); }
                text(c, on ? (b.texton || b.text || '') : (b.text || ''), x, y, w, h, fg, size, b.textjustification === undefined ? 1 : b.textjustification);
                return;
            }
            case 'live.toggle': {
                const bg = v ? col(dev, b, 'bgoncolor', 'live_control_selection') : col(dev, b, 'bgcolor', 'live_control_bg');
                c.beginPath(); c.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, b.rounded || 2);
                if (bg[3] > 0) { c.fillStyle = css(bg); c.fill(); }
                const bc = dev.colorOf(b, 'bordercolor');
                if (bc && bc[3] > 0) { c.strokeStyle = css(bc); c.stroke(); }
                return;
            }
            case 'live.tab': {
                const p = (b.saved_attribute_attributes && b.saved_attribute_attributes.valueof) || {};
                const tabs = p.parameter_enum || ['0', '1'];
                const tw = w / tabs.length;
                tabs.forEach((t, i) => {
                    const sel = Math.round(v) === i;
                    c.fillStyle = css(sel ? col(dev, b, 'activebgoncolor', 'live_control_selection') : col(dev, b, 'bgcolor', 'live_control_bg'));
                    c.fillRect(x + i * tw + 0.5, y, tw - 1, h);
                    text(c, t, x + i * tw, y, tw, h, sel ? col(dev, b, 'textoncolor', 'live_control_fg_on') : col(dev, b, 'textcolor', 'live_control_fg'), size, 1);
                });
                return;
            }
            case 'live.dial': {
                // Live's dial: its short name above, the arc, its value below.
                const [lo, hi] = dev.patch.range(b);
                const k = hi > lo ? (v - lo) / (hi - lo) : 0;
                const p = (b.saved_attribute_attributes && b.saved_attribute_attributes.valueof) || {};
                const fg = col(dev, b, 'textcolor', 'live_control_fg');
                const withText = h >= 36;
                if (withText) {
                    text(c, p.parameter_shortname || b.varname || '', x, y, w, 11, fg, 9.5, 1);
                    text(c, unitText(b, v), x, y + h - 11, w, 11, fg, 9.5, 1);
                }
                const cy = withText ? y + h / 2 + 0.5 : y + h / 2, cx = x + w / 2;
                const r = withText ? Math.min(w, h - 22) / 2 - 1.5 : Math.min(w, h) / 2 - 3;
                const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
                c.lineWidth = 2; c.lineCap = 'round';
                c.strokeStyle = css(col(dev, b, 'dialcolor', 'live_dial_fg_zombie'));
                c.beginPath(); c.arc(cx, cy, r, a0, a1); c.stroke();
                c.strokeStyle = css(col(dev, b, 'activedialcolor', 'live_dial_fg'));
                c.beginPath(); c.arc(cx, cy, r, a0, a0 + (a1 - a0) * k); c.stroke();
                c.strokeStyle = css(col(dev, b, 'activeneedlecolor', 'live_dial_needle'));
                c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.cos(a0 + (a1 - a0) * k) * r, cy + Math.sin(a0 + (a1 - a0) * k) * r); c.stroke();
                c.lineCap = 'butt';
                return;
            }
            case 'live.slider': {
                const [lo, hi] = dev.patch.range(b);
                const k = hi > lo ? (v - lo) / (hi - lo) : 0;
                c.fillStyle = css(col(dev, b, 'trioncolor', 'live_value_bar'));
                if (w > h) { c.fillRect(x, y + h / 2 - 1, w * k, 2); } else { c.fillRect(x + w / 2 - 1, y + h * (1 - k), 2, h * k); }
                return;
            }
            case 'live.button': {
                c.strokeStyle = css(col(dev, b, 'bordercolor', 'live_contrast_frame'));
                c.beginPath(); c.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, 2); c.stroke();
                return;
            }
            default:
        }
    }

    root.DSMNatives = { draw, unitText };
})(window);
