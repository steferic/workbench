//! Agents that journal to append-only JSONL: Claude Code, Codex and pi.
//!
//! Both write one line per event, so a tracker keeps a byte offset and parses
//! only what was appended. Finding *which* file belongs to a workbench session
//! is the subtle part — see `locate_claude` / `locate_codex`.

use chrono::{DateTime, Duration as ChronoDuration, Utc};
use serde_json::Value;
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

use super::{json_id, timestamp, AgentTask, BatchBuilder, TaskSource, TaskState};

pub(super) fn claude_projects_root(home: &Path) -> PathBuf {
    home.join(".claude").join("projects")
}

pub(super) fn codex_sessions_root(home: &Path) -> PathBuf {
    home.join(".codex").join("sessions")
}

pub(super) fn pi_sessions_root(home: &Path) -> PathBuf {
    home.join(".pi").join("agent").join("sessions")
}

/// The model named by one journal line, if it names one.
///
/// Both agents record this per turn rather than once per session, which is
/// what makes it worth reading every line: you can switch model mid-session
/// in either, and the next turn says so. The caller keeps the last one seen.
pub(super) fn model_in(provider: super::Provider, v: &Value) -> Option<String> {
    let raw = match provider {
        // Every assistant turn carries the model that produced it — except a
        // subagent's, which shares the file and may be running a different one
        // on the session's behalf. That is not what this session is answering
        // with, so it does not count.
        super::Provider::Claude => {
            if v.get("isSidechain").and_then(Value::as_bool) == Some(true) {
                return None;
            }
            v.pointer("/message/model")?.as_str()?
        }
        // Codex writes a `turn_context` ahead of each turn, so a switch shows
        // up here before the first answer that used it.
        super::Provider::Codex => {
            if v.get("type").and_then(Value::as_str)? != "turn_context" {
                return None;
            }
            v.pointer("/payload/model")?.as_str()?
        }
        // Antigravity (`agy`) writes `model` on each `PLANNER_RESPONSE` line.
        super::Provider::Agy => {
            if v.get("type").and_then(Value::as_str)? != "PLANNER_RESPONSE" {
                return None;
            }
            v.get("model")?.as_str()?
        }
        // pi says it twice, and both are worth reading. `model_change` lands
        // when the session opens and again on every switch, so the model is
        // known before the first answer; every assistant message then carries
        // the model that actually produced it, which is what a switch made
        // outside our sight still shows up in.
        super::Provider::Pi => match v.get("type").and_then(Value::as_str)? {
            "model_change" => v.get("modelId")?.as_str()?,
            "message" => {
                if v.pointer("/message/role")?.as_str()? != "assistant" {
                    return None;
                }
                v.pointer("/message/model")?.as_str()?
            }
            _ => return None,
        },
        _ => return None,
    };
    // Claude labels harness-generated turns `<synthetic>`. It is in the field
    // where a model goes, but it is not one.
    (!raw.is_empty() && !raw.starts_with('<')).then(|| raw.to_string())
}

// ---------------------------------------------------------------------------
// Claude Code
// ---------------------------------------------------------------------------

pub(super) fn ingest_claude(batches: &mut BatchBuilder, v: &Value) {
    // Subagent (Task tool) transcripts share the file; their task lists are
    // not the session's own.
    if v.get("isSidechain").and_then(Value::as_bool) == Some(true) {
        return;
    }
    let ts = timestamp(v.get("timestamp"));
    match v.get("type").and_then(Value::as_str) {
        Some("user") => {
            if v.get("isMeta").and_then(Value::as_bool) == Some(true) {
                return;
            }
            let Some(content) = v.pointer("/message/content") else {
                return;
            };
            if let Some(text) = content.as_str() {
                batches.note_prompt(text, ts);
            } else if let Some(blocks) = content.as_array() {
                for block in blocks {
                    match block.get("type").and_then(Value::as_str) {
                        Some("text") => {
                            if let Some(text) = block.get("text").and_then(Value::as_str) {
                                batches.note_prompt(text, ts);
                            }
                        }
                        Some("tool_result") => apply_task_id(batches, block),
                        _ => {}
                    }
                }
            }
        }
        Some("assistant") => {
            let Some(blocks) = v.pointer("/message/content").and_then(Value::as_array) else {
                return;
            };
            for block in blocks {
                if block.get("type").and_then(Value::as_str) != Some("tool_use") {
                    continue;
                }
                let name = block.get("name").and_then(Value::as_str).unwrap_or("");
                let input = block.get("input");
                match name {
                    "TaskCreate" => {
                        let Some(input) = input else { continue };
                        let subject = input
                            .get("subject")
                            .and_then(Value::as_str)
                            .unwrap_or_default()
                            .to_string();
                        if subject.is_empty() {
                            continue;
                        }
                        let at = batches.push_task(
                            AgentTask {
                                // Provisional until the tool_result names it.
                                id: String::new(),
                                subject,
                                state: TaskState::Pending,
                            },
                            ts,
                        );
                        if let Some(tool_id) = block.get("id").and_then(Value::as_str) {
                            batches.await_id(tool_id.to_string(), at);
                        }
                    }
                    "TaskUpdate" => {
                        let Some(input) = input else { continue };
                        let Some(id) = input.get("taskId").and_then(json_id) else {
                            continue;
                        };
                        let state = input
                            .get("status")
                            .and_then(Value::as_str)
                            .map(TaskState::parse);
                        if let Some(task) = batches.find_task_mut(&id) {
                            if let Some(state) = state {
                                task.state = state;
                            }
                            if let Some(subject) = input.get("subject").and_then(Value::as_str) {
                                task.subject = subject.to_string();
                            }
                        }
                    }
                    // Older harnesses snapshot the whole list instead.
                    "TodoWrite" => {
                        let Some(todos) =
                            input.and_then(|i| i.get("todos")).and_then(Value::as_array)
                        else {
                            continue;
                        };
                        let tasks = todos
                            .iter()
                            .enumerate()
                            .filter_map(|(i, todo)| {
                                let subject = todo
                                    .get("content")
                                    .and_then(Value::as_str)
                                    .or_else(|| todo.get("subject").and_then(Value::as_str))?;
                                Some(AgentTask {
                                    id: (i + 1).to_string(),
                                    subject: subject.to_string(),
                                    state: todo
                                        .get("status")
                                        .and_then(Value::as_str)
                                        .map(TaskState::parse)
                                        .unwrap_or(TaskState::Pending),
                                })
                            })
                            .collect();
                        batches.replace_tasks(tasks, ts);
                    }
                    _ => {}
                }
            }
        }
        _ => {}
    }
}

/// "Task #3 created successfully: ..." → the id for a provisional task.
fn apply_task_id(batches: &mut BatchBuilder, block: &Value) {
    let Some(tool_id) = block.get("tool_use_id").and_then(Value::as_str) else {
        return;
    };
    let text = match block.get("content") {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(blocks)) => blocks
            .iter()
            .filter_map(|b| b.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join(" "),
        _ => return,
    };
    let Some(id) = text
        .split_once('#')
        .map(|(_, rest)| {
            rest.chars()
                .take_while(char::is_ascii_digit)
                .collect::<String>()
        })
        .filter(|s| !s.is_empty())
    else {
        return;
    };
    batches.assign_id(tool_id, id);
}

/// The log Claude would write for `session_uuid`, if one exists.
///
/// Doubles as the "is this id taken?" check at spawn time: Claude aborts with
/// "Session ID is already in use" if `--session-id` names an existing log, and
/// workbench reuses a session's uuid when you restart a stopped session.
pub fn claude_log_for_session(session_uuid: &str) -> Option<PathBuf> {
    let projects = claude_projects_root(&dirs::home_dir()?);
    let name = format!("{session_uuid}.jsonl");
    fs::read_dir(&projects)
        .ok()?
        .flatten()
        .map(|entry| entry.path().join(&name))
        .find(|path| path.is_file())
}

/// Sessions we spawn carry `--session-id <workbench uuid>`, so the log is named
/// after the session we already know; a resumed session's log is named after
/// the conversation it resumed (Claude appends to it rather than forking).
/// Only when neither id is available — a `--continue` fallback — does this
/// guess from the newest unclaimed log for this cwd.
pub(super) fn locate_claude(
    projects: &Path,
    ctx: &TaskSource,
    claimed: &HashSet<String>,
) -> Option<PathBuf> {
    // A log named after this session, or after the conversation we asked it to
    // resume, is unambiguous — no cwd/mtime guessing needed.
    for id in [Some(ctx.session_uuid.as_str()), ctx.conversation.as_deref()]
        .into_iter()
        .flatten()
    {
        let name = format!("{id}.jsonl");
        if let Some(found) = fs::read_dir(projects)
            .ok()?
            .flatten()
            .map(|entry| entry.path().join(&name))
            .find(|path| path.is_file())
        {
            return Some(found);
        }
    }

    let mut newest: Option<(std::time::SystemTime, PathBuf)> = None;
    let cutoff = ctx.started_at - ChronoDuration::minutes(1);

    for entry in fs::read_dir(projects).ok()?.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        for file in fs::read_dir(&dir).ok().into_iter().flatten().flatten() {
            let path = file.path();
            if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                continue;
            }
            let Ok(meta) = file.metadata() else { continue };
            let Ok(modified) = meta.modified() else {
                continue;
            };
            if DateTime::<Utc>::from(modified) < cutoff {
                continue;
            }
            if claimed.contains(&path.to_string_lossy().into_owned()) {
                continue;
            }
            let is_newer = newest.as_ref().map_or(true, |(m, _)| modified > *m);
            if is_newer && claude_log_cwd(&path).as_deref() == Some(ctx.cwd.as_path()) {
                newest = Some((modified, path));
            }
        }
    }
    newest.map(|(_, p)| p)
}

/// The working directory a Claude log belongs to, from its first entry that
/// carries one (the leading mode/permission lines do not).
fn claude_log_cwd(path: &Path) -> Option<PathBuf> {
    let file = File::open(path).ok()?;
    let reader = BufReader::new(file);
    for line in reader.lines().take(40).map_while(Result::ok) {
        let Ok(value) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if let Some(cwd) = value.get("cwd").and_then(Value::as_str) {
            return Some(PathBuf::from(cwd));
        }
    }
    None
}

// ---------------------------------------------------------------------------
// Codex
// ---------------------------------------------------------------------------

pub(super) fn ingest_codex(batches: &mut BatchBuilder, v: &Value) {
    let ts = timestamp(v.get("timestamp"));
    let Some(payload) = v.get("payload") else {
        return;
    };
    match (
        v.get("type").and_then(Value::as_str),
        payload.get("type").and_then(Value::as_str),
    ) {
        (Some("event_msg"), Some("user_message")) => {
            if let Some(text) = payload.get("message").and_then(Value::as_str) {
                batches.note_prompt(text, ts);
            }
        }
        // Newer rollouts (gpt-5.6 era) dropped user_message events; the
        // prompt arrives as a completed item instead.
        (Some("event_msg"), Some("item_completed")) => {
            let item = payload.get("item");
            let is_user = item
                .and_then(|item| item.get("type"))
                .and_then(Value::as_str)
                == Some("UserMessage");
            if is_user {
                let text = item
                    .and_then(|item| item.get("content"))
                    .and_then(Value::as_array)
                    .and_then(|parts| {
                        parts
                            .iter()
                            .find_map(|part| part.get("text").and_then(Value::as_str))
                    });
                if let Some(text) = text {
                    batches.note_prompt(text, ts);
                }
            }
        }
        (Some("response_item"), Some("function_call"))
            if payload.get("name").and_then(Value::as_str) == Some("update_plan") =>
        {
            // `arguments` is a JSON *string* holding the entire plan.
            let Some(args) = payload.get("arguments").and_then(Value::as_str) else {
                return;
            };
            let Ok(args) = serde_json::from_str::<Value>(args) else {
                return;
            };
            let Some(plan) = args.get("plan").and_then(Value::as_array) else {
                return;
            };
            let tasks: Vec<AgentTask> = plan
                .iter()
                .enumerate()
                .filter_map(|(i, step)| {
                    let subject = step.get("step").and_then(Value::as_str)?;
                    Some(AgentTask {
                        id: (i + 1).to_string(),
                        subject: subject.to_string(),
                        state: step
                            .get("status")
                            .and_then(Value::as_str)
                            .map(TaskState::parse)
                            .unwrap_or(TaskState::Pending),
                    })
                })
                .collect();
            // update_plan always carries the full plan — replace, never merge.
            batches.replace_tasks(tasks, ts);
        }
        _ => {}
    }
}

/// Codex has no "use this id" flag, so its rollout has to be recognised.
///
/// Workbench always starts codex with `resume` — either a conversation id or
/// `--last` — and codex 0.146 *appends to the rollout it reopens* rather than
/// forking a new one. (A workbench rollout here spans 2026-07-23 to today with
/// a single `session_meta`.) So "the rollout created since this process
/// spawned" finds nothing for any resumed session, which is every session
/// after a workbench restart.
///
/// Three rules, in order:
///
/// 1. The rollout we named on the command line. Unambiguous, and it does not
///    care when the file was created or where it lives.
/// 2. Failing that, the earliest rollout for this cwd *created* since we
///    spawned — a codex that did open a new file is ours.
/// 3. Failing that, the most recently *written* rollout for this cwd. That is
///    what `resume --last` reopened, by the same definition codex used.
///
/// Rules 2 and 3 both skip conversations another session has claimed, which is
/// why sessions are resolved in spawn order (see `handler::refresh_agent_tasks`).
/// A rollout untouched since we spawned is never ours: a live codex writes.
pub(super) fn locate_codex(
    root: &Path,
    ctx: &TaskSource,
    claimed: &HashSet<String>,
) -> Option<PathBuf> {
    // Clock skew between our spawn and codex writing its metadata.
    const SLACK: i64 = 5;
    let spawn_cutoff = ctx.spawned_at.map(|at| at - ChronoDuration::seconds(SLACK));
    let cutoff = spawn_cutoff.unwrap_or(ctx.started_at - ChronoDuration::minutes(1));

    if let Some(id) = ctx.conversation.as_deref() {
        if let Some(path) = rollout_named(root, id) {
            if !claimed.contains(&path.to_string_lossy().into_owned()) {
                return Some(path);
            }
        }
    }

    // Created since we spawned, earliest first / written since we spawned,
    // latest first. The first kind wins when there is one.
    let mut opened: Option<(DateTime<Utc>, PathBuf)> = None;
    let mut reopened: Option<(DateTime<Utc>, PathBuf)> = None;

    for path in rollouts(root) {
        let Ok(modified) = fs::metadata(&path).and_then(|m| m.modified()) else {
            continue;
        };
        let touched = DateTime::<Utc>::from(modified);
        if touched < cutoff {
            continue;
        }
        if claimed.contains(&path.to_string_lossy().into_owned()) {
            continue;
        }
        let Some(head) = codex_log_head(&path) else {
            continue;
        };
        if head.cwd.as_deref() != Some(ctx.cwd.as_path()) {
            continue;
        }

        match head.created {
            // A rollout with no opening timestamp cannot be dated, but it can
            // still be the one being written to.
            Some(created) if spawn_cutoff.is_some() && created >= cutoff => {
                if opened.as_ref().map_or(true, |(best, _)| created < *best) {
                    opened = Some((created, path));
                }
            }
            _ => {
                if reopened.as_ref().map_or(true, |(best, _)| touched > *best) {
                    reopened = Some((touched, path));
                }
            }
        }
    }
    opened.or(reopened).map(|(_, path)| path)
}

/// Every rollout under the sessions root, whatever day it was filed under.
///
/// The layout is `YYYY/MM/DD/rollout-*.jsonl`, and a rollout that has been
/// resumed for a week still lives in the directory for the day it was opened —
/// so the day cannot be used to narrow the search. A few hundred paths, listed
/// only when a session has no store yet.
fn rollouts(root: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let dirs = |dir: &Path| -> Vec<PathBuf> {
        fs::read_dir(dir)
            .map(|entries| {
                entries
                    .flatten()
                    .map(|entry| entry.path())
                    .filter(|path| path.is_dir())
                    .collect()
            })
            .unwrap_or_default()
    };
    for year in dirs(root) {
        for month in dirs(&year) {
            for day in dirs(&month) {
                let Ok(entries) = fs::read_dir(&day) else {
                    continue;
                };
                out.extend(entries.flatten().map(|entry| entry.path()).filter(|path| {
                    path.extension().and_then(|ext| ext.to_str()) == Some("jsonl")
                }));
            }
        }
    }
    out
}

/// The rollout `codex resume <id>` reopened, wherever it was filed.
fn rollout_named(root: &Path, id: &str) -> Option<PathBuf> {
    rollouts(root)
        .into_iter()
        .find(|path| codex_rollout_id(path).as_deref() == Some(id))
}

/// The id `codex resume <id>` reopens: the uuid the rollout is *named* after.
///
/// Not `session_meta.session_id` — on a rollout forked from another (which is
/// what resuming produces) that field holds the lineage root, so resuming it
/// would rewind past everything done since the fork.
pub(super) fn codex_rollout_id(path: &Path) -> Option<String> {
    const UUID_LEN: usize = 36;
    let stem = path.file_stem()?.to_string_lossy();
    let id = stem.get(stem.len().checked_sub(UUID_LEN)?..)?;
    let dashes: Vec<usize> = id.match_indices('-').map(|(i, _)| i).collect();
    (dashes == [8, 13, 18, 23]).then(|| id.to_string())
}

/// What the rollout's leading `session_meta` line says about itself.
struct CodexHead {
    cwd: Option<PathBuf>,
    created: Option<DateTime<Utc>>,
}

fn codex_log_head(path: &Path) -> Option<CodexHead> {
    let file = File::open(path).ok()?;
    let mut first = String::new();
    BufReader::new(file).read_line(&mut first).ok()?;
    let value: Value = serde_json::from_str(first.trim_end()).ok()?;
    Some(CodexHead {
        cwd: value
            .pointer("/payload/cwd")
            .and_then(Value::as_str)
            .map(PathBuf::from),
        // The envelope timestamp is when the rollout was opened.
        created: timestamp(value.get("timestamp"))
            .or_else(|| timestamp(value.pointer("/payload/timestamp"))),
    })
}

// ---------------------------------------------------------------------------
// pi
// ---------------------------------------------------------------------------

/// pi keeps one directory per working directory, named after the path itself:
/// `/Users/me/Code/app` becomes `--Users-me-Code-app--`. Deterministic, so
/// there is no directory to search — only the logs inside one.
///
/// Mirrors pi's own encoding exactly, including that it strips a *single*
/// leading separator before replacing the rest.
fn pi_session_dir(root: &Path, cwd: &Path) -> PathBuf {
    let path = cwd.to_string_lossy();
    let path = path.strip_prefix(['/', '\\']).unwrap_or(&path);
    let encoded: String = path
        .chars()
        .map(|c| if matches!(c, '/' | '\\' | ':') { '-' } else { c })
        .collect();
    root.join(format!("--{encoded}--"))
}

/// The conversation id pi files a log under, which is what `pi --session <id>`
/// reopens. The stamp ahead of it carries its own separators, so only a tail
/// actually shaped like a uuid counts.
pub(super) fn pi_session_id(path: &Path) -> Option<String> {
    let stem = path.file_stem()?.to_string_lossy();
    let id = stem.rsplit('_').next()?;
    let dashes: Vec<usize> = id.match_indices('-').map(|(i, _)| i).collect();
    (id.len() == 36 && dashes == [8, 13, 18, 23]).then(|| id.to_string())
}

pub(super) fn locate_pi(
    root: &Path,
    ctx: &TaskSource,
    claimed: &HashSet<String>,
) -> Option<PathBuf> {
    let logs: Vec<PathBuf> = fs::read_dir(pi_session_dir(root, &ctx.cwd))
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension().and_then(|e| e.to_str()) == Some("jsonl"))
        .collect();

    // We spawn pi with `--session-id <ours>`, and it names the log
    // `<stamp>_<id>.jsonl` — so this session's own log says so outright, and
    // no mtime guessing is needed.
    for id in [Some(ctx.session_uuid.as_str()), ctx.conversation.as_deref()]
        .into_iter()
        .flatten()
    {
        if let Some(found) = logs
            .iter()
            .find(|path| pi_session_id(path).as_deref() == Some(id))
        {
            return Some(found.clone());
        }
    }

    // Started by hand, or resumed onto a conversation nobody told us about:
    // the newest log in this project touched since we spawned. The directory
    // is already scoped to the cwd, so there is nothing further to match on.
    let cutoff = ctx.spawned_at.unwrap_or(ctx.started_at) - ChronoDuration::minutes(1);
    let mut newest: Option<(std::time::SystemTime, PathBuf)> = None;
    for path in logs {
        let Ok(modified) = fs::metadata(&path).and_then(|m| m.modified()) else {
            continue;
        };
        if DateTime::<Utc>::from(modified) < cutoff {
            continue;
        }
        if claimed.contains(&path.to_string_lossy().into_owned()) {
            continue;
        }
        if newest.as_ref().map_or(true, |(best, _)| modified > *best) {
            newest = Some((modified, path));
        }
    }
    newest.map(|(_, path)| path)
}

// ---------------------------------------------------------------------------
// Antigravity CLI (`agy`)
// ---------------------------------------------------------------------------

/// Extract the conversation uuid from
/// `~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript.jsonl`.
pub(super) fn agy_session_id(path: &Path) -> Option<String> {
    let logs_dir = path.parent()?;
    if logs_dir.file_name().and_then(|n| n.to_str()) != Some("logs") {
        return None;
    }
    let sys_dir = logs_dir.parent()?;
    if sys_dir.file_name().and_then(|n| n.to_str()) != Some(".system_generated") {
        return None;
    }
    let id = sys_dir.parent()?.file_name()?.to_string_lossy();
    let dashes: Vec<usize> = id.match_indices('-').map(|(i, _)| i).collect();
    (id.len() == 36 && dashes == [8, 13, 18, 23]).then(|| id.into_owned())
}

/// Extract the plain user message from `agy`'s `<USER_REQUEST>...</USER_REQUEST>` wrapper.
pub(crate) fn agy_user_request_text(content: &str) -> &str {
    if let Some(start) = content.find("<USER_REQUEST>") {
        let rest = &content[start + "<USER_REQUEST>".len()..];
        if let Some(end) = rest.find("</USER_REQUEST>") {
            return rest[..end].trim();
        }
        return rest.trim();
    }
    content.trim()
}

pub(super) fn ingest_agy(batches: &mut BatchBuilder, v: &Value) {
    let ts = timestamp(v.get("created_at"));
    match v.get("type").and_then(Value::as_str) {
        Some("USER_INPUT") => {
            if let Some(content) = v.get("content").and_then(Value::as_str) {
                let text = agy_user_request_text(content);
                if !text.is_empty() {
                    batches.note_prompt(text, ts);
                }
            }
        }
        Some("PLANNER_RESPONSE") => {
            let Some(calls) = v.get("tool_calls").and_then(Value::as_array) else {
                return;
            };
            for call in calls {
                if call.get("name").and_then(Value::as_str) != Some("update_steps") {
                    continue;
                }
                let Some(steps_raw) = call.pointer("/args/steps") else {
                    continue;
                };
                let parsed_steps: Option<Value> = match steps_raw {
                    Value::Array(_) => Some(steps_raw.clone()),
                    Value::String(s) => serde_json::from_str(s).ok(),
                    _ => None,
                };
                let Some(steps) = parsed_steps.as_ref().and_then(Value::as_array) else {
                    continue;
                };
                let tasks: Vec<AgentTask> = steps
                    .iter()
                    .enumerate()
                    .filter_map(|(i, step)| {
                        let subject = step.get("title").and_then(Value::as_str)?;
                        let state = match step.get("status").and_then(Value::as_str) {
                            Some("in_progress") => TaskState::InProgress,
                            Some("done" | "skipped" | "failed") => TaskState::Completed,
                            _ => TaskState::Pending,
                        };
                        Some(AgentTask {
                            id: (i + 1).to_string(),
                            subject: subject.to_string(),
                            state,
                        })
                    })
                    .collect();
                batches.replace_tasks(tasks, ts);
            }
        }
        _ => {}
    }
}
