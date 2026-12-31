use crate::models::{Session, SessionStatus, Workspace};
use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use uuid::Uuid;

/// Schema version of `state.json`. Bump this whenever the on-disk format
/// gains a required field or otherwise becomes incompatible with the prior
/// shape, and add a migration arm in `migrate_state`. Files without a
/// `version` field on disk are treated as version 1 (the original shape).
pub const STATE_SCHEMA_VERSION: u32 = 1;

fn default_state_version() -> u32 {
    1
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PersistedState {
    #[serde(default = "default_state_version")]
    pub version: u32,
    pub workspaces: Vec<Workspace>,
    pub sessions: HashMap<Uuid, Vec<Session>>,
    #[serde(default)]
    pub notepad_content: HashMap<Uuid, String>, // workspace_id -> notepad text
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GlobalConfig {
    #[serde(default = "default_banner_visible")]
    pub banner_visible: bool,

    // Pane ratios (persisted across sessions)
    #[serde(default = "default_left_panel_ratio")]
    pub left_panel_ratio: f32,
    #[serde(default = "default_workspace_ratio")]
    pub workspace_ratio: f32,
    #[serde(default = "default_sessions_ratio")]
    pub sessions_ratio: f32,
    /// Read-only migration input; removed panes are never written back.
    #[serde(
        default,
        rename = "tasks_ratio",
        alias = "todos_ratio",
        skip_serializing
    )]
    pub legacy_tasks_ratio: Option<f32>,
    #[serde(default = "default_output_split_ratio")]
    pub output_split_ratio: f32,

    #[serde(default, deserialize_with = "theme_or_default")]
    pub theme_mode: crate::theme::ThemeMode,
}

/// A theme name this build does not have falls back to the default instead of
/// failing the parse.
///
/// Themes get added over time, and `load_config` gives up on the whole file
/// when any field does not deserialize — so without this, picking a new theme
/// and then running an older binary once would cost you every pane ratio in
/// the config, to fix a field that has a perfectly good default.
fn theme_or_default<'de, D>(deserializer: D) -> Result<crate::theme::ThemeMode, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let name = String::deserialize(deserializer)?;
    Ok(crate::theme::ThemeMode::from_name(&name).unwrap_or_default())
}

fn default_banner_visible() -> bool {
    true
}

fn default_left_panel_ratio() -> f32 {
    0.30
}

fn default_workspace_ratio() -> f32 {
    0.40
}

fn default_sessions_ratio() -> f32 {
    0.70
}

fn default_output_split_ratio() -> f32 {
    0.50
}

impl GlobalConfig {
    pub fn sessions_share(&self) -> f32 {
        (self.sessions_ratio + (1.0 - self.sessions_ratio) * self.legacy_tasks_ratio.unwrap_or(0.0))
            .clamp(0.15, 0.85)
    }
}

impl Default for GlobalConfig {
    fn default() -> Self {
        Self {
            banner_visible: default_banner_visible(),
            left_panel_ratio: default_left_panel_ratio(),
            workspace_ratio: default_workspace_ratio(),
            sessions_ratio: default_sessions_ratio(),
            legacy_tasks_ratio: None,
            output_split_ratio: default_output_split_ratio(),
            theme_mode: crate::theme::ThemeMode::default(),
        }
    }
}

impl PersistedState {
    pub fn new() -> Self {
        Self {
            version: STATE_SCHEMA_VERSION,
            workspaces: Vec::new(),
            sessions: HashMap::new(),
            notepad_content: HashMap::new(),
        }
    }
}

/// Migrate a raw JSON value written by an older schema version up to the
/// current shape. Currently a no-op (we only have v1), but future bumps add
/// arms here. Files saved by a *newer* version than we know about are
/// rejected — silently downgrading would lose fields the user's data depends
/// on.
fn migrate_state(mut value: serde_json::Value, from_version: u32) -> Result<serde_json::Value> {
    if from_version > STATE_SCHEMA_VERSION {
        return Err(anyhow!(
            "state.json was written by a newer workbench (schema v{from_version}); \
             refusing to load to avoid data loss"
        ));
    }

    // Future migrations slot in here, e.g.:
    //   if from_version < 2 { value = migrate_v1_to_v2(value)?; }

    // Stamp the current version so the in-memory value is consistent.
    if let serde_json::Value::Object(ref mut map) = value {
        map.insert(
            "version".to_string(),
            serde_json::Value::from(STATE_SCHEMA_VERSION),
        );
    }
    Ok(value)
}

fn config_path() -> Result<PathBuf> {
    let config_dir = dirs::config_dir()
        .ok_or_else(|| anyhow::anyhow!("Could not find config directory"))?
        .join("workbench");

    // Create directory if it doesn't exist
    if !config_dir.exists() {
        fs::create_dir_all(&config_dir)?;
    }

    Ok(config_dir.join("state.json"))
}

pub fn load() -> Result<PersistedState> {
    let path = config_path()?;

    if !path.exists() {
        return Ok(PersistedState::new());
    }

    match load_inner(&path) {
        Ok(state) => Ok(state),
        Err(err) => {
            // Preserve the unreadable file instead of letting the next save
            // overwrite it. This protects users from silent data loss when a
            // schema bump or disk corruption breaks `load`.
            let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
            let backup = path.with_file_name(format!("state.json.corrupt-{stamp}"));
            if let Err(rename_err) = fs::rename(&path, &backup) {
                crate::logger::warn(format!(
                    "could not back up corrupt state.json to {}: {rename_err}",
                    backup.display()
                ));
            } else {
                crate::logger::warn(format!(
                    "state.json failed to load ({err}); preserved at {}",
                    backup.display()
                ));
            }
            Err(err)
        }
    }
}

/// The folders of the saved workspaces, for a reader that must not touch the
/// file: `load` sets an unreadable one aside.
pub fn saved_workspace_paths() -> Vec<PathBuf> {
    config_path()
        .ok()
        .and_then(|path| fs::read(path).ok())
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .and_then(|state| {
            let workspaces = state.get("workspaces")?.as_array()?;
            Some(
                workspaces
                    .iter()
                    .filter_map(|w| w.get("path")?.as_str().map(PathBuf::from))
                    .collect(),
            )
        })
        .unwrap_or_default()
}

fn load_inner(path: &PathBuf) -> Result<PersistedState> {
    let contents = fs::read_to_string(path)?;

    // Peek at the version field before fully deserializing so we can refuse
    // forward-version files explicitly and run migrations for backward ones.
    let raw: serde_json::Value = serde_json::from_str(&contents)?;
    let from_version = raw
        .get("version")
        .and_then(|v| v.as_u64())
        .map(|v| v as u32)
        .unwrap_or(1);
    let migrated = migrate_state(raw, from_version)?;
    let mut state: PersistedState = serde_json::from_value(migrated)?;

    // Mark all sessions as stopped (PTYs don't survive restart)
    for sessions in state.sessions.values_mut() {
        for session in sessions.iter_mut() {
            if session.status == SessionStatus::Running {
                session.status = SessionStatus::Stopped;
            }
            // And nothing it was told to do is still in flight, for the same
            // reason: the turn died with the process. A queued item left
            // `Running` used to survive the restart with its old `sent_at`,
            // and the first idle report from the restarted agent retired it as
            // Done — so work that was interrupted was silently skipped rather
            // than redone. Put it back at the head of the queue.
            session.todo_queue.requeue_running();
        }
    }

    // Clean up orphaned active_worktree_session_id references
    // (can happen if session was deleted without clearing the workspace reference)
    for workspace in state.workspaces.iter_mut() {
        if let Some(worktree_session_id) = workspace.active_worktree_session_id {
            let session_exists = state
                .sessions
                .get(&workspace.id)
                .map(|sessions| sessions.iter().any(|s| s.id == worktree_session_id))
                .unwrap_or(false);
            if !session_exists {
                workspace.active_worktree_session_id = None;
            }
        }
    }

    Ok(state)
}

/// Borrowing view of state for serialization (avoids cloning all data on save)
#[derive(Serialize)]
struct PersistedStateRef<'a> {
    version: u32,
    workspaces: &'a [Workspace],
    sessions: &'a HashMap<Uuid, Vec<Session>>,
    notepad_content: &'a HashMap<Uuid, String>,
}

/// Serialize the full persisted state to a JSON string. Cheap and in-memory,
/// so it can run on the event loop; hand the result to [`write_state_file`]
/// (ideally on a blocking thread) to hit disk.
pub fn serialize_state(
    workspaces: &[Workspace],
    sessions: &HashMap<Uuid, Vec<Session>>,
    notepad_content: &HashMap<Uuid, String>,
) -> Result<String> {
    let state = PersistedStateRef {
        version: STATE_SCHEMA_VERSION,
        workspaces,
        sessions,
        notepad_content,
    };
    Ok(serde_json::to_string_pretty(&state)?)
}

/// Write pre-serialized state to `state.json` atomically.
pub fn write_state_file(json: &str) -> Result<()> {
    let path = config_path()?;
    write_atomic(&path, json.as_bytes())
}

/// Write via temp file + rename so a crash mid-write can never leave a
/// truncated file behind — the corrupt-file backup in `load` only helps
/// against files that were already bad, not ones we mangle ourselves.
fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    // Serialize concurrent background writers so temp-file writes and renames
    // can't interleave.
    static WRITE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = WRITE_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());

    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, bytes)?;
    fs::rename(&tmp, path)?;
    Ok(())
}

fn global_config_path() -> Result<PathBuf> {
    let config_dir = dirs::config_dir()
        .ok_or_else(|| anyhow::anyhow!("Could not find config directory"))?
        .join("workbench");

    if !config_dir.exists() {
        fs::create_dir_all(&config_dir)?;
    }

    Ok(config_dir.join("config.json"))
}

pub fn load_config() -> Result<GlobalConfig> {
    let path = global_config_path()?;

    if !path.exists() {
        return Ok(GlobalConfig::default());
    }

    let contents = fs::read_to_string(&path)?;
    let config: GlobalConfig = serde_json::from_str(&contents)?;
    Ok(config)
}

pub fn save_config(config: &GlobalConfig) -> Result<()> {
    let path = global_config_path()?;
    let contents = serde_json::to_string_pretty(config)?;
    write_atomic(&path, contents.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Sessions saved before jobs existed carry no `job` link.
    #[test]
    fn a_session_saved_without_a_job_link_still_loads() {
        let session: crate::models::Session = serde_json::from_value(serde_json::json!({
            "id": Uuid::new_v4(),
            "workspace_id": Uuid::new_v4(),
            "agent_type": "Claude",
            "status": "Running",
            "started_at": "2026-01-01T00:00:00Z",
            "stopped_at": null
        }))
        .expect("a pre-jobs session must still deserialize");
        assert!(session.job.is_none());
        let linked = serde_json::json!({
            "id": Uuid::new_v4(),
            "workspace_id": Uuid::new_v4(),
            "agent_type": "Claude",
            "status": "Running",
            "started_at": "2026-01-01T00:00:00Z",
            "stopped_at": null,
            "job": {"job_id": "tiktok", "run_id": "r1"}
        });
        let session: crate::models::Session = serde_json::from_value(linked).unwrap();
        assert_eq!(session.job.as_ref().unwrap().run_id, "r1");
    }

    /// Files written before the todos pane became the tasks pane still carry
    /// `todos` on each workspace and `todos_ratio` in the config.
    #[test]
    fn pre_tasks_pane_files_still_load() {
        let workspace: Workspace = serde_json::from_value(serde_json::json!({
            "id": Uuid::new_v4(),
            "name": "w",
            "path": "/tmp/w",
            "created_at": "2026-01-01T00:00:00Z",
            "pinned_terminal_ids": [],
            "status": "Working",
            "todos": [{
                "id": Uuid::new_v4(),
                "description": "an old todo",
                "status": "Pending",
                "created_at": "2026-01-01T00:00:00Z"
            }],
            "parallel_tasks": []
        }))
        .expect("workspace with a legacy todos array must still deserialize");
        assert_eq!(workspace.name, "w");

        let config: GlobalConfig = serde_json::from_value(serde_json::json!({
            "banner_visible": true,
            "left_panel_ratio": 0.3,
            "workspace_ratio": 0.2,
            "sessions_ratio": 0.3,
            "todos_ratio": 0.42,
            "output_split_ratio": 0.5,
            "theme_mode": "Dark"
        }))
        .expect("config with todos_ratio must still deserialize");
        assert!((config.sessions_share() - 0.594).abs() < 0.0001);
        assert!(serde_json::to_value(&config)
            .unwrap()
            .get("tasks_ratio")
            .is_none());
    }

    /// The theme field is a name, and names outlive the build that wrote them.
    #[test]
    fn a_theme_name_this_build_does_not_have_costs_only_the_theme() {
        // Written by a newer build, read by this one.
        let config: GlobalConfig = serde_json::from_value(serde_json::json!({
            "banner_visible": false,
            "left_panel_ratio": 0.42,
            "theme_mode": "Sometheme"
        }))
        .expect("an unknown theme must not fail the whole config");
        assert_eq!(config.theme_mode, crate::theme::ThemeMode::default());
        assert!(
            (config.left_panel_ratio - 0.42).abs() < f32::EPSILON,
            "the rest of the config has to survive the fallback",
        );
        assert!(!config.banner_visible);

        // The two that existed before there was a registry still land.
        for (stored, want) in [
            ("Dark", crate::theme::ThemeMode::Dark),
            ("Light", crate::theme::ThemeMode::Light),
            ("Kimidori", crate::theme::ThemeMode::Kimidori),
        ] {
            let config: GlobalConfig =
                serde_json::from_value(serde_json::json!({ "theme_mode": stored })).unwrap();
            assert_eq!(config.theme_mode, want, "{stored} did not round-trip");
        }

        // And what we write is what we can read back.
        let round = serde_json::to_string(&GlobalConfig {
            theme_mode: crate::theme::ThemeMode::Botan,
            ..GlobalConfig::default()
        })
        .unwrap();
        let back: GlobalConfig = serde_json::from_str(&round).unwrap();
        assert_eq!(back.theme_mode, crate::theme::ThemeMode::Botan);
    }
}

#[cfg(test)]
mod restart_tests {
    use super::*;
    use crate::models::{AgentType, Session, TodoState, Workspace};

    /// What a crash used to cost: an item handed to an agent was still marked
    /// `Running` in the saved state, so after the restart the agent's first
    /// idle report retired it as Done — even though its turn had been killed
    /// with the process and the work was never done.
    #[test]
    fn work_interrupted_by_a_restart_is_queued_again_not_marked_done() {
        let workspace = Workspace::new("w".into(), std::path::PathBuf::from("/tmp/w"));
        let mut session = Session::new(workspace.id, AgentType::Claude, false);
        session.status = SessionStatus::Running;
        session.todo_queue.add("ship the migration");
        let id = session.todo_queue.next_pending().unwrap().id;
        session.todo_queue.mark_running(id);
        assert_eq!(session.todo_queue.items[0].state, TodoState::Running);
        assert!(session.todo_queue.items[0].sent_at.is_some());

        let mut state = PersistedState {
            version: default_state_version(),
            workspaces: vec![workspace.clone()],
            sessions: [(workspace.id, vec![session])].into_iter().collect(),
            notepad_content: Default::default(),
        };

        // The same pass that decides a PTY did not survive the restart.
        for sessions in state.sessions.values_mut() {
            for session in sessions.iter_mut() {
                if session.status == SessionStatus::Running {
                    session.status = SessionStatus::Stopped;
                }
                session.todo_queue.requeue_running();
            }
        }

        let restored = &state.sessions[&workspace.id][0];
        assert_eq!(
            restored.status,
            SessionStatus::Stopped,
            "restarted, not live"
        );
        assert_eq!(
            restored.todo_queue.items[0].state,
            TodoState::Pending,
            "the interrupted item must be waiting again, not skipped"
        );
        assert!(
            restored.todo_queue.items[0].sent_at.is_none(),
            "clearing sent_at is what stops it being retired on the next idle"
        );
    }
}
