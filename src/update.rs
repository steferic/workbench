//! `workbench update`: put the newest published Workbench in place and restart
//! it, here or on your other Macs, with nobody at the keyboard.
//!
//! The work is done by a process of its own (`--worker`), since the agent that
//! asked lives inside the Workbench that is about to stop:
//!
//! ```text
//! build a clean copy of origin/main   everything keeps running
//! wait until no agent is mid-turn     (`--now` skips this)
//! close the window, stop the daemon
//! swap the files, start, check        else put the old ones back and start those
//! reopen what was running             and tell whoever was cut off to carry on
//! ```
//!
//! Another Mac can only ask for this one thing, with the token the Macs share.
//! It cannot say what to build: that is the repository this was built from.

use crate::daemon;
use crate::remote::{peers, share, sync};
use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::ffi::OsString;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// A Mac that is never quiet keeps the old version rather than an old build
/// that restarts it days later.
const PATIENCE: Duration = Duration::from_secs(12 * 3600);
const LOOK_EVERY: Duration = Duration::from_secs(5);
const KEEP_BACKUPS: usize = 3;
const HELPERS: [&str; 3] = ["workbench", "wbhook", "wbport"];

#[derive(Debug, clap::Args)]
pub struct Args {
    /// Which of your other Macs; none means this one
    macs: Vec<String>,
    /// Every Mac, this one last
    #[arg(long, conflicts_with = "macs")]
    all: bool,
    /// Do not wait for agents to finish their turn. They are told to carry on
    #[arg(long)]
    now: bool,
    /// Restart even if this is the newest version already
    #[arg(long)]
    force: bool,
    /// Only say how the last update went or is going
    #[arg(long)]
    status: bool,
    #[arg(long, hide = true)]
    worker: bool,
    /// The agent session to tell when it is done
    #[arg(long, hide = true)]
    tell: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Ask {
    pub now: bool,
    pub force: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Status {
    /// "building" | "waiting" | "restarting" | "done" | "current" | "failed"
    pub state: String,
    pub detail: String,
    pub commit: Option<String>,
    pub at: String,
    pub pid: u32,
    /// Terminals whose command was typed by hand, which a restart cannot repeat.
    pub lost: Vec<String>,
}

impl Status {
    fn busy(&self) -> bool {
        matches!(self.state.as_str(), "building" | "waiting" | "restarting") && alive(self.pid)
    }

    fn line(&self) -> String {
        let died = matches!(self.state.as_str(), "building" | "waiting" | "restarting")
            && !alive(self.pid);
        let mut line = match self.state.as_str() {
            "" => "never updated with `workbench update`".to_string(),
            state if died => format!("stopped while {state}: {}", self.detail),
            state => format!("{state}: {}", self.detail),
        };
        if !self.at.is_empty() {
            line += &format!(" ({})", self.at);
        }
        for lost in &self.lost {
            line += &format!("\n  start again by hand: {lost}");
        }
        line
    }
}

fn alive(pid: u32) -> bool {
    // SAFETY: signal 0 only asks whether the process exists.
    pid > 1 && unsafe { libc::kill(pid as libc::pid_t, 0) } == 0
}

fn home() -> Result<PathBuf> {
    dirs::home_dir().context("no home folder")
}

fn room() -> Result<PathBuf> {
    let root = home()?.join(".workbench/update");
    std::fs::create_dir_all(&root)?;
    Ok(root)
}

pub fn status() -> Result<Status> {
    let path = room()?.join("status.json");
    Ok(std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default())
}

// ---------------------------------------------------------------------------
// Asking
// ---------------------------------------------------------------------------

pub fn cli(args: Args) -> Result<()> {
    let ask = Ask { now: args.now, force: args.force };
    if args.worker {
        return work(&ask, args.tell.as_deref());
    }
    let others = crate::config::user_config::load_user_config().machines;
    let macs = if args.all { others.into_iter().map(|m| m.name).collect() } else { args.macs };
    let here = args.all || macs.is_empty();
    let mut failed = false;
    for mac in &macs {
        let answer = if args.status { ask_mac(mac, "GET", &ask) } else { ask_mac(mac, "POST", &ask) };
        match answer {
            Ok(status) => println!("{mac}: {}", status.line()),
            Err(err) => {
                failed = true;
                println!("{mac}: {err:#}");
            }
        }
    }
    if here {
        let status = if args.status {
            status()?
        } else {
            start(&ask, std::env::var(crate::comms::ENV_SESSION).ok())?
        };
        println!("this Mac: {}", status.line());
    }
    if !args.status {
        println!(
            "It builds first, then restarts {}. `workbench update --status{}` says how it goes.",
            if ask.now { "at once" } else { "when no agent is mid-turn" },
            if args.all { " --all".into() } else { macs.iter().map(|m| format!(" {m}")).collect::<String>() },
        );
    }
    if failed {
        bail!("not every Mac could be asked");
    }
    Ok(())
}

fn ask_mac(mac: &str, method: &str, ask: &Ask) -> Result<Status> {
    let config = sync::machine(mac)?;
    let url = format!("{}?t={}", share::UPDATE, peers::encode(&config.token));
    let body = serde_json::to_vec(ask)?;
    let wait = Duration::from_secs(15);
    let answer = peers::request_within(&config.url, method, &url, &[], Some(&body), wait)
        .context("could not reach it; it may be restarting")?;
    match answer.status {
        200 => serde_json::from_str(&answer.text()).context("unreadable answer"),
        404 => bail!("its Workbench is from before `workbench update`; update it once by hand"),
        code => bail!("{} ({code})", answer.text()),
    }
}

/// Start the worker, apart from whoever asked.
pub fn start(ask: &Ask, tell: Option<String>) -> Result<Status> {
    if !cfg!(target_os = "macos") {
        bail!("`workbench update` is for Macs; elsewhere, build and restart by hand");
    }
    let now = status()?;
    if now.busy() {
        return Ok(now);
    }
    let log = std::fs::File::create(room()?.join("update.log"))?;
    let mut cmd = Command::new(std::env::current_exe()?);
    cmd.args(["update", "--worker"]);
    if ask.now {
        cmd.arg("--now");
    }
    if ask.force {
        cmd.arg("--force");
    }
    if let Some(session) = tell {
        cmd.args(["--tell", &session]);
    }
    // Workbench ends whatever carries an agent's mark when that agent stops,
    // and this has to outlive every agent.
    cmd.env_remove(crate::pty::ENV_OWNER);
    cmd.stdin(Stdio::null()).stdout(log.try_clone()?).stderr(log);
    detach(&mut cmd);
    let child = cmd.spawn().context("start the update")?;
    let status = Status {
        state: "building".into(),
        detail: "getting the newest version".into(),
        at: stamp(),
        pid: child.id(),
        ..Default::default()
    };
    note(&status)?;
    // Reaped when it ends, or it would look alive to this process for ever.
    std::thread::spawn(move || {
        let mut child = child;
        let _ = child.wait();
    });
    Ok(status)
}

/// Its own session, so that closing the terminal it came from leaves it alone.
fn detach(cmd: &mut Command) {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // SAFETY: setsid is async-signal-safe and touches no memory.
        unsafe {
            cmd.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }
    }
}

fn stamp() -> String {
    chrono::Local::now().format("%b %-d %H:%M").to_string()
}

fn note(status: &Status) -> Result<()> {
    crate::comms::write_atomic(&room()?.join("status.json"), &serde_json::to_vec_pretty(status)?)
}

// ---------------------------------------------------------------------------
// Doing
// ---------------------------------------------------------------------------

struct Progress(Status);

impl Progress {
    fn say(&mut self, state: &str, detail: impl Into<String>) {
        self.0.state = state.into();
        self.0.detail = detail.into();
        self.0.at = stamp();
        println!("{} {}: {}", self.0.at, state, self.0.detail);
        let _ = std::io::stdout().flush();
        let _ = note(&self.0);
    }
}

fn work(ask: &Ask, tell: Option<&str>) -> Result<()> {
    let mut progress = Progress(Status { pid: std::process::id(), ..Default::default() });
    let outcome = update(ask, tell, &mut progress);
    if let Err(err) = &outcome {
        progress.say("failed", format!("{err:#}"));
    }
    // Whoever asked may be waiting; the others were told on the way.
    if let Some(session) = tell {
        let line = format!(
            "[Workbench] The update you started is over. {}. Tell the user, then carry on.",
            progress.0.line()
        );
        if let Some(id) = full_id(session) {
            tell_agent(&id, &line);
        }
    }
    outcome
}

fn update(ask: &Ask, tell: Option<&str>, progress: &mut Progress) -> Result<()> {
    progress.say("building", "getting the newest version");
    let source = room()?.join("source");
    let commit = fetch(&source)?;
    progress.0.commit = Some(commit.clone());
    if !ask.force && daemon::running_info().is_some_and(|info| info.commit.as_deref() == Some(&commit)) {
        progress.say("current", format!("{commit} is running already"));
        return Ok(());
    }
    progress.say("building", commit.clone());
    let built = build(&source, &commit)?;

    let started = Instant::now();
    let mut quiet = 0;
    while !ask.now && daemon::running_info().is_some() {
        let busy = mid_turn()?;
        quiet = if busy.is_empty() { quiet + 1 } else { 0 };
        // Twice, as an agent is briefly idle between two queued tasks.
        if quiet == 2 {
            break;
        }
        if started.elapsed() > PATIENCE {
            bail!("agents were busy for 12 hours, so it did not restart; `--now` would");
        }
        let detail = format!("{commit} is built; {} mid-turn", busy.join(", "));
        if !busy.is_empty() && progress.0.detail != detail {
            progress.say("waiting", detail);
        }
        std::thread::sleep(LOOK_EVERY);
    }
    restart(&built, &commit, tell, progress)
}

/// A clone of its own, so no checkout you work in is touched or built.
fn fetch(source: &Path) -> Result<String> {
    let url = std::env::var("WORKBENCH_UPDATE_REPO")
        .unwrap_or_else(|_| env!("CARGO_PKG_REPOSITORY").to_string());
    if !source.join(".git").is_dir() {
        run("git", &["clone", "--quiet", "--branch", "main", &url, &source.to_string_lossy()], None)?;
    }
    run("git", &["fetch", "--quiet", &url, "main"], Some(source))?;
    run("git", &["reset", "--quiet", "--hard", "FETCH_HEAD"], Some(source))?;
    // The sounds are in Git LFS. Without it a build succeeds, with the small
    // text files that stand for them inside instead.
    run("git", &["lfs", "version"], None)
        .context("this Mac needs Git LFS: `brew install git-lfs`")?;
    // `--skip-repo` leaves hooks alone. They may live in one folder for every
    // repository on this Mac, and nothing is ever pushed from here.
    run("git", &["lfs", "install", "--local", "--skip-repo"], Some(source))?;
    run("git", &["lfs", "pull"], Some(source))?;
    let out = Command::new("git").args(["rev-parse", "--short=9", "HEAD"]).current_dir(source).output()?;
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

fn run(program: &str, args: &[&str], dir: Option<&Path>) -> Result<()> {
    let mut cmd = Command::new(program);
    // LFS files are fetched once, by name, in `fetch`.
    cmd.env("GIT_LFS_SKIP_SMUDGE", "1");
    cmd.args(args).stdin(Stdio::null()).env("PATH", tool_path()?);
    if let Some(dir) = dir {
        cmd.current_dir(dir);
    }
    let status = cmd.status().with_context(|| format!("run {program}"))?;
    if !status.success() {
        bail!("`{program} {}` failed; see ~/.workbench/update/update.log", args.first().unwrap_or(&""));
    }
    Ok(())
}

/// Build the app with the command line and its helpers inside it, so the two
/// can never be of different versions.
fn build(source: &Path, commit: &str) -> Result<PathBuf> {
    let desktop = source.join("workbench-desktop");
    // A login shell knows where this Mac keeps cargo and node.
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    for (dir, step) in [
        (source, "cargo build --release --bins"),
        (desktop.as_path(), "npm ci --no-audit --no-fund"),
        (desktop.as_path(), "npx tauri build --bundles app"),
    ] {
        println!("$ {step}");
        let mut cmd = Command::new(&shell);
        crate::pty::sanitize_std_command_env(&mut cmd);
        cmd.args(["-l", "-c", step])
            .current_dir(dir)
            .env("WORKBENCH_COMMIT", commit)
            .env("PATH", tool_path()?)
            .env_remove("CARGO_TARGET_DIR")
            .stdin(Stdio::null());
        if !cmd.status()?.success() {
            bail!("`{step}` failed, so nothing was changed; see ~/.workbench/update/update.log");
        }
    }
    let app = desktop.join("src-tauri/target/release/bundle/macos/Workbench.app");
    let inside = app.join("Contents/MacOS");
    for name in HELPERS {
        std::fs::copy(source.join("target/release").join(name), inside.join(name))
            .with_context(|| format!("put {name} in the app"))?;
    }
    let says = Command::new(inside.join("workbench")).arg("--version").output()?;
    if !says.status.success() {
        bail!("the new version does not start, so nothing was changed");
    }
    Ok(app)
}

fn tool_path() -> Result<OsString> {
    let home = home()?;
    let mut dirs: Vec<PathBuf> =
        std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect();
    dirs.extend([
        home.join(".cargo/bin"),
        home.join(".local/share/mise/shims"),
        "/opt/homebrew/bin".into(),
        "/usr/local/bin".into(),
    ]);
    Ok(std::env::join_paths(dirs)?)
}

// --- who is running --------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
struct Session {
    id: String,
    name: String,
    agent: bool,
    /// A terminal that Workbench can start again with the same command.
    repeats: bool,
}

/// Everything that is open now, from what the daemon saves as it goes.
fn open_sessions(state: &Value) -> Vec<Session> {
    let lists = state.get("sessions").and_then(Value::as_object);
    let all = lists.into_iter().flat_map(|m| m.values()).filter_map(Value::as_array).flatten();
    all.filter(|s| s.get("status").and_then(Value::as_str) == Some("Running"))
        // A helper's run cannot be picked up again, only started anew.
        .filter(|s| s.get("helper_run").is_none_or(Value::is_null))
        .filter_map(|s| {
            let text = |key: &str| s.get(key).and_then(Value::as_str).filter(|t| !t.is_empty());
            let kind = s.get("agent_type")?;
            let terminal = kind.get("Terminal").and_then(Value::as_str);
            Some(Session {
                id: text("id")?.to_string(),
                name: text("alias").or(terminal).or(kind.as_str()).unwrap_or("agent").to_string(),
                agent: terminal.is_none(),
                repeats: text("start_command").is_some()
                    || s.get("resume_hint").is_some_and(|hint| !hint.is_null()),
            })
        })
        .collect()
}

fn saved_state() -> Value {
    dirs::config_dir()
        .and_then(|dir| std::fs::read(dir.join("workbench/state.json")).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or(Value::Null)
}

fn full_id(short: &str) -> Option<String> {
    open_sessions(&saved_state()).into_iter().map(|s| s.id).find(|id| id.starts_with(short))
}

/// Each agent's short id, name and status.
fn agents() -> Result<Vec<(String, String, String)>> {
    let mut client = crate::control::Client::connect()?;
    client.set_timeout(Some(Duration::from_secs(10)))?;
    let answer = client.call("agents.list", json!({}))?;
    let list = answer.as_array().or_else(|| answer.get("agents")?.as_array()).cloned();
    Ok(list
        .context("unreadable list of agents")?
        .iter()
        .map(|a| {
            let text = |key: &str| a.get(key).and_then(Value::as_str).unwrap_or_default().to_string();
            let name = match text("alias") {
                alias if alias.is_empty() => format!("{} in {}", text("provider"), text("project")),
                alias => alias,
            };
            (text("id"), name, text("status"))
        })
        .collect())
}

/// Agents that are working now. Whoever asked is waited for too: its turn ends
/// by itself, as the work is not done by it.
fn mid_turn() -> Result<Vec<String>> {
    Ok(agents()?.into_iter().filter(|(_, _, s)| s == "working").map(|(_, name, _)| name).collect())
}

fn tell_agent(id: &str, text: &str) {
    // The agent's own queue, which waits until it has started and is free.
    let params = json!({ "session_id": id, "text": text });
    if let Err(err) = daemon::call_daemon_cmd("todo.add", params, Duration::from_secs(10)) {
        println!("could not tell {id}: {err:#}");
    }
}

// --- the restart -----------------------------------------------------------

/// Files swapped for new ones, and how to undo that.
#[derive(Default)]
struct Swapped(Vec<(PathBuf, Option<PathBuf>)>);

impl Swapped {
    /// Put `new` at `place`. Moved, never written over: the old file may be
    /// running, and macOS kills a program whose file changes under it.
    fn swap(&mut self, new: &Path, place: &Path, backup: &Path) -> Result<()> {
        let parent = place.parent().context("no folder to install in")?;
        std::fs::create_dir_all(parent)?;
        let name = place.file_name().context("nothing to install")?.to_string_lossy().to_string();
        let staged = parent.join(format!(".{name}.new"));
        discard(&staged)?;
        run("cp", &["-Rp", &new.to_string_lossy(), &staged.to_string_lossy()], None)?;
        let old = if place.symlink_metadata().is_ok() {
            let kept = backup.join(format!("{}-{name}", self.0.len()));
            std::fs::rename(place, &kept)
                .with_context(|| format!("move {} aside", place.display()))?;
            Some(kept)
        } else {
            None
        };
        self.0.push((place.to_path_buf(), old));
        std::fs::rename(&staged, place).with_context(|| format!("install {}", place.display()))
    }

    fn undo(&mut self) -> Result<()> {
        for (place, old) in self.0.drain(..).rev() {
            discard(&place)?;
            if let Some(old) = old {
                std::fs::rename(&old, &place)
                    .with_context(|| format!("put {} back", place.display()))?;
            }
        }
        Ok(())
    }
}

fn discard(path: &Path) -> Result<()> {
    match path.symlink_metadata() {
        Ok(meta) if meta.is_dir() => std::fs::remove_dir_all(path)?,
        Ok(_) => std::fs::remove_file(path)?,
        Err(_) => {}
    }
    Ok(())
}

fn restart(new: &Path, commit: &str, tell: Option<&str>, progress: &mut Progress) -> Result<()> {
    let old = daemon::running_info();
    let windows = old.as_ref().map(|info| windows_of(info.port)).unwrap_or_default();
    // An installed app before one run from a checkout, which cannot be reopened.
    let window = windows.iter().find(|(_, exe)| bundle_of(exe).is_some()).or(windows.first());
    let bundle = window.and_then(|(_, exe)| bundle_of(exe));
    let place = match bundle {
        Some(app) => app,
        None => app_folder()?,
    };
    let sessions = if old.is_some() { open_sessions(&saved_state()) } else { Vec::new() };
    let cut_off: Vec<String> = match &old {
        Some(_) => agents()
            .unwrap_or_default()
            .into_iter()
            .filter(|(id, _, status)| {
                // The one that asked hears how it went instead.
                matches!(status.as_str(), "working" | "blocked")
                    && !tell.is_some_and(|asked| asked.starts_with(id.as_str()))
            })
            .map(|(id, ..)| id)
            .collect(),
        None => Vec::new(),
    };
    let setting = old.as_ref().and_then(|info| environment_of(info.pid));
    let old_exe = old.as_ref().and_then(|info| exe_of(info.pid));
    let backup = room()?.join(format!("backup-{}", chrono::Local::now().format("%Y%m%d-%H%M%S")));
    std::fs::create_dir_all(&backup)?;

    progress.say("restarting", commit);
    for (pid, exe) in &windows {
        println!("closing {}", exe.display());
        end(*pid, Duration::from_secs(8));
    }
    if let Some(info) = &old {
        daemon::stop_daemon().ok();
        if !gone(info.pid, Duration::from_secs(40)) {
            end(info.pid, Duration::from_secs(10));
        }
        if alive(info.pid) {
            open_window(window.map(|(_, exe)| exe.as_path()));
            bail!("the running Workbench would not stop, so nothing was changed");
        }
    }

    let mut swapped = Swapped::default();
    let inside = place.join("Contents/MacOS/workbench");
    let outcome = (|| {
        swapped.swap(new, &place, &backup)?;
        for cli in command_lines()? {
            swapped.swap(&new.join("Contents/MacOS/workbench"), &cli, &backup)?;
        }
        if old.is_some() {
            begin(&inside, setting.as_deref())?;
            let info = daemon::running_info().context("it did not start")?;
            if info.commit.as_deref() != Some(commit) {
                bail!("another version started");
            }
        }
        Ok(())
    })();
    if let Err(err) = outcome {
        println!("putting the old version back: {err:#}");
        if let Some(info) = daemon::running_info() {
            daemon::stop_daemon().ok();
            gone(info.pid, Duration::from_secs(20));
        }
        swapped.undo()?;
        if let Some(exe) = &old_exe {
            begin(exe, setting.as_deref()).context("the old version did not start again either")?;
        }
        open_window(window.map(|(_, exe)| exe.as_path()));
        reopen(&sessions, &cut_off, "could not be updated, and was restarted as it was");
        return Err(err.context("the old version is back"));
    }
    if window.is_some() {
        open_window(Some(&place.join("Contents/MacOS/workbench-desktop")));
    }
    let failed = reopen(&sessions, &cut_off, &format!("was updated to {commit} and restarted"));
    progress.0.lost = sessions
        .iter()
        .filter(|s| !s.agent && !s.repeats)
        .map(|s| format!("whatever ran in {} (session {})", s.name, &s.id[..8.min(s.id.len())]))
        .collect();
    let count = sessions.iter().filter(|s| s.agent).count();
    let mut detail = format!("{commit} is running, with {count} agents open again");
    if !failed.is_empty() {
        detail += &format!("; could not reopen {}", failed.join(", "));
    }
    progress.say("done", detail);
    prune();
    Ok(())
}

/// Start a daemon in the setting the last one had: agents find their tools and
/// logins through it, and the shell this was started from may differ.
fn begin(exe: &Path, setting: Option<&[(OsString, OsString)]>) -> Result<()> {
    let mut cmd = Command::new(exe);
    if let Some(setting) = setting {
        cmd.env_clear().envs(setting.iter().map(|(k, v)| (k, v)));
    }
    cmd.env_remove(crate::pty::ENV_OWNER);
    cmd.args(["daemon", "run"]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    detach(&mut cmd);
    let mut child = cmd.spawn().with_context(|| format!("start {}", exe.display()))?;
    let deadline = Instant::now() + Duration::from_secs(40);
    while Instant::now() < deadline {
        if daemon::running_info().is_some_and(|info| info.pid == child.id()) {
            return Ok(());
        }
        if let Some(status) = child.try_wait()? {
            bail!("it stopped as it started ({status})");
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    let _ = child.kill();
    let _ = child.wait();
    bail!("it did not answer within 40 seconds")
}

/// Open again what was open, and have those cut off carry on.
fn reopen(sessions: &[Session], cut_off: &[String], what: &str) -> Vec<String> {
    let mut failed = Vec::new();
    for session in sessions {
        let params = json!({ "session_id": session.id });
        match daemon::call_daemon_cmd("session.restart", params, Duration::from_secs(20)) {
            Ok(_) if cut_off.iter().any(|id| session.id.starts_with(id.as_str())) => tell_agent(
                &session.id,
                &format!(
                    "[Workbench] Workbench {what}, which interrupted you. Carry on with what you \
                     were doing. Check whether your last command finished before you run it again. \
                     If you were waiting for the user to answer or approve something, ask again. \
                     If you had finished, do nothing."
                ),
            ),
            Ok(_) => {}
            Err(err) => {
                println!("could not reopen {} ({}): {err:#}", session.name, session.id);
                failed.push(session.name.clone());
            }
        }
        // A few dozen agents starting in one instant would starve each other.
        std::thread::sleep(Duration::from_millis(400));
    }
    failed
}

// --- this Mac's processes and places ---------------------------------------

fn lines_of(program: &str, args: &[&str]) -> Vec<String> {
    Command::new(program)
        .args(args)
        .output()
        .map(|out| String::from_utf8_lossy(&out.stdout).lines().map(str::to_string).collect())
        .unwrap_or_default()
}

/// The program a process runs: where it was started from, which is its place
/// even if the running copy has been moved aside since. `tauri dev` starts the
/// window by a relative path, and then the kernel knows the whole one.
fn exe_of(pid: u32) -> Option<PathBuf> {
    lines_of("ps", &["-p", &pid.to_string(), "-o", "comm="])
        .first()
        .map(|line| PathBuf::from(line.trim()))
        .filter(|path| path.is_absolute() && path.is_file())
        .or_else(|| running_file_of(pid))
}

#[cfg(target_os = "macos")]
fn running_file_of(pid: u32) -> Option<PathBuf> {
    use std::os::unix::ffi::OsStringExt;
    let mut path = vec![0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    // SAFETY: writes at most the given size into a buffer of that size.
    let size = unsafe {
        libc::proc_pidpath(pid as libc::c_int, path.as_mut_ptr().cast(), path.len() as u32)
    };
    path.truncate(usize::try_from(size).ok().filter(|size| *size > 0)?);
    Some(PathBuf::from(OsString::from_vec(path)))
}

#[cfg(not(target_os = "macos"))]
fn running_file_of(pid: u32) -> Option<PathBuf> {
    std::fs::read_link(format!("/proc/{pid}/exe")).ok()
}

/// The open windows of the daemon on this port. Each would start the old
/// version again the moment it stopped, so none may be missed.
fn windows_of(port: u16) -> Vec<(u32, PathBuf)> {
    let port = format!("-iTCP:{port}");
    let mut pids = lines_of("lsof", &["-nP", "-t", &port, "-sTCP:ESTABLISHED"]);
    // Usually it is WebKit's process that holds the connection, so look by
    // name too. `-a`, as the window may be an ancestor of this process.
    if daemon_is_mine() {
        pids.extend(lines_of("pgrep", &["-a", "-f", "workbench-desktop( |$)"]));
    }
    let mut pids: Vec<u32> = pids.iter().filter_map(|pid| pid.trim().parse().ok()).collect();
    pids.sort();
    pids.dedup();
    pids.into_iter()
        .filter_map(|pid| Some((pid, exe_of(pid)?)))
        .filter(|(_, exe)| exe.file_name().is_some_and(|name| name == "workbench-desktop"))
        .collect()
}

/// Whether this is the user's real Workbench rather than one in another home.
fn daemon_is_mine() -> bool {
    // SAFETY: getpwuid returns static storage or null; read at once.
    let real = unsafe {
        let entry = libc::getpwuid(libc::getuid());
        if entry.is_null() {
            return false;
        }
        std::ffi::CStr::from_ptr((*entry).pw_dir).to_string_lossy().into_owned()
    };
    dirs::home_dir().is_some_and(|home| home == Path::new(&real))
}

fn bundle_of(exe: &Path) -> Option<PathBuf> {
    exe.ancestors().find(|dir| dir.extension().is_some_and(|ext| ext == "app")).map(Path::to_path_buf)
}

fn app_folder() -> Result<PathBuf> {
    let shared = PathBuf::from("/Applications/Workbench.app");
    if daemon_is_mine() && shared.is_dir() {
        return Ok(shared);
    }
    Ok(home()?.join("Applications/Workbench.app"))
}

/// The `workbench` commands people and agents type, where there are any.
fn command_lines() -> Result<Vec<PathBuf>> {
    let home = home()?;
    Ok([".local/bin/workbench", ".cargo/bin/workbench"]
        .iter()
        .map(|place| home.join(place))
        .filter(|path| path.is_file())
        .collect())
}

fn open_window(exe: Option<&Path>) {
    let Some(app) = exe.and_then(bundle_of) else { return };
    if let Err(err) = run("open", &[&app.to_string_lossy()], None) {
        println!("could not open the window: {err:#}");
    }
}

fn gone(pid: u32, wait: Duration) -> bool {
    let deadline = Instant::now() + wait;
    while alive(pid) && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(100));
    }
    !alive(pid)
}

fn end(pid: u32, wait: Duration) {
    for signal in [libc::SIGTERM, libc::SIGKILL] {
        // SAFETY: a signal to a process found a moment ago to be Workbench's.
        unsafe { libc::kill(pid as libc::pid_t, signal) };
        if gone(pid, wait) {
            return;
        }
    }
}

/// The environment a process was started with.
#[cfg(target_os = "macos")]
fn environment_of(pid: u32) -> Option<Vec<(OsString, OsString)>> {
    let mut query = [libc::CTL_KERN, libc::KERN_PROCARGS2, pid as libc::c_int];
    let mut size: libc::size_t = 0;
    let none = std::ptr::null_mut();
    // SAFETY: sysctl writes at most `size` bytes into a buffer of that size.
    let raw = unsafe {
        if libc::sysctl(query.as_mut_ptr(), 3, none, &mut size, none, 0) != 0 {
            return None;
        }
        let mut raw = vec![0u8; size];
        if libc::sysctl(query.as_mut_ptr(), 3, raw.as_mut_ptr().cast(), &mut size, none, 0) != 0 {
            return None;
        }
        raw.truncate(size);
        raw
    };
    environment_in(&raw)
}

#[cfg(not(target_os = "macos"))]
fn environment_of(_pid: u32) -> Option<Vec<(OsString, OsString)>> {
    None
}

/// argc, the program, padding, argc arguments, then the environment.
fn environment_in(raw: &[u8]) -> Option<Vec<(OsString, OsString)>> {
    use std::os::unix::ffi::OsStringExt;
    let count = i32::from_ne_bytes(raw.get(..4)?.try_into().ok()?) as usize;
    let rest = &raw[4..];
    let program = rest.iter().position(|b| *b == 0)?;
    let padding = rest[program..].iter().position(|b| *b != 0)?;
    let found: Vec<_> = rest[program + padding..]
        .split(|b| *b == 0)
        .skip(count)
        .take_while(|entry| !entry.is_empty())
        .filter_map(|entry| {
            let at = entry.iter().position(|b| *b == b'=')?;
            let (key, value) = (entry[..at].to_vec(), entry[at + 1..].to_vec());
            Some((OsString::from_vec(key), OsString::from_vec(value)))
        })
        .collect();
    (!found.is_empty()).then_some(found)
}

/// Keep the latest few old versions.
fn prune() {
    let Ok(room) = room() else { return };
    let mut old: Vec<PathBuf> = std::fs::read_dir(room)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|p| p.file_name().is_some_and(|n| n.to_string_lossy().starts_with("backup-")))
        .collect();
    old.sort();
    for path in old.iter().rev().skip(KEEP_BACKUPS) {
        let _ = discard(path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_open_is_read_from_the_saved_state() {
        let state = json!({ "sessions": { "w": [
            { "id": "a1", "agent_type": "Claude", "status": "Running", "alias": "fixer" },
            { "id": "a2", "agent_type": "Codex", "status": "Stopped" },
            { "id": "a3", "agent_type": "Codex", "status": "Running", "helper_run": "h" },
            { "id": "t1", "agent_type": { "Terminal": "1" }, "status": "Running" },
            { "id": "t2", "agent_type": { "Terminal": "2" }, "status": "Running",
              "start_command": "npm run dev" },
            { "id": "g1", "agent_type": { "Custom": { "command": "agy" } }, "status": "Running" },
        ] } });
        let open = open_sessions(&state);
        let seen: Vec<_> =
            open.iter().map(|s| (s.id.as_str(), s.name.as_str(), s.agent, s.repeats)).collect();
        assert_eq!(
            seen,
            [
                ("a1", "fixer", true, false),
                ("t1", "1", false, false),
                ("t2", "2", false, true),
                ("g1", "agent", true, false),
            ]
        );
        assert!(open_sessions(&Value::Null).is_empty());
    }

    #[test]
    fn a_swap_can_be_undone() {
        let root = tempfile::tempdir().unwrap();
        let path = |name: &str| root.path().join(name);
        let backup = path("backup");
        std::fs::create_dir_all(&backup).unwrap();
        std::fs::create_dir_all(path("new.app/in")).unwrap();
        std::fs::write(path("new.app/in/x"), "new").unwrap();
        std::fs::create_dir_all(path("Apps/Old.app/in")).unwrap();
        std::fs::write(path("Apps/Old.app/in/x"), "old").unwrap();
        let mut swapped = Swapped::default();
        swapped.swap(&path("new.app"), &path("Apps/Old.app"), &backup).unwrap();
        swapped.swap(&path("new.app"), &path("Fresh/New.app"), &backup).unwrap();
        let read = |name: &str| std::fs::read_to_string(path(name)).ok();
        assert_eq!(read("Apps/Old.app/in/x").as_deref(), Some("new"));
        assert_eq!(read("Fresh/New.app/in/x").as_deref(), Some("new"));
        swapped.undo().unwrap();
        assert_eq!(read("Apps/Old.app/in/x").as_deref(), Some("old"));
        assert_eq!(read("Fresh/New.app/in/x"), None);
    }

    #[test]
    fn a_process_environment_is_read_past_its_arguments() {
        let mut raw = 2i32.to_ne_bytes().to_vec();
        raw.extend(b"/bin/x\0\0\0\0x\0A=not env\0PATH=/a:/b\0EMPTY=\0\0junk=1\0");
        let seen = environment_in(&raw).unwrap();
        assert_eq!(
            seen,
            [("PATH".into(), "/a:/b".into()), ("EMPTY".into(), OsString::new())]
        );
        assert_eq!(environment_in(&[1, 0]), None);
    }

    #[test]
    fn a_program_started_by_a_relative_path_is_known_by_its_whole_one() {
        let mut nap = Command::new("sh");
        let mut nap = nap.args(["-c", "exec ./sleep 5"]).current_dir("/bin").spawn().unwrap();
        let deadline = Instant::now() + Duration::from_secs(4);
        while exe_of(nap.id()) != Some("/bin/sleep".into()) {
            assert!(Instant::now() < deadline, "{:?}", exe_of(nap.id()));
            std::thread::sleep(Duration::from_millis(20));
        }
        nap.kill().unwrap();
        nap.wait().unwrap();
    }

    #[test]
    fn a_program_moved_aside_while_it_runs_keeps_its_place() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path().canonicalize().unwrap();
        let place = root.join("napper");
        // Scripts would show as their shell, and macOS refuses copies of its
        // own programs, so this runs a copy of the test itself.
        std::fs::copy(std::env::current_exe().unwrap(), &place).unwrap();
        let mut nap = Command::new(&place);
        let nap = nap.args(["--ignored", "--exact", "update::tests::nap"]);
        let mut nap = nap.stdout(Stdio::null()).spawn().unwrap();
        std::thread::sleep(Duration::from_millis(300));
        std::fs::rename(&place, root.join("aside")).unwrap();
        std::fs::write(&place, "the new version").unwrap();
        let seen = exe_of(nap.id());
        nap.kill().unwrap();
        nap.wait().unwrap();
        assert_eq!(seen, Some(place));
    }

    #[test]
    #[ignore = "only run by the test above"]
    fn nap() {
        std::thread::sleep(Duration::from_secs(5));
    }

    #[test]
    fn an_update_that_died_does_not_block_the_next() {
        let status = |pid| Status { state: "building".into(), pid, ..Default::default() };
        assert!(status(std::process::id()).busy());
        assert!(!status(0).busy());
        assert!(status(0).line().starts_with("stopped while building"));
    }
}
