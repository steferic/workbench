//! Wire protocol and state projections between `workbench daemon` and desktop clients.

use crate::agent_status::Activity;
use crate::agent_tasks::TaskState;
use crate::app::{AppState, ToastLevel};
use crate::models::{SessionStatus, TodoState};
use crate::theme::{Theme, ThemeMode};
use ratatui::style::Color;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use uuid::Uuid;

/// Binary WebSocket frame tags (1-byte tag + 16-byte session UUID + raw payload).
pub const TAG_PTY_INPUT: u8 = 0x01;
pub const TAG_PTY_OUTPUT: u8 = 0x02;
pub const TAG_PTY_REPLAY: u8 = 0x03;

pub fn encode_pty_frame(tag: u8, session_id: Uuid, payload: &[u8]) -> Vec<u8> {
    let mut buf = Vec::with_capacity(17 + payload.len());
    buf.push(tag);
    buf.extend_from_slice(session_id.as_bytes());
    buf.extend_from_slice(payload);
    buf
}

pub fn decode_pty_frame(buf: &[u8]) -> Option<(u8, Uuid, &[u8])> {
    if buf.len() < 17 {
        return None;
    }
    let tag = buf[0];
    let id = Uuid::from_slice(&buf[1..17]).ok()?;
    Some((tag, id, &buf[17..]))
}

/// Discovery metadata written to `<runtime_dir>/daemon.json` (`0600`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DaemonInfo {
    pub pid: u32,
    pub port: u16,
    pub token: String,
    pub version: String,
    /// What it was built from, when `workbench update` built it.
    #[serde(default)]
    pub commit: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ThemePaletteDto {
    pub name: String,
    pub is_dark: bool,
    pub bg: String,
    pub fg: String,
    pub fg_dim: String,
    pub fg_faint: String,
    pub inactive: String,
    pub border: String,
    pub border_focused: String,
    pub accent: String,
    pub active: String,
    pub success: String,
    pub warning: String,
    pub error: String,
    pub info: String,
    pub special: String,
    pub command: String,
    pub danger: String,
    pub on_accent: String,
    pub selection_bg: String,
}

fn color_hex(c: Color) -> String {
    match c {
        Color::Rgb(r, g, b) => format!("#{r:02x}{g:02x}{b:02x}"),
        Color::Black => "#0c0e13".into(),
        Color::White => "#e6eaf2".into(),
        Color::Red => "#f87171".into(),
        Color::Green => "#4ade80".into(),
        Color::Yellow => "#fbbf24".into(),
        Color::Blue => "#60a5fa".into(),
        Color::Magenta => "#c084fc".into(),
        Color::Cyan => "#38bdf8".into(),
        Color::Gray => "#9aa3b2".into(),
        Color::DarkGray => "#525b6c".into(),
        Color::Reset => "#0c0e13".into(),
        _ => "#9aa3b2".into(),
    }
}

pub fn theme_dto(mode: ThemeMode) -> ThemePaletteDto {
    // `Theme::DARK` intentionally uses terminal ANSI slots (`Color::Reset`,
    // `Color::White`, `Color::DarkGray`, etc.) so the TUI inherits the host
    // terminal's palette. For desktop GUI clients, emit a purpose-built rich
    // dark palette with calibrated contrast and subtle borders.
    if mode == ThemeMode::Dark {
        return ThemePaletteDto {
            name: mode.label().to_string(),
            is_dark: true,
            bg: "#13141a".into(),
            fg: "#eceff6".into(),
            fg_dim: "#9599ab".into(),
            fg_faint: "#636779".into(),
            inactive: "#434656".into(),
            border: "#232530".into(),
            border_focused: "#8ea8f8".into(),
            accent: "#8ea8f8".into(),
            active: "#74c7ec".into(),
            success: "#4ade80".into(),
            warning: "#e8b878".into(),
            error: "#f47885".into(),
            info: "#7ea2f8".into(),
            special: "#b692f6".into(),
            command: "#e8a574".into(),
            danger: "#f46b7a".into(),
            on_accent: "#0d0e13".into(),
            selection_bg: "#232530".into(),
        };
    }

    let t: Theme = mode.palette();
    ThemePaletteDto {
        name: mode.label().to_string(),
        is_dark: mode.is_dark(),
        bg: color_hex(t.bg),
        fg: color_hex(t.fg),
        fg_dim: color_hex(t.fg_dim),
        fg_faint: color_hex(t.fg_faint),
        inactive: color_hex(t.inactive),
        border: color_hex(t.border),
        border_focused: color_hex(t.border_focused),
        accent: color_hex(t.accent),
        active: color_hex(t.active),
        success: color_hex(t.success),
        warning: color_hex(t.warning),
        error: color_hex(t.error),
        info: color_hex(t.info),
        special: color_hex(t.special),
        command: color_hex(t.command),
        danger: color_hex(t.danger),
        on_accent: color_hex(t.on_accent),
        selection_bg: color_hex(t.selection_bg),
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct DiffStatDto {
    pub files_changed: usize,
    pub insertions: usize,
    pub deletions: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct ParallelAttemptDto {
    pub id: Uuid,
    pub session_id: Uuid,
    pub agent: String,
    pub branch: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ParallelTaskDto {
    pub id: Uuid,
    pub prompt: String,
    pub source_branch: String,
    pub attempts: Vec<ParallelAttemptDto>,
}

#[derive(Debug, Clone, Serialize)]
pub struct WorkspaceDto {
    pub id: Uuid,
    pub name: String,
    pub path: String,
    pub global: bool,
    pub last_active: String,
    pub pinned_terminal_ids: Vec<Uuid>,
    pub active_worktree_session_id: Option<Uuid>,
    pub last_active_session_id: Option<Uuid>,
    pub is_working: bool,
    pub blocked_count: usize,
    pub diff_stat: Option<DiffStatDto>,
    pub notepad: String,
    pub parallel_tasks: Vec<ParallelTaskDto>,
}

#[derive(Debug, Clone, Serialize)]
pub struct TodoItemDto {
    pub id: Uuid,
    pub text: String,
    pub state: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct AgentStepDto {
    pub text: String,
    pub state: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SessionDto {
    pub id: Uuid,
    pub short_id: String,
    pub workspace_id: Uuid,
    pub label: String,
    pub display_name: String,
    pub command: String,
    pub badge: String,
    pub alias: Option<String>,
    pub model: Option<String>,
    pub is_terminal: bool,
    pub is_agent: bool,
    pub is_manager: bool,
    pub api_key: bool,
    pub skip_permissions: bool,
    pub status: String,
    pub activity: String,
    pub blocked_reason: Option<String>,
    pub duration: String,
    pub worktree_path: Option<String>,
    pub worktree_branch: Option<String>,
    pub start_command: Option<String>,
    pub resume_command: Option<String>,
    pub memory_mb: Option<u64>,
    pub memory_over: bool,
    pub has_live_pty: bool,
    pub todos: Vec<TodoItemDto>,
    pub todo_paused: bool,
    pub todo_holding: Option<String>,
    pub steps: Vec<AgentStepDto>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ServerDto {
    pub project_id: Uuid,
    pub project_name: String,
    pub pid: u32,
    pub port: u16,
    pub command: String,
    pub url: String,
    pub cwd: String,
    pub stopping: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct JobRunDto {
    pub run_id: String,
    pub status: String,
    pub started_at: String,
    pub duration_secs: Option<u64>,
    pub agent: String,
    pub summary: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct JobDto {
    pub workspace_id: Uuid,
    pub project_name: String,
    pub id: String,
    pub title: String,
    pub description: Option<String>,
    pub agent: Option<String>,
    pub every: Option<String>,
    pub due: bool,
    pub open_session: Option<Uuid>,
    pub error: Option<String>,
    pub total_runs: usize,
    pub completed_runs: usize,
    pub recent_runs: Vec<JobRunDto>,
    pub lessons: String,
    pub prompt_preview: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct MediaDto {
    pub id: String,
    pub agent: String,
    pub name: String,
    pub kind: String,
    pub poster: bool,
    pub at: String,
    pub url: String,
    pub poster_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentConfigDto {
    pub command: String,
    pub display_name: String,
    pub badge: String,
    pub hotkey: String,
    pub enabled: bool,
    pub api_key: bool,
    #[serde(default)]
    pub api_key_cmd: Option<String>,
}

/// Another Mac running Workbench. Its token stays in the daemon.
#[derive(Debug, Clone, Serialize)]
pub struct MachineDto {
    pub name: String,
    /// "online" | "offline" | "connecting"
    pub status: &'static str,
    pub error: Option<String>,
    /// Its address, where its dev servers answer too.
    pub host: String,
    /// Its projects can be opened here. False for an older Workbench.
    pub desktop: bool,
    pub agents: usize,
    pub blocked: usize,
}

fn machines() -> Vec<MachineDto> {
    let Some(peers) = crate::remote::peers::get() else {
        return Vec::new();
    };
    peers
        .machines()
        .into_iter()
        .map(|machine| {
            let snapshot = machine.snapshot.as_ref();
            let agents = snapshot.map(|s| s.agents.as_slice()).unwrap_or_default();
            MachineDto {
                status: machine.status(),
                error: machine.error.clone(),
                host: url::Url::parse(&machine.config.url)
                    .ok()
                    .and_then(|url| url.host_str().map(str::to_string))
                    .unwrap_or_default(),
                desktop: snapshot.is_some_and(|s| s.desktop),
                agents: agents.iter().filter(|a| a.status != "stopped").count(),
                blocked: agents.iter().filter(|a| a.status == "blocked").count(),
                name: machine.config.name,
            }
        })
        .collect()
}

#[derive(Debug, Clone, Serialize)]
pub struct RemoteAgentDto {
    pub key: String,
    pub machine: String,
    pub id: String,
    pub project: String,
    pub provider: String,
    pub alias: Option<String>,
    pub model: Option<String>,
    pub status: String,
    pub reason: Option<String>,
    pub prompt: Option<crate::remote::Prompt>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SoundsDto {
    pub brown_noise: bool,
    pub classical_radio: bool,
    pub ocean_waves: bool,
    pub wind_chimes: bool,
    pub rainforest_rain: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct ToastDto {
    pub message: String,
    pub level: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct DesktopSnapshot {
    pub version: String,
    pub selected_workspace_id: Option<Uuid>,
    pub active_session_id: Option<Uuid>,
    pub split_view_enabled: bool,
    pub theme: ThemePaletteDto,
    pub available_themes: Vec<ThemePaletteDto>,
    pub workspaces: Vec<WorkspaceDto>,
    pub sessions: BTreeMap<Uuid, Vec<SessionDto>>,
    pub desk: Vec<crate::remote::DeskRowView>,
    pub servers: Vec<ServerDto>,
    pub jobs: Vec<JobDto>,
    pub media: Vec<MediaDto>,
    pub active_media_id: Option<String>,
    pub machines: Vec<MachineDto>,
    /// A Mac asking to connect to this one, waiting for your answer.
    pub pair_request: Option<crate::remote::pair::IncomingView>,
    /// This Mac asking to connect to another.
    pub pairing: Option<crate::remote::pair::OutgoingView>,
    pub remote_agents: Vec<RemoteAgentDto>,
    pub machines_message: Option<String>,
    pub phone_url: Option<String>,
    pub canvas_url: Option<String>,
    pub agents_config: Vec<AgentConfigDto>,
    pub sounds: SoundsDto,
    pub toasts: Vec<ToastDto>,
}

/// Server-to-client WebSocket JSON envelope.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerMessage {
    Snapshot {
        state: Box<DesktopSnapshot>,
    },
    Res {
        id: u64,
        ok: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        result: Option<serde_json::Value>,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    Event {
        event: String,
        data: serde_json::Value,
    },
}

/// Client-to-server WebSocket JSON command envelope.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ClientMessage {
    Cmd {
        id: u64,
        method: String,
        #[serde(default)]
        params: serde_json::Value,
    },
}

pub fn build_snapshot(state: &AppState) -> DesktopSnapshot {
    let selected_workspace_id = state.selected_workspace().map(|w| w.id);
    let active_session_id = state.active_session_id();

    // Build ordered workspace list matching TUI visual order.
    let order = state.workspace_visual_order();
    let mut workspaces = Vec::with_capacity(order.len());
    let mut sessions_map: BTreeMap<Uuid, Vec<SessionDto>> = BTreeMap::new();

    for idx in order {
        let Some(ws) = state.data.workspaces.get(idx) else {
            continue;
        };
        let mut blocked_count = 0usize;
        let ws_sessions = state
            .data
            .sessions
            .get(&ws.id)
            .map(|list| {
                list.iter()
                    .map(|session| {
                        let status_str = match session.status {
                            SessionStatus::Running => "running",
                            SessionStatus::Stopped => "stopped",
                            SessionStatus::Errored => "errored",
                        };
                        let (activity_str, blocked_reason) = if session.status
                            != SessionStatus::Running
                        {
                            ("stopped".to_string(), None)
                        } else if let Some(report) = state.effective_status(session.id) {
                            match report.activity {
                                Activity::NeedsAttention(_) => {
                                    blocked_count += 1;
                                    let reason = if report.reason.is_empty() {
                                        None
                                    } else {
                                        Some(report.reason.clone())
                                    };
                                    ("blocked".to_string(), reason)
                                }
                                Activity::Working => ("working".to_string(), None),
                                Activity::Idle | Activity::Exited => ("idle".to_string(), None),
                            }
                        } else if state.is_session_working(session.id) {
                            ("working".to_string(), None)
                        } else {
                            ("idle".to_string(), None)
                        };

                        let todos = session
                            .todo_queue
                            .items
                            .iter()
                            .map(|item| TodoItemDto {
                                id: item.id,
                                text: item.text.clone(),
                                state: match item.state {
                                    TodoState::Pending => "pending",
                                    TodoState::Running => "running",
                                    TodoState::Done => "done",
                                }
                                .to_string(),
                            })
                            .collect();

                        let steps = crate::app::tasks_view::current_batch(state, session.id)
                            .map(|(_, batch)| {
                                batch
                                    .tasks
                                    .iter()
                                    .map(|task| AgentStepDto {
                                        text: task.subject.clone(),
                                        state: match task.state {
                                            TaskState::Completed => "done",
                                            TaskState::InProgress => "doing",
                                            TaskState::Pending => "todo",
                                        }
                                        .to_string(),
                                    })
                                    .collect()
                            })
                            .unwrap_or_default();

                        let holding = {
                            let h = crate::app::todo_dispatch::holding(state, session.id);
                            let label = h.label();
                            if label.is_empty() {
                                None
                            } else {
                                Some(label.to_string())
                            }
                        };

                        let memory_mb = state
                            .system
                            .agent_memory
                            .get(&session.id)
                            .map(|m| m.total / (1024 * 1024));

                        SessionDto {
                            id: session.id,
                            short_id: session.short_id(),
                            workspace_id: session.workspace_id,
                            label: state.session_label(session.id),
                            display_name: session.display_name(),
                            command: session.agent_type.command().to_string(),
                            badge: session.agent_type.badge().to_string(),
                            alias: session.alias.clone(),
                            model: state
                                .session_model(session.id)
                                .as_deref()
                                .map(crate::models::model_label),
                            is_terminal: session.agent_type.is_terminal(),
                            is_agent: session.agent_type.is_agent(),
                            is_manager: session.agent_type.is_manager(),
                            api_key: session.agent_type.api_key_cmd().is_some(),
                            skip_permissions: session.dangerously_skip_permissions,
                            status: status_str.to_string(),
                            activity: activity_str,
                            blocked_reason,
                            duration: session.duration_string(),
                            worktree_path: session
                                .worktree_path
                                .as_ref()
                                .map(|p| p.display().to_string()),
                            worktree_branch: session.worktree_branch.clone(),
                            start_command: session.start_command.clone(),
                            resume_command: session.resume_hint.as_ref().map(|h| h.shell_command()),
                            memory_mb,
                            memory_over: state.system.memory_over.contains_key(&session.id),
                            has_live_pty: state.system.pty_handles.contains_key(&session.id),
                            todos,
                            todo_paused: session.todo_queue.paused,
                            todo_holding: holding,
                            steps,
                        }
                    })
                    .collect()
            })
            .unwrap_or_default();

        sessions_map.insert(ws.id, ws_sessions);

        let diff_stat = state.system.diff_stats.get(&ws.path).map(|d| DiffStatDto {
            files_changed: d.files_changed,
            insertions: d.insertions,
            deletions: d.deletions,
        });

        let notepad = state
            .data
            .notepads
            .get(&ws.id)
            .map(|ta| ta.lines().join("\n"))
            .unwrap_or_default();

        let parallel_tasks = ws
            .parallel_tasks
            .iter()
            .map(|t| ParallelTaskDto {
                id: t.id,
                prompt: t.prompt.clone(),
                source_branch: t.source_branch.clone(),
                attempts: t
                    .attempts
                    .iter()
                    .map(|a| ParallelAttemptDto {
                        id: a.id,
                        session_id: a.session_id,
                        agent: a.agent_type.display_name().to_string(),
                        branch: a.branch_name.clone(),
                        status: format!("{:?}", a.status).to_lowercase(),
                    })
                    .collect(),
            })
            .collect();

        workspaces.push(WorkspaceDto {
            id: ws.id,
            name: ws.name.clone(),
            path: ws.path.display().to_string(),
            global: ws.global,
            last_active: ws.last_active_display(),
            pinned_terminal_ids: ws.pinned_terminal_ids.clone(),
            active_worktree_session_id: ws.active_worktree_session_id,
            last_active_session_id: ws.last_active_session_id,
            is_working: state.is_workspace_working(ws.id),
            blocked_count,
            diff_stat,
            notepad,
            parallel_tasks,
        });
    }

    // Reuse published remote snapshot for desk and media library.
    let (desk, media_views) = state
        .system
        .remote_state
        .lock()
        .map(|snap| (snap.desk.clone(), snap.media.clone()))
        .unwrap_or_default();

    let media = media_views
        .into_iter()
        .map(|v| {
            let url = format!("/api/media/{}", v.id);
            let poster_url = v.poster.then(|| format!("/api/media/{}/poster", v.id));
            MediaDto {
                id: v.id,
                agent: v.agent,
                name: v.name,
                kind: v.kind,
                poster: v.poster,
                at: v.at,
                url,
                poster_url,
            }
        })
        .collect();

    let active_media_id = state
        .ui
        .media_preview
        .as_ref()
        .map(|p| p.artifact.view.id.clone());

    let servers = crate::app::servers::all_rows(state)
        .into_iter()
        .map(|row| ServerDto {
            project_id: row.project,
            project_name: row.name,
            pid: row.server.pid,
            port: row.server.port,
            command: row.server.command.clone(),
            url: row.server.url(),
            cwd: row.server.cwd.display().to_string(),
            stopping: state.ui.servers.is_stopping(&row.server),
        })
        .collect();

    let jobs = crate::app::jobs::all_rows(state)
        .into_iter()
        .map(|row| {
            let workspace_path = state
                .get_workspace(row.key.workspace)
                .map(|w| w.path.clone());
            let (total_runs, completed_runs, recent_runs, lessons, prompt_preview) =
                if let Some(pj) = state.system.project_jobs.get(&row.key.workspace) {
                    let runs = pj.runs.get(&row.key.id).cloned().unwrap_or_default();
                    let total = runs.len();
                    let completed = runs
                        .iter()
                        .filter(|r| matches!(r.status, crate::jobs::RunStatus::Completed))
                        .count();
                    let recent = runs
                        .iter()
                        .rev()
                        .take(20)
                        .map(|r| {
                            let duration_secs = r.ended_utc.map(|end| {
                                end.signed_duration_since(r.started_utc).num_seconds().max(0)
                                    as u64
                            });
                            JobRunDto {
                                run_id: r.run_id.clone(),
                                status: format!("{:?}", r.status).to_lowercase(),
                                started_at: r.started_utc.to_rfc3339(),
                                duration_secs,
                                agent: r.agent.clone(),
                                summary: r.summary.clone(),
                            }
                        })
                        .collect();
                    let lessons_text = pj.lessons.get(&row.key.id).cloned().unwrap_or_default();
                    let prompt = match (&row.job, &workspace_path) {
                        (Some(def), Some(root)) => {
                            crate::jobs::prompt::compose(root, def, "preview").unwrap_or_default()
                        }
                        _ => String::new(),
                    };
                    (total, completed, recent, lessons_text, prompt)
                } else {
                    (0, 0, Vec::new(), String::new(), String::new())
                };

            JobDto {
                workspace_id: row.key.workspace,
                project_name: row.project,
                id: row.key.id,
                title: row
                    .job
                    .as_ref()
                    .map(|j| j.title.clone())
                    .unwrap_or_else(|| "Manifest Error".into()),
                description: row
                    .job
                    .as_ref()
                    .map(|j| j.description.clone())
                    .filter(|s| !s.is_empty()),
                agent: row.job.as_ref().and_then(|j| j.agent.clone()),
                every: row
                    .job
                    .as_ref()
                    .and_then(|j| j.every)
                    .map(|d| format!("{}m", d.as_secs() / 60)),
                due: row.due,
                open_session: row.open_session,
                error: row.error,
                total_runs,
                completed_runs,
                recent_runs,
                lessons,
                prompt_preview,
            }
        })
        .collect();

    let phone_url = state.system.remote.as_ref().map(|r| r.config.url());
    let canvas_url = state.system.canvas.as_ref().map(|c| {
        let ws_id = selected_workspace_id.map(|id| id.to_string());
        c.url(ws_id.as_deref())
    });

    let agents_config = state
        .system
        .user_config
        .agents
        .iter()
        .map(|a| AgentConfigDto {
            command: a.command.clone(),
            display_name: a.display_name.clone(),
            badge: a.badge.clone(),
            hotkey: a.hotkey.clone(),
            enabled: a.enabled,
            api_key: a
                .api_key_cmd
                .as_deref()
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false),
            api_key_cmd: a.api_key_cmd.clone(),
        })
        .collect();

    let remote_agents = crate::app::machines::rows()
        .into_iter()
        .map(|row| RemoteAgentDto {
            key: row.key(),
            machine: row.machine,
            id: row.agent.id,
            project: row.agent.project,
            provider: row.agent.provider,
            alias: row.agent.alias,
            model: row.agent.model,
            status: row.agent.status,
            reason: row.agent.reason,
            prompt: row.agent.prompt,
        })
        .collect();

    let machines_message = state.ui.machines.message.clone();

    let sounds = SoundsDto {
        brown_noise: state.system.brown_noise_playing,
        classical_radio: state.system.classical_radio_playing,
        ocean_waves: state.system.ocean_waves_playing,
        wind_chimes: state.system.wind_chimes_playing,
        rainforest_rain: state.system.rainforest_rain_playing,
    };

    let toasts = state
        .ui
        .toasts
        .iter()
        .map(|t| ToastDto {
            message: t.message.clone(),
            level: match t.level {
                ToastLevel::Info => "info",
                ToastLevel::Success => "success",
                ToastLevel::Warning => "warning",
                ToastLevel::Error => "error",
            }
            .to_string(),
        })
        .collect();

    DesktopSnapshot {
        version: env!("CARGO_PKG_VERSION").to_string(),
        selected_workspace_id,
        active_session_id,
        split_view_enabled: state.ui.layout.split_view_enabled,
        theme: theme_dto(state.ui.theme_mode),
        available_themes: ThemeMode::ALL.into_iter().map(theme_dto).collect(),
        workspaces,
        sessions: sessions_map,
        desk,
        servers,
        jobs,
        media,
        active_media_id,
        machines: machines(),
        pair_request: crate::remote::pair::incoming(),
        pairing: crate::remote::pair::outgoing(),
        remote_agents,
        machines_message,
        phone_url,
        canvas_url,
        agents_config,
        sounds,
        toasts,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex_luma(hex: &str) -> u32 {
        let h = hex.trim_start_matches('#');
        let r = u32::from_str_radix(&h[0..2], 16).unwrap();
        let g = u32::from_str_radix(&h[2..4], 16).unwrap();
        let b = u32::from_str_radix(&h[4..6], 16).unwrap();
        (r * 299 + g * 587 + b * 114) / 1000
    }

    #[test]
    fn dark_theme_dtos_emit_dark_backgrounds() {
        for mode in ThemeMode::ALL {
            let dto = theme_dto(mode);
            let bg_luma = hex_luma(&dto.bg);
            let fg_luma = hex_luma(&dto.fg);
            if dto.is_dark {
                assert!(
                    bg_luma < 45,
                    "{} should have a dark bg, got {} (luma {})",
                    dto.name,
                    dto.bg,
                    bg_luma
                );
                assert!(
                    fg_luma > 180,
                    "{} should have a light fg, got {} (luma {})",
                    dto.name,
                    dto.fg,
                    fg_luma
                );
            } else {
                assert!(
                    bg_luma > 180,
                    "{} should have a light bg, got {} (luma {})",
                    dto.name,
                    dto.bg,
                    bg_luma
                );
            }
        }
    }
}
