//! `workbench hub`: the scheduled jobs on all your Macs, from a terminal.

use crate::remote::hub::{self, Hub, Job};
use crate::remote::transfer::{human_bytes, Copying};
use crate::remote::{peers, share};
use anyhow::{bail, Context, Result};
use chrono::{DateTime, Local};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::{atomic::AtomicBool, Arc};

#[derive(clap::Subcommand)]
pub enum HubCmd {
    /// Every job on every Mac (the default)
    List {
        /// Paused jobs too
        #[arg(long)]
        all: bool,
        /// Only one project's: its name, or a folder such as `.`
        #[arg(long)]
        project: Option<String>,
        #[arg(long)]
        json: bool,
    },
    /// What a job's latest run wrote, or an earlier one's
    Log {
        job: String,
        /// Which, as `workbench hub runs` numbers them
        #[arg(long)]
        run: Option<usize>,
    },
    /// How a job's runs went: its last month, and the latest one by one
    Runs {
        job: String,
        /// Only those that failed
        #[arg(long)]
        failed: bool,
        /// How many to list
        #[arg(short = 'n', long, default_value_t = 20)]
        count: usize,
    },
    /// Open an agent to find out why a job fails and fix it, on the Mac and in
    /// the project the job belongs to
    Fix {
        job: String,
        /// claude, codex, …
        #[arg(long)]
        agent: Option<String>,
    },
    /// Run a job now, on the Mac that has it
    Run { job: String },
    /// Stop a job from being started on schedule
    Pause { job: String },
    /// Undo `pause`
    Resume { job: String },
    /// The files a job has written
    Files { job: String },
    /// Copy one of those files, or a folder of them, to this Mac
    Get {
        job: String,
        /// As `workbench hub files` names it
        file: String,
        /// Where to
        #[arg(default_value = ".")]
        folder: PathBuf,
    },
    /// Give a job to another Mac, with its data. Nothing changes unless that
    /// Mac has all it needs
    Move {
        job: String,
        /// The other Mac, or `here`
        to: String,
        /// Only look whether it could
        #[arg(long)]
        check: bool,
        /// Who had it, to finish a move that stopped halfway
        #[arg(long)]
        from: Option<String>,
    },
    /// Read from a Mac's hub, as in `api bob '/api/kb/search?q=film'`
    Api {
        /// A Mac, or `here`
        mac: String,
        path: String,
    },
}

pub fn run(cmd: Option<HubCmd>) -> Result<()> {
    let cmd = cmd.unwrap_or(HubCmd::List {
        all: false,
        project: None,
        json: false,
    });
    match cmd {
        HubCmd::List { all, project, json } => list(all, project.as_deref(), json),
        HubCmd::Log { job, run } => log(&job, run),
        HubCmd::Runs { job, failed, count } => runs(&job, failed, count),
        HubCmd::Fix { job, agent } => fix(&job, agent.as_deref()),
        HubCmd::Run { job } => act(&job, "run", "started"),
        HubCmd::Pause { job } => act(&job, "pause", "paused"),
        HubCmd::Resume { job } => act(&job, "resume", "resumed"),
        HubCmd::Files { job } => files(&job),
        HubCmd::Get { job, file, folder } => get(&job, &file, folder),
        HubCmd::Move {
            job,
            to,
            check,
            from,
        } => hand_over(&job, &to, from.as_deref(), check),
        HubCmd::Api { mac, path } => {
            let mac = if mac == "here" { "" } else { &mac };
            let answer = hub::call(mac, "GET", &path, &Value::Null)?;
            println!("{}", serde_json::to_string_pretty(&answer)?);
            Ok(())
        }
    }
}

/// The job and its Mac, which must answer now.
fn live(wanted: &str) -> Result<(Hub, Job)> {
    let seen = hub::overview();
    let (hub, job) = hub::find(&seen, wanted)?;
    if let Some(error) = &hub.error {
        bail!("{} is on {}: {error}", job.name, hub.called());
    }
    Ok((hub.clone(), job.clone()))
}

fn when(at: Option<&str>) -> String {
    let Some(at) = at.and_then(|at| DateTime::parse_from_rfc3339(at).ok()) else {
        return "never".into();
    };
    let at = at.with_timezone(&Local);
    let format = if at.date_naive() == Local::now().date_naive() {
        "%H:%M"
    } else {
        "%b %-d %H:%M"
    };
    at.format(format).to_string()
}

/// How it stands in a few words, and whether that needs someone.
fn standing(job: &Job) -> (String, bool) {
    let last = job.last_run.as_ref();
    if !job.enabled {
        ("paused".into(), false)
    } else if let Some(problem) = &job.problem {
        (format!("cannot run: {problem}"), true)
    } else if job.running {
        ("running".into(), false)
    } else if job.failures > 0 {
        let since = match &job.last_success {
            Some(at) => format!("last worked {}", when(Some(at))),
            None => "never worked".into(),
        };
        (format!("failed {}x, {since}", job.failures), true)
    } else if job.missed.is_some() {
        (format!("missed {}", when(job.missed.as_deref())), true)
    } else {
        let status = last.and_then(|run| run.status.clone());
        (status.unwrap_or_else(|| "not run yet".into()), false)
    }
}

/// The project someone means by a name or a folder; empty is the hub's own jobs.
fn project(wanted: &str) -> Result<String> {
    let folder = std::path::absolute(wanted)?;
    let folder = folder.canonicalize().unwrap_or(folder);
    if (wanted.contains('/') || wanted.starts_with('.')) && folder.is_dir() {
        return hub::project_in(&folder).context("that folder has no name");
    }
    Ok(wanted.to_string())
}

fn list(all: bool, only: Option<&str>, json: bool) -> Result<()> {
    let only = only.map(project).transpose()?;
    let mut seen = hub::overview();
    if let Some(only) = &only {
        for summary in seen.hubs.iter_mut().filter_map(|hub| hub.summary.as_mut()) {
            summary
                .jobs
                .retain(|job| job.project.as_deref().unwrap_or("").eq_ignore_ascii_case(only));
        }
        if seen.hubs.iter().flat_map(|hub| &hub.summary).all(|s| s.jobs.is_empty()) && !json {
            let name = if only.is_empty() { "the hub itself" } else { only };
            println!("No Mac has a scheduled job for {name}.\n");
        }
    }
    if json {
        println!("{}", serde_json::to_string_pretty(&seen)?);
        return Ok(());
    }
    for hub in &seen.hubs {
        let Some(summary) = &hub.summary else {
            println!("{}: {}\n", hub.called(), hub.error.as_deref().unwrap_or("no answer"));
            continue;
        };
        let state = match &hub.error {
            Some(error) => format!("as of {}; {error}", when(Some(&summary.at))),
            None if summary.heartbeat.alive => "running".into(),
            None => format!(
                "its heartbeat is not running, last at {}",
                when(summary.heartbeat.at.as_deref())
            ),
        };
        println!("{} — {state}", hub.called());
        for job in summary.jobs.iter().filter(|job| all || job.enabled) {
            let (text, bad) = standing(job);
            let last = job.last_run.as_ref().and_then(|run| run.start.as_deref());
            println!(
                "  {} {:<34} {:<24} last {:<13} next {:<13} {text}",
                if bad { "!" } else { " " },
                job.called(),
                job.schedule,
                when(last),
                job.next_run.as_deref().map_or("-".into(), |at| when(Some(at))),
            );
        }
        let paused = summary.jobs.iter().filter(|job| !job.enabled).count();
        if paused > 0 && !all {
            println!("    and {paused} paused (--all)");
        }
        for error in &summary.errors {
            println!("  ! {error}");
        }
        println!();
    }
    for conflict in &seen.conflicts {
        println!("! {conflict}");
    }
    Ok(())
}

fn act(job: &str, action: &str, done: &str) -> Result<()> {
    let (hub, job) = live(job)?;
    hub::act(&hub.mac, &job.slug, action)?;
    println!("{done} {} on {}", job.name, hub.called());
    Ok(())
}

fn history(hub: &Hub, job: &Job) -> Result<hub::History> {
    Ok(serde_json::from_value(hub::history(&hub.mac, &job.slug)?)?)
}

fn runs(job: &str, failed: bool, count: usize) -> Result<()> {
    let (hub, job) = live(job)?;
    let past = history(&hub, &job)?;
    println!("{} on {}", job.called(), hub.called());
    let (ok, bad) = past.days.iter().fold((0, 0), |(ok, bad), d| (ok + d.ok, bad + d.failed));
    println!("last {} days: {ok} worked, {bad} failed\n", past.days.len());
    for day in past.days.iter().rev().filter(|day| day.ok + day.failed > 0).take(14) {
        println!("  {}  {:>4} worked {:>4} failed", day.day, day.ok, day.failed);
    }
    println!();
    let wanted = |run: &hub::Run| !failed || run.failed();
    for (at, run) in past.runs.iter().enumerate().filter(|(_, run)| wanted(run)).take(count) {
        println!(
            "  {:>3}  {:<13} {:<8} {:>7}  {}",
            at + 1,
            when(run.start.as_deref()),
            run.status.as_deref().unwrap_or("unknown"),
            run.duration_sec.map_or("-".into(), |s| format!("{s:.1}s")),
            run.detail.as_deref().unwrap_or_default(),
        );
    }
    println!("\nworkbench hub log {} --run <number> shows what one wrote", job.name);
    Ok(())
}

fn fix(job: &str, agent: Option<&str>) -> Result<()> {
    let (hub, job) = live(job)?;
    let fixer = hub::fix(&hub.mac, &job.slug, agent)?;
    let id: String = fixer.session_id.chars().take(8).collect();
    let id = if hub.mac.is_empty() { id } else { format!("{}~{id}", hub.mac) };
    let doing = if fixer.already { "is already on it" } else { "is on it" };
    println!("{id} on {} {doing}: {}", hub.called(), job.name);
    Ok(())
}

fn log(job: &str, run: Option<usize>) -> Result<()> {
    let (hub, job) = live(job)?;
    let at = match run {
        Some(number) => {
            let runs = history(&hub, &job)?.runs;
            let run = number.checked_sub(1).and_then(|at| runs.get(at));
            let run = run.with_context(|| format!("{} has no run {number}", job.name))?;
            Some(run.log_offset.zip(run.log_bytes).context("that run's output was not kept")?)
        }
        None => {
            let run = job.last_run.as_ref().filter(|_| !job.running);
            run.and_then(|run| run.log_offset.zip(run.log_bytes))
        }
    };
    let answer = hub::log(&hub.mac, &job.slug, at)?;
    println!("{}", answer.get("text").and_then(Value::as_str).unwrap_or_default());
    Ok(())
}

fn listing(hub: &Hub, job: &Job) -> Result<(String, Vec<(String, u64)>)> {
    let path = format!("/api/jobs/{}/files", peers::encode(&job.slug));
    let answer = hub::call(&hub.mac, "GET", &path, &Value::Null)?;
    let dir = answer.get("dir").and_then(Value::as_str).context("unreadable answer")?;
    let files = answer.get("files").and_then(Value::as_array);
    let files = files.into_iter().flatten().filter_map(|file| {
        let size = file.get("size").and_then(Value::as_u64)?;
        Some((file.get("path")?.as_str()?.to_string(), size))
    });
    Ok((dir.to_string(), files.collect()))
}

fn files(job: &str) -> Result<()> {
    let (hub, job) = live(job)?;
    let (dir, files) = listing(&hub, &job)?;
    println!("{}:{dir}", hub.called());
    for (path, size) in files {
        println!("  {:>9}  {path}", human_bytes(size));
    }
    Ok(())
}

fn get(job: &str, file: &str, folder: PathBuf) -> Result<()> {
    let (hub, job) = live(job)?;
    let (dir, files) = listing(&hub, &job)?;
    let inside = format!("{}/", file.trim_end_matches('/'));
    if !files.iter().any(|(path, _)| path == file || path.starts_with(&inside)) {
        bail!("{} has no file {file}; `workbench hub files {}` lists them", job.name, job.name);
    }
    let path = format!("{dir}/{}", file.trim_end_matches('/'));
    if hub.mac.is_empty() {
        println!("it is on this Mac: {path}");
        return Ok(());
    }
    let folder = share::expand(&std::path::absolute(folder)?.to_string_lossy())?;
    if !folder.is_dir() {
        bail!("{} is not a folder", folder.display());
    }
    let sent = Copying {
        from: &hub.mac,
        paths: &[path],
        to: "",
        into: Some(&folder),
        stop: &Arc::new(AtomicBool::new(false)),
    }
    .run(&mut |_| {})?;
    for path in &sent.paths {
        println!("{path}");
    }
    Ok(())
}

fn hand_over(job: &str, to: &str, from: Option<&str>, check: bool) -> Result<()> {
    let done = hub::move_job(job, to, from, check)?;
    for look in &done.checks {
        let detail = match look.detail.as_str() {
            "" => String::new(),
            detail => format!(" — {detail}"),
        };
        println!("{} {}{detail}", if look.ok { "ok " } else { "NO " }, look.what);
    }
    if done.moved {
        println!("{} moved from {} to {}", done.job, done.from, done.to);
    } else if done.checks.iter().any(|look| !look.ok) {
        bail!("{} is not ready; {} stays on {}", done.to, done.job, done.from);
    } else {
        println!("{} could run on {}; nothing was changed", done.job, done.to);
    }
    Ok(())
}
