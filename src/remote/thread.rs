//! The conversation, read from the agent's own journal.
//!
//! The phone's first version showed the tail of the terminal: box-drawing
//! characters, spinners, token counters, a status line — all shrunk to fit a
//! phone. It was legible in the way a screenshot of a terminal is legible.
//!
//! Claude, Codex and pi journal every turn to JSONL, and workbench already
//! knows which file belongs to which session (see `agent_tasks::locate`). So
//! the phone can have what it actually wants: your messages, the agent's
//! replies, and a one-line trace of the tools in between.
//!
//! Providers with no readable journal keep the terminal tail — worse, but
//! better than nothing.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;

use crate::agent_tasks::Provider;

/// Who said it. `tool` is not speech — it is the compact "▸ Bash · cargo test"
/// line that stops a conversation from looking like it skipped a beat.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Default, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    #[default]
    You,
    Agent,
    Tool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Default, Deserialize)]
#[serde(default)]
pub struct Message {
    pub role: Role,
    pub text: String,
    /// RFC3339 as the provider wrote it, for the time separators.
    pub at: Option<String>,
}

/// How far back a first read goes. Turns are appended, so the end of the file
/// is the recent conversation; a phone has no use for the start of a long
/// session and no wish to wait for it to be parsed. Generous because it is
/// paid once — after that only new bytes are read.
///
/// Codex needs the room: it journals encrypted reasoning blobs between turns,
/// so a megabyte of rollout can hold only a handful of spoken messages.
const TAIL_BYTES: u64 = 4 * 1024 * 1024;

/// Where a reader has got to, so the next pass costs only what was appended.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Cursor(pub u64);

/// Read whatever is new, appending to `out`.
///
/// A fresh cursor starts `TAIL_BYTES` from the end. An existing one resumes
/// where the last pass stopped, which is what keeps this affordable at a tick
/// a second: an agent mid-turn appends a few kilobytes, not a megabyte.
pub fn read_more(path: &Path, provider: Provider, from: Cursor, out: &mut Vec<Message>) -> Cursor {
    use std::fs::File;
    use std::io::{BufRead, BufReader, Seek, SeekFrom};

    let Ok(file) = File::open(path) else {
        return from;
    };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let mut reader = BufReader::new(file);

    // Where to start: the tail on a first pass, otherwise where we stopped. A
    // file shorter than the cursor was replaced underneath us.
    let mut consumed = match from {
        Cursor(0) => len.saturating_sub(TAIL_BYTES),
        Cursor(at) if at <= len => at,
        _ => {
            out.clear();
            len.saturating_sub(TAIL_BYTES)
        }
    };
    if reader.seek(SeekFrom::Start(consumed)).is_err() {
        return from;
    }
    if from == Cursor(0) && consumed > 0 {
        // Landing mid-line is expected; that line belongs to the part we chose
        // not to read.
        let mut partial = String::new();
        consumed += reader.read_line(&mut partial).unwrap_or(0) as u64;
    }

    let mut line = String::new();
    loop {
        line.clear();
        match reader.read_line(&mut line) {
            Ok(0) => break,
            // A line without its newline is a half-written record; leave it for
            // the next pass rather than parsing a truncated one.
            Ok(_) if !line.ends_with('\n') => break,
            Ok(n) => {
                consumed += n as u64;
                let Ok(value) = serde_json::from_str::<Value>(line.trim_end()) else {
                    continue;
                };
                match provider {
                    Provider::Claude => claude(&value, out),
                    Provider::Codex => codex(&value, out),
                    Provider::Agy => agy(&value, out),
                    Provider::Pi => pi(&value, out),
                    _ => {}
                }
            }
            Err(_) => break,
        }
    }
    Cursor(consumed)
}

/// One-shot read of a session's recent conversation. Production always reads
/// incrementally; this is the same thing with the bookkeeping inlined.
#[cfg(test)]
pub fn read(path: &Path, provider: Provider, limit: usize) -> Vec<Message> {
    let mut out = Vec::new();
    read_more(path, provider, Cursor::default(), &mut out);
    if out.len() > limit {
        out.drain(..out.len() - limit);
    }
    out
}

fn push(out: &mut Vec<Message>, role: Role, text: &str, at: Option<&str>) {
    let text = text.trim();
    if text.is_empty() {
        return;
    }
    // Whole, however long it is. A message used to be cut at 2000 characters on
    // the theory that a pasted file is not worth reading on a phone — but the
    // phone is where you read the conversation when you are not at the desk,
    // and a reply that stops mid-sentence under an ellipsis is worse than a
    // long one you can scroll. What bounds the payload is `TAIL_BYTES`, which
    // is how much journal a first read parses at all; after that a pass carries
    // only what was appended, and `?have=` means each message crosses once.
    out.push(Message {
        role,
        text: text.to_string(),
        at: at.map(str::to_string),
    });
}

/// Harness plumbing that Claude stores as if it were your message: system
/// reminders, slash-command expansions, captured stdout. You did not say it,
/// so it is not in the conversation.
fn is_plumbing(text: &str) -> bool {
    text.trim_start().starts_with('<')
}

// ---------------------------------------------------------------------------
// Claude Code
// ---------------------------------------------------------------------------

fn claude(v: &Value, out: &mut Vec<Message>) {
    // A subagent's transcript shares the file. Its chatter is not this
    // conversation.
    if v.get("isSidechain").and_then(Value::as_bool) == Some(true) {
        return;
    }
    let at = v.get("timestamp").and_then(Value::as_str);

    match v.get("type").and_then(Value::as_str) {
        Some("user") => {
            if v.get("isMeta").and_then(Value::as_bool) == Some(true) {
                return;
            }
            let Some(content) = v.pointer("/message/content") else {
                return;
            };
            if let Some(text) = content.as_str() {
                if !is_plumbing(text) {
                    push(out, Role::You, text, at);
                }
                return;
            }
            for block in content.as_array().into_iter().flatten() {
                if block.get("type").and_then(Value::as_str) != Some("text") {
                    continue;
                }
                if let Some(text) = block.get("text").and_then(Value::as_str) {
                    if !is_plumbing(text) {
                        push(out, Role::You, text, at);
                    }
                }
            }
        }
        Some("assistant") => {
            let Some(blocks) = v.pointer("/message/content").and_then(Value::as_array) else {
                return;
            };
            for block in blocks {
                match block.get("type").and_then(Value::as_str) {
                    Some("text") => {
                        if let Some(text) = block.get("text").and_then(Value::as_str) {
                            push(out, Role::Agent, text, at);
                        }
                    }
                    Some("tool_use") => {
                        let name = block.get("name").and_then(Value::as_str).unwrap_or("tool");
                        push(
                            out,
                            Role::Tool,
                            &tool_line(short_name(name), block.get("input")),
                            at,
                        );
                    }
                    // Thinking is the agent talking to itself, and it is long.
                    _ => {}
                }
            }
        }
        _ => {}
    }
}

/// `mcp__plugin_playwright_playwright__browser_click` → `browser_click`. The
/// server prefix identifies the plumbing, not the step.
fn short_name(name: &str) -> &str {
    name.rsplit("__").next().unwrap_or(name)
}

/// `Bash · cargo test --lib` — the tool and the one detail that says which
/// call this was.
fn tool_line(name: &str, input: Option<&Value>) -> String {
    const DETAILS: [&str; 8] = [
        "command",
        "file_path",
        "pattern",
        "subject",
        "url",
        "query",
        "path",
        "description",
    ];
    let detail = input.and_then(|input| {
        DETAILS
            .iter()
            .find_map(|key| input.get(key).and_then(Value::as_str))
    });
    match detail {
        Some(detail) => {
            let first = detail.lines().next().unwrap_or(detail).trim();
            format!("{name} · {first}")
        }
        None => name.to_string(),
    }
}

// ---------------------------------------------------------------------------
// Antigravity CLI (`agy`)
// ---------------------------------------------------------------------------

fn agy(v: &Value, out: &mut Vec<Message>) {
    let at = v.get("created_at").and_then(Value::as_str);
    match v.get("type").and_then(Value::as_str) {
        Some("USER_INPUT") => {
            if let Some(content) = v.get("content").and_then(Value::as_str) {
                let text = crate::agent_tasks::agy_user_request_text(content);
                if !is_plumbing(text) {
                    push(out, Role::You, text, at);
                }
            }
        }
        Some("PLANNER_RESPONSE") => {
            if let Some(content) = v.get("content").and_then(Value::as_str) {
                push(out, Role::Agent, content, at);
            }
            if let Some(calls) = v.get("tool_calls").and_then(Value::as_array) {
                for call in calls {
                    let name = call.get("name").and_then(Value::as_str).unwrap_or("tool");
                    push(
                        out,
                        Role::Tool,
                        &tool_line(short_name(name), call.get("args")),
                        at,
                    );
                }
            }
        }
        _ => {}
    }
}

// ---------------------------------------------------------------------------
// pi
// ---------------------------------------------------------------------------

fn pi(v: &Value, out: &mut Vec<Message>) {
    if v.get("type").and_then(Value::as_str) != Some("message") {
        return;
    }
    let at = v.get("timestamp").and_then(Value::as_str);
    let Some(message) = v.get("message") else {
        return;
    };
    // `toolResult` is the third role pi journals. The tool line above it
    // already said what ran, and its output is the last thing a phone has room
    // for, so it stays out of the conversation.
    let role = match message.get("role").and_then(Value::as_str) {
        Some("user") => Role::You,
        Some("assistant") => Role::Agent,
        _ => return,
    };
    for block in message
        .get("content")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        match block.get("type").and_then(Value::as_str) {
            Some("text") => {
                let Some(text) = block.get("text").and_then(Value::as_str) else {
                    continue;
                };
                if role == Role::Agent || !is_plumbing(text) {
                    push(out, role, text, at);
                }
            }
            // pi spells the arguments `arguments`; their keys are the same
            // ones `tool_line` already looks for.
            Some("toolCall") => {
                let name = block.get("name").and_then(Value::as_str).unwrap_or("tool");
                push(
                    out,
                    Role::Tool,
                    &tool_line(short_name(name), block.get("arguments")),
                    at,
                );
            }
            // Thinking is the agent talking to itself, and it is long.
            _ => {}
        }
    }
}

// ---------------------------------------------------------------------------
// Codex
// ---------------------------------------------------------------------------

fn codex(v: &Value, out: &mut Vec<Message>) {
    let at = v.get("timestamp").and_then(Value::as_str);
    let Some(payload) = v.get("payload") else {
        return;
    };
    let kind = payload.get("type").and_then(Value::as_str);

    match (v.get("type").and_then(Value::as_str), kind) {
        // The event stream carries the words plainly. The matching
        // `response_item` entries carry the same text wrapped in environment
        // context, so reading events avoids showing you a prompt preamble you
        // never wrote.
        (Some("event_msg"), Some("user_message")) => {
            if let Some(text) = payload.get("message").and_then(Value::as_str) {
                if !is_plumbing(text) {
                    push(out, Role::You, text, at);
                }
            }
        }
        (Some("event_msg"), Some("agent_message")) => {
            if let Some(text) = payload.get("message").and_then(Value::as_str) {
                push(out, Role::Agent, text, at);
            }
        }
        (Some("response_item"), Some("function_call")) => {
            let name = payload
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("tool");
            // `arguments` is JSON in a string.
            let args = payload
                .get("arguments")
                .and_then(Value::as_str)
                .and_then(|raw| serde_json::from_str::<Value>(raw).ok());
            push(out, Role::Tool, &codex_tool_line(name, args.as_ref()), at);
        }
        // Newer rollouts (the gpt-5.6 era) stopped emitting user_message /
        // agent_message events entirely — the spoken turns arrive only as
        // completed items. Without this arm a session reads as nothing but
        // tool calls, and a reply typed on the phone never appears to land.
        (Some("event_msg"), Some("item_completed")) => {
            let Some(item) = payload.get("item") else {
                return;
            };
            match item.get("type").and_then(Value::as_str) {
                Some("UserMessage") => {
                    if let Some(text) = item_text(item) {
                        if !is_plumbing(&text) {
                            push(out, Role::You, &text, at);
                        }
                    }
                }
                Some("AgentMessage") => {
                    if let Some(text) = item_text(item) {
                        push(out, Role::Agent, &text, at);
                    }
                }
                _ => {}
            }
        }
        (Some("response_item"), Some("custom_tool_call")) => {
            let name = payload
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("tool");
            let input = payload.get("input").and_then(Value::as_str);
            let line = match input {
                Some(input) => format!("{name} · {}", input.lines().next().unwrap_or("").trim()),
                None => name.to_string(),
            };
            push(out, Role::Tool, &line, at);
        }
        _ => {}
    }
}

/// The words inside a completed item's content array.
///
/// The casing is the format's, not a typo: a UserMessage carries
/// `{"type":"text"}` while an AgentMessage carries `{"type":"Text"}` —
/// observed side by side in one rollout.
fn item_text(item: &Value) -> Option<String> {
    let parts: Vec<&str> = item
        .get("content")?
        .as_array()?
        .iter()
        .filter(|part| {
            matches!(
                part.get("type").and_then(Value::as_str),
                Some("text" | "Text" | "input_text" | "output_text")
            )
        })
        .filter_map(|part| part.get("text").and_then(Value::as_str))
        .filter(|text| !text.trim().is_empty())
        .collect();
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("\n\n"))
    }
}

fn codex_tool_line(name: &str, args: Option<&Value>) -> String {
    const DETAILS: [&str; 5] = ["cmd", "command", "path", "file_path", "query"];
    let detail = args.and_then(|args| {
        DETAILS.iter().find_map(|key| match args.get(key) {
            Some(Value::String(s)) => Some(s.clone()),
            // exec takes an argv array on some versions.
            Some(Value::Array(parts)) => Some(
                parts
                    .iter()
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
                    .join(" "),
            ),
            _ => None,
        })
    });
    match detail {
        Some(detail) => format!("{name} · {}", detail.lines().next().unwrap_or("").trim()),
        None => name.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn write_log(lines: &[&str]) -> tempfile::NamedTempFile {
        let mut file = tempfile::NamedTempFile::new().unwrap();
        for line in lines {
            writeln!(file, "{line}").unwrap();
        }
        file.flush().unwrap();
        file
    }

    /// Shapes taken from a real `~/.claude/projects/**/*.jsonl`.
    #[test]
    fn a_claude_session_reads_as_a_conversation() {
        let file = write_log(&[
            r#"{"type":"user","timestamp":"2026-08-03T10:00:00Z","message":{"role":"user","content":"fix the redirect"}}"#,
            r#"{"type":"user","isMeta":true,"message":{"role":"user","content":"caveat: this is a meta line"}}"#,
            r#"{"type":"user","message":{"role":"user","content":"<system-reminder>ignore me</system-reminder>"}}"#,
            r#"{"type":"assistant","timestamp":"2026-08-03T10:00:05Z","message":{"role":"assistant","content":[{"type":"thinking","thinking":"long private reasoning"},{"type":"text","text":"Looking at the router now."}]}}"#,
            r#"{"type":"assistant","message":{"role":"assistant","content":[{"type":"tool_use","name":"Bash","input":{"command":"cargo test --lib\nsecond line","description":"run tests"}}]}}"#,
            r#"{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"x","content":"ok"}]}}"#,
            r#"{"type":"assistant","isSidechain":true,"message":{"role":"assistant","content":[{"type":"text","text":"subagent chatter"}]}}"#,
        ]);

        let messages = read(file.path(), Provider::Claude, 50);

        assert_eq!(
            messages,
            vec![
                Message {
                    role: Role::You,
                    text: "fix the redirect".into(),
                    at: Some("2026-08-03T10:00:00Z".into())
                },
                Message {
                    role: Role::Agent,
                    text: "Looking at the router now.".into(),
                    at: Some("2026-08-03T10:00:05Z".into())
                },
                Message {
                    role: Role::Tool,
                    text: "Bash · cargo test --lib".into(),
                    at: None
                },
            ],
            "meta lines, system reminders, thinking, tool results and subagent \
             chatter are not part of the conversation"
        );
    }

    /// Shapes taken from a real `~/.codex/sessions/**/rollout-*.jsonl`.
    #[test]
    fn a_codex_rollout_reads_as_a_conversation() {
        let file = write_log(&[
            r#"{"type":"event_msg","timestamp":"2026-08-03T10:00:00Z","payload":{"type":"user_message","message":"build the radio case"}}"#,
            r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<environment_context>noise</environment_context>"}]}}"#,
            r#"{"type":"event_msg","payload":{"type":"agent_message","message":"I'll inspect the app structure first."}}"#,
            r#"{"type":"response_item","payload":{"type":"function_call","name":"exec_command","arguments":"{\"cmd\":\"pwd && ls\",\"workdir\":\"/tmp\"}"}}"#,
            r#"{"type":"event_msg","payload":{"type":"token_count","info":{}}}"#,
            r#"{"type":"response_item","payload":{"type":"reasoning","encrypted_content":"…"}}"#,
        ]);

        let messages = read(file.path(), Provider::Codex, 50);

        assert_eq!(messages.len(), 3, "{messages:?}");
        assert_eq!(messages[0].role, Role::You);
        assert_eq!(messages[0].text, "build the radio case");
        assert_eq!(messages[1].text, "I'll inspect the app structure first.");
        assert_eq!(messages[2].text, "exec_command · pwd && ls");
    }

    /// Shapes verbatim from a real gpt-5.6-sol rollout (2026-08-27): no
    /// user_message/agent_message events exist any more; the conversation
    /// arrives only as completed items, and the two roles disagree about the
    /// casing of "text". Before this was handled, a session read as nothing
    /// but tool calls and phone replies never appeared to land.
    #[test]
    fn a_new_format_rollout_still_reads_as_a_conversation() {
        let log = write_log(&[
            r#"{"timestamp":"2026-08-27T14:11:13.969Z","ordinal":0,"type":"session_meta","payload":{"session_id":"01a0438e","cwd":"/tmp"}}"#,
            r#"{"timestamp":"2026-08-27T14:11:14.166Z","type":"response_item","payload":{"type":"message","id":"m1","role":"developer","content":[{"type":"input_text","text":"<skills_instructions>plumbing</skills_instructions>"}]}}"#,
            r#"{"timestamp":"2026-08-27T14:11:14.166Z","type":"response_item","payload":{"type":"message","id":"m2","role":"user","content":[{"type":"input_text","text":"<environment_context><cwd>/tmp</cwd></environment_context>"}]}}"#,
            r#"{"timestamp":"2026-08-27T14:11:15.000Z","type":"event_msg","payload":{"type":"item_completed","item":{"type":"UserMessage","id":"01a0438f","content":[{"type":"text","text":"make the knobs keyboard-movable"}]}}}"#,
            r#"{"timestamp":"2026-08-27T14:11:20.000Z","type":"event_msg","payload":{"type":"item_completed","item":{"type":"Reasoning","id":"r1","content":[{"type":"Text","text":"thinking..."}]}}}"#,
            r#"{"timestamp":"2026-08-27T14:11:22.000Z","type":"response_item","payload":{"type":"custom_tool_call","name":"shell","input":"rg -n knobs src/"}}"#,
            r#"{"timestamp":"2026-08-27T14:11:30.000Z","type":"event_msg","payload":{"type":"item_completed","item":{"type":"AgentMessage","id":"msg_0ee6","content":[{"type":"Text","text":"I’ll trace the parameter keyboard handling."}]}}}"#,
        ]);

        let messages = read(log.path(), Provider::Codex, 50);
        let spoken: Vec<(Role, &str)> = messages
            .iter()
            .map(|m| (m.role, m.text.as_str()))
            .collect();
        assert_eq!(
            spoken,
            vec![
                (Role::You, "make the knobs keyboard-movable"),
                (Role::Tool, "shell · rg -n knobs src/"),
                (Role::Agent, "I’ll trace the parameter keyboard handling."),
            ],
            "speech from items, tools from response_items, plumbing dropped"
        );
    }

    #[test]
    fn only_the_recent_end_of_a_long_session_travels() {
        let lines: Vec<String> = (0..200)
            .map(|i| {
                format!(r#"{{"type":"user","message":{{"role":"user","content":"message {i}"}}}}"#)
            })
            .collect();
        let file = write_log(&lines.iter().map(String::as_str).collect::<Vec<_>>());

        let messages = read(file.path(), Provider::Claude, 5);

        assert_eq!(messages.len(), 5);
        assert_eq!(messages[4].text, "message 199", "the newest is the last");
        assert_eq!(messages[0].text, "message 195");
    }

    /// The tick runs once a second against a journal that can be megabytes.
    /// Only the new bytes may be parsed, and a record still being written must
    /// wait for its newline rather than be parsed in half.
    #[test]
    fn a_second_pass_reads_only_what_was_appended() {
        use std::io::Write;
        let mut file =
            write_log(&[r#"{"type":"user","message":{"role":"user","content":"first"}}"#]);

        let mut messages = Vec::new();
        let cursor = read_more(
            file.path(),
            Provider::Claude,
            Cursor::default(),
            &mut messages,
        );
        assert_eq!(messages.len(), 1);

        // A half-written record: the cursor must not advance past it.
        write!(
            file,
            r#"{{"type":"user","message":{{"role":"user","content":"second"}}}}"#
        )
        .unwrap();
        file.flush().unwrap();
        let partial = read_more(file.path(), Provider::Claude, cursor, &mut messages);
        assert_eq!(
            partial, cursor,
            "a line without its newline is not consumed"
        );
        assert_eq!(messages.len(), 1);

        writeln!(file).unwrap();
        file.flush().unwrap();
        let after = read_more(file.path(), Provider::Claude, partial, &mut messages);
        assert!(after.0 > cursor.0);
        assert_eq!(
            messages.iter().map(|m| m.text.as_str()).collect::<Vec<_>>(),
            vec!["first", "second"],
            "the first message is kept, not read again"
        );
    }

    #[test]
    fn mcp_tools_lose_the_server_plumbing_in_their_name() {
        assert_eq!(
            short_name("mcp__plugin_playwright_playwright__browser_click"),
            "browser_click"
        );
        assert_eq!(short_name("Bash"), "Bash");
    }

    /// A wall of text arrives whole. The phone is where the conversation gets
    /// read away from the desk, so a reply that stops under an ellipsis is a
    /// reply you have to go to the desk to finish.
    #[test]
    fn a_wall_of_text_arrives_whole() {
        let long = "x".repeat(40_000);
        let file = write_log(&[&format!(
            r#"{{"type":"user","message":{{"role":"user","content":"{long}"}}}}"#
        )]);

        let messages = read(file.path(), Provider::Claude, 5);
        assert_eq!(messages[0].text, long, "the message was cut");
        assert!(!messages[0].text.ends_with('…'));
    }

    /// Multi-byte text is not cut either — the old cap counted characters, so
    /// nothing here should be able to split one.
    #[test]
    fn a_long_message_of_wide_characters_survives_intact() {
        let long = "日本語のテキスト".repeat(500);
        let file = write_log(&[&format!(
            r#"{{"type":"user","message":{{"role":"user","content":"{long}"}}}}"#
        )]);

        let messages = read(file.path(), Provider::Claude, 5);
        assert_eq!(messages[0].text, long);
    }

    #[test]
    fn an_agy_transcript_reads_as_a_conversation() {
        let file = write_log(&[
            r#"{"type":"USER_INPUT","created_at":"2026-12-06T01:40:00Z","content":"<USER_REQUEST>\nfix agy resume\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nfoo\n</ADDITIONAL_METADATA>"}"#,
            r#"{"type":"PLANNER_RESPONSE","created_at":"2026-12-06T01:40:02Z","model":"gemini-4-neon-high","tool_calls":[{"name":"read_file","args":{"Path":"/repo/src/main.rs"}}]}"#,
            r#"{"type":"PLANNER_RESPONSE","created_at":"2026-12-06T01:40:05Z","model":"gemini-4-neon-high","content":"Done! agy now resumes properly."}"#,
        ]);

        let messages = read(file.path(), Provider::Agy, 20);
        assert_eq!(messages.len(), 3);
        assert_eq!(messages[0].role, Role::You);
        assert_eq!(messages[0].text, "fix agy resume");
        assert_eq!(messages[1].role, Role::Tool);
        assert_eq!(messages[1].text, "read_file");
        assert_eq!(messages[2].role, Role::Agent);
        assert_eq!(messages[2].text, "Done! agy now resumes properly.");
    }
}
