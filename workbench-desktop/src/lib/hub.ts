/** What the automation hubs say about their jobs, and words for it. */

export interface HubRun {
  start: string | null;
  duration_sec: number | null;
  status: string | null;
  detail: string | null;
  exit_code: number | null;
  trigger: string | null;
  log_offset: number | null;
  log_bytes: number | null;
}

export interface HubJob {
  name: string;
  slug: string;
  project: string | null;
  description: string;
  enabled: boolean;
  schedule: string;
  next_run: string | null;
  running: boolean;
  problem: string | null;
  missed: string | null;
  failures: number;
  last_success: string | null;
  last_run: HubRun | null;
  movable: boolean;
  state_note: string;
}

export interface Hub {
  /** Empty for this Mac. */
  mac: string;
  /** Why it does not answer now; `summary` is then what it said last. */
  error: string | null;
  summary: {
    machine: string | null;
    at: string;
    heartbeat: { at: string | null; alive: boolean };
    jobs: HubJob[];
    /** The project in each folder there; a hub from before this leaves it out. */
    projects?: Record<string, string>;
    errors: string[];
  } | null;
}

export interface Overview {
  hubs: Hub[];
  conflicts: string[];
}

/** One day of a job's runs, by the clock of the Mac that ran them. */
export interface HubDay {
  day: string;
  ok: number;
  failed: number;
}

/** One job's latest runs, newest first, and its last month. */
export interface HubHistory {
  runs: HubRun[];
  days: HubDay[];
}

export const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
export const macName = (mac: string) => mac || "This Mac";
/** Jobs of the hub's own belong to no project. */
export const projectOf = (job: HubJob) => job.project ?? "";
export const projectName = (project: string) => project || "General";
/** Under its project's heading, a job need not repeat the project. */
export const shortName = (job: HubJob) =>
  job.project && job.name.startsWith(`${job.project}/`)
    ? job.name.slice(job.project.length + 1)
    : job.name;

export function when(iso: string | null | undefined): string {
  if (!iso) return "never";
  const at = new Date(iso);
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return at.toDateString() === new Date().toDateString()
    ? time
    : `${at.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
}

/** What to say about a job, and how loudly. */
export function standing(job: HubJob): { text: string; color: string; bad: boolean } {
  const bad = (text: string) => ({ text, color: "var(--wb-error)", bad: true });
  if (!job.enabled) return { text: "Paused", color: "var(--wb-fg-faint)", bad: false };
  if (job.problem) return bad("Cannot run");
  if (job.running) return { text: "Running", color: "var(--wb-accent)", bad: false };
  if (job.failures > 0) return bad(job.failures === 1 ? "Failed" : `Failed ${job.failures}×`);
  if (job.missed) return { text: "Missed", color: "var(--wb-warning)", bad: true };
  if (!job.last_run) return { text: "Not run yet", color: "var(--wb-fg-dim)", bad: false };
  return { text: "OK", color: "var(--wb-success)", bad: false };
}

export const failedRun = (run: HubRun) => run.status === "failed" || run.status === "timeout";

/** "29 of 30 runs worked", or null when there were none. */
export function tally(days: HubDay[]): { ok: number; all: number } | null {
  const ok = days.reduce((sum, day) => sum + day.ok, 0);
  const all = days.reduce((sum, day) => sum + day.failed, ok);
  return all > 0 ? { ok, all } : null;
}

export function lasted(seconds: number | null): string {
  if (seconds === null) return "";
  if (seconds < 60) return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m ${Math.round(seconds % 60)}s` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
