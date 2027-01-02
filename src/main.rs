mod agent_status;
mod agent_tasks;
mod app;
mod audio;
#[cfg(unix)]
mod background;
mod canvas;
mod cli;
mod comms;
mod config;
mod control;
mod daemon;
mod git;
mod helpers;
mod hub_cli;
#[cfg(unix)]
mod update;
mod jobs;
mod lifecycle;
mod links;
mod logger;
mod media;
mod models;
mod persistence;
mod ports;
mod prompt_log;
mod pty;
mod remote;
mod repos;
mod resolve;
mod resource_limits;
mod resume;
mod scrollback;
mod theme;
mod tui;
mod usage;
mod words;

use anyhow::Result;
use clap::{Parser, Subcommand};
use std::path::PathBuf;

use app::run_tui;
use config::user_config::load_user_config;

#[derive(Parser)]
#[command(name = "workbench")]
#[command(author = "Stefan Lenoach")]
#[command(version = "0.1.0")]
#[command(about = "TUI for managing AI agent workspaces and sessions")]
struct Cli {
    #[command(subcommand)]
    command: Option<Commands>,

    /// Start with a specific workspace directory
    #[arg(short, long)]
    workspace: Option<PathBuf>,

    /// Optional positional workspace path (e.g. `workbench .`)
    #[arg(value_name = "PATH")]
    path: Option<PathBuf>,

    /// Force the terminal UI instead of launching the desktop app
    #[arg(long)]
    tui: bool,

    /// Disable alternate screen mode (overrides config setting)
    #[arg(long)]
    no_alt_screen: bool,

    /// Start or attach to a detachable Workbench runtime (Unix)
    #[arg(long, conflicts_with_all = ["no_alt_screen", "foreground"])]
    persistent: bool,

    #[arg(long, hide = true)]
    foreground: bool,
}

#[derive(Subcommand)]
enum Commands {
    #[cfg(unix)]
    #[command(hide = true)]
    BackgroundRuntime {
        cols: u16,
        rows: u16,
        #[arg(long)]
        workspace: Option<PathBuf>,
    },

    /// Manage the headless Workbench background daemon (used by the desktop app)
    Daemon {
        #[command(subcommand)]
        command: Option<DaemonCmd>,
    },

    /// Start, wait for, and report on a helper agent
    Helper {
        #[command(subcommand)]
        command: helpers::Command,
    },
    /// Explain an agent status and queue hold (session ID)
    Explain { agent: String },
    /// Present an image or video in Workbench
    Preview {
        path: PathBuf,
        /// Owning agent; defaults to the current Workbench session
        #[arg(long)]
        agent: Option<String>,
    },
    /// Add a workspace directory
    Add {
        /// Path to the workspace directory
        path: PathBuf,
        /// Custom name for the workspace
        #[arg(short, long)]
        name: Option<String>,
    },
    /// List all workspaces
    List,
    /// List agent sessions in this workspace (agent-to-agent comms)
    Agents {
        /// Also list agents running in other projects on this machine
        #[arg(long)]
        all: bool,
    },
    /// Print a peer agent's recent conversation transcript
    Transcript {
        /// Target agent: short id, alias, or provider name (if unique). A
        /// bare name means this project; a full id reaches any project.
        target: String,
        /// How many trailing lines to print
        #[arg(long, default_value_t = 200)]
        lines: usize,
        /// Print the entire transcript (can be large)
        #[arg(long)]
        all: bool,
    },
    /// Queue a question for a live peer agent; prints a ticket
    Ask {
        /// Target agent: short id, alias, or provider name (if unique). A
        /// bare name means this project; a full id reaches any project;
        /// `<machine>~<agent>` reaches an agent on another Mac.
        target: String,
        /// The question to deliver
        message: String,
        /// Block until the reply arrives (or timeout)
        #[arg(long)]
        wait: bool,
        /// Timeout in seconds for --wait
        #[arg(long, default_value_t = 600)]
        timeout: u64,
    },
    /// List your other Macs (`[[machines]]`) and the agents running on each
    Machines {
        /// Print one JSON array instead of a list
        #[arg(long)]
        json: bool,
    },
    /// Send files or folders to another Mac's Workbench. They land in
    /// `~/Workbench Inbox/<this Mac>/<date time>/` there
    Send {
        /// The machine's name from `[[machines]]` (`workbench machines`)
        machine: String,
        /// Files and folders; a folder goes with everything in it
        #[arg(required = true)]
        paths: Vec<PathBuf>,
        /// Also tell this agent there where the files are: an id, an
        /// alias, or a provider name only one agent there has
        #[arg(long)]
        to: Option<String>,
        /// A line to add to what that agent is told
        #[arg(long, requires = "to")]
        note: Option<String>,
    },
    /// Copy files or folders between Macs: from here, to here, or between two
    /// others. `mbp6:~/renders` is a path on mbp6, `mbp6:` its Workbench Inbox
    Copy {
        /// What to copy, then where to: `mbp6:~/a.mp4 .` or `a.mp4 mbp6:`
        #[arg(required = true, num_args = 2..)]
        paths: Vec<String>,
    },
    /// Update Workbench to the newest version on GitHub and restart it, here or
    /// on your other Macs. Agents that were open are opened again
    #[cfg(unix)]
    Update(update::Args),
    /// Scheduled jobs on all your Macs, as their automation hubs run them
    Hub {
        #[command(subcommand)]
        cmd: Option<hub_cli::HubCmd>,
    },
    /// Sync projects across your Macs through GitHub: push the main Mac's
    /// commits, then move the others to them. Uncommitted work, unpushed
    /// commits and projects an agent is working in are left alone
    Sync {
        /// Projects by name; the one you are in when none is given
        projects: Vec<String>,
        /// Every project your Macs share
        #[arg(long, conflicts_with = "projects")]
        all: bool,
        /// Only show how each Mac's copies stand
        #[arg(long)]
        status: bool,
        /// Make this the main Mac, the one the others follow
        #[arg(long, conflicts_with_all = ["projects", "all", "status"])]
        make_main: bool,
    },
    /// Ask a peer for a structured handoff summary of its work
    Handoff {
        /// Target agent: short id, alias, or provider name (if unique). A
        /// bare name means this project; a full id reaches any project.
        target: String,
        /// Block until the handoff arrives (or timeout)
        #[arg(long)]
        wait: bool,
        /// Timeout in seconds for --wait
        #[arg(long, default_value_t = 600)]
        timeout: u64,
    },
    /// Collect the reply for a consult ticket
    Replies {
        ticket: String,
        /// Block until the reply arrives (or timeout)
        #[arg(long)]
        wait: bool,
        /// Timeout in seconds for --wait
        #[arg(long, default_value_t = 600)]
        timeout: u64,
    },
    /// Set this session's alias for agent-to-agent addressing
    Alias { name: String },
    /// Block until an agent stops working (for scripts and other agents)
    Wait {
        /// Target agent: short id, an unambiguous prefix, or a provider name
        target: String,
        /// Which states count, comma-separated: idle, working, blocked,
        /// stopped. Defaults to any of idle, blocked, stopped — "not working" —
        /// because `--state idle` alone waits forever on a permission prompt.
        #[arg(long)]
        state: Option<String>,
        /// Which project to look in, by name. Only needed from a plain
        /// shell: inside a workbench pane the agent's own project is used.
        #[arg(long)]
        project: Option<String>,
        /// Give up after this long. Exits 3 on timeout, so a script can tell
        /// that apart from a failure.
        #[arg(long, default_value_t = 600)]
        timeout: u64,
        /// Print one JSON object instead of a sentence
        #[arg(long)]
        json: bool,
    },
    /// Count the words you and your agents use, by project, provider and model
    Words {
        /// Only what you typed (`you`) or only what agents wrote (`agent`)
        #[arg(long)]
        speaker: Option<String>,
        /// Only this project
        #[arg(long)]
        project: Option<String>,
        /// Only this provider: anthropic or openai
        #[arg(long)]
        provider: Option<String>,
        /// Only this model, e.g. claude-opus-5-5
        #[arg(long)]
        model: Option<String>,
        /// Leave out words shorter than this
        #[arg(long, default_value_t = 0)]
        min_len: usize,
        /// Hide these words from every cloud (the phone's tap-to-hide)
        #[arg(long, value_delimiter = ',')]
        hide: Vec<String>,
        /// Show these hidden words again
        #[arg(long, value_delimiter = ',')]
        unhide: Vec<String>,
        /// How many words to list
        #[arg(long, default_value_t = 40)]
        top: usize,
        /// Print one JSON object instead of a table
        #[arg(long)]
        json: bool,
    },
    /// Show how much of your Claude, Codex and Antigravity subscriptions is left
    Usage {
        /// Ask the providers again even if the last reading is under a minute old
        #[arg(long)]
        refresh: bool,
        /// Print one JSON array instead of a table
        #[arg(long)]
        json: bool,
    },
    /// Delete old Claude and Codex transcripts whose words are counted.
    /// Lists what would go; pass --yes to delete it
    PruneSessions {
        /// Keep anything written to in the last this many days
        #[arg(long, default_value_t = 14)]
        days: u64,
        /// Delete, rather than only list
        #[arg(long)]
        yes: bool,
    },
    /// Show how much memory each running agent holds, largest first
    Mem {
        /// Print one JSON array instead of a table
        #[arg(long)]
        json: bool,
    },
    /// Stop an agent and everything it started (the Sessions pane's `x`)
    Kill {
        /// Target agent: short id, alias, or provider name (if unique)
        target: String,
        /// Which project to look in, by name, for a bare provider name
        #[arg(long)]
        project: Option<String>,
    },
    /// Analyze messages submitted to agents through Workbench
    Prompts {
        /// How many recent messages to include
        #[arg(long, default_value_t = 30)]
        limit: usize,
        /// Print structured records for custom analysis
        #[arg(long)]
        json: bool,
    },
    /// A project's repeatable agent jobs: list, run, history, report, init
    Jobs {
        #[command(subcommand)]
        cmd: Option<JobsCmd>,
    },
    /// Capture clean terminal text or VT state from a live Workbench pane
    Capture {
        /// Target session: short id, alias, or UUID (defaults to $WORKBENCH_SESSION or active pane)
        target: Option<String>,
        /// Output format: text or vt
        #[arg(long, default_value = "text")]
        format: String,
        /// Join soft-wrapped terminal lines
        #[arg(long)]
        unwrap: bool,
        /// Trim trailing blank lines and spaces
        #[arg(long)]
        trim: bool,
        /// Return only the last N lines
        #[arg(long)]
        lines: Option<usize>,
        /// Print structured JSON instead of raw text
        #[arg(long)]
        json: bool,
    },
    /// Type text or keystrokes into a live Workbench terminal or agent pane
    #[command(visible_alias = "send-keys")]
    Type {
        /// Target session: short id, alias, or UUID
        target: String,
        /// Text to send to the pane
        text: String,
        /// Send Enter after the text
        #[arg(long)]
        enter: bool,
        /// Wrap text in bracketed-paste escapes
        #[arg(long)]
        bracketed: bool,
        /// Print structured JSON output
        #[arg(long)]
        json: bool,
    },
    /// Run a shell command in a new Workbench terminal pane (optionally split and wait)
    Run {
        /// Split the desktop layout when launching: right or below
        #[arg(long)]
        split: Option<String>,
        /// Wait for the command to finish and print its captured output
        #[arg(long)]
        wait: bool,
        /// Timeout in seconds when using --wait
        #[arg(long, default_value_t = 300)]
        timeout: u64,
        /// Working directory for the command (defaults to current directory)
        #[arg(long)]
        cwd: Option<PathBuf>,
        /// Optional alias/name for the created terminal pane
        #[arg(long)]
        name: Option<String>,
        /// Print structured JSON output
        #[arg(long)]
        json: bool,
        /// Command and arguments to run
        #[arg(trailing_var_arg = true, required = true)]
        command: Vec<String>,
    },
    /// Report an agent lifecycle event (invoked by the agent's own hooks)
    Hook {
        /// The provider's event name, e.g. `Stop` or `Notification`. Omitted
        /// by providers whose hook command cannot carry arguments (Codex),
        /// where the event is read from the payload instead.
        event: Option<String>,
    },
}

#[derive(Subcommand)]
enum JobsCmd {
    /// List the jobs of the project containing the current directory
    List {
        /// A project name (asked of the running workbench) or a path
        #[arg(long)]
        project: Option<String>,
        #[arg(long)]
        json: bool,
    },
    /// Ask the running workbench to start a job, as Enter on its row does
    Run {
        /// The job id from .workbench/jobs.toml
        id: String,
        /// A project name or path; defaults to the one this pane is in
        #[arg(long)]
        project: Option<String>,
    },
    /// Print a job's run ledger, newest first
    History {
        id: String,
        #[arg(long, default_value_t = 10)]
        limit: usize,
        #[arg(long)]
        json: bool,
        #[arg(long)]
        project: Option<String>,
    },
    /// Close the current run: called by the job's agent when it finishes
    Report {
        /// completed, partial, blocked or failed
        #[arg(long)]
        status: String,
        /// One paragraph on what happened
        #[arg(long)]
        summary: String,
        /// Where this run's artifacts are, relative to the repository
        #[arg(long)]
        artifacts: Option<String>,
        /// A reusable lesson, appended to the job's lessons file (repeatable)
        #[arg(long)]
        lesson: Vec<String>,
        /// The run id; defaults to $WORKBENCH_JOB_RUN
        #[arg(long)]
        run: Option<String>,
        #[arg(long)]
        project: Option<String>,
    },
    /// Create .workbench/jobs.toml and its README, history and lessons dirs
    Init {
        /// The repository root; defaults to the current directory
        path: Option<PathBuf>,
    },
}

#[derive(Subcommand)]
enum DaemonCmd {
    /// Run the headless daemon in the foreground
    Run {
        #[arg(short, long)]
        workspace: Option<PathBuf>,
    },
    /// Start the daemon in the background if not already running
    Start {
        #[arg(short, long)]
        workspace: Option<PathBuf>,
    },
    /// Print whether the daemon is running
    Status,
    /// Stop the running daemon cleanly
    Stop,
}

/// Deliberately not `#[tokio::main]`.
///
/// Only the TUI is async. Every other subcommand is a short file read or
/// write — and one of them, `hook`, is invoked by the agents themselves on
/// every lifecycle event: measured at ~1,450 spawns a minute across a busy
/// set of agents. Building a multi-threaded runtime for each of those, to
/// write one small JSON file, cost roughly a tenth of a core continuously and
/// a thread pool's worth of setup per event. The runtime is now built where it
/// is actually used.
fn main() -> Result<()> {
    let cli = Cli::parse();

    match cli.command {
        #[cfg(unix)]
        Some(Commands::BackgroundRuntime {
            cols,
            rows,
            workspace,
        }) => {
            background::serve(cols, rows, workspace.as_deref())?;
        }

        Some(Commands::Daemon { command }) => match command.unwrap_or(DaemonCmd::Status) {
            DaemonCmd::Run { workspace } => {
                #[cfg(unix)]
                let _state_lock = background::lock_state()?;
                resource_limits::prepare();
                tokio::runtime::Builder::new_multi_thread()
                    .enable_all()
                    .build()?
                    .block_on(daemon::run_daemon(workspace))?;
            }
            DaemonCmd::Start { workspace } => {
                let info = daemon::ensure_running(workspace.as_deref())?;
                println!(
                    "workbench daemon running (pid {}, port {})",
                    info.pid, info.port
                );
            }
            DaemonCmd::Status => match daemon::running_info() {
                Some(info) => {
                    println!(
                        "running (pid {}, port {}, version {}, commit {})",
                        info.pid,
                        info.port,
                        info.version,
                        info.commit.as_deref().unwrap_or("not recorded")
                    );
                }
                None => println!("not running"),
            },
            DaemonCmd::Stop => {
                if daemon::stop_daemon()? {
                    println!("workbench daemon stopped");
                } else {
                    println!("workbench daemon is not running");
                }
            }
        },

        Some(Commands::Helper { command }) => helpers::cli(command)?,
        Some(Commands::Explain { agent }) => {
            let mut client = control::Client::connect()?;
            let explanation = client.call("agent.explain", serde_json::json!({"agent": agent}))?;
            println!("{}", serde_json::to_string_pretty(&explanation)?);
        }
        Some(Commands::Preview { path, agent }) => media::cli(path, agent)?,
        Some(Commands::Add { path, name }) => {
            let abs_path = if path.is_absolute() {
                path
            } else {
                std::env::current_dir()?.join(path)
            };
            println!(
                "Added workspace: {} at {:?}",
                name.unwrap_or_else(|| abs_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("unknown")
                    .to_string()),
                abs_path
            );
        }
        Some(Commands::List) => {
            println!("Workspaces: (in-memory only, no persistence)");
        }
        Some(Commands::Agents { all }) => cli::cmd_agents(all)?,
        Some(Commands::Transcript { target, lines, all }) => {
            cli::cmd_transcript(target, lines, all)?
        }
        Some(Commands::Ask {
            target,
            message,
            wait,
            timeout,
        }) => match remote::transfer::split_target(&target) {
            Some((machine, agent)) => {
                cli::cmd_ask_remote(&machine, &agent, &message, wait, timeout)?
            }
            None => cli::cmd_ask(target, message, wait, timeout)?,
        },
        Some(Commands::Machines { json }) => cli::cmd_machines(json)?,
        Some(Commands::Send {
            machine,
            paths,
            to,
            note,
        }) => cli::cmd_send(&machine, &paths, to.as_deref(), note.as_deref())?,
        Some(Commands::Copy { paths }) => cli::cmd_copy(&paths)?,
        Some(Commands::Hub { cmd }) => hub_cli::run(cmd)?,
        #[cfg(unix)]
        Some(Commands::Update(args)) => update::cli(args)?,
        Some(Commands::Sync {
            projects,
            all,
            status,
            make_main,
        }) => cli::cmd_sync(&projects, all, status, make_main)?,
        Some(Commands::Handoff {
            target,
            wait,
            timeout,
        }) => cli::cmd_handoff(target, wait, timeout)?,
        Some(Commands::Replies {
            ticket,
            wait,
            timeout,
        }) => cli::cmd_replies(ticket, wait, timeout)?,
        Some(Commands::Capture {
            target,
            format,
            unwrap,
            trim,
            lines,
            json,
        }) => cli::cmd_capture(target, format, unwrap, trim, lines, json)?,
        Some(Commands::Type {
            target,
            text,
            enter,
            bracketed,
            json,
        }) => cli::cmd_type(target, text, enter, bracketed, json)?,
        Some(Commands::Run {
            split,
            wait,
            timeout,
            cwd,
            name,
            json,
            command,
        }) => cli::cmd_run(split, wait, timeout, cwd, name, json, command)?,
        Some(Commands::Hook { event }) => cli::cmd_hook(event.as_deref()),
        Some(Commands::Jobs { cmd }) => match cmd.unwrap_or(JobsCmd::List {
            project: None,
            json: false,
        }) {
            JobsCmd::List { project, json } => cli::cmd_jobs_list(project, json)?,
            JobsCmd::Run { id, project } => cli::cmd_jobs_run(id, project)?,
            JobsCmd::History {
                id,
                limit,
                json,
                project,
            } => cli::cmd_jobs_history(id, limit, json, project)?,
            JobsCmd::Report {
                status,
                summary,
                artifacts,
                lesson,
                run,
                project,
            } => cli::cmd_jobs_report(cli::JobReport {
                status,
                summary,
                artifacts,
                lessons: lesson,
                run,
                project,
            })?,
            JobsCmd::Init { path } => cli::cmd_jobs_init(path)?,
        },
        Some(Commands::Alias { name }) => cli::cmd_alias(name)?,
        Some(Commands::Words {
            speaker,
            project,
            provider,
            model,
            min_len,
            hide,
            unhide,
            top,
            json,
        }) => cli::cmd_words(
            words::Filter {
                project,
                provider,
                model,
                speaker,
                min_len,
            },
            (hide, unhide),
            top,
            json,
        )?,
        Some(Commands::Usage { refresh, json }) => cli::cmd_usage(refresh, json)?,
        Some(Commands::PruneSessions { days, yes }) => cli::cmd_prune_sessions(days, yes)?,
        Some(Commands::Mem { json }) => cli::cmd_mem(json)?,
        Some(Commands::Kill { target, project }) => cli::cmd_kill(target, project)?,
        Some(Commands::Wait {
            target,
            state,
            project,
            timeout,
            json,
        }) => cli::cmd_wait(target, state, project, timeout, json)?,
        Some(Commands::Prompts { limit, json }) => {
            if json {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&prompt_log::recent(limit)?)?
                );
            } else {
                println!("{}", prompt_log::analysis_lines(limit)?.join("\n"));
            }
        }
        None if cli.persistent => {
            #[cfg(unix)]
            background::attach(cli.workspace.or(cli.path))?;
            #[cfg(not(unix))]
            anyhow::bail!("detachable Workbench currently requires Unix");
        }
        None => {
            let initial_workspace = cli.workspace.or(cli.path);
            if !cli.tui && !cli.foreground && !cli.no_alt_screen {
                if daemon::launch_desktop(initial_workspace.as_deref())? {
                    return Ok(());
                }
            }
            #[cfg(unix)]
            if !cli.foreground && !cli.no_alt_screen && !cli.tui && background::running() {
                return background::attach(initial_workspace);
            }
            #[cfg(unix)]
            let _state_lock = background::lock_state()?;
            // Do this before the runtime, sockets, and restored PTYs consume
            // the small descriptor allowance inherited from a GUI launcher.
            resource_limits::prepare();
            // Load config to get default, CLI flag overrides
            let config = load_user_config();
            let use_alt_screen = if std::env::var_os("WORKBENCH_BACKGROUND_TUI").is_some() {
                true
            } else if cli.no_alt_screen {
                false
            } else {
                config.use_alternate_screen
            };
            tokio::runtime::Builder::new_multi_thread()
                .enable_all()
                .build()?
                .block_on(run_tui(initial_workspace, use_alt_screen))?;
        }
    }

    Ok(())
}
