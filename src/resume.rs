//! Program Resume Protocol (`OSC 7577`) parser and verifier.
//!
//! Compatible with Rex / Ghostty's `OSC 7577` specification:
//! `ESC ] 7577 ; pid=<pid>:time=<unix>:argv=<b64>,<b64>,...[:cwd=<b64>][:mac=<hex>] ESC \`
//!
//! Running CLI programs emit this escape sequence to tell the terminal/daemon
//! the exact command needed to resume their session after a restart. A per-PTY
//! HMAC-SHA256 key (`WORKBENCH_RESUME_TOKEN`) can be used to authenticate the
//! `mac` field; unsigned hints are still validated against strict safety rules
//! (non-empty argv, no NUL/control characters).

use base64::Engine;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// A validated resume hint reported by a program running inside a PTY.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResumeHint {
    pub argv: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pid: Option<u32>,
    #[serde(default)]
    pub verified: bool,
    pub recorded_at: DateTime<Utc>,
}

impl ResumeHint {
    /// Render `argv` as a safely POSIX-quoted shell command string.
    pub fn shell_command(&self) -> String {
        self.argv
            .iter()
            .map(|arg| shell_quote(arg))
            .collect::<Vec<_>>()
            .join(" ")
    }
}

pub fn shell_quote(arg: &str) -> String {
    if !arg.is_empty()
        && arg.bytes().all(|b| {
            b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'/' | b':' | b'@' | b'=')
        })
    {
        return arg.to_string();
    }
    let escaped = arg.replace('\'', "'\\''");
    format!("'{escaped}'")
}

/// Outcome of parsing an `OSC 7577` payload.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OscResume {
    Report(ResumeHint),
    Clear,
}

fn decode_b64_utf8(input: &str) -> Option<String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(input)
        .or_else(|_| base64::engine::general_purpose::STANDARD_NO_PAD.decode(input))
        .or_else(|_| base64::engine::general_purpose::URL_SAFE.decode(input))
        .or_else(|_| base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(input))
        .ok()?;
    let text = String::from_utf8(bytes).ok()?;
    if text.chars().any(|c| c == '\0' || (c.is_control() && c != '\t')) {
        return None;
    }
    Some(text)
}

/// Compute HMAC-SHA256(key, msg) without external hmac crate dependency.
pub fn hmac_sha256_hex(key: &[u8], msg: &[u8]) -> String {
    const BLOCK_SIZE: usize = 64;
    let mut key_block = [0u8; BLOCK_SIZE];
    if key.len() > BLOCK_SIZE {
        let hashed = Sha256::digest(key);
        key_block[..hashed.len()].copy_from_slice(&hashed);
    } else {
        key_block[..key.len()].copy_from_slice(key);
    }

    let mut ipad = [0x36u8; BLOCK_SIZE];
    let mut opad = [0x5cu8; BLOCK_SIZE];
    for i in 0..BLOCK_SIZE {
        ipad[i] ^= key_block[i];
        opad[i] ^= key_block[i];
    }

    let mut inner = Sha256::new();
    inner.update(ipad);
    inner.update(msg);
    let inner_hash = inner.finalize();

    let mut outer = Sha256::new();
    outer.update(opad);
    outer.update(inner_hash);
    let outer_hash = outer.finalize();

    outer_hash.iter().map(|b| format!("{b:02x}")).collect()
}

/// Parse an `OSC 7577` payload. If `secret` is `Some` and the payload contains
/// a `mac=<hex>` field, `verified` is set to `true` only when the HMAC matches
/// the canonical payload (all fields before `:mac=`).
pub fn from_osc(payload: &[u8], secret: Option<&[u8]>) -> Option<OscResume> {
    if payload.len() > 8192 {
        return None;
    }
    let raw = std::str::from_utf8(payload).ok()?.trim();
    if raw == "clear" || raw == "state=clear" {
        return Some(OscResume::Clear);
    }

    let mut pid: Option<u32> = None;
    let mut argv_raw: Option<&str> = None;
    let mut cwd_raw: Option<&str> = None;
    let mut mac_hex: Option<&str> = None;

    for field in raw.split(':') {
        let Some((key, value)) = field.split_once('=') else {
            continue;
        };
        let value = value.trim();
        match key.trim() {
            "pid" => pid = value.parse::<u32>().ok(),
            "argv" => argv_raw = Some(value),
            "cwd" => cwd_raw = Some(value),
            "mac" => mac_hex = Some(value),
            _ => {}
        }
    }

    let argv_raw = argv_raw?;
    let mut argv = Vec::new();
    for part in argv_raw.split(',') {
        let trimmed = part.trim();
        if trimmed.is_empty() {
            continue;
        }
        argv.push(decode_b64_utf8(trimmed)?);
    }
    if argv.is_empty() || argv[0].trim().is_empty() {
        return None;
    }

    let cwd = match cwd_raw {
        Some(c) if !c.is_empty() => Some(decode_b64_utf8(c)?),
        _ => None,
    };

    let verified = match (secret, mac_hex) {
        (Some(key), Some(mac)) => {
            // Canonical signing input: fields excluding `mac=...`, joined with `:`
            let canonical: Vec<&str> = raw
                .split(':')
                .filter(|f| !f.trim_start().starts_with("mac="))
                .collect();
            let expected = hmac_sha256_hex(key, canonical.join(":").as_bytes());
            expected.eq_ignore_ascii_case(mac)
        }
        _ => false,
    };

    Some(OscResume::Report(ResumeHint {
        argv,
        cwd,
        pid,
        verified,
        recorded_at: Utc::now(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_osc_7577_argv_and_verifies_hmac() {
        let b64 = |s: &str| base64::engine::general_purpose::STANDARD.encode(s);
        let base = format!(
            "pid=4242:time=1795543200:argv={},{},{}",
            b64("claude"),
            b64("--resume"),
            b64("sess-abc-123")
        );
        let secret = b"workbench-test-secret";
        let mac = hmac_sha256_hex(secret, base.as_bytes());
        let payload = format!("{base}:mac={mac}");

        let parsed = from_osc(payload.as_bytes(), Some(secret)).unwrap();
        let OscResume::Report(hint) = parsed else {
            panic!("expected Report");
        };
        assert_eq!(hint.argv, vec!["claude", "--resume", "sess-abc-123"]);
        assert_eq!(hint.pid, Some(4242));
        assert!(hint.verified);

        // Wrong secret marks verified = false without panicking.
        let unverified = from_osc(payload.as_bytes(), Some(b"wrong-key")).unwrap();
        let OscResume::Report(hint2) = unverified else {
            panic!("expected Report");
        };
        assert!(!hint2.verified);
    }

    #[test]
    fn rejects_control_chars_and_handles_clear() {
        let bad = base64::engine::general_purpose::STANDARD.encode("rm\0-rf");
        assert!(from_osc(format!("argv={bad}").as_bytes(), None).is_none());
        assert_eq!(from_osc(b"clear", None), Some(OscResume::Clear));
    }
}
