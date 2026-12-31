//! `workbench` CLI verbs used by agents (and humans) for agent-to-agent
//! comms. These are pure file readers/writers against the comms directory —
//! the running TUI does the live work (see `app::comms_tick`).

use crate::comms::{self, Directory, InboxMessage, Reply};
use crate::resolve::Scope;
use anyhow::{anyhow, bail, Context, Result};
use std::path::PathBuf;
use std::time::{Duration, Instant};

/// Identity of the calling process, from the env vars workbench injects at
/// PTY spawn (absent when run from a plain shell).
struct CallerCtx {
    workspace_id: String,
    session: Option<String>,
}

fn caller_ctx() -> Result<CallerCtx> {
    let session = std::env::var(comms::ENV_SESSION).ok();
    let workspace_id = match std::env::var(comms::ENV_WORKSPACE) {
        Ok(ws) => ws,
        Err(_) => {
            let cwd = std::env::current_dir()?;
            comms::find_workspace_for_cwd(&cwd)?
        }
    };
    Ok(CallerCtx {
        workspace_id,
        session,
    })
}

impl CallerCtx {
    /// Where a bare name is looked up first. The caller's own project, and
    /// never the caller itself.
    fn scope(&self) -> Scope {
        Scope {
            project_id: Some(self.workspace_id.clone()),
            exclude: self.session.clone(),
        }
    }
}

pub fn cmd_agents(all: bool) -> Result<()> {
    let ctx = caller_ctx()?;
    let directory = Directory::load()?;
    let roster = comms::load_roster(&ctx.workspace_id)?;
    println!(
        "workspace: {} ({})  updated: {}",
        roster.workspace_name, roster.workspace_path, roster.updated_at
    );
    if roster.agents.is_empty() {
        println!("no agent sessions");
    }
    for a in &roster.agents {
        let you = if Some(&a.id) == ctx.session.as_ref() {
            "  (you)"
        } else {
            ""
        };
        let alias = a
            .alias
            .as_deref()
            .map(|al| format!("  alias:{al}"))
            .unwrap_or_default();
        let consult = if a.supports_consult { "" } else { "  [no-consult]" };
        println!(
            "{}  {:<8}{}{}  branch:{}  {}{}  cwd:{}",
            a.id, a.provider, alias, you, a.branch, a.status, consult, a.cwd
        );
    }

    // Agents elsewhere are summarised rather than listed by default. This
    // output is read by a model on every turn it collaborates, and most turns
    // are about the project it is sitting in; a machine-wide dump would bury
    // the three peers that matter under twenty that do not.
    let elsewhere = directory.outside(&ctx.workspace_id);
    if !elsewhere.is_empty() {
        println!();
        if all {
            println!("in other projects:");
            let mut current = "";
            for entry in &elsewhere {
                if entry.workspace_name != current {
                    current = &entry.workspace_name;
                    println!("  {current}");
                }
                let alias = entry
                    .agent
                    .alias
                    .as_deref()
                    .map(|al| format!("  alias:{al}"))
                    .unwrap_or_default();
                let consult = if entry.agent.supports_consult {
                    ""
                } else {
                    "  [no-consult]"
                };
                println!(
                    "    {}  {:<8}{}  {}{}",
                    entry.agent.id, entry.agent.provider, alias, entry.agent.status, consult
                );
            }
        } else {
            // Named, not enumerated. A machine running a dozen projects would
            // otherwise spend a paragraph here on peers this turn is not about.
            let mut projects: Vec<&str> = elsewhere
                .iter()
                .map(|entry| entry.workspace_name.as_str())
                .collect();
            projects.dedup();
            const NAMED: usize = 4;
            let shown = projects.len().min(NAMED);
            let more = match projects.len() - shown {
                0 => String::new(),
                rest => format!(" and {rest} more"),
            };
            println!(
                "{} agent(s) in {} ({}{}) — workbench agents --all to list them",
                elsewhere.len(),
                if projects.len() == 1 {
                    "another project".to_string()
                } else {
                    format!("{} other projects", projects.len())
                },
                projects[..shown].join(", "),
                more
            );
        }
    }

    println!("\naddress a peer by id or alias (provider name works when unique):");
    println!("  workbench transcript <id> --lines 200");
    println!("  workbench ask <id> \"question\"");
    if !elsewhere.is_empty() {
        println!("a peer in another project needs its full id — a bare name means this project");
    }
    Ok(())
}

pub fn cmd_transcript(target: String, lines: usize, all: bool) -> Result<()> {
    let ctx = caller_ctx()?;
    let directory = Directory::load()?;
    let entry = directory
        .resolve(&target, &ctx.scope())
        .map_err(|e| anyhow!(e))?;
    let agent = &entry.agent;
    let Some(path) = agent.transcript.as_ref().map(PathBuf::from) else {
        bail!(
            "{} ({}) has no transcript — it is not a transcript-capable agent",
            agent.id,
            agent.provider
        );
    };
    let text = std::fs::read_to_string(&path).map_err(|_| {
        anyhow!(
            "no transcript exported yet for {} — it may not have completed a turn",
            agent.id
        )
    })?;
    if all {
        print!("{text}");
    } else {
        println!("{}", comms::tail_lines(&text, lines));
    }
    Ok(())
}

/// Structured-handoff prompt: research on agent handoffs shows a structured
/// payload (done/remaining/decisions/gotchas) beats both raw transcripts and
/// free-form summaries, and that the live author narrates its own work far
/// better than a reader inferring from logs.
const HANDOFF_PROMPT: &str = "Another agent is preparing to take over or build on your work in this \
workspace. Produce a structured handoff summary:\n\
1. Objective — what you were asked to do, in one or two sentences\n\
2. Completed — what is done and where (files, branches, commits)\n\
3. Remaining — concrete next steps, in order\n\
4. Key decisions — choices you made and WHY (including approaches you tried and rejected)\n\
5. Gotchas — surprises, fragile spots, anything a successor would waste time rediscovering\n\
Be concrete: real paths, real names. Skip process narration.";

pub fn cmd_handoff(target: String, wait: bool, timeout_secs: u64) -> Result<()> {
    cmd_ask(target, HANDOFF_PROMPT.to_string(), wait, timeout_secs)
}

pub fn cmd_ask(target: String, message: String, wait: bool, timeout_secs: u64) -> Result<()> {
    let ctx = caller_ctx()?;
    let Some(from) = ctx.session.clone() else {
        bail!(
            "`workbench ask` must run inside a workbench agent session ({} is not set)",
            comms::ENV_SESSION
        );
    };
    let directory = Directory::load()?;
    let entry = directory
        .resolve(&target, &ctx.scope())
        .map_err(|e| anyhow!(e))?;
    let agent = &entry.agent;
    if !agent.supports_consult {
        bail!(
            "{} ({}) does not support consults; read its files or transcript instead",
            agent.id,
            agent.provider
        );
    }
    if message.trim().is_empty() {
        bail!("empty message");
    }

    let ticket = comms::new_ticket();
    let msg = InboxMessage::Ask {
        ticket: ticket.clone(),
        from,
        to: agent.id.clone(),
        to_workspace: Some(entry.workspace_id.clone()),
        message,
        created_at: chrono::Utc::now().to_rfc3339(),
    };
    // Written to the ASKER's inbox even when the target is elsewhere: the
    // reply is written back beside it, which is the directory this process is
    // about to poll. Routing by the message's own `to_workspace` keeps the
    // waiting side ignorant of where the answer comes from.
    comms::write_inbox(&ctx.workspace_id, &msg)?;
    let elsewhere = if entry.workspace_id == ctx.workspace_id {
        String::new()
    } else {
        format!(" in project {}", entry.workspace_name)
    };
    println!(
        "queued consult {ticket} for {} ({}){elsewhere} — delivered when it is idle",
        agent.id, agent.provider
    );
    if wait {
        wait_for_reply(&ctx.workspace_id, &ticket, timeout_secs)
    } else {
        println!("collect with: workbench replies {ticket} --wait");
        Ok(())
    }
}

pub fn cmd_replies(ticket: String, wait: bool, timeout_secs: u64) -> Result<()> {
    let ctx = caller_ctx()?;
    if wait {
        wait_for_reply(&ctx.workspace_id, &ticket, timeout_secs)
    } else {
        match read_reply(&ctx.workspace_id, &ticket)? {
            Some(reply) => print_reply(&reply),
            None => println!("no reply yet for {ticket} (try --wait)"),
        }
        Ok(())
    }
}

pub fn cmd_alias(name: String) -> Result<()> {
    let ctx = caller_ctx()?;
    let Some(from) = ctx.session.clone() else {
        bail!(
            "`workbench alias` must run inside a workbench agent session ({} is not set)",
            comms::ENV_SESSION
        );
    };
    let ticket = comms::new_ticket();
    comms::write_inbox(
        &ctx.workspace_id,
        &InboxMessage::Alias {
            ticket: ticket.clone(),
            from,
            alias: name.clone(),
        },
    )?;
    // Aliases apply within a second; wait briefly to report the outcome.
    match poll_reply(&ctx.workspace_id, &ticket, Duration::from_secs(5))? {
        Some(reply) if reply.status == "answered" => println!("alias set: {name}"),
        Some(reply) => bail!(
            "alias rejected: {}",
            reply.reason.unwrap_or_else(|| "unknown reason".into())
        ),
        None => println!("alias request queued (is the workbench TUI running?)"),
    }
    Ok(())
}

fn read_reply(workspace_id: &str, ticket: &str) -> Result<Option<Reply>> {
    let path = comms::reply_path(workspace_id, ticket)?;
    match std::fs::read(&path) {
        Ok(bytes) => Ok(Some(serde_json::from_slice(&bytes)?)),
        Err(_) => Ok(None),
    }
}

fn poll_reply(workspace_id: &str, ticket: &str, timeout: Duration) -> Result<Option<Reply>> {
    let start = Instant::now();
    loop {
        if let Some(reply) = read_reply(workspace_id, ticket)? {
            return Ok(Some(reply));
        }
        if start.elapsed() > timeout {
            return Ok(None);
        }
        std::thread::sleep(Duration::from_millis(500));
    }
}

fn wait_for_reply(workspace_id: &str, ticket: &str, timeout_secs: u64) -> Result<()> {
    match poll_reply(workspace_id, ticket, Duration::from_secs(timeout_secs))? {
        Some(reply) => print_reply(&reply),
        None => bail!(
            "no reply to {ticket} within {timeout_secs}s — the peer may still be working; \
             check later with: workbench replies {ticket}"
        ),
    }
    Ok(())
}

fn print_reply(reply: &Reply) {
    match reply.status.as_str() {
        "answered" => {
            println!(
                "reply from {} (consult {}):\n",
                reply.to, reply.ticket
            );
            println!("{}", reply.reply.as_deref().unwrap_or(""));
        }
        status => {
            println!(
                "consult {} {}: {}",
                reply.ticket,
                status,
                reply.reason.as_deref().unwrap_or("")
            );
        }
    }
}

/// `workbench hook <event>` — called by the agent's own lifecycle hooks.
///
/// Two rules govern this verb. It must never fail the agent: a hook that exits
/// non-zero can interrupt a turn, so every error path here is swallowed and
/// the exit status is always success. And it must be quick — it runs inline
/// on events as frequent as every tool call, so it does one small read and one
/// atomic write, with no locking and no network.
pub fn cmd_hook(event: Option<&str>) {
    use std::io::Read;

    // The hook inherits its PTY's environment, which is how the event knows
    // whose it is. Outside a workbench-spawned agent there is nothing to
    // report against.
    let (Ok(workspace_id), Ok(session)) = (
        std::env::var(comms::ENV_WORKSPACE),
        std::env::var(comms::ENV_SESSION),
    ) else {
        return;
    };

    // Claude passes the event payload on stdin. Read it if it is there, but
    // never block waiting for a provider that sends nothing.
    let mut raw = String::new();
    let payload = if std::io::stdin().read_to_string(&mut raw).is_ok() && !raw.trim().is_empty() {
        serde_json::from_str::<serde_json::Value>(&raw).ok()
    } else {
        None
    };

    // Codex's hook command takes no arguments, so the event name arrives in
    // the payload instead; both providers put it in `hook_event_name`.
    let from_payload = payload
        .as_ref()
        .and_then(|p| p.get("hook_event_name"))
        .and_then(serde_json::Value::as_str);
    let Some(event) = event.or(from_payload) else {
        return;
    };

    if let Some(status) = crate::agent_status::interpret(event, payload.as_ref()) {
        let _ = crate::agent_status::record(&workspace_id, &session, &status);
    }
}

// ---------------------------------------------------------------------------
// Waiting on an agent (over the control socket)
// ---------------------------------------------------------------------------

/// What `wait` treats as "no longer working". An agent that stops to ask you
/// something has finished the turn as far as a script is concerned — and this
/// is the trap the default exists to avoid: `--state idle` alone would hang
/// forever on a permission prompt, because a blocked agent never becomes idle
/// until a human answers.
const SETTLED: &[&str] = &["idle", "blocked", "stopped"];

/// Exit code for "the state never arrived". Distinct from 1 so a script can
/// tell a timeout from a real failure — `wait || handle_timeout` is the whole
/// point of the command.
pub const EXIT_TIMEOUT: i32 = 3;

/// Block until an agent reaches one of `states`, then print what happened.
///
/// The ordering here is the only subtle part: subscribe *before* reading the
/// current state. The other way round, an agent that settles in the gap
/// between the read and the subscription is never reported, and the command
/// waits out its whole timeout on a condition that already came true.
pub fn cmd_wait(
    target: String,
    states: Option<String>,
    project: Option<String>,
    timeout_secs: u64,
    json_out: bool,
) -> Result<()> {
    use serde_json::{json, Value};

    let wanted: Vec<String> = match states.as_deref() {
        None => SETTLED.iter().map(|s| s.to_string()).collect(),
        Some(list) => {
            let states: Vec<String> = list
                .split(',')
                .map(|state| state.trim().to_lowercase())
                .filter(|state| !state.is_empty())
                .collect();
            if states.is_empty() {
                bail!("--state needs at least one state");
            }
            const KNOWN: &[&str] = &["idle", "working", "blocked", "stopped"];
            if let Some(unknown) = states.iter().find(|state| !KNOWN.contains(&state.as_str())) {
                bail!("unknown state `{unknown}` — expected one of {}", KNOWN.join(", "));
            }
            states
        }
    };

    let mut client = crate::control::Client::connect()?;

    // Subscribe first. See the note above: this order is what makes the
    // command race-free.
    client.subscribe()?;

    let agents = client.call("agents.list", json!({}))?;
    let agents = agents.as_array().cloned().unwrap_or_default();

    // The caller's own pane says which project it is in, which is what makes a
    // bare provider name usable — `wait codex` from inside a project means
    // that project's codex. `--project` says it outright, for a script run
    // from a plain shell where the environment cannot.
    let mut scope = crate::control::Scope::from_env();
    if let Some(name) = project.as_deref() {
        let projects = client.call("projects.list", json!({}))?;
        let projects = projects.as_array().cloned().unwrap_or_default();
        scope.project_id = Some(crate::control::resolve_project(&projects, name)?);
    }
    let agent = crate::control::resolve_agent(&agents, &target, &scope)?;

    let describe = |state: &str, waited: Duration| {
        if json_out {
            println!(
                "{}",
                json!({"agent": agent, "state": state, "waited_ms": waited.as_millis() as u64})
            );
        } else {
            println!("{agent} is {state} (after {:.1}s)", waited.as_secs_f64());
        }
    };

    let current = agents
        .iter()
        .find(|candidate| candidate.get("id").and_then(Value::as_str) == Some(agent.as_str()))
        .and_then(|candidate| candidate.get("status").and_then(Value::as_str))
        .unwrap_or("unknown")
        .to_string();
    if wanted.iter().any(|state| state == &current) {
        describe(&current, Duration::ZERO);
        return Ok(());
    }

    let started = Instant::now();
    let deadline = Duration::from_secs(timeout_secs);
    // Poll in slices rather than one long blocking read, so the deadline is
    // honoured even while events keep arriving for other agents.
    client.set_timeout(Some(Duration::from_millis(500)))?;

    while started.elapsed() < deadline {
        let Some(event) = client.next_event()? else {
            continue;
        };
        let name = event.get("event").and_then(Value::as_str).unwrap_or("");
        let data = event.get("data").cloned().unwrap_or(Value::Null);
        if data.get("agent").and_then(Value::as_str) != Some(agent.as_str()) {
            continue;
        }
        match name {
            "agent.status_changed" => {
                let to = data.get("to").and_then(Value::as_str).unwrap_or("unknown");
                if wanted.iter().any(|state| state == to) {
                    describe(to, started.elapsed());
                    return Ok(());
                }
            }
            // The agent went away. Waiting for a state it can no longer reach
            // would burn the whole timeout to report nothing useful.
            "agent.removed" => bail!("{agent} is gone"),
            _ => {}
        }
    }

    eprintln!(
        "{agent} did not reach {} within {timeout_secs}s",
        wanted.join(" or ")
    );
    std::process::exit(EXIT_TIMEOUT);
}


// ---- `workbench mem` and `workbench kill` ----------------------------------
//
// Both go through the control socket: the running TUI owns the processes and
// the sample, and a kill has to go through it so the pane and the roster
// agree the agent has stopped.

/// Every running agent on the machine with the memory it holds, largest first.
pub fn cmd_mem(json_out: bool) -> Result<()> {
    use serde_json::{json, Value};

    let mut client = crate::control::Client::connect()?;
    let agents = client.call("agents.list", json!({}))?;
    let mut agents: Vec<Value> = agents
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter(|agent| agent.get("memory_mb").and_then(Value::as_u64).is_some())
        .collect();
    let mb = |agent: &Value, key: &str| agent.get(key).and_then(Value::as_u64).unwrap_or(0);
    let text = |agent: &Value, key: &str| {
        agent
            .get(key)
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string()
    };
    agents.sort_by_key(|agent| std::cmp::Reverse(mb(agent, "memory_mb")));

    if json_out {
        let rows: Vec<Value> = agents
            .iter()
            .map(|agent| {
                json!({
                    "agent": text(agent, "id"),
                    "alias": agent.get("alias"),
                    "project": text(agent, "project"),
                    "provider": text(agent, "provider"),
                    "status": text(agent, "status"),
                    "memory_mb": mb(agent, "memory_mb"),
                    "own_mb": mb(agent, "memory_own_mb"),
                    "over_limit": agent.get("memory_over_ago").is_some_and(|v| !v.is_null()),
                })
            })
            .collect();
        println!("{}", Value::Array(rows));
        return Ok(());
    }

    if agents.is_empty() {
        println!("no running agents (or the first sample has not landed yet)");
        return Ok(());
    }
    let human = |mb: u64| crate::pty::memory::human(mb * 1024 * 1024);
    println!(
        "{:<8}  {:<20} {:<8} {:<8} {:>9} {:>9}",
        "AGENT", "PROJECT", "PROVIDER", "STATE", "MEMORY", "OWN"
    );
    for agent in &agents {
        let project: String = text(agent, "project").chars().take(20).collect();
        let alias = agent
            .get("alias")
            .and_then(Value::as_str)
            .map(|alias| format!("  “{alias}”"))
            .unwrap_or_default();
        let over = if agent.get("memory_over_ago").is_some_and(|v| !v.is_null()) {
            "  over limit"
        } else {
            ""
        };
        println!(
            "{:<8}  {:<20} {:<8} {:<8} {:>9} {:>9}{over}{alias}",
            text(agent, "id"),
            project,
            text(agent, "provider").to_lowercase(),
            text(agent, "status"),
            human(mb(agent, "memory_mb")),
            human(mb(agent, "memory_own_mb")),
        );
    }
    let total: u64 = agents.iter().map(|agent| mb(agent, "memory_mb")).sum();
    println!(
        "\ntotal {} across {} agent(s). MEMORY counts what an agent started; OWN is the agent alone.",
        human(total),
        agents.len()
    );
    println!("stop one with: workbench kill <agent>");
    Ok(())
}

/// Stop an agent and everything it started, the same as `x` in the Sessions
/// pane. Its conversation stays on disk.
pub fn cmd_kill(target: String, project: Option<String>) -> Result<()> {
    use serde_json::{json, Value};

    let mut client = crate::control::Client::connect()?;
    let agents = client.call("agents.list", json!({}))?;
    let agents = agents.as_array().cloned().unwrap_or_default();
    let mut scope = crate::control::Scope::from_env();
    if let Some(name) = project.as_deref() {
        let projects = client.call("projects.list", json!({}))?;
        let projects = projects.as_array().cloned().unwrap_or_default();
        scope.project_id = Some(crate::control::resolve_project(&projects, name)?);
    }
    let agent = crate::control::resolve_agent(&agents, &target, &scope)?;
    let found = agents
        .iter()
        .find(|candidate| candidate.get("id").and_then(Value::as_str) == Some(agent.as_str()));
    let project = found
        .and_then(|found| found.get("project").and_then(Value::as_str))
        .unwrap_or("?")
        .to_string();
    let memory = found
        .and_then(|found| found.get("memory_mb").and_then(Value::as_u64))
        .map(|mb| format!(", {}", crate::pty::memory::human(mb * 1024 * 1024)))
        .unwrap_or_default();

    let mut params = json!({"agent": agent});
    if let Ok(from) = std::env::var(comms::ENV_SESSION) {
        params["from"] = json!(from);
    }
    client.call("agent.kill", params)?;
    println!("stopping {agent} ({project}{memory})");
    Ok(())
}

// ---- `workbench jobs` ------------------------------------------------------
//
// Everything but `run` is a file reader or writer against the repository, so
// it works with no TUI running — `report` in particular is called by an agent
// that may outlive the workbench that started it.

/// Where the project is: `--project` as a path or a name the running
/// workbench knows, else the pane's own workspace, else the nearest manifest
/// above the current directory. Says what it tried when nothing fits.
fn jobs_root(project: Option<&str>) -> Result<PathBuf> {
    if let Some(project) = project {
        let path = PathBuf::from(project);
        if path.is_dir() {
            return crate::jobs::find_root(&path.canonicalize()?)
                .ok_or_else(|| anyhow!("no {} in or above {project}", crate::jobs::MANIFEST));
        }
        let mut client = crate::control::Client::connect()
            .map_err(|err| anyhow!("`{project}` is not a directory, and {err}"))?;
        let projects = client.call("projects.list", serde_json::json!({}))?;
        let projects = projects.as_array().cloned().unwrap_or_default();
        let wanted = projects
            .iter()
            .find(|p| p.get("name").and_then(|n| n.as_str()).is_some_and(|n| n.eq_ignore_ascii_case(project)))
            .and_then(|p| p.get("path").and_then(|v| v.as_str()))
            .ok_or_else(|| anyhow!("workbench has no project named `{project}`"))?;
        return Ok(PathBuf::from(wanted));
    }
    if let Ok(workspace_id) = std::env::var(comms::ENV_WORKSPACE) {
        if let Ok(roster) = comms::load_roster(&workspace_id) {
            let path = PathBuf::from(&roster.workspace_path);
            if path.join(crate::jobs::MANIFEST).is_file() {
                return Ok(path);
            }
        }
    }
    let cwd = std::env::current_dir()?;
    crate::jobs::find_root(&cwd).ok_or_else(|| {
        anyhow!(
            "no {} in or above {} — run `workbench jobs init` there, or pass --project",
            crate::jobs::MANIFEST,
            cwd.display()
        )
    })
}

fn jobs_project(root: &std::path::Path) -> Result<crate::jobs::ProjectJobs> {
    let project = crate::jobs::load(root)
        .ok_or_else(|| anyhow!("no {} in {}", crate::jobs::MANIFEST, root.display()))?;
    if let Some(Err(error)) = &project.manifest {
        bail!("{}: {error}", crate::jobs::MANIFEST);
    }
    Ok(project)
}

fn describe_run(run: &crate::jobs::RunRecord) -> String {
    let mut line = format!(
        "{}  {:<10} {} on {}",
        run.started_utc.format("%Y-%m-%d %H:%M"),
        run.status.label(),
        run.by.user,
        run.by.host
    );
    if let Some(summary) = &run.summary {
        line.push_str("\n    ");
        line.push_str(summary.trim());
    }
    if let Some(artifacts) = &run.artifacts {
        line.push_str(&format!("\n    artifacts: {artifacts}"));
    }
    for lesson in &run.lessons {
        line.push_str(&format!("\n    lesson: {lesson}"));
    }
    line
}

pub fn cmd_jobs_list(project: Option<String>, json: bool) -> Result<()> {
    let root = jobs_root(project.as_deref())?;
    let project = jobs_project(&root)?;
    let now = chrono::Utc::now();
    if json {
        let rows: Vec<serde_json::Value> = project
            .jobs()
            .iter()
            .map(|job| {
                let last = project.last_run(&job.id);
                serde_json::json!({
                    "id": job.id,
                    "title": job.title,
                    "description": job.description,
                    "agent": job.agent,
                    "every": job.every.map(crate::jobs::manifest::describe_every),
                    "due": project.due(job, now),
                    "last": last,
                })
            })
            .collect();
        println!("{}", serde_json::to_string_pretty(&rows)?);
        return Ok(());
    }
    println!("{}  ({})", root.display(), crate::jobs::MANIFEST);
    if project.jobs().is_empty() {
        println!("no jobs");
    }
    for job in project.jobs() {
        let every = job
            .every
            .map(|e| format!("every {}", crate::jobs::manifest::describe_every(e)))
            .unwrap_or_else(|| "on demand".into());
        let due = if project.due(job, now) { "  DUE" } else { "" };
        println!("{:<28} {:<36} {every}{due}", job.id, job.title);
        match project.last_run(&job.id) {
            None => println!("{:<28} last: never", ""),
            Some(run) => println!(
                "{:<28} last: {} {} by {}",
                "",
                run.started_utc.format("%Y-%m-%d %H:%M"),
                run.status.label(),
                run.by.user
            ),
        }
    }
    Ok(())
}

pub fn cmd_jobs_history(id: String, limit: usize, json: bool, project: Option<String>) -> Result<()> {
    let root = jobs_root(project.as_deref())?;
    let project = jobs_project(&root)?;
    if project.job(&id).is_none() {
        bail!("no job `{id}` in {}", crate::jobs::MANIFEST);
    }
    let mut runs = crate::jobs::history::read(&root, &project.history_dir(), &id);
    runs.reverse();
    runs.truncate(limit);
    if json {
        println!("{}", serde_json::to_string_pretty(&runs)?);
        return Ok(());
    }
    if runs.is_empty() {
        println!("{id}: never run");
    }
    for run in &runs {
        println!("{}", describe_run(run));
    }
    if let Some(lessons) = project.lessons.get(&id) {
        println!("\n{}", lessons.trim_end());
    }
    Ok(())
}

pub fn cmd_jobs_run(id: String, project: Option<String>) -> Result<()> {
    use serde_json::json;
    let mut client = crate::control::Client::connect()?;
    // The TUI resolves the project by id or name; from a pane, the pane's own.
    let project = match project {
        Some(project) => project,
        None => std::env::var(comms::ENV_WORKSPACE).map_err(|_| {
            anyhow!("not inside a workbench pane: say which project with --project <name>")
        })?,
    };
    let reply = client.call("jobs.run", json!({"project": project, "job": id}))?;
    if reply.get("accepted").and_then(|v| v.as_bool()) == Some(true) {
        println!("asked workbench to run `{id}` in {project}");
    } else {
        println!("{reply}");
    }
    Ok(())
}

pub struct JobReport {
    pub status: String,
    pub summary: String,
    pub artifacts: Option<String>,
    pub lessons: Vec<String>,
    pub run: Option<String>,
    pub project: Option<String>,
}

pub fn cmd_jobs_report(report: JobReport) -> Result<()> {
    use crate::jobs::{history, RunStatus};
    let status = RunStatus::parse(&report.status)
        .filter(|s| !matches!(s, RunStatus::Running))
        .ok_or_else(|| anyhow!("--status must be completed, partial, blocked or failed"))?;
    if report.summary.trim().is_empty() {
        bail!("--summary must say what happened");
    }
    let run_id = report
        .run
        .or_else(|| std::env::var(crate::jobs::ENV_RUN).ok())
        .filter(|id| !id.trim().is_empty())
        .ok_or_else(|| {
            anyhow!(
                "which run? pass --run <id>, or run this from the job's own pane where ${} is set",
                crate::jobs::ENV_RUN
            )
        })?;
    let root = jobs_root(report.project.as_deref())?;
    let project = jobs_project(&root)?;
    let history_dir = project.history_dir();
    // The job is whichever ledger holds the run; the environment is a hint.
    let job_id = std::env::var(crate::jobs::ENV_JOB)
        .ok()
        .filter(|id| history::find(&root, &history_dir, id, &run_id).is_some())
        .or_else(|| {
            project
                .jobs()
                .iter()
                .map(|job| job.id.clone())
                .find(|id| history::find(&root, &history_dir, id, &run_id).is_some())
        })
        .ok_or_else(|| anyhow!("no run `{run_id}` in any ledger under {}", history_dir.display()))?;
    let latest = history::find(&root, &history_dir, &job_id, &run_id).expect("found above");
    let mut closed = crate::jobs::close_record(&latest, status);
    closed.summary = Some(report.summary.trim().to_string());
    if let Some(artifacts) = report.artifacts.map(|a| a.trim().to_string()).filter(|a| !a.is_empty()) {
        closed.artifacts = Some(artifacts);
    }
    let lessons: Vec<String> = report
        .lessons
        .iter()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect();
    closed.lessons.extend(lessons.iter().cloned());
    let path = history::append(&root, &history_dir, &closed)?;
    for lesson in &lessons {
        history::append_lesson(&root, &job_id, lesson)?;
    }
    println!(
        "recorded {} as {} in {}",
        run_id,
        status.label(),
        path.strip_prefix(&root).unwrap_or(&path).display()
    );
    if !lessons.is_empty() {
        println!(
            "added {} lesson(s) to {}",
            lessons.len(),
            crate::jobs::lessons_path(&root, &job_id)
                .strip_prefix(&root)
                .map(|p| p.display().to_string())
                .unwrap_or_default()
        );
    }
    if latest.status != RunStatus::Running {
        println!(
            "note: the run was already {}; this report supersedes it",
            latest.status.label()
        );
    }
    Ok(())
}

pub fn cmd_jobs_init(path: Option<PathBuf>) -> Result<()> {
    let root = match path {
        Some(path) => path,
        None => std::env::current_dir()?,
    };
    let written = crate::jobs::init(&root)?;
    for path in &written {
        println!("wrote {}", path.strip_prefix(&root).unwrap_or(path).display());
    }
    println!(
        "next: edit {} (the example job is a placeholder), then open the project in workbench and press F4",
        crate::jobs::MANIFEST
    );
    Ok(())
}

/// `workbench words`: bring the counts up to date, then print the top words.
pub fn cmd_words(
    filter: crate::words::Filter,
    (hide, unhide): (Vec<String>, Vec<String>),
    top: usize,
    json_out: bool,
) -> Result<()> {
    use std::io::Write;

    let path = crate::words::db_path()?;
    let mut shown = false;
    crate::words::scan(&path, |done, of| {
        // The first scan reads every transcript and takes minutes; later
        // ones read only what was appended and finish before this shows.
        if of > 64 << 20 && !json_out {
            eprint!(
                "\rreading transcripts: {:>3}% of {}",
                done * 100 / of.max(1),
                crate::pty::memory::human(of)
            );
            let _ = std::io::stderr().flush();
            shown = true;
        }
    })?;
    if shown {
        eprintln!();
    }

    let connection = crate::words::open(&path)?;
    crate::words::set_hidden(&connection, &hide, true)?;
    crate::words::set_hidden(&connection, &unhide, false)?;
    let cloud = crate::words::query(&connection, &filter, top)?;
    if json_out {
        println!("{}", serde_json::to_string(&cloud)?);
        return Ok(());
    }
    let width = cloud.words.iter().map(|(w, _)| w.len()).max().unwrap_or(4);
    for (word, n) in &cloud.words {
        println!("{word:<width$}  {n}");
    }
    println!("\n{} words in all, stop words included.", cloud.total);
    if !cloud.hidden.is_empty() {
        println!("{} words hidden (--unhide to show one again).", cloud.hidden.len());
    }

    let config = crate::config::user_config::load_user_config();
    if !config.remote_token.is_empty() {
        if let Some(ip) = crate::remote::tailscale_addr() {
            println!(
                "Cloud: http://{ip}:{}/words?t={}",
                config.remote_port, config.remote_token
            );
        }
    }
    Ok(())
}

/// `workbench usage`: what is left of each agent subscription.
pub fn cmd_usage(refresh: bool, json_out: bool) -> Result<()> {
    let reports = crate::usage::read_all(refresh);
    if json_out {
        println!("{}", serde_json::to_string(&reports)?);
    } else {
        print!("{}", crate::usage::render(&reports, chrono::Utc::now()));
    }
    if reports.iter().all(|r| r.limits.is_empty()) {
        bail!("no provider gave a usage reading");
    }
    Ok(())
}

/// `workbench prune-sessions`: count what is new, then delete the
/// transcripts that are old, counted and not resumed by any agent.
pub fn cmd_prune_sessions(days: u64, yes: bool) -> Result<()> {
    use crate::pty::memory::human;

    let path = crate::words::db_path()?;
    eprintln!("Counting new words first…");
    crate::words::scan(&path, |_, _| {})?;
    let plan = crate::words::prune::plan(&path, std::time::Duration::from_secs(days * 86400))?;

    for (provider, label) in [("anthropic", "Claude"), ("openai", "Codex")] {
        let (n, bytes) = plan.bytes(provider);
        println!("{label:<7} {n:>5} sessions  {:>9}", human(bytes));
    }
    println!(
        "Kept although older than {days} days: {} that agents resume, {} open, {} not yet counted.",
        plan.kept_resumed, plan.kept_open, plan.kept_unread
    );
    if plan.delete.is_empty() {
        return Ok(());
    }
    if !yes {
        println!("Nothing deleted. Run again with --yes to delete these.");
        return Ok(());
    }
    let (n, bytes) = crate::words::prune::delete(&plan);
    println!("Deleted {n} sessions, {}.", human(bytes));
    Ok(())
}

/// `workbench machines`: each configured Mac, whether it answers, and its
/// agents, with the `<machine>~<agent>` address that reaches each one.
pub fn cmd_machines(json_out: bool) -> Result<()> {
    use crate::remote::transfer;
    let machines = crate::config::user_config::load_user_config().machines;
    if machines.is_empty() && !json_out {
        println!("No other Macs are connected. Press Add a Mac in the Workbench app's sidebar.");
        return Ok(());
    }
    let mut rows = Vec::new();
    for machine in &machines {
        let remote = match transfer::connect(&machine.name) {
            Ok(remote) => remote,
            Err(err) if json_out => {
                rows.push(serde_json::json!({
                    "machine": machine.name,
                    "error": format!("{err:#}"),
                }));
                continue;
            }
            Err(err) => {
                println!(
                    "{}  {}\n  not reachable: {err:#}",
                    machine.name, machine.url
                );
                continue;
            }
        };
        if json_out {
            let agents: Vec<_> = remote
                .agents
                .iter()
                .map(|a| {
                    serde_json::json!({
                        "address": format!("{}~{}", machine.name, a.id),
                        "alias": a.alias,
                        "provider": a.provider,
                        "project": a.project,
                        "status": a.status,
                    })
                })
                .collect();
            rows.push(serde_json::json!({ "machine": machine.name, "agents": agents }));
            continue;
        }
        println!("{}  {}", machine.name, machine.url);
        if remote.agents.is_empty() {
            println!("  no agents");
        }
        for agent in &remote.agents {
            let alias = agent
                .alias
                .as_ref()
                .map(|a| format!("  “{a}”"))
                .unwrap_or_default();
            println!(
                "  {:<16} {:<20} {:<9} {:<8}{alias}",
                format!("{}~{}", machine.name, agent.id),
                agent.project.chars().take(20).collect::<String>(),
                agent.provider.to_lowercase(),
                agent.status,
            );
        }
    }
    if json_out {
        println!("{}", serde_json::Value::Array(rows));
    } else {
        println!("\nsend files: workbench send <machine> <files…> [--to <agent>]");
        println!("copy either way: workbench copy <machine>:<path> .");
        println!("ask an agent there: workbench ask <machine>~<agent> \"…\" --wait");
    }
    Ok(())
}

/// Run a copy with a line on the terminal that says how far it is.
fn with_progress<T>(
    run: impl FnOnce(&mut dyn FnMut(crate::remote::transfer::Progress)) -> Result<T>,
) -> Result<T> {
    use crate::remote::transfer::human_bytes;
    use std::io::{IsTerminal, Write};
    let live = std::io::stderr().is_terminal();
    let mut shown: Option<Instant> = None;
    let done = run(&mut |p| {
        let due = shown.is_none_or(|at| at.elapsed() >= Duration::from_millis(250));
        if live && (due || p.sent == p.total) {
            shown = Some(Instant::now());
            eprint!(
                "\r\x1b[2K{}  {} of {}",
                p.name,
                human_bytes(p.sent),
                human_bytes(p.total)
            );
            let _ = std::io::stderr().flush();
        }
    });
    if live {
        eprint!("\r\x1b[2K");
    }
    done
}

/// `mbp6:~/x` → `("mbp6", "~/x")`; a path on this Mac has an empty name.
fn place<'a>(text: &'a str, machines: &[String]) -> (&'a str, &'a str) {
    match text.split_once(':') {
        Some((name, path)) if machines.iter().any(|m| m == name) => (name, path),
        _ => ("", text),
    }
}

/// `workbench copy`: files and folders between any two Macs.
pub fn cmd_copy(paths: &[String]) -> Result<()> {
    use crate::remote::transfer::{human_bytes, Copying};
    let machines: Vec<String> = crate::config::user_config::load_user_config()
        .machines
        .into_iter()
        .map(|m| m.name)
        .collect();
    let (target, sources) = paths.split_last().context("copy what, and where to?")?;
    let (to, into) = place(target, &machines);
    let from = place(&sources[0], &machines).0;
    if sources.iter().any(|s| place(s, &machines).0 != from) {
        bail!("copy from one Mac at a time");
    }
    if from == to {
        // Most likely a name that is not connected, which reads as a path.
        bail!(
            "name another Mac, as in `mbp6:~/file`. Connected: {}",
            if machines.is_empty() {
                "none".to_string()
            } else {
                machines.join(", ")
            }
        );
    }
    if !to.is_empty() && !into.is_empty() {
        bail!("files land in the Workbench Inbox on {to}; write just `{to}:`");
    }
    let here = std::env::current_dir()?;
    let sources: Vec<String> = sources
        .iter()
        .map(|source| match place(source, &machines) {
            ("", path) if !path.starts_with('~') => here.join(path).to_string_lossy().into_owned(),
            (_, path) => path.to_string(),
        })
        .collect();
    let into = if to.is_empty() {
        let folder = match into {
            path if path.starts_with('~') => crate::remote::share::expand(path)?,
            path => here.join(path),
        };
        if !folder.is_dir() {
            bail!("{} is not a folder", folder.display());
        }
        Some(folder.canonicalize()?)
    } else {
        None
    };
    let copying = Copying {
        from,
        paths: &sources,
        to,
        into: into.as_deref(),
        stop: &Default::default(),
    };
    let sent = with_progress(|progress| copying.run(progress))?;
    println!(
        "copied {} ({}) to {}{}",
        crate::repos::count(sent.paths.len(), "file"),
        human_bytes(sent.bytes),
        if to.is_empty() {
            String::new()
        } else {
            format!("{to}:")
        },
        match sent.paths.as_slice() {
            [one] => one,
            _ => &sent.folder,
        }
    );
    Ok(())
}

/// `workbench sync`: the same projects on all your Macs, through GitHub.
pub fn cmd_sync(names: &[String], all: bool, status: bool, make_main: bool) -> Result<()> {
    use crate::remote::sync;
    if make_main {
        if crate::daemon::running_info().is_some() {
            let wait = Duration::from_secs(10);
            crate::daemon::call_daemon_cmd("repos.make_main", serde_json::json!({}), wait)
                .context("Workbench needs a restart to know this")?;
        } else {
            let mut config = crate::config::user_config::load_user_config();
            config.sync_main_since = chrono::Utc::now().timestamp().max(1) as u64;
            crate::config::user_config::save_user_config(&config)?;
        }
        println!("this is the main Mac now; the others follow its projects");
        return Ok(());
    }
    let seen = sync::overview(status);
    let called = |mac: &str| match mac {
        "" => "this Mac".to_string(),
        name => name.to_string(),
    };
    for mac in &seen.macs {
        if let Some(error) = &mac.error {
            eprintln!("{}: {error}", called(&mac.name));
        }
    }
    let here = std::env::current_dir()?.canonicalize()?;
    let is_here = |project: &sync::Project| {
        project.copies.iter().any(|copy| {
            let repo = copy.repo.as_ref().filter(|_| copy.mac.is_empty());
            repo.is_some_and(|repo| here.starts_with(&repo.path))
        })
    };
    for name in names {
        if !seen.projects.iter().any(|p| p.name == *name) {
            bail!("no project {name} that is on GitHub and open in Workbench");
        }
    }
    let inside = seen.projects.iter().any(is_here);
    let everything = all || (status && names.is_empty() && !inside);
    let chosen: Vec<&sync::Project> = seen
        .projects
        .iter()
        .filter(|p| match names {
            _ if everything => true,
            [] => is_here(p),
            names => names.contains(&p.name),
        })
        .collect();
    if chosen.is_empty() {
        bail!("name a project, or use --all");
    }
    if !status && !seen.macs.iter().any(|m| m.main) {
        bail!("no main Mac yet: run `workbench sync --make-main` on the one the others follow");
    }
    let mut stuck = false;
    for project in chosen {
        println!("{}", project.name);
        if status {
            for copy in &project.copies {
                println!("  {:<10} {}", called(&copy.mac), copy.text);
            }
            continue;
        }
        match sync::sync_project(project) {
            Ok(steps) => {
                for step in steps {
                    stuck |= step.outcome.result == "blocked";
                    let mark = if step.outcome.result == "blocked" {
                        "left alone: "
                    } else {
                        ""
                    };
                    println!("  {:<10} {mark}{}", called(&step.mac), step.outcome.text);
                }
            }
            Err(err) => {
                stuck = true;
                println!("  {err:#}");
            }
        }
    }
    if stuck {
        std::process::exit(1);
    }
    Ok(())
}

/// `workbench send`: push files to another Mac, and tell an agent there.
pub fn cmd_send(
    machine: &str,
    paths: &[PathBuf],
    to: Option<&str>,
    note: Option<&str>,
) -> Result<()> {
    use crate::remote::transfer::{self, human_bytes};
    let remote = transfer::connect(machine)?;
    // Find the agent before the upload, so a wrong name costs nothing.
    let agent = match to {
        Some(query) => Some(remote.agent(query)?.id.clone()),
        None => None,
    };
    let sent = with_progress(|progress| remote.send_files(paths, progress))?;
    let count = sent.paths.len();
    println!(
        "sent {count} file{} ({}) to {machine}: {}",
        if count == 1 { "" } else { "s" },
        human_bytes(sent.bytes),
        if count == 1 {
            &sent.paths[0]
        } else {
            &sent.folder
        }
    );
    if let Some(agent) = agent {
        remote.tell(&agent, &transfer::notice(&sent, note))?;
        println!("told {machine}~{agent} where they are");
    }
    Ok(())
}

/// `workbench ask <machine>~<agent>`: put the question in front of an agent
/// on another Mac, and with `--wait` print what it answers. An agent there
/// is not a consult peer — there is no ticket — so the answer is its own
/// words once it stops working.
pub fn cmd_ask_remote(
    machine: &str,
    target: &str,
    message: &str,
    wait: bool,
    timeout_secs: u64,
) -> Result<()> {
    use crate::remote::transfer;
    if message.trim().is_empty() {
        bail!("empty message");
    }
    let remote = transfer::connect(machine)?;
    let agent = remote.agent(target)?.clone();
    let before = transfer::mark(&remote.read_agent(&agent.id)?);
    remote.tell(&agent.id, message)?;
    let address = format!("{machine}~{}", agent.id);
    if !wait {
        println!("delivered to {address}; its answer shows in the Machines window (F10)");
        return Ok(());
    }
    let deadline = Instant::now() + Duration::from_secs(timeout_secs);
    while Instant::now() < deadline {
        std::thread::sleep(Duration::from_secs(2));
        let now = remote.read_agent(&agent.id)?;
        if let Some(answer) = transfer::answer_after(&now, &before, message) {
            println!("{answer}");
            return Ok(());
        }
        if now.status == "blocked" || now.prompt.is_some() {
            bail!(
                "{address} stopped on a question only a person at {machine} can answer{}",
                now.reason.map(|r| format!(": {r}")).unwrap_or_default()
            );
        }
        if now.status == "stopped" {
            bail!("{address} stopped before it answered");
        }
    }
    eprintln!("no answer from {address} within {timeout_secs}s");
    std::process::exit(EXIT_TIMEOUT);
}

/// `workbench capture [target] [--format text|vt] [--unwrap] [--trim] [--lines N] [--json]`
pub fn cmd_capture(
    target: Option<String>,
    format: String,
    unwrap: bool,
    trim: bool,
    lines: Option<usize>,
    json_out: bool,
) -> Result<()> {
    let resolved_target = target.or_else(|| std::env::var(comms::ENV_SESSION).ok());
    let val = crate::daemon::call_daemon_cmd(
        "session.capture",
        serde_json::json!({
            "target": resolved_target,
            "format": format,
            "unwrap": unwrap,
            "trim": trim,
            "lines": lines,
        }),
        Duration::from_secs(5),
    )?;
    if json_out {
        println!("{}", serde_json::to_string_pretty(&val)?);
    } else if let Some(content) = val.get("content").and_then(serde_json::Value::as_str) {
        print!("{content}");
        if !content.is_empty() && !content.ends_with('\n') {
            println!();
        }
    }
    Ok(())
}

/// `workbench type <target> <text> [--enter] [--bracketed] [--json]`
pub fn cmd_type(
    target: String,
    text: String,
    enter: bool,
    bracketed: bool,
    json_out: bool,
) -> Result<()> {
    let val = crate::daemon::call_daemon_cmd(
        "session.send",
        serde_json::json!({
            "target": target,
            "text": text,
            "enter": enter,
            "bracketed": bracketed,
        }),
        Duration::from_secs(5),
    )?;
    if json_out {
        println!("{}", serde_json::to_string_pretty(&val)?);
    } else {
        let bytes = val.get("bytes").and_then(serde_json::Value::as_u64).unwrap_or(0);
        println!("sent {bytes} bytes to {target}");
    }
    Ok(())
}

/// `workbench run [--split right|below] [--wait] [--timeout N] [--cwd DIR] [--name NAME] [--json] -- <cmd...>`
pub fn cmd_run(
    split: Option<String>,
    wait: bool,
    timeout_secs: u64,
    cwd: Option<PathBuf>,
    name: Option<String>,
    json_out: bool,
    command: Vec<String>,
) -> Result<()> {
    let raw_cmd = if command.len() == 1 {
        command[0].clone()
    } else {
        command
            .iter()
            .map(|arg| crate::resume::shell_quote(arg))
            .collect::<Vec<_>>()
            .join(" ")
    };

    let workdir = match cwd {
        Some(dir) => dir,
        None => std::env::current_dir()?,
    };

    let sentinel_path = wait.then(|| {
        std::env::temp_dir().join(format!("workbench-run-{}.exit", uuid::Uuid::new_v4()))
    });

    let effective_cmd = if let Some(ref sentinel) = sentinel_path {
        let quoted = crate::resume::shell_quote(&sentinel.display().to_string());
        format!("( {raw_cmd} ); __wb_ec=$?; printf '%s\\n' \"$__wb_ec\" > {quoted}")
    } else {
        raw_cmd.clone()
    };

    let val = crate::daemon::call_daemon_cmd(
        "session.run",
        serde_json::json!({
            "command": effective_cmd,
            "split": split,
            "cwd": workdir.display().to_string(),
            "name": name,
        }),
        Duration::from_secs(5),
    )?;

    let session_id = val
        .get("session_id")
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default()
        .to_string();
    let short_id = val
        .get("short_id")
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default()
        .to_string();

    if !wait {
        if json_out {
            println!("{}", serde_json::to_string_pretty(&val)?);
        } else {
            println!("started `{raw_cmd}` in terminal {short_id} ({session_id})");
        }
        return Ok(());
    }

    let sentinel = sentinel_path.expect("sentinel present when wait=true");
    let deadline = Instant::now() + Duration::from_secs(timeout_secs);
    let mut exit_code: Option<i32> = None;

    while Instant::now() < deadline {
        if let Ok(raw) = std::fs::read_to_string(&sentinel) {
            if let Ok(code) = raw.trim().parse::<i32>() {
                exit_code = Some(code);
                break;
            }
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let _ = std::fs::remove_file(&sentinel);

    let captured = crate::daemon::call_daemon_cmd(
        "session.capture",
        serde_json::json!({
            "session_id": session_id,
            "format": "text",
            "trim": true,
        }),
        Duration::from_secs(5),
    )
    .ok()
    .and_then(|v| v.get("content").and_then(serde_json::Value::as_str).map(str::to_string))
    .unwrap_or_default();

    let Some(code) = exit_code else {
        if json_out {
            println!(
                "{}",
                serde_json::to_string_pretty(&serde_json::json!({
                    "session_id": session_id,
                    "short_id": short_id,
                    "timed_out": true,
                    "output": captured,
                }))?
            );
        } else {
            eprintln!("command timed out after {timeout_secs}s in terminal {short_id}");
            if !captured.is_empty() {
                println!("{captured}");
            }
        }
        std::process::exit(EXIT_TIMEOUT);
    };

    if json_out {
        println!(
            "{}",
            serde_json::to_string_pretty(&serde_json::json!({
                "session_id": session_id,
                "short_id": short_id,
                "exit_code": code,
                "output": captured,
            }))?
        );
    } else if !captured.is_empty() {
        print!("{captured}");
        if !captured.ends_with('\n') {
            println!();
        }
    }

    if code != 0 {
        std::process::exit(code);
    }
    Ok(())
}

#[cfg(test)]
mod jobs_tests {
    use super::*;
    use crate::jobs::{self, history, RunStatus};

    fn project() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        jobs::init(dir.path()).unwrap();
        dir
    }

    fn running_line(root: &std::path::Path, run_id: &str) {
        let project = jobs::load(root).unwrap();
        let job = project.job("example-check").unwrap().clone();
        let record = jobs::start_record(root, &job, run_id, "claude", None);
        history::append(root, &project.history_dir(), &record).unwrap();
    }

    #[test]
    fn report_without_a_run_id_names_both_ways_to_give_one() {
        let dir = project();
        std::env::remove_var(jobs::ENV_RUN);
        let err = cmd_jobs_report(JobReport {
            status: "completed".into(),
            summary: "fine".into(),
            artifacts: None,
            lessons: vec![],
            run: None,
            project: Some(dir.path().display().to_string()),
        })
        .unwrap_err()
        .to_string();
        assert!(err.contains("--run") && err.contains(jobs::ENV_RUN), "{err}");
    }

    #[test]
    fn report_rejects_a_status_the_ledger_does_not_take_from_an_agent() {
        let dir = project();
        running_line(dir.path(), "r1");
        for status in ["running", "great", ""] {
            let err = cmd_jobs_report(JobReport {
                status: status.into(),
                summary: "fine".into(),
                artifacts: None,
                lessons: vec![],
                run: Some("r1".into()),
                project: Some(dir.path().display().to_string()),
            })
            .unwrap_err()
            .to_string();
            assert!(err.contains("--status"), "{status:?}: {err}");
        }
    }

    #[test]
    fn report_closes_the_run_and_files_the_lessons_and_history_reads_it_back() {
        let dir = project();
        let root = dir.path();
        running_line(root, "r1");
        cmd_jobs_report(JobReport {
            status: "partial".into(),
            summary: "  Two of three videos; the third timed out.  ".into(),
            artifacts: Some("ops/runs/r1".into()),
            lessons: vec!["Open comments twice".into(), " ".into()],
            run: Some("r1".into()),
            project: Some(root.display().to_string()),
        })
        .unwrap();
        let project = jobs::load(root).unwrap();
        let run = project.last_run("example-check").unwrap();
        assert_eq!(run.status, RunStatus::Partial);
        assert_eq!(run.summary.as_deref(), Some("Two of three videos; the third timed out."));
        assert_eq!(run.artifacts.as_deref(), Some("ops/runs/r1"));
        assert_eq!(run.lessons, vec!["Open comments twice".to_string()]);
        assert!(run.ended_utc.is_some());
        assert!(project.lessons["example-check"].contains("- 20"));
        assert!(project.lessons["example-check"].trim_end().ends_with("Open comments twice"));
        cmd_jobs_history("example-check".into(), 5, false, Some(root.display().to_string())).unwrap();
        cmd_jobs_list(Some(root.display().to_string()), true).unwrap();
        let err = cmd_jobs_history("nope".into(), 5, false, Some(root.display().to_string()))
            .unwrap_err()
            .to_string();
        assert!(err.contains("`nope`"), "{err}");
    }

    #[test]
    fn the_run_id_can_come_from_the_environment_and_names_the_job_itself() {
        let dir = project();
        let root = dir.path();
        running_line(root, "r-env");
        std::env::set_var(jobs::ENV_RUN, "r-env");
        std::env::set_var(jobs::ENV_JOB, "not-this-job");
        let result = cmd_jobs_report(JobReport {
            status: "done".into(),
            summary: "ok".into(),
            artifacts: None,
            lessons: vec![],
            run: None,
            project: Some(root.display().to_string()),
        });
        std::env::remove_var(jobs::ENV_RUN);
        std::env::remove_var(jobs::ENV_JOB);
        result.unwrap();
        let project = jobs::load(root).unwrap();
        assert_eq!(project.last_run("example-check").unwrap().status, RunStatus::Completed);
    }

    #[test]
    fn the_project_is_found_from_a_subdirectory_and_a_path_without_a_manifest_says_so() {
        let dir = project();
        let sub = dir.path().join("ops/deep");
        std::fs::create_dir_all(&sub).unwrap();
        assert_eq!(
            jobs_root(Some(sub.to_str().unwrap())).unwrap(),
            dir.path().canonicalize().unwrap()
        );
        let bare = tempfile::tempdir().unwrap();
        let err = jobs_root(Some(bare.path().to_str().unwrap())).unwrap_err().to_string();
        assert!(err.contains(jobs::MANIFEST), "{err}");
    }
}
