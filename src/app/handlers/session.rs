use crate::app::pty_ops::request_pty_resize;
use crate::app::{Action, AppState, FocusPanel, InputMode, PendingDelete, Toast, ToastLevel};
use crate::git;
use crate::models::{AgentType, AttemptStatus, Session};
use crate::pty::{PtyHandle, PtyManager, Resume, SessionSpawnConfig};
use anyhow::Result;
use std::time::Duration;
use tokio::sync::mpsc;
use uuid::Uuid;

use super::session_worktree::{
    handle_confirm_merge_with_commit, handle_merge_checked, handle_merge_finished,
    handle_merge_session_worktree, handle_switch_to_worktree,
};
use super::{report_background_error, report_runtime_error, report_spawn_error, save_state};

fn show_toast(state: &mut AppState, msg: impl Into<String>, level: ToastLevel) {
    let duration = match level {
        ToastLevel::Error => Duration::from_secs(5),
        _ => Duration::from_secs(3),
    };
    state
        .ui
        .toasts
        .push_back(Toast::new(msg.into(), level, duration));
    while state.ui.toasts.len() > 5 {
        state.ui.toasts.pop_front();
    }
}

pub fn handle_session_action(
    state: &mut AppState,
    action: Action,
    pty_manager: &PtyManager,
    action_tx: &mpsc::UnboundedSender<Action>,
    pty_tx: &mpsc::Sender<Action>,
) -> Result<()> {
    match action {
        Action::CreateSession(agent_type, dangerously_skip_permissions, with_worktree) => {
            create_session(
                state,
                agent_type,
                dangerously_skip_permissions,
                with_worktree,
                pty_manager,
                action_tx,
                pty_tx,
            );
        }
        Action::CreateSessionIn(
            workspace_id,
            agent_type,
            dangerously_skip_permissions,
            with_worktree,
        ) => {
            create_session_in(
                state,
                workspace_id,
                agent_type,
                dangerously_skip_permissions,
                with_worktree,
                pty_manager,
                action_tx,
                pty_tx,
            );
        }
        Action::CreateTerminal => {
            create_terminal(state, pty_manager, pty_tx);
        }
        Action::ActivateSession(session_id) => {
            if state.active_session_id() != Some(session_id) {
                crate::app::selection::clear_active_text_selection(state);
            }
            state.set_active_session_id(Some(session_id));
            state.set_output_scroll_offset(0);
            state.set_output_content_length(0);

            // Save as last active session for the workspace
            if let Some(ws) = state.selected_workspace_mut() {
                ws.last_active_session_id = Some(session_id);
            }
        }
        Action::RestartSession(session_id) => {
            restart_session(state, session_id, pty_manager, action_tx, pty_tx);
        }
        Action::StopSession(session_id) => {
            let send_error = state
                .system
                .pty_handles
                .get_mut(&session_id)
                .and_then(|handle| handle.send_input(&[0x03]).err());
            if let Some(err) = send_error {
                report_runtime_error(
                    state,
                    "failed to send stop signal to PTY",
                    err,
                    "Failed to stop session",
                );
            }
        }
        Action::KillSession(session_id) => {
            crate::app::jobs::close_run(state, session_id, crate::jobs::RunStatus::Aborted);
            crate::app::cleanup::stop_session(state, session_id);

            if let Some(session) = state.get_session_mut(session_id) {
                session.mark_stopped();
            }
            state.clear_active_session_everywhere(session_id);
            save_state(state, "failed to save killed session");
        }
        Action::InitiateDeleteSession(id, name) => {
            state.ui.pending_delete = Some(PendingDelete::Session(id, name));
        }
        Action::ConfirmDeleteSession => {
            confirm_delete_session(state, action_tx);
        }
        Action::CancelPendingDelete => {
            state.ui.pending_delete = None;
        }
        Action::MergeSessionWorktree(session_id) => {
            handle_merge_session_worktree(state, action_tx, session_id);
        }
        Action::SessionWorktreeMergeChecked {
            session_id,
            has_changes,
            workspace_clean,
        } => {
            handle_merge_checked(state, action_tx, session_id, has_changes, workspace_clean);
        }
        Action::SessionWorktreeMergeFinished {
            session_id,
            committed,
            outcome,
        } => {
            handle_merge_finished(state, session_id, committed, outcome);
        }
        Action::SessionWorktreeCreated {
            workspace_id,
            session_id,
            agent_type,
            dangerously_skip_permissions,
            worktree,
            failed,
        } => {
            finish_worktree_session_spawn(
                state,
                pty_manager,
                pty_tx,
                workspace_id,
                session_id,
                agent_type,
                dangerously_skip_permissions,
                worktree,
                failed,
            );
        }
        Action::ConfirmMergeWithCommit => {
            handle_confirm_merge_with_commit(state, action_tx);
        }
        Action::CancelMerge => {
            state.ui.merging_session_id = None;
            state.ui.input_mode = InputMode::Normal;
        }
        Action::SwitchToWorktree(session_id_opt) => {
            handle_switch_to_worktree(state, pty_manager, pty_tx, session_id_opt);
        }
        Action::EnterCreateSessionMode => {
            if state.selected_workspace().is_some() {
                state.ui.input_mode = InputMode::CreateSession;
            }
        }
        Action::EnterCreateManagerMode => {
            state.ui.input_mode = InputMode::CreateManager;
        }
        Action::EnterSetStartCommandMode => {
            let session_info = state
                .selected_session()
                .filter(|s| s.agent_type.is_terminal())
                .map(|s| (s.id, s.start_command.clone()));

            if let Some((session_id, existing_cmd)) = session_info {
                state.ui.editing_session_id = Some(session_id);
                state.ui.input_buffer = existing_cmd.unwrap_or_default();
                state.ui.input_mode = InputMode::SetStartCommand;
            }
        }
        Action::SetStartCommand(session_id, command) => {
            if let Some(session) = state.get_session_mut(session_id) {
                session.start_command = if command.is_empty() {
                    None
                } else {
                    Some(command)
                };
            }
            state.ui.input_mode = InputMode::Normal;
            state.ui.input_buffer.clear();
            state.ui.editing_session_id = None;
            save_state(state, "failed to save start command");
        }
        Action::PinSession(session_id) => {
            if state.pin_terminal_for_selected(session_id) {
                state.ui.layout.split_view_enabled = true;
                // Focus the new pane; its per-pane state starts zeroed because
                // pin_terminal_for_selected pushes a fresh PinnedPaneState.
                let new_idx = state.pinned_count().saturating_sub(1);
                state.set_focused_pinned_pane(new_idx);
                request_pty_resize(state);
                save_state(state, "failed to save pinned session");
            }
        }
        Action::UnpinSession(session_id) => {
            // unpin_terminal_anywhere removes the pane's state and clamps the
            // focused index in the owning workspace's ws_ui.
            state.unpin_terminal_anywhere(session_id);
            request_pty_resize(state);
            save_state(state, "failed to save unpinned session");
        }
        Action::UnpinFocusedSession => {
            let focused = state.focused_pinned_pane();
            if let Some(sid) = state.pinned_terminal_id_at(focused) {
                state.unpin_terminal_anywhere(sid);
                if state.pinned_count() == 0 {
                    state.ui.focus = FocusPanel::SessionList;
                }
                request_pty_resize(state);
                save_state(state, "failed to save focused unpin");
            }
        }
        Action::ToggleSplitView => {
            state.ui.layout.split_view_enabled = !state.ui.layout.split_view_enabled;
            request_pty_resize(state);
        }
        Action::SessionExited(session_id, generation, exit_code) => {
            // A restarted session has the same UUID but a new process. A late
            // exit from the previous launch must not discard the new handle.
            if !state
                .system
                .pty_handles
                .get(&session_id)
                .is_some_and(|handle| handle.generation == generation)
            {
                return Ok(());
            }
            state.system.pty_handles.remove(&session_id);
            // A job whose agent exits before reporting did not finish it.
            crate::app::jobs::close_run(state, session_id, crate::jobs::RunStatus::Aborted);
            if let Some(session) = state.get_session_mut(session_id) {
                if exit_code == 0 {
                    session.mark_stopped();
                } else {
                    session.mark_errored();
                }
            }
            save_state(state, "failed to save exited session");
        }
        Action::PtyOutput(session_id, data) => {
            // Fan out raw PTY bytes to any connected desktop (`xterm.js`) clients
            // before synchronized-output chunking or vt100 parsing so xterm gets
            // the unmodified terminal stream natively.
            if let Some(hub) = &state.system.pty_stream_hub {
                hub.push(session_id, &data);
            }

            // Redraw-style agents (Claude, Codex) repaint a viewport rather than
            // emitting append-only output, so their scrollback is reconstructed
            // from screen snapshots via frame alignment. (Claude 2.1.185+ renders
            // in the alternate screen / full-repaint mode, so the older
            // scroll-based capture no longer applies.) Append-style sessions use
            // the terminal parser's stored cells.
            let uses_transcript = state
                .data
                .sessions
                .values()
                .flatten()
                .find(|s| s.id == session_id)
                .map(|s| s.agent_type.is_redraw_style())
                .unwrap_or(false);

            let output_chunks = state.system.synchronized_output_chunks(session_id, &data);

            for chunk in output_chunks {
                if chunk.is_empty() {
                    continue;
                }

                // Process through live parser
                if let Some(parser) = state.system.output_buffers.get_mut(&session_id) {
                    parser.process(&chunk);
                }

                if uses_transcript {
                    state.system.update_transcript_from_screen(session_id);
                } else {
                    // History is captured from parsed cells on demand, never
                    // reinterpreted from an arbitrary tail of terminal bytes.
                    state.system.native_history_dirty.insert(session_id);
                }
            }

            // Only count as agent activity if this isn't an echo of recent user input.
            // Keystroke echoes arrive within ~50ms of SendInput; real agent output is autonomous.
            let is_echo = state
                .data
                .last_send_input
                .get(&session_id)
                .map(|t| t.elapsed().as_millis() < 500)
                .unwrap_or(false);
            if !is_echo {
                state
                    .data
                    .last_activity
                    .insert(session_id, std::time::Instant::now());
            }
        }
        Action::SendInput(session_id, data) => {
            let completed_prompt = state
                .get_session(session_id)
                .is_some_and(|session| session.agent_type.is_agent())
                .then(|| state.system.prompt_capture.observe(session_id, &data))
                .flatten();
            state
                .data
                .last_send_input
                .insert(session_id, std::time::Instant::now());
            let send_error = state
                .system
                .pty_handles
                .get_mut(&session_id)
                .and_then(|handle| handle.send_input(&data).err());
            if let Some(err) = send_error {
                report_runtime_error(
                    state,
                    "failed to send input to PTY",
                    err,
                    "Failed to send input",
                );
            }
            if let Some(prompt) = completed_prompt {
                if let Err(err) = crate::prompt_log::record_for_session(state, session_id, &prompt)
                {
                    crate::logger::warn(format!("failed to record submitted prompt: {err}"));
                }
            }
            if let Some(workspace_id) = state.workspace_id_for_session(session_id) {
                if let Some(ws) = state
                    .data
                    .workspaces
                    .iter_mut()
                    .find(|ws| ws.id == workspace_id)
                {
                    ws.touch();
                }
            }
        }
        _ => {} // This is a catch-all for any other Action variants not explicitly handled.
    }
    Ok(())
}

/// Register a freshly spawned session: insert its PTY handle, add it to state,
/// focus it, and persist. On spawn failure show the cause and drop its buffers.
/// Shared by [`create_session`] and [`create_terminal`].
fn finish_session_spawn(
    state: &mut AppState,
    session: Session,
    spawn_result: Result<PtyHandle>,
    failure_message: &str,
    save_msg: &str,
) -> bool {
    let session_id = session.id;
    match spawn_result {
        Ok(handle) => {
            state.system.pty_handles.insert(session_id, handle);
            let is_terminal = session.agent_type.is_terminal();
            let helper = session.helper_run.is_some();
            state.add_session(session);
            if helper {
                save_state(state, save_msg);
                return true;
            }
            state.set_active_session_id(Some(session_id));
            state.ui.focus = FocusPanel::SessionList;
            // Show the tab the new session is on. Making a terminal while the
            // pane lists agents otherwise puts it in the centre and nowhere
            // in the list, with the cursor pointing at a row not drawn.
            state.set_sessions_tab(if is_terminal {
                crate::app::SessionsTab::Terminals
            } else {
                crate::app::SessionsTab::Agents
            });
            let session_count = state.sessions_for_selected_workspace().len();
            if session_count > 0 {
                state.set_selected_session_idx(session_count - 1);
            }
            // Sync every PTY/parser to its pane so the new session starts
            // pixel-consistent with the layout (no-op when sizes already match).
            request_pty_resize(state);
            save_state(state, save_msg);
            true
        }
        Err(err) => {
            report_spawn_error(state, failure_message, err);
            state.system.remove_session_buffers(&session_id);
            false
        }
    }
}

fn create_session(
    state: &mut AppState,
    agent_type: AgentType,
    dangerously_skip_permissions: bool,
    with_worktree: bool,
    pty_manager: &PtyManager,
    action_tx: &mpsc::UnboundedSender<Action>,
    pty_tx: &mpsc::Sender<Action>,
) -> Option<Uuid> {
    let workspace_id = state.selected_workspace()?.id;
    create_session_in(
        state,
        workspace_id,
        agent_type,
        dangerously_skip_permissions,
        with_worktree,
        pty_manager,
        action_tx,
        pty_tx,
    )
}

/// Create a session in a named workspace.
///
/// The phone can ask for an agent in a project it is not looking at, so the
/// target is explicit rather than "whatever the cursor is on".
#[allow(clippy::too_many_arguments)]
pub(crate) fn create_session_in(
    state: &mut AppState,
    workspace_id: Uuid,
    agent_type: AgentType,
    dangerously_skip_permissions: bool,
    with_worktree: bool,
    pty_manager: &PtyManager,
    action_tx: &mpsc::UnboundedSender<Action>,
    pty_tx: &mpsc::Sender<Action>,
) -> Option<Uuid> {
    let workspace_path = state.get_workspace(workspace_id)?.path.clone();

    if let Some(ws) = state.get_workspace_mut(workspace_id) {
        ws.touch();
    }
    state.ui.input_mode = InputMode::Normal;

    // Create worktree only if requested (Alt key), is an agent, and workspace is
    // a git repo. `git worktree add` blocks for a noticeable moment on big
    // repos, so it runs on a blocking thread; the session spawn completes when
    // SessionWorktreeCreated arrives.
    if with_worktree && agent_type.is_agent() && git::is_git_repo(&workspace_path) {
        let session_id = uuid::Uuid::new_v4();
        let short_id = session_id.to_string()[..8].to_string();
        let branch_name = git::session_branch_name(&agent_type.display_name(), &short_id);
        let worktree_path = git::get_session_worktree_path(&workspace_path, &short_id);

        let tx = action_tx.clone();
        tokio::task::spawn_blocking(move || {
            let worktree = match git::create_worktree(&workspace_path, &branch_name, &worktree_path)
            {
                Ok(()) => Some((worktree_path, branch_name)),
                Err(err) => {
                    report_background_error("failed to create session worktree", err);
                    None
                }
            };
            let failed = worktree.is_none();
            if let Err(err) = tx.send(Action::SessionWorktreeCreated {
                workspace_id,
                session_id,
                agent_type,
                dangerously_skip_permissions,
                worktree,
                failed,
            }) {
                report_background_error("failed to report created session worktree", err);
            }
        });
        return Some(session_id);
    }

    // Default: run in workspace directly (no worktree isolation)
    spawn_in_workspace(
        state,
        workspace_id,
        agent_type,
        dangerously_skip_permissions,
        Vec::new(),
        pty_manager,
        pty_tx,
        None,
    )
}

/// Start an agent in the workspace directory itself, with extra environment
/// for the child. The common tail of an ordinary session and a job's.
#[allow(clippy::too_many_arguments)]
pub(crate) fn spawn_in_workspace(
    state: &mut AppState,
    workspace_id: Uuid,
    agent_type: AgentType,
    dangerously_skip_permissions: bool,
    extra_env: Vec<(String, String)>,
    pty_manager: &PtyManager,
    pty_tx: &mpsc::Sender<Action>,
    helper: Option<(Uuid, Option<&std::path::Path>)>,
) -> Option<Uuid> {
    let workspace_path = state.get_workspace(workspace_id)?.path.clone();
    let mut session = Session::new(
        workspace_id,
        agent_type.clone(),
        dangerously_skip_permissions,
    );
    let working_dir = if let Some((id, dir)) = helper {
        session.helper_run = Some(id);
        session.helper_workdir = dir.map(std::path::Path::to_path_buf);
        dir.unwrap_or(&workspace_path)
    } else {
        &workspace_path
    };
    let session_id = session.id;

    let pty_rows = state.pane_rows();
    let cols = state.output_pane_cols();
    state
        .system
        .create_session_buffers(session_id, pty_rows, cols, &agent_type);

    let spawn_result = pty_manager.spawn_session(SessionSpawnConfig {
        session_id,
        workspace_id,
        agent_type,
        working_dir,
        rows: pty_rows,
        cols,
        pty_tx: pty_tx.clone(),
        resume: Resume::No,
        dangerously_skip_permissions,
        use_alternate_screen: state.system.use_alternate_screen,
        scrollback_rows: state.system.user_config.live_scrollback_rows,
        extra_env,
    });
    let started = finish_session_spawn(
        state,
        session,
        spawn_result,
        "Failed to spawn session",
        "failed to save created session",
    );
    started.then_some(session_id)
}

/// Start the agent for a job run (see `app::jobs`).
///
/// Never in a worktree: a job's work is the project's own files and its
/// ledger, on the branch that is checked out — a run recorded on a throwaway
/// branch would be one nobody else could see. The run's identity travels in
/// the environment so `workbench jobs report` inside the pane needs no
/// arguments.
pub(crate) fn create_job_session(
    state: &mut AppState,
    workspace_id: Uuid,
    agent_type: AgentType,
    dangerously_skip_permissions: bool,
    job_id: &str,
    run_id: &str,
    pty_manager: &PtyManager,
    pty_tx: &mpsc::Sender<Action>,
) -> Option<Uuid> {
    if let Some(ws) = state.get_workspace_mut(workspace_id) {
        ws.touch();
    }
    let env = vec![
        (crate::jobs::ENV_JOB.to_string(), job_id.to_string()),
        (crate::jobs::ENV_RUN.to_string(), run_id.to_string()),
    ];
    spawn_in_workspace(
        state,
        workspace_id,
        agent_type,
        dangerously_skip_permissions,
        env,
        pty_manager,
        pty_tx,
        None,
    )
}

/// Completion of a worktree-backed session creation: the worktree was created
/// (or failed) on a blocking thread; build the session and spawn its PTY.
#[allow(clippy::too_many_arguments)]
fn finish_worktree_session_spawn(
    state: &mut AppState,
    pty_manager: &PtyManager,
    pty_tx: &mpsc::Sender<Action>,
    workspace_id: Uuid,
    session_id: Uuid,
    agent_type: AgentType,
    dangerously_skip_permissions: bool,
    worktree: Option<(std::path::PathBuf, String)>,
    failed: bool,
) {
    if failed {
        show_toast(
            state,
            "Worktree creation failed, using workspace directly",
            ToastLevel::Warning,
        );
    }

    // The workspace may have been deleted while the worktree was being created.
    let Some(workspace_path) = state
        .data
        .workspaces
        .iter()
        .find(|ws| ws.id == workspace_id)
        .map(|ws| ws.path.clone())
    else {
        return;
    };

    let (mut session, working_dir) = match worktree {
        Some((worktree_path, branch_name)) => {
            let session = Session::new_with_worktree(
                workspace_id,
                agent_type.clone(),
                dangerously_skip_permissions,
                worktree_path.clone(),
                branch_name,
            );
            (session, worktree_path)
        }
        None => (
            Session::new(
                workspace_id,
                agent_type.clone(),
                dangerously_skip_permissions,
            ),
            workspace_path,
        ),
    };
    // Keep the ID used for branch/worktree naming.
    session.id = session_id;

    let pty_rows = state.pane_rows();
    let cols = state.output_pane_cols();
    state
        .system
        .create_session_buffers(session_id, pty_rows, cols, &agent_type);

    let spawn_result = pty_manager.spawn_session(SessionSpawnConfig {
        session_id,
        workspace_id,
        agent_type,
        working_dir: &working_dir,
        rows: pty_rows,
        cols,
        pty_tx: pty_tx.clone(),
        resume: Resume::No,
        dangerously_skip_permissions,
        use_alternate_screen: state.system.use_alternate_screen,
        scrollback_rows: state.system.user_config.live_scrollback_rows,
        extra_env: Vec::new(),
    });
    finish_session_spawn(
        state,
        session,
        spawn_result,
        "Failed to spawn session",
        "failed to save created session",
    );
}

fn create_terminal(
    state: &mut AppState,
    pty_manager: &PtyManager,
    pty_tx: &mpsc::Sender<Action>,
) -> Option<Uuid> {
    let Some(workspace) = state.selected_workspace() else {
        return None;
    };
    let terminal_count = state
        .sessions_for_selected_workspace()
        .iter()
        .filter(|s| s.agent_type.is_terminal())
        .count();
    let name = format!("{}", terminal_count + 1);

    let agent_type = AgentType::Terminal(name);
    let session = Session::new(workspace.id, agent_type.clone(), false);
    let session_id = session.id;
    let workspace_path = workspace.path.clone();
    let ws_idx = state.ui.selected_workspace_idx;

    if let Some(ws) = state.data.workspaces.get_mut(ws_idx) {
        ws.touch();
    }

    let pty_rows = state.pane_rows();
    let cols = state.output_pane_cols();
    state
        .system
        .create_session_buffers(session_id, pty_rows, cols, &agent_type);

    let spawn_result = pty_manager.spawn_session(SessionSpawnConfig {
        session_id,
        workspace_id: session.workspace_id,
        agent_type,
        working_dir: &workspace_path,
        rows: pty_rows,
        cols,
        pty_tx: pty_tx.clone(),
        resume: Resume::No,
        dangerously_skip_permissions: false,
        use_alternate_screen: state.system.use_alternate_screen,
        scrollback_rows: state.system.user_config.live_scrollback_rows,
        extra_env: Vec::new(),
    });
    let started = finish_session_spawn(
        state,
        session,
        spawn_result,
        "Failed to spawn terminal",
        "failed to save created terminal",
    );
    started.then_some(session_id)
}

/// Bootstrap a freshly created/opened workspace with the default session layout:
/// one Claude agent shown in the main pane plus two pinned terminals. Assumes the
/// target workspace is already selected.
pub fn start_default_workspace_sessions(
    state: &mut AppState,
    pty_manager: &PtyManager,
    action_tx: &mpsc::UnboundedSender<Action>,
    pty_tx: &mpsc::Sender<Action>,
) {
    // Claude agent (no worktree, permissions prompt on) in the main pane.
    let claude_id = create_session(
        state,
        AgentType::Claude,
        false,
        false,
        pty_manager,
        action_tx,
        pty_tx,
    );

    // Two terminals, pinned by default.
    let mut pinned_any = false;
    for _ in 0..2 {
        if let Some(terminal_id) = create_terminal(state, pty_manager, pty_tx) {
            if state.pin_terminal_for_selected(terminal_id) {
                pinned_any = true;
            }
        }
    }

    if pinned_any {
        state.ui.layout.split_view_enabled = true;
        let focused = state.pinned_count().saturating_sub(1);
        state.set_focused_pinned_pane(focused);
    }

    // Show the Claude agent in the main output pane.
    if let Some(claude_id) = claude_id {
        state.set_active_session_id(Some(claude_id));
        if let Some(idx) = state
            .sessions_for_selected_workspace()
            .iter()
            .position(|s| s.id == claude_id)
        {
            state.set_selected_session_idx(idx);
        }
    }

    // Re-layout PTYs/parsers for the new pinned-pane layout.
    request_pty_resize(state);
    save_state(state, "failed to save default workspace sessions");
}

fn restart_session(
    state: &mut AppState,
    session_id: uuid::Uuid,
    pty_manager: &PtyManager,
    action_tx: &mpsc::UnboundedSender<Action>,
    pty_tx: &mpsc::Sender<Action>,
) {
    if state.get_session(session_id).is_some_and(|session| session.helper_run.is_some()) {
        show_toast(state, "Start a new helper run to retry this task", ToastLevel::Warning);
        return;
    }
    let session_info = state
        .data
        .sessions
        .values()
        .flatten()
        .find(|s| s.id == session_id)
        .map(|s| {
            (
                s.agent_type.clone(),
                s.workspace_id,
                s.start_command.clone(),
                s.dangerously_skip_permissions,
                s.worktree_path.clone(),
                s.provider_session_id.clone(),
                s.resume_hint.clone(),
            )
        });

    let Some((
        agent_type,
        workspace_id,
        start_command,
        dangerously_skip_permissions,
        worktree_path,
        provider_session_id,
        resume_hint,
    )) = session_info
    else {
        return;
    };

    let workspace_path = state
        .data
        .workspaces
        .iter()
        .find(|w| w.id == workspace_id)
        .map(|w| w.path.clone());

    let Some(workspace_path) = workspace_path else {
        return;
    };

    // Use worktree path if session has one, otherwise use workspace path
    let working_dir = worktree_path
        .as_ref()
        .filter(|p| p.exists())
        .cloned()
        .unwrap_or_else(|| workspace_path.clone());

    let pty_rows = state.pane_rows();
    let cols = state.output_pane_cols();
    state
        .system
        .create_session_buffers(session_id, pty_rows, cols, &agent_type);

    // Resume this session's own conversation when we know which one it is;
    // `MostRecent` is directory-scoped and collides across agents.
    let resume = if agent_type.is_agent() {
        match provider_session_id {
            Some(id) => Resume::Conversation(id),
            None => Resume::MostRecent,
        }
    } else {
        Resume::No
    };

    match pty_manager.spawn_session(SessionSpawnConfig {
        session_id,
        workspace_id,
        agent_type: agent_type.clone(),
        working_dir: &working_dir,
        rows: pty_rows,
        cols,
        pty_tx: pty_tx.clone(),
        resume,
        dangerously_skip_permissions,
        use_alternate_screen: state.system.use_alternate_screen,
        scrollback_rows: state.system.user_config.live_scrollback_rows,
        extra_env: Vec::new(),
    }) {
        Ok(handle) => {
            state.system.pty_handles.insert(session_id, handle);
            if let Some(session) = state.get_session_mut(session_id) {
                session.status = crate::models::SessionStatus::Running;
            }
            state.set_active_session_id(Some(session_id));
            state.ui.focus = FocusPanel::OutputPane;

            if agent_type.is_terminal() {
                let effective_cmd = resume_hint
                    .as_ref()
                    .map(|h| h.shell_command())
                    .filter(|s| !s.is_empty())
                    .or(start_command);
                if let Some(cmd) = effective_cmd {
                    if !cmd.is_empty() {
                        let tx = action_tx.clone();
                        let sid = session_id;
                        tokio::spawn(async move {
                            tokio::time::sleep(tokio::time::Duration::from_millis(300)).await;
                            let mut input = cmd.into_bytes();
                            input.push(b'\n');
                            if let Err(err) = tx.send(Action::SendInput(sid, input)) {
                                report_background_error(
                                    "failed to queue terminal start command",
                                    err,
                                );
                            }
                        });
                    }
                }
            }
            save_state(state, "failed to save restarted session");
        }
        Err(err) => {
            report_spawn_error(state, "Failed to restart session", err);
            state.system.remove_session_buffers(&session_id);
            if let Some(session) = state.get_session_mut(session_id) {
                session.mark_errored();
            }
            save_state(state, "failed to save errored session");
        }
    }
}

fn confirm_delete_session(state: &mut AppState, action_tx: &mpsc::UnboundedSender<Action>) {
    let Some(PendingDelete::Session(session_id, _)) = state.ui.pending_delete.take() else {
        return;
    };

    let Some(session) = state.get_session(session_id).cloned() else {
        return;
    };
    crate::app::jobs::close_run(state, session_id, crate::jobs::RunStatus::Aborted);
    let task_id = state.get_workspace(session.workspace_id).and_then(|ws| {
        ws.parallel_tasks
            .iter()
            .find(|task| task.attempts.iter().any(|a| a.session_id == session_id))
            .map(|task| task.id)
    });
    if let Some(task_id) = task_id {
        // Mark the attempt as failed and potentially clean up the task
        if let Some(ws) = state.get_workspace_mut(session.workspace_id) {
            if let Some(task) = ws.get_parallel_task_mut(task_id) {
                // Find and mark the attempt as failed
                if let Some(attempt) = task
                    .attempts
                    .iter_mut()
                    .find(|a| a.session_id == session_id)
                {
                    attempt.status = AttemptStatus::Failed;
                }

                // If all attempts are now finished, mark task as awaiting selection
                if task.all_attempts_finished() {
                    task.mark_awaiting_selection();
                }

                // If all attempts failed or were deleted, cancel the whole task
                let all_failed = task
                    .attempts
                    .iter()
                    .all(|a| a.status == AttemptStatus::Failed);
                if all_failed && !task.attempts.is_empty() {
                    task.mark_cancelled();
                }
            }
        }
    }
    crate::app::cleanup::remove_sessions(state, &[session_id], action_tx);
    let session_count = state.sessions_for_selected_workspace().len();
    if state.selected_session_idx() >= session_count && session_count > 0 {
        state.set_selected_session_idx(session_count - 1);
    }
    save_state(state, "failed to save deleted session");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failed_second_agent_preserves_first_and_reports_cause() {
        let mut state = AppState::default();
        let workspace_id = Uuid::new_v4();
        let first = Session::new(workspace_id, AgentType::Claude, false);
        let first_id = first.id;
        state.add_session(first);
        let second = Session::new(workspace_id, AgentType::Claude, false);
        let second_id = second.id;
        state
            .system
            .create_session_buffers(second_id, 24, 80, &AgentType::Claude);
        assert!(!finish_session_spawn(
            &mut state,
            second,
            Err(anyhow::anyhow!("Too many open files").context("Failed to open PTY")),
            "Failed to spawn session",
            "test",
        ));
        assert!(state.get_session(first_id).is_some());
        assert!(state.get_session(second_id).is_none());
        assert!(!state.system.output_buffers.contains_key(&second_id));
        assert_eq!(
            state.ui.session_start_error.unwrap().0,
            "Failed to spawn session: Too many open files"
        );
    }
}
