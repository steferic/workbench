use super::agent::AgentType;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SessionStatus {
    Running,
    Stopped,
    Errored,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Session {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub agent_type: AgentType,
    #[serde(default = "default_dangerously_skip_permissions")]
    pub dangerously_skip_permissions: bool,
    pub status: SessionStatus,
    pub started_at: DateTime<Utc>,
    pub stopped_at: Option<DateTime<Utc>>,
    /// Optional startup command for terminal sessions
    #[serde(default)]
    pub start_command: Option<String>,
    /// If part of a parallel task, links to the attempt
    #[serde(default)]
    pub parallel_attempt_id: Option<Uuid>,
    /// Path to git worktree if using worktree isolation
    #[serde(default)]
    pub worktree_path: Option<PathBuf>,
    /// Branch name for this session's worktree
    #[serde(default)]
    pub worktree_branch: Option<String>,
    /// If this is a worktree-viewing terminal, links to the agent session it's viewing
    #[serde(default)]
    pub worktree_viewer_for: Option<Uuid>,
    /// Human-friendly name for agent-to-agent addressing (`workbench alias`).
    #[serde(default)]
    pub alias: Option<String>,
    /// The agent's own conversation id (Claude session uuid, Codex rollout
    /// id), learned from its session log. Restarting resumes THIS
    /// conversation; without it we can only ask for the most recent one in
    /// the directory, which collides when a project runs several agents.
    #[serde(default)]
    pub provider_session_id: Option<String>,
    /// Where that conversation is journalled. Only *running* sessions are
    /// resolved to a store (see `handler::plan_task_refresh`), so without
    /// remembering the path a stopped agent's history becomes unreadable the
    /// moment workbench restarts — though the file is still sitting there.
    #[serde(default)]
    pub journal_path: Option<std::path::PathBuf>,
    /// Work queued for this agent, dispatched one item at a time as its turns
    /// end (see `app::todo_dispatch`). Workbench's own state, unlike the
    /// mirrored task list the agent maintains for itself.
    #[serde(default)]
    pub todo_queue: super::TodoQueue,
    /// The repeatable job run this session was started for, if any (see
    /// `jobs`). Persisted so a restart still knows which ledger line to close.
    #[serde(default)]
    pub job: Option<JobLink>,
    /// One-shot helpers stay in the workspace for transcript review.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub helper_run: Option<Uuid>,
    /// A helper can read a parent's checkout without owning its lifecycle.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub helper_workdir: Option<PathBuf>,
    /// Program Resume Protocol (`OSC 7577`) hint reported by the running CLI,
    /// persisted so daemon restarts can restore arbitrary compatible programs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resume_hint: Option<crate::resume::ResumeHint>,
}

/// Which job and which run of it a session belongs to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct JobLink {
    pub job_id: String,
    pub run_id: String,
}

impl Session {
    pub fn new(
        workspace_id: Uuid,
        agent_type: AgentType,
        dangerously_skip_permissions: bool,
    ) -> Self {
        let id = Uuid::new_v4();
        // A manager starts with its brief already queued. Seeded here rather
        // than at the call sites so no route into existence can produce a
        // manager that was never told what it is.
        let mut todo_queue = super::TodoQueue::default();
        if agent_type.is_manager() {
            todo_queue.add(super::manager_brief(&Self::short_id_of(id)));
        }
        Self {
            id,
            workspace_id,
            agent_type,
            dangerously_skip_permissions,
            status: SessionStatus::Running,
            started_at: Utc::now(),
            stopped_at: None,
            start_command: None,
            parallel_attempt_id: None,
            worktree_path: None,
            worktree_branch: None,
            worktree_viewer_for: None,
            alias: None,
            provider_session_id: None,
            journal_path: None,
            todo_queue,
            job: None,
            helper_run: None,
            helper_workdir: None,
            resume_hint: None,
        }
    }

    /// Create a new session for a parallel task attempt
    pub fn new_parallel(
        workspace_id: Uuid,
        agent_type: AgentType,
        dangerously_skip_permissions: bool,
        parallel_attempt_id: Uuid,
    ) -> Self {
        Self {
            id: Uuid::new_v4(),
            workspace_id,
            agent_type,
            dangerously_skip_permissions,
            status: SessionStatus::Running,
            started_at: Utc::now(),
            stopped_at: None,
            start_command: None,
            parallel_attempt_id: Some(parallel_attempt_id),
            worktree_path: None,
            worktree_branch: None,
            worktree_viewer_for: None,
            alias: None,
            provider_session_id: None,
            journal_path: None,
            todo_queue: super::TodoQueue::default(),
            job: None,
            helper_run: None,
            helper_workdir: None,
            resume_hint: None,
        }
    }

    /// Create a new session with worktree isolation
    pub fn new_with_worktree(
        workspace_id: Uuid,
        agent_type: AgentType,
        dangerously_skip_permissions: bool,
        worktree_path: PathBuf,
        worktree_branch: String,
    ) -> Self {
        Self {
            id: Uuid::new_v4(),
            workspace_id,
            agent_type,
            dangerously_skip_permissions,
            status: SessionStatus::Running,
            started_at: Utc::now(),
            stopped_at: None,
            start_command: None,
            parallel_attempt_id: None,
            worktree_path: Some(worktree_path),
            worktree_branch: Some(worktree_branch),
            worktree_viewer_for: None,
            alias: None,
            provider_session_id: None,
            journal_path: None,
            todo_queue: super::TodoQueue::default(),
            job: None,
            helper_run: None,
            helper_workdir: None,
            resume_hint: None,
        }
    }

    /// Create a terminal for viewing a worktree
    pub fn new_worktree_viewer(workspace_id: Uuid, name: String, viewing_session_id: Uuid) -> Self {
        Self {
            id: Uuid::new_v4(),
            workspace_id,
            agent_type: AgentType::Terminal(name),
            dangerously_skip_permissions: false,
            status: SessionStatus::Running,
            started_at: Utc::now(),
            stopped_at: None,
            start_command: None,
            parallel_attempt_id: None,
            worktree_path: None,
            worktree_branch: None,
            worktree_viewer_for: Some(viewing_session_id),
            alias: None,
            provider_session_id: None,
            journal_path: None,
            todo_queue: super::TodoQueue::default(),
            job: None,
            helper_run: None,
            helper_workdir: None,
            resume_hint: None,
        }
    }

    /// Check if this session uses worktree isolation
    pub fn has_worktree(&self) -> bool {
        self.worktree_path.is_some()
    }

    pub fn display_name(&self) -> String {
        format!(
            "{} ({})",
            self.agent_type.display_name(),
            &self.id.to_string()[..8]
        )
    }

    pub fn short_id(&self) -> String {
        Self::short_id_of(self.id)
    }

    /// The address form workbench injects as `WORKBENCH_SESSION`, derivable
    /// from an id alone (a deleted session has no struct left to ask).
    pub fn short_id_of(id: Uuid) -> String {
        id.to_string()[..8].to_string()
    }

    pub fn duration(&self) -> chrono::Duration {
        let end = self.stopped_at.unwrap_or_else(Utc::now);
        end - self.started_at
    }

    pub fn duration_string(&self) -> String {
        let duration = self.duration();
        let hours = duration.num_hours();
        let minutes = duration.num_minutes() % 60;
        let seconds = duration.num_seconds() % 60;

        if hours > 0 {
            format!("{}h {}m", hours, minutes)
        } else if minutes > 0 {
            format!("{}m {}s", minutes, seconds)
        } else {
            format!("{}s", seconds)
        }
    }

    pub fn mark_stopped(&mut self) {
        self.status = SessionStatus::Stopped;
        self.stopped_at = Some(Utc::now());
    }

    pub fn mark_errored(&mut self) {
        self.status = SessionStatus::Errored;
        self.stopped_at = Some(Utc::now());
    }
}

fn default_dangerously_skip_permissions() -> bool {
    true
}
