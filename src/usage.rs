//! How much of each agent subscription is left: `workbench usage`.
//!
//! Every provider's own CLI is asked, and none of the questions reaches a
//! model, so a reading costs nothing against the limits it reports. No
//! credential is read here; each CLI signs itself in as it always does.
//!
//! The last good reading of each provider is kept on disk. It spares the
//! providers when several agents ask at once, and it is what an agent whose
//! sandbox has no network gets, marked with its age.

use anyhow::{anyhow, bail, Context, Result};
use chrono::{DateTime, Local, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, ErrorKind, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

/// How long one provider's CLI may take. Claude's takes about four seconds.
const TIMEOUT: Duration = Duration::from_secs(25);
/// A reading younger than this is given again instead of asking anew.
const FRESH_SECS: i64 = 60;

type Query = fn() -> Result<Reading>;
/// Key in the JSON and the cache, name on screen, how to ask.
const PROVIDERS: [(&str, &str, Query); 3] = [
    ("claude", "Claude", ask_claude),
    ("codex", "Codex", ask_codex),
    ("antigravity", "Antigravity", ask_antigravity),
];

/// One allowance that refills on its own clock.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Limit {
    /// "weekly", "5-hour"
    pub window: String,
    /// Which models or features it covers; `None` is all of them.
    pub covers: Option<String>,
    /// `None` when the provider listed the limit without a figure.
    pub remaining_percent: Option<f64>,
    pub resets_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Reading {
    read_at: DateTime<Utc>,
    limits: Vec<Limit>,
}

impl Reading {
    fn now(limits: Vec<Limit>) -> Self {
        let read_at = Utc::now();
        Self { read_at, limits }
    }
}

/// What is known about one provider now.
#[derive(Debug, Serialize)]
pub struct Report {
    pub provider: &'static str,
    #[serde(skip)]
    pub label: &'static str,
    /// When `limits` was true. `error` says why it is not newer, if known.
    pub read_at: Option<DateTime<Utc>>,
    pub limits: Vec<Limit>,
    pub error: Option<String>,
}

/// Ask every provider at once, or repeat a reading under a minute old unless
/// `refresh`.
pub fn read_all(refresh: bool) -> Vec<Report> {
    let path = cache_path();
    let mut cache: BTreeMap<String, Reading> = path
        .as_ref()
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();

    let now = Utc::now();
    let asked: Vec<_> = PROVIDERS
        .iter()
        .map(|&(key, _, ask)| {
            let fresh = cache
                .get(key)
                .is_some_and(|r| (0..FRESH_SECS).contains(&(now - r.read_at).num_seconds()));
            (refresh || !fresh).then(|| std::thread::spawn(ask))
        })
        .collect();

    let mut changed = false;
    let mut reports = Vec::new();
    for ((key, label, _), thread) in PROVIDERS.into_iter().zip(asked) {
        let mut error = None;
        match thread.map(|t| {
            t.join()
                .unwrap_or_else(|_| Err(anyhow!("the query crashed")))
        }) {
            Some(Ok(reading)) => {
                cache.insert(key.into(), reading);
                changed = true;
            }
            Some(Err(err)) => error = Some(format!("{err:#}")),
            None => {}
        }
        let last = cache.get(key);
        reports.push(Report {
            provider: key,
            label,
            read_at: last.map(|r| r.read_at),
            limits: last.map(|r| r.limits.clone()).unwrap_or_default(),
            error,
        });
    }
    // Best effort: a sandboxed agent may read this file but not write it.
    if let (true, Some(path)) = (changed, path) {
        if let Ok(bytes) = serde_json::to_vec_pretty(&cache) {
            let _ = std::fs::create_dir_all(path.parent().unwrap_or(&path));
            let _ = crate::comms::write_atomic(&path, &bytes);
        }
    }
    reports
}

fn cache_path() -> Option<PathBuf> {
    Some(dirs::config_dir()?.join("workbench").join("usage.json"))
}

// ---------------------------------------------------------------------------
// Asking each CLI
// ---------------------------------------------------------------------------

fn ask_claude() -> Result<Reading> {
    let mut cmd = Command::new("claude");
    // `/usage` is answered by the CLI itself. Hooks and MCP servers are left
    // out: they are slow to start and this is not a session.
    cmd.args([
        "-p",
        "/usage",
        "--output-format",
        "stream-json",
        "--verbose",
    ])
    .args(["--no-session-persistence", "--strict-mcp-config"])
    .args(["--settings", r#"{"disableAllHooks":true}"#])
    // An agent running on an API key would be told about the key's
    // account rather than the subscription.
    .env_remove("ANTHROPIC_API_KEY")
    .env_remove("ANTHROPIC_AUTH_TOKEN");
    let report = converse(cmd, &[], |line| line.get("usage_report").cloned())?;
    let mut reading = Reading::now(claude_limits(&report)?);
    if let Some(fetched) = claude_fetched_at() {
        reading.read_at = reading.read_at.min(fetched);
    }
    Ok(reading)
}

/// When Claude last got its figures from the server. Offline, it repeats the
/// ones it saved without saying so; only its state file tells them apart.
fn claude_fetched_at() -> Option<DateTime<Utc>> {
    let dir = std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from);
    let path = dir.or_else(dirs::home_dir)?.join(".claude.json");
    let state: Value = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    let millis = state["cachedUsageUtilization"]["fetchedAtMs"].as_i64()?;
    DateTime::from_timestamp_millis(millis)
}

fn ask_codex() -> Result<Reading> {
    let mut cmd = Command::new("codex");
    cmd.arg("app-server");
    let hello = json!({"clientInfo": {"name": "workbench", "version": env!("CARGO_PKG_VERSION")}});
    let messages = [
        json!({"id": 1, "method": "initialize", "params": hello}),
        json!({"method": "initialized"}),
        json!({"id": 2, "method": "account/rateLimits/read"}),
    ];
    let reply = converse(cmd, &messages, |line| {
        let failed = line.get("error").is_some();
        (line["id"] == 2 || failed).then(|| line.clone())
    })?;
    if let Some(error) = reply.get("error") {
        bail!("{}", error["message"].as_str().unwrap_or("codex refused"));
    }
    codex_limits(&reply["result"]).map(Reading::now)
}

fn ask_antigravity() -> Result<Reading> {
    let mut cmd = Command::new("agy");
    cmd.args(["usage", "--json"]);
    let reply = converse(cmd, &[], |line| Some(line.clone()))?;
    antigravity_limits(&reply).map(Reading::now)
}

/// Run `cmd`, send it `messages` as JSON lines, and return the first line of
/// its output that `pick` accepts. The process is gone when this returns.
fn converse(
    mut cmd: Command,
    messages: &[Value],
    pick: impl Fn(&Value) -> Option<Value>,
) -> Result<Value> {
    let name = cmd.get_program().to_string_lossy().into_owned();
    // Away from the caller's project, whose settings have no say in this.
    cmd.current_dir(std::env::temp_dir())
        .stdin(if messages.is_empty() {
            Stdio::null()
        } else {
            Stdio::piped()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut cmd, 0);
    let mut child = cmd.spawn().map_err(|err| match err.kind() {
        ErrorKind::NotFound => anyhow!("`{name}` is not installed"),
        _ => anyhow!("could not start `{name}`: {err}"),
    })?;

    let stdout = child.stdout.take().context("no output pipe")?;
    let (lines, inbox) = mpsc::channel();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(|l| l.ok()) {
            if lines.send(line).is_err() {
                break;
            }
        }
    });
    // Held until the answer is in: codex leaves when its input closes.
    let mut stdin = child.stdin.take();
    if let Some(pipe) = stdin.as_mut() {
        for message in messages {
            // A process that already left shows up below as "gave no reading".
            let _ = writeln!(pipe, "{message}");
        }
    }

    let deadline = Instant::now() + TIMEOUT;
    let answer = loop {
        match inbox.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok(line) => {
                let parsed = serde_json::from_str::<Value>(&line).ok();
                if let Some(found) = parsed.as_ref().and_then(&pick) {
                    break Ok(found);
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                break Err(anyhow!("`{name}` did not answer in {}s", TIMEOUT.as_secs()))
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                break Err(anyhow!(
                    "`{name}` gave no usage reading (signed out, offline, or too old?)"
                ))
            }
        }
    };
    drop(stdin);
    stop(&mut child);
    answer
}

/// End the CLI along with anything it started (`codex` is a node script
/// around the real binary).
fn stop(child: &mut Child) {
    #[cfg(unix)]
    // SAFETY: the child was made leader of its own group at spawn and has
    // not been reaped, so the id cannot belong to anything else.
    unsafe {
        libc::killpg(child.id() as libc::pid_t, libc::SIGTERM);
    }
    #[cfg(not(unix))]
    let _ = child.kill();
    let _ = child.wait();
}

// ---------------------------------------------------------------------------
// Reading the answers
// ---------------------------------------------------------------------------

fn claude_limits(report: &Value) -> Result<Vec<Limit>> {
    let limits = report["rate_limits"]["limits"]
        .as_array()
        .context("claude reported no limits (offline, signed out, or on an API key?)")?;
    Ok(limits
        .iter()
        .map(|limit| Limit {
            window: match limit["group"].as_str() {
                Some("session") => "5-hour".into(),
                other => other.unwrap_or("limit").into(),
            },
            covers: limit["scope"]["model"]["display_name"]
                .as_str()
                .or(limit["scope"]["surface"].as_str())
                .map(Into::into),
            remaining_percent: limit["percent"].as_f64().map(left),
            resets_at: rfc3339(&limit["resets_at"]),
        })
        .collect())
}

fn codex_limits(result: &Value) -> Result<Vec<Limit>> {
    // Older servers send only the single bucket.
    let buckets: Vec<&Value> = match result["rateLimitsByLimitId"].as_object() {
        Some(by_id) if !by_id.is_empty() => by_id.values().collect(),
        _ => vec![&result["rateLimits"]],
    };
    let mut limits = Vec::new();
    for bucket in buckets {
        for window in [&bucket["primary"], &bucket["secondary"]] {
            let Some(used) = window["usedPercent"].as_f64() else {
                continue;
            };
            limits.push(Limit {
                window: match window["windowDurationMins"].as_i64() {
                    Some(10080) => "weekly".into(),
                    Some(mins) if mins % 1440 == 0 => format!("{}-day", mins / 1440),
                    Some(mins) if mins % 60 == 0 => format!("{}-hour", mins / 60),
                    Some(mins) => format!("{mins}-minute"),
                    None => "limit".into(),
                },
                covers: bucket["limitName"].as_str().map(Into::into),
                remaining_percent: Some(left(used)),
                resets_at: window["resetsAt"]
                    .as_i64()
                    .and_then(|secs| DateTime::from_timestamp(secs, 0)),
            });
        }
    }
    if limits.is_empty() {
        bail!("codex reported no subscription limits");
    }
    Ok(limits)
}

fn antigravity_limits(reply: &Value) -> Result<Vec<Limit>> {
    let groups = reply["command"]["data"]["groups"]
        .as_array()
        .context("agy reported no quota")?;
    let mut limits = Vec::new();
    for group in groups {
        for bucket in group["buckets"].as_array().into_iter().flatten() {
            limits.push(Limit {
                window: match bucket["window"].as_str() {
                    Some("5h") => "5-hour".into(),
                    other => other.unwrap_or("limit").into(),
                },
                covers: group["name"].as_str().map(Into::into),
                remaining_percent: bucket["remaining_fraction"]
                    .as_f64()
                    .map(|fraction| left(100.0 - fraction * 100.0)),
                resets_at: rfc3339(&bucket["reset_time"]),
            });
        }
    }
    Ok(limits)
}

/// Percent used to percent left, to one decimal.
fn left(used: f64) -> f64 {
    ((100.0 - used).clamp(0.0, 100.0) * 10.0).round() / 10.0
}

fn rfc3339(value: &Value) -> Option<DateTime<Utc>> {
    let at = DateTime::parse_from_rfc3339(value.as_str()?).ok()?;
    Some(at.with_timezone(&Utc))
}

// ---------------------------------------------------------------------------
// Printing
// ---------------------------------------------------------------------------

pub fn render(reports: &[Report], now: DateTime<Utc>) -> String {
    let title = |limit: &Limit| match &limit.covers {
        Some(covers) => format!("{}, {covers}", limit.window),
        None => limit.window.clone(),
    };
    let width = reports
        .iter()
        .flat_map(|r| &r.limits)
        .map(|l| title(l).chars().count())
        .max()
        .unwrap_or(0);
    let mut out = String::new();
    for report in reports {
        out += report.label;
        if let Some(error) = &report.error {
            out += &format!("  {error}");
        }
        if let Some(age) = report.read_at.map(|at| now - at) {
            if report.error.is_some() || age.num_seconds() > 2 * FRESH_SECS {
                out += &format!("\n  last reading, {} old:", span(age));
            }
        }
        out.push('\n');
        for limit in &report.limits {
            let figure = match limit.remaining_percent {
                Some(percent) => {
                    let filled = (percent / 10.0).round() as usize;
                    format!(
                        "{}{} {percent:>3.0}% left",
                        "█".repeat(filled),
                        "░".repeat(10 - filled)
                    )
                }
                None => format!("{:<20}", "not reported"),
            };
            let reset = match limit.resets_at {
                Some(at) if at <= now => "  has reset since".to_string(),
                Some(at) => format!(
                    "  resets {} (in {})",
                    at.with_timezone(&Local).format("%a %b %-d %-I:%M %p"),
                    span(at - now)
                ),
                None => String::new(),
            };
            out += &format!("  {:<width$}  {figure}{reset}\n", title(limit));
        }
    }
    out
}

/// "3d 21h", "4h 05m", "12m".
fn span(length: chrono::Duration) -> String {
    let minutes = length.num_minutes().max(0);
    let (days, hours) = (minutes / 1440, minutes / 60 % 24);
    if days > 0 {
        format!("{days}d {hours}h")
    } else if hours > 0 {
        format!("{hours}h {:02}m", minutes % 60)
    } else {
        format!("{minutes}m")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(text: &str) -> Option<DateTime<Utc>> {
        rfc3339(&json!(text))
    }

    fn limit(window: &str, covers: Option<&str>, left: f64, resets: Option<&str>) -> Limit {
        Limit {
            window: window.into(),
            covers: covers.map(Into::into),
            remaining_percent: Some(left),
            resets_at: resets.and_then(at),
        }
    }

    // The three answers below are what the CLIs printed on 2026-12-26
    // (claude 2.1.358, codex 0.179.0, agy 1.6.4), cut to the fields read.

    #[test]
    fn claude_answer() {
        let report = json!({"rate_limits": {"limits": [
            {"kind": "weekly_all", "group": "weekly", "percent": 40,
             "resets_at": "2026-12-31T01:00:00+00:00", "scope": null},
            {"kind": "weekly_scoped", "group": "weekly", "percent": 0,
             "resets_at": "2026-12-31T01:00:00+00:00",
             "scope": {"model": {"display_name": "Fable"}, "surface": null}},
        ]}});
        let reset = Some("2026-12-31T01:00:00Z");
        assert_eq!(
            claude_limits(&report).unwrap(),
            [
                limit("weekly", None, 60.0, reset),
                limit("weekly", Some("Fable"), 100.0, reset),
            ]
        );
        // An API-key login has no subscription to report on.
        assert!(claude_limits(&json!({"rate_limits": null})).is_err());
    }

    #[test]
    fn codex_answer() {
        let bucket = json!({"limitId": "codex", "limitName": null,
            "primary": {"usedPercent": 12, "windowDurationMins": 10080, "resetsAt": 1798929008},
            "secondary": null});
        let expected = [limit("weekly", None, 88.0, Some("2027-01-02T22:30:08Z"))];
        let result = json!({"rateLimits": bucket, "rateLimitsByLimitId": {"codex": bucket}});
        assert_eq!(codex_limits(&result).unwrap(), expected);
        assert_eq!(
            codex_limits(&json!({"rateLimits": bucket})).unwrap(),
            expected
        );
        assert!(codex_limits(&json!({})).is_err());
    }

    #[test]
    fn antigravity_answer() {
        let reply = json!({"command": {"data": {"groups": [
            {"name": "Gemini Models", "buckets": [
                {"window": "weekly", "remaining_fraction": 0.9629349112510681,
                 "reset_time": "2026-12-28T03:17:57Z"},
                {"window": "5h", "remaining_fraction": 1}]},
        ]}}});
        assert_eq!(
            antigravity_limits(&reply).unwrap(),
            [
                limit(
                    "weekly",
                    Some("Gemini Models"),
                    96.3,
                    Some("2026-12-28T03:17:57Z")
                ),
                limit("5-hour", Some("Gemini Models"), 100.0, None),
            ]
        );
    }

    /// An old reading must never pass for a current one.
    #[test]
    fn an_old_reading_shows_its_age_and_why() {
        let now = at("2026-12-26T12:00:00Z").unwrap();
        let mut report = Report {
            provider: "codex",
            label: "Codex",
            read_at: at("2026-12-26T09:55:00Z"),
            limits: vec![
                limit("5-hour", None, 10.0, Some("2026-12-26T11:00:00Z")),
                limit("weekly", None, 50.0, Some("2026-12-28T13:00:00Z")),
            ],
            error: Some("offline".into()),
        };
        let text = render(std::slice::from_ref(&report), now);
        assert!(text.contains("offline"), "{text}");
        assert!(text.contains("last reading, 2h 05m old"), "{text}");
        assert!(text.contains(" 10% left  has reset since"), "{text}");
        assert!(text.contains("(in 2d 1h)"), "{text}");

        // Claude repeats a saved figure offline without calling it an error.
        report.error = None;
        assert!(render(std::slice::from_ref(&report), now).contains("2h 05m old"));
        report.read_at = Some(now);
        assert!(!render(&[report], now).contains("old"));
    }

    #[cfg(unix)]
    #[test]
    fn converse_skips_noise_and_reports_silence_and_absence() {
        let sh = |script: &str| {
            let mut cmd = Command::new("sh");
            cmd.args(["-c", script]);
            cmd
        };
        let pick = |line: &Value| line.get("answer").cloned();
        // Stays alive after answering, as codex does; must not be waited for.
        let started = Instant::now();
        let chatty = sh(r#"read q; echo noise; echo '{"other":1}'; echo "$q"; sleep 60"#);
        assert_eq!(converse(chatty, &[json!({"answer": 7})], pick).unwrap(), 7);
        assert!(started.elapsed() < Duration::from_secs(20));

        let silent = converse(sh("exit 1"), &[], pick).unwrap_err();
        assert!(silent.to_string().contains("no usage reading"));
        let absent = converse(Command::new("no-such-cli-here"), &[], pick).unwrap_err();
        assert!(absent.to_string().contains("not installed"));
    }
}
