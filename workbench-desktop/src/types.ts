export interface DaemonConnectionInfo {
  pid: number;
  port: number;
  token: string;
  version: string;
}

export interface ThemePaletteDto {
  name: string;
  is_dark: boolean;
  bg: string;
  fg: string;
  fg_dim: string;
  fg_faint: string;
  inactive: string;
  border: string;
  border_focused: string;
  accent: string;
  active: string;
  success: string;
  warning: string;
  error: string;
  info: string;
  special: string;
  command: string;
  danger: string;
  on_accent: string;
  selection_bg: string;
}

export interface DiffStatDto {
  files_changed?: number;
  insertions: number;
  deletions: number;
}

export interface ParallelAttemptDto {
  id: string;
  session_id: string;
  agent: string;
  branch: string;
  status: string;
}

export interface ParallelTaskDto {
  id: string;
  prompt: string;
  source_branch: string;
  attempts: ParallelAttemptDto[];
}

export interface WorkspaceDto {
  id: string;
  name: string;
  path: string;
  global: boolean;
  last_active: string;
  pinned_terminal_ids: string[];
  active_worktree_session_id: string | null;
  last_active_session_id: string | null;
  is_working: boolean;
  blocked_count: number;
  diff_stat: DiffStatDto | null;
  notepad: string;
  parallel_tasks: ParallelTaskDto[];
  /** The other Mac this project is on; absent for this one. */
  machine?: string;
}

export interface TodoItemDto {
  id: string;
  text: string;
  state: "pending" | "running" | "done" | string;
}

export interface AgentStepDto {
  text: string;
  state: "done" | "doing" | "todo" | string;
}

export interface SessionDto {
  id: string;
  short_id: string;
  workspace_id: string;
  label: string;
  display_name: string;
  command: string;
  badge: string;
  alias: string | null;
  model: string | null;
  is_terminal: boolean;
  is_agent: boolean;
  is_manager: boolean;
  api_key: boolean;
  skip_permissions: boolean;
  status: "running" | "stopped" | "errored" | string;
  activity: "working" | "idle" | "blocked" | "stopped" | string;
  blocked_reason: string | null;
  duration: string;
  worktree_path: string | null;
  worktree_branch: string | null;
  start_command: string | null;
  resume_command?: string | null;
  memory_mb: number | null;
  memory_over: boolean;
  has_live_pty: boolean;
  todos: TodoItemDto[];
  todo_paused: boolean;
  todo_holding: string | null;
  steps: AgentStepDto[];
  /** The other Mac this session runs on; absent for this one. */
  machine?: string;
}

export interface DeskRowView {
  kind: "blocked" | "needs_user" | "pending" | "check" | string;
  project: string;
  id: string;
  title: string;
  detail: string | null;
  agent: string | null;
}

export interface ServerDto {
  project_id: string;
  project_name: string;
  pid: number;
  port: number;
  command: string;
  url: string;
  cwd: string;
  stopping: boolean;
}

export interface JobRunDto {
  run_id: string;
  status: string;
  started_at: string;
  duration_secs: number | null;
  agent: string;
  summary: string | null;
}

export interface JobDto {
  workspace_id: string;
  project_name: string;
  id: string;
  title: string;
  description: string | null;
  agent: string | null;
  every: string | null;
  due: boolean;
  open_session: string | null;
  error: string | null;
  total_runs: number;
  completed_runs: number;
  recent_runs: JobRunDto[];
  lessons: string;
  prompt_preview: string;
}

export interface MediaDto {
  id: string;
  agent: string;
  name: string;
  kind: "image" | "video" | string;
  poster: boolean;
  at: string;
  url: string;
  poster_url: string | null;
}

export interface MachineView {
  name: string;
  status: "online" | "offline" | "connecting" | string;
  error: string | null;
  host: string;
  /** Its projects can be opened here; false for an older Workbench. */
  desktop: boolean;
  agents: number;
  blocked: number;
  /** Its projects are in this snapshot (set by the app, see lib/daemon). */
  open?: boolean;
  /** Connected right now, so its terminals take input. */
  live?: boolean;
}

/** A Mac asking to connect to this one. */
export interface PairRequest {
  name: string;
  code: string;
}

/** This Mac asking to connect to another. */
export interface Pairing extends PairRequest {
  status: "waiting" | "connected" | "declined" | "failed" | string;
  error: string | null;
}

/** One of your computers on the tailnet. */
export interface FoundMachine {
  name: string;
  short: string;
  url: string;
  state: "ready" | "older" | "closed" | "asleep" | "offline" | "connected" | string;
}

export interface AgentConfigDto {
  command: string;
  display_name: string;
  badge: string;
  hotkey: string;
  enabled: boolean;
  api_key: boolean;
  api_key_cmd: string | null;
}

export interface RemotePromptOption {
  key: string;
  label: string;
}

export interface RemotePrompt {
  id: string;
  question: string;
  options: RemotePromptOption[];
}

export interface RemoteAgentDto {
  key: string;
  machine: string;
  id: string;
  project: string;
  provider: string;
  alias: string | null;
  model: string | null;
  status: string;
  reason: string | null;
  prompt: RemotePrompt | null;
}

export interface RemoteMessage {
  role: string;
  text: string;
  at?: string;
}

export interface RemoteAgentDetail {
  id: string;
  project: string;
  provider: string;
  alias: string | null;
  model: string | null;
  status: string;
  reason: string | null;
  prompt: RemotePrompt | null;
  messages: RemoteMessage[];
  tail: string[];
}

export interface SoundsDto {
  brown_noise: boolean;
  classical_radio: boolean;
  ocean_waves: boolean;
  wind_chimes: boolean;
  rainforest_rain: boolean;
}

export interface ToastDto {
  message: string;
  level: "info" | "success" | "warning" | "error" | string;
}

export interface DesktopSnapshot {
  version: string;
  selected_workspace_id: string | null;
  active_session_id: string | null;
  split_view_enabled: boolean;
  theme: ThemePaletteDto;
  available_themes: ThemePaletteDto[];
  workspaces: WorkspaceDto[];
  sessions: Record<string, SessionDto[]>;
  desk: DeskRowView[];
  servers: ServerDto[];
  jobs: JobDto[];
  media: MediaDto[];
  active_media_id: string | null;
  machines: MachineView[];
  pair_request: PairRequest | null;
  pairing: Pairing | null;
  remote_agents: RemoteAgentDto[];
  machines_message: string | null;
  phone_url: string | null;
  canvas_url: string | null;
  /** This Mac's agents, as Settings edits them. */
  agents_config: AgentConfigDto[];
  /** The agents that can start in the selected project, on whichever Mac. */
  launch_agents: AgentConfigDto[];
  sounds: SoundsDto;
  toasts: ToastDto[];
}

export interface DaemonEvent {
  event: string;
  data: Record<string, unknown>;
}

export interface ThreadMessage {
  role: "you" | "agent" | "tool" | string;
  text: string;
  at?: string | null;
}

export interface SessionThreadResponse {
  source: "journal" | "terminal" | string;
  messages: ThreadMessage[];
  tail: string[];
  prompt: RemotePrompt | null;
  media: MediaDto[];
}

export interface DiffLineDto {
  kind: "ctx" | "add" | "del";
  old_line: number | null;
  new_line: number | null;
  text: string;
}

export interface DiffHunkDto {
  header: string;
  old_start: number;
  new_start: number;
  lines: DiffLineDto[];
}

export interface DiffFileDto {
  path: string;
  status: string;
  insertions: number;
  deletions: number;
  binary: boolean;
  large?: boolean;
  truncated?: boolean;
  total_lines?: number;
  hunks: DiffHunkDto[];
}

export interface SessionDiffDto {
  dir: string;
  branch: string | null;
  base_branch: string | null;
  mode: "working" | "branch" | string;
  total_insertions: number;
  total_deletions: number;
  files: DiffFileDto[];
}

export interface StagedReviewComment {
  id: string;
  path: string;
  line_start: number;
  line_end?: number;
  snippet?: string;
  comment: string;
  /** Which side of the diff the lines are on; additions when absent. */
  side?: "additions" | "deletions";
}
