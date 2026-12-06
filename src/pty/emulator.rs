//! Pluggable server-side terminal emulator abstraction.
//!
//! Workbench currently runs on our vendored `vt100` emulator (`Vt100Emulator`).
//! Isolating the VT state behind [`TerminalEmulator`] lets the daemon serialize
//! authoritative VT snapshots on attach, power `workbench capture`, and swap in
//! `libghostty-vt` cleanly once its C library is available in the build.

/// Output format for [`TerminalEmulator::capture`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CaptureFormat {
    Text,
    Vt,
}

/// Options controlling terminal capture (`workbench capture`).
#[derive(Debug, Clone, Copy)]
pub struct CaptureOptions {
    pub format: CaptureFormat,
    pub unwrap: bool,
    pub trim: bool,
    pub max_lines: Option<usize>,
}

impl Default for CaptureOptions {
    fn default() -> Self {
        Self {
            format: CaptureFormat::Text,
            unwrap: false,
            trim: true,
            max_lines: None,
        }
    }
}

/// Common interface for a server-side terminal state machine.
pub trait TerminalEmulator: Send {
    fn process(&mut self, bytes: &[u8]);
    fn resize(&mut self, rows: u16, cols: u16);
    fn size(&self) -> (u16, u16);
    fn is_alternate_screen(&self) -> bool;
    fn clear(&mut self);
    /// Authoritative VT byte stream that reproduces the current scrollback,
    /// visible screen, cursor state, and input modes when written to a fresh
    /// client terminal (wrapped in DEC 2026 synchronized output).
    fn snapshot_vt(&mut self) -> Vec<u8>;
    /// Capture screen + scrollback for CLI / agent inspection (`workbench capture`).
    fn capture(&mut self, opts: CaptureOptions) -> String;
    fn backend_name(&self) -> &'static str;
}

/// Default server-side emulator backed by `vendor/vt100`.
pub struct Vt100Emulator {
    parser: vt100::Parser,
    scrollback_len: usize,
}

impl Vt100Emulator {
    pub fn new(rows: u16, cols: u16, scrollback_len: usize) -> Self {
        Self {
            parser: vt100::Parser::new(rows.max(1), cols.max(1), scrollback_len),
            scrollback_len,
        }
    }
}

impl TerminalEmulator for Vt100Emulator {
    fn process(&mut self, bytes: &[u8]) {
        self.parser.process(bytes);
    }

    fn resize(&mut self, rows: u16, cols: u16) {
        let target = (rows.max(1), cols.max(1));
        if self.parser.screen().size() != target {
            if self.parser.screen().alternate_screen() {
                self.parser.set_size(target.0, target.1);
            } else {
                self.parser.resize_reflow(target.0, target.1);
            }
        }
    }

    fn size(&self) -> (u16, u16) {
        self.parser.screen().size()
    }

    fn is_alternate_screen(&self) -> bool {
        self.parser.screen().alternate_screen()
    }

    fn clear(&mut self) {
        let (rows, cols) = self.size();
        self.parser = vt100::Parser::new(rows, cols, self.scrollback_len);
    }

    fn snapshot_vt(&mut self) -> Vec<u8> {
        let mut out = Vec::with_capacity(4096);
        // DEC 2026 synchronized output start: client renders snapshot atomically.
        out.extend_from_slice(b"\x1b[?2026h");
        let is_alt = self.parser.screen().alternate_screen();
        let (_, cols) = self.parser.screen().size();
        // Emit scrollback history above the visible viewport on normal screen so
        // xterm.js preserves scrollable history on attach without replaying old
        // raw escape sequences from mismatched geometries.
        if !is_alt {
            self.parser.set_scrollback(usize::MAX);
            let total_scrollback = self.parser.screen().scrollback();
            if total_scrollback > 0 {
                let limit = total_scrollback.min(500);
                let mut lines: Vec<String> = Vec::with_capacity(limit);
                for offset in (1..=limit).rev() {
                    self.parser.set_scrollback(offset);
                    let row_text = self.parser.screen().rows(0, cols).next().unwrap_or_default();
                    lines.push(row_text);
                }
                self.parser.set_scrollback(0);
                for line in lines {
                    out.extend_from_slice(line.as_bytes());
                    out.extend_from_slice(b"\r\n");
                }
            } else {
                self.parser.set_scrollback(0);
            }
        }
        // Full visible screen cells, attributes, cursor, and active modes.
        out.extend_from_slice(&self.parser.screen().state_formatted());
        // DEC 2026 synchronized output end.
        out.extend_from_slice(b"\x1b[?2026l");
        out
    }

    fn capture(&mut self, opts: CaptureOptions) -> String {
        if opts.format == CaptureFormat::Vt {
            return String::from_utf8_lossy(&self.snapshot_vt()).into_owned();
        }
        let is_alt = self.parser.screen().alternate_screen();
        let (rows, cols) = self.parser.screen().size();
        let mut lines: Vec<String> = Vec::new();

        if !is_alt {
            self.parser.set_scrollback(usize::MAX);
            let total_scrollback = self.parser.screen().scrollback();
            let sb_take = match opts.max_lines {
                Some(max) => total_scrollback.min(max),
                None => total_scrollback.min(2000),
            };
            for offset in (1..=sb_take).rev() {
                self.parser.set_scrollback(offset);
                if let Some(row) = self.parser.screen().rows(0, cols).next() {
                    lines.push(row);
                }
            }
            self.parser.set_scrollback(0);
        }

        let screen = self.parser.screen();

        // Visible rows
        let mut visible: Vec<(String, bool)> = Vec::with_capacity(rows as usize);
        for (idx, row) in screen.rows(0, cols).enumerate() {
            let wrapped = screen.row_wrapped(idx as u16);
            visible.push((row, wrapped));
        }

        if opts.unwrap {
            let mut merged: Vec<String> = lines;
            let mut current = String::new();
            for (row, wrapped) in visible {
                if current.is_empty() {
                    current = row;
                } else {
                    current.push_str(&row);
                }
                if !wrapped {
                    merged.push(std::mem::take(&mut current));
                }
            }
            if !current.is_empty() {
                merged.push(current);
            }
            lines = merged;
        } else {
            lines.extend(visible.into_iter().map(|(r, _)| r));
        }

        if opts.trim {
            while lines.last().is_some_and(|l| l.trim().is_empty()) {
                lines.pop();
            }
        }

        if let Some(max) = opts.max_lines {
            if lines.len() > max {
                lines = lines.split_off(lines.len() - max);
            }
        }

        lines.join("\n")
    }

    fn backend_name(&self) -> &'static str {
        "vt100"
    }
}

/// Construct the active server-side terminal emulator.
/// When `libghostty-vt` bindings are wired behind a Cargo feature in the future,
/// this factory is the single swap point.
pub fn default_emulator(rows: u16, cols: u16, scrollback_len: usize) -> Box<dyn TerminalEmulator> {
    Box::new(Vt100Emulator::new(rows, cols, scrollback_len))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshot_vt_reproduces_screen_and_wraps_in_dec_2026() {
        let mut emu = Vt100Emulator::new(6, 40, 200);
        emu.process(b"hello workbench\r\nsecond line");
        let snap = emu.snapshot_vt();
        assert!(snap.starts_with(b"\x1b[?2026h"));
        assert!(snap.ends_with(b"\x1b[?2026l"));

        // Feeding the snapshot into a brand-new parser reproduces exact visible text.
        let mut client = vt100::Parser::new(6, 40, 200);
        client.process(&snap);
        assert!(client.screen().contents().contains("hello workbench"));
        assert!(client.screen().contents().contains("second line"));
    }

    #[test]
    fn snapshot_and_capture_with_scrollback_taller_than_screen() {
        // Regression: walking scrollback offsets past the screen height used to
        // underflow in vt100's `visible_rows` and panic the daemon's WS reader.
        let mut emu = Vt100Emulator::new(6, 40, 200);
        for i in 0..50 {
            emu.process(format!("line {i}\r\n").as_bytes());
        }
        let snap = emu.snapshot_vt();
        let text = String::from_utf8_lossy(&snap);
        assert!(text.contains("line 0"));
        assert!(text.contains("line 49"));
        let cap = emu.capture(CaptureOptions::default());
        assert!(cap.contains("line 0") && cap.contains("line 49"));
    }

    #[test]
    fn capture_supports_trim_and_max_lines() {
        let mut emu = Vt100Emulator::new(6, 40, 200);
        emu.process(b"line1\r\nline2\r\nline3\r\n");
        let full = emu.capture(CaptureOptions::default());
        assert_eq!(full, "line1\nline2\nline3");

        let last2 = emu.capture(CaptureOptions {
            max_lines: Some(2),
            ..CaptureOptions::default()
        });
        assert_eq!(last2, "line2\nline3");
    }
}
