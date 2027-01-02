import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, ArrowRightLeft, Pause, Play, RefreshCw, Wrench } from "lucide-react";
import { daemon } from "../lib/daemon";
import {
  failedRun,
  macName,
  message,
  projectName,
  projectOf,
  shortName,
  standing,
  tally,
  when,
  type Hub,
  type HubDay,
  type HubHistory,
  type HubJob,
  type HubRun,
  type Overview,
} from "../lib/hub";
import type { WorkspaceDto } from "../types";
import { Board, DayStrip, MacTag, ProjectTag, RunList } from "./HubHistory";

interface Move {
  to: string;
  moved: boolean;
  checks: { what: string; ok: boolean; detail: string }[];
}

const REFRESH_MS = 15_000;
/** A month of every job is more to work out than how each stands now. */
const HISTORY_MS = 120_000;
const dim = { color: "var(--wb-fg-dim)" };
const faint = { color: "var(--wb-fg-faint)" };
const line = { borderColor: "var(--wb-border)" };
function Action(props: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      className="wb-hover inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs border disabled:opacity-40"
      style={{ borderColor: "var(--wb-border)", color: "var(--wb-fg)" }}
    />
  );
}

/** The jobs every Mac's automation hub runs on a schedule: the selected
 * project's, or all of them. */
export function HubJobs({
  workspace,
  onAgent,
}: {
  workspace?: WorkspaceDto;
  /** An agent was opened to fix a job. False if it cannot be shown here. */
  onAgent: (mac: string, sessionId: string) => boolean;
}) {
  const [seen, setSeen] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [showPaused, setShowPaused] = useState(false);
  const [scope, setScope] = useState<"project" | "all" | null>(null);
  // What this Mac's manifest calls the selected project; undefined until known.
  const [named, setNamed] = useState<string | null | undefined>(undefined);
  const asking = useRef(false);
  /** Each Mac's jobs by day; a string says why that Mac has none to show. */
  const [past, setPast] = useState<Record<string, Record<string, HubDay[]> | string>>({});

  const refresh = useCallback(async () => {
    if (asking.current) return;
    asking.current = true;
    setLoading(true);
    try {
      setSeen(await daemon.cmd<Overview>("hub.overview"));
      setError(null);
    } catch (err) {
      setError(message(err));
    } finally {
      asking.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let live = true;
    // What each Mac said last, at once; then what they say now.
    void daemon
      .cmd<Overview>("hub.overview", { cached: true })
      .then((last) => live && setSeen((now) => now ?? last))
      .catch(() => {});
    void refresh();
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [refresh]);

  const path = workspace && !workspace.global && !workspace.machine ? workspace.path : null;
  useEffect(() => {
    if (!path) {
      setNamed(null);
      return;
    }
    let live = true;
    setNamed(undefined);
    void daemon
      .cmd<string | null>("hub.project", { path })
      .then((name) => live && setNamed(name))
      .catch(() => live && setNamed(null));
    return () => {
      live = false;
    };
  }, [path]);

  const hubs = seen?.hubs ?? [];
  // Only the Macs that answer now, and again when one comes back.
  const answering = hubs.filter((hub) => !hub.error && hub.summary).map((hub) => hub.mac).join("\n");
  const anyone = hubs.some((hub) => !hub.error && hub.summary);
  useEffect(() => {
    if (!anyone) return;
    let live = true;
    const read = () => {
      for (const mac of answering.split("\n")) {
        void daemon
          .cmd<Record<string, HubDay[]>>("hub.history", { mac, slug: "" })
          .catch(message)
          .then((days) => live && setPast((known) => ({ ...known, [mac]: days })));
      }
    };
    read();
    const timer = window.setInterval(read, HISTORY_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [anyone, answering]);
  const rows = hubs.flatMap((hub) =>
    (hub.summary?.jobs ?? []).map((job) => ({ hub, job, key: `${hub.mac}:${job.name}` })),
  );
  // A project on another Mac is known by what that Mac's hub calls its folder.
  const project = workspace?.machine
    ? (hubs.find((hub) => hub.mac === workspace.machine)?.summary?.projects?.[workspace.path] ??
      workspace.name)
    : named;
  const mine = rows.filter((row) => projectOf(row.job) === project);
  // Nothing to see in this project: open on all of them.
  const showing = scope ?? (mine.length > 0 ? "project" : "all");
  const inScope = showing === "project" ? mine : rows;
  const current = inScope.find((row) => row.key === picked);
  const paused = inScope.filter((row) => !row.job.enabled).length;
  const listed = inScope.filter((row) => showPaused || row.job.enabled);
  const groups = [...new Set(listed.map((row) => projectOf(row.job)))].sort(
    (a, b) => Number(a === "") - Number(b === "") || a.localeCompare(b),
  );
  const ready = seen !== null && project !== undefined;
  // The selected project goes by the name it has in the sidebar.
  const nameOf = (name: string) =>
    name && name === project && workspace ? workspace.name : projectName(name);

  return (
    <div className="flex-1 flex min-h-0">
      <div className="w-[320px] border-r overflow-y-auto p-2 shrink-0 text-xs" style={line}>
        {ready && workspace && !workspace.global && (
          <div className="flex gap-1 p-0.5 mb-2 rounded-md border" style={line}>
            {(
              [
                ["project", project === "" ? projectName("") : workspace.name],
                ["all", "All projects"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={showing === id}
                onClick={() => setScope(id)}
                className="flex-1 min-w-0 truncate px-2 py-1 rounded font-medium"
                style={{
                  backgroundColor: showing === id ? "var(--wb-selection)" : "transparent",
                  color: showing === id ? "var(--wb-fg)" : "var(--wb-fg-dim)",
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <div className="flex items-center justify-between px-2 pb-1" style={dim}>
          <label className="inline-flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={showPaused}
              onChange={(e) => setShowPaused(e.target.checked)}
            />
            Show paused ({paused})
          </label>
          <button
            type="button"
            onClick={() => void refresh()}
            className="wb-hover p-1 rounded"
            aria-label="Refresh"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
        {error && (
          <div className="p-2" style={{ color: "var(--wb-error)" }}>
            {error}
          </div>
        )}
        {seen?.conflicts.map((conflict) => (
          <div key={conflict} className="flex gap-1.5 p-2" style={{ color: "var(--wb-error)" }}>
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> {conflict}
          </div>
        ))}
        {hubs.map((hub) => (
          <HubState key={hub.mac} hub={hub} />
        ))}
        {ready && rows.length > 0 && listed.length === 0 && (
          <div className="p-2" style={dim}>
            {inScope.length > 0
              ? "Every job here is paused."
              : `${workspace?.name ?? "This project"} has no scheduled jobs.`}
          </div>
        )}
        {ready &&
          groups.map((group) => (
            <section key={group} className="mb-3">
              {showing === "all" && (
                <h3 className="px-2 pt-2 pb-1 font-semibold">
                  <ProjectTag name={nameOf(group)} />
                </h3>
              )}
              {listed
                .filter((row) => projectOf(row.job) === group)
                .sort(
                  (a, b) =>
                    Number(standing(b.job).bad) - Number(standing(a.job).bad) ||
                    shortName(a.job).localeCompare(shortName(b.job)),
                )
                .map(({ hub, job, key }) => {
                  const state = standing(job);
                  const active = key === picked;
                  return (
                    <button
                      key={key}
                      type="button"
                      title={job.name}
                      onClick={() => setPicked(key)}
                      className="w-full text-left px-2 py-1.5 rounded-md border"
                      style={{
                        backgroundColor: active ? "var(--wb-selection)" : "transparent",
                        borderColor: active ? "var(--wb-border-focused)" : "transparent",
                        opacity: hub.error ? 0.65 : 1,
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium">{shortName(job)}</span>
                        <span className="shrink-0" style={{ color: state.color }}>
                          {state.text}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-1" style={dim}>
                        <MacTag mac={hub.mac} />
                        <span className="truncate">
                          {job.enabled ? `Next ${when(job.next_run)}` : job.schedule}
                        </span>
                      </div>
                    </button>
                  );
                })}
            </section>
          ))}
      </div>
      {current ? (
        <Detail
          key={current.key}
          hub={current.hub}
          job={current.job}
          project={nameOf(projectOf(current.job))}
          others={hubs.filter((hub) => hub !== current.hub && !hub.error && hub.summary?.machine)}
          onChanged={refresh}
          onBack={() => setPicked(null)}
          onAgent={onAgent}
        />
      ) : ready && listed.length > 0 ? (
        <Board rows={listed} past={past} nameOf={nameOf} onPick={setPicked} />
      ) : (
        <div className="flex-1 flex items-center justify-center text-xs p-6 text-center" style={faint}>
          {rows.length > 0
            ? "Nothing to show here."
            : seen && !loading
              ? "No Mac has an automation hub running. Run scripts/setup.sh in automation_hub on each one."
              : "Asking your Macs…"}
        </div>
      )}
    </div>
  );
}

function HubState({ hub }: { hub: Hub }) {
  const beat = hub.summary?.heartbeat;
  const text = hub.error
    ? hub.summary
      ? `${macName(hub.mac)}, as of ${when(hub.summary.at)}: ${hub.error}`
      : `${macName(hub.mac)}: ${hub.error}`
    : beat && !beat.alive
      ? `${macName(hub.mac)} is starting nothing: its heartbeat last ran ${when(beat.at)}`
      : null;
  return (
    <>
      {text && (
        <div className="px-2 pb-1" style={hub.error ? dim : { color: "var(--wb-error)" }}>
          {text}
        </div>
      )}
      {hub.summary?.errors.map((err) => (
        <div key={err} className="px-2 pb-1 break-words" style={{ color: "var(--wb-warning)" }}>
          {macName(hub.mac)}: {err}
        </div>
      ))}
    </>
  );
}

function Detail({
  hub,
  job,
  project,
  others,
  onChanged,
  onBack,
  onAgent,
}: {
  hub: Hub;
  job: HubJob;
  project: string;
  others: Hub[];
  onChanged: () => Promise<void>;
  onBack: () => void;
  onAgent: (mac: string, sessionId: string) => boolean;
}) {
  const [history, setHistory] = useState<HubHistory | string | null>(null);
  /** The run on show by its start; null is the latest, also as newer ones come. */
  const [chosen, setChosen] = useState<string | null>(null);
  const [log, setLog] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [move, setMove] = useState<{ hub: Hub; result: Move } | null>(null);
  const away = hub.error !== null;
  const run = job.last_run;
  const state = standing(job);
  const { mac } = hub;
  const { slug, running } = job;
  const runs = history && typeof history === "object" ? history.runs : [];
  const earlier: HubRun | undefined = chosen ? runs.find((r) => r.start === chosen) : undefined;
  const shown = earlier ?? run;
  // What a job is writing now has no end yet, so its log is read instead.
  const writing = running && !earlier;
  const offset = writing ? null : (shown?.log_offset ?? null);
  const length = writing ? null : (shown?.log_bytes ?? null);
  const latest = run?.start ?? null;
  const broken = state.bad || (earlier !== undefined && failedRun(earlier));

  useEffect(() => {
    if (away) return;
    let live = true;
    void daemon
      .cmd<HubHistory>("hub.history", { mac, slug })
      .catch(message)
      .then((answer) => live && setHistory(answer));
    return () => {
      live = false;
    };
  }, [away, mac, slug, latest]);

  useEffect(() => {
    if (away) return;
    let live = true;
    setLog(null);
    const read = () =>
      daemon
        .cmd<{ text: string }>("hub.log", { mac, slug, offset, length })
        .then((answer) => live && setLog(answer.text))
        .catch((err) => live && setLog(message(err)));
    void read();
    const timer = writing ? window.setInterval(() => void read(), 3000) : undefined;
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [away, mac, slug, offset, length, writing]);

  const attempt = async (work: () => Promise<string | null>) => {
    setBusy(true);
    setNote(null);
    try {
      const text = await work();
      if (text) setNote({ text, bad: false });
    } catch (err) {
      setNote({ text: message(err), bad: true });
    } finally {
      setBusy(false);
      void onChanged();
    }
  };
  const act = (action: string, done: string) =>
    attempt(async () => {
      await daemon.cmd("hub.act", { mac, slug, action });
      return done;
    });
  const shift = (to: Hub, check: boolean) =>
    attempt(async () => {
      const params = { job: job.name, to: to.summary?.machine, check };
      const result = await daemon.cmd<Move>("hub.move", params);
      setMove(result.moved ? null : { hub: to, result });
      return result.moved ? `Moved to ${macName(to.mac)}` : null;
    });
  const fix = () =>
    attempt(async () => {
      const answer = await daemon.cmd<{ session_id: string }>("hub.fix", { mac, slug });
      return onAgent(mac, answer.session_id) ? null : `An agent is on it. Open Workbench on ${mac} to see it.`;
    });
  const ready = move?.result.checks.every((check) => check.ok);
  const month = history && typeof history === "object" ? tally(history.days) : null;

  return (
    <div className="flex-1 flex flex-col min-w-0 text-xs">
      <div className="px-4 py-3 border-b space-y-2" style={line}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="wb-hover inline-flex items-center gap-1 -ml-1 px-1 rounded"
              style={dim}
            >
              <ArrowLeft className="w-3.5 h-3.5" /> All jobs
            </button>
            <div className="text-sm font-semibold break-words">{shortName(job)}</div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1">
              <span className="inline-flex items-center gap-1.5">
                <span style={dim}>Project</span> <ProjectTag name={project} />
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span style={dim}>Runs on</span> <MacTag mac={mac} />
              </span>
              <span style={dim}>{job.schedule}</span>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {broken && (
              <Action
                disabled={busy || away}
                title={`Opens an agent on ${macName(mac)} to find the cause and fix it. It does not run the job unless you say so.`}
                onClick={() => void fix()}
              >
                <Wrench className="w-3.5 h-3.5" /> Fix with an agent
              </Action>
            )}
            <Action
              disabled={busy || away || running || job.problem !== null}
              onClick={() => void act("run", "Started")}
            >
              <Play className="w-3.5 h-3.5" /> Run now
            </Action>
            <Action
              disabled={busy || away}
              onClick={() =>
                void (job.enabled ? act("pause", "Paused") : act("resume", "Resumed"))
              }
            >
              {job.enabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {job.enabled ? "Pause" : "Resume"}
            </Action>
          </div>
        </div>
        {job.description && <p className="leading-relaxed">{job.description}</p>}
        <div className="flex flex-wrap gap-x-5 gap-y-1" style={dim}>
          <span style={{ color: state.color }}>{state.text}</span>
          <span>Last run {when(run?.start)}</span>
          {state.bad && <span>Last worked {when(job.last_success)}</span>}
          {job.missed && <span>Missed {when(job.missed)}</span>}
          {job.enabled && <span>Next {when(job.next_run)}</span>}
        </div>
        {job.problem && <div style={{ color: "var(--wb-error)" }}>{job.problem}</div>}
        {job.movable
          ? !away &&
            others.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span style={dim}>Move to</span>
                {others.map((other) => (
                  <Action key={other.mac} disabled={busy} onClick={() => void shift(other, true)}>
                    <ArrowRightLeft className="w-3.5 h-3.5" /> {macName(other.mac)}
                  </Action>
                ))}
              </div>
            )
          : job.state_note && <div style={faint}>Stays where it is: {job.state_note}</div>}
        {move && (
          <div className="p-2.5 rounded-md border space-y-1" style={line}>
            {move.result.checks.map((check) => (
              <div key={check.what} style={check.ok ? dim : { color: "var(--wb-error)" }}>
                {check.ok ? "✓" : "✗"} {check.what}
                {check.detail && `: ${check.detail}`}
              </div>
            ))}
            <div className="flex items-center gap-1.5 pt-1">
              {ready ? (
                <Action disabled={busy} onClick={() => void shift(move.hub, false)}>
                  Move it and its data to {macName(move.hub.mac)}
                </Action>
              ) : (
                <span>{macName(move.hub.mac)} is not ready for this job.</span>
              )}
              <Action disabled={busy} onClick={() => setMove(null)}>
                Cancel
              </Action>
            </div>
          </div>
        )}
        {note && (
          <div style={{ color: note.bad ? "var(--wb-error)" : "var(--wb-success)" }}>
            {note.text}
          </div>
        )}
      </div>
      {away ? (
        <div className="p-4" style={dim}>
          {macName(mac)} is away, so its runs and output cannot be read.
        </div>
      ) : (
        <>
          <div className="px-4 py-2.5 border-b flex items-center gap-4" style={line}>
            {typeof history === "string" ? (
              <span style={{ color: "var(--wb-warning)" }}>No history: {history}</span>
            ) : (
              <>
                <DayStrip days={history?.days ?? []} className="flex-1 h-7" />
                <span className="shrink-0 w-[170px]" style={dim}>
                  {month
                    ? `${month.ok} of ${month.all} runs worked in 30 days`
                    : history
                      ? "No runs in 30 days"
                      : "Reading…"}
                </span>
              </>
            )}
          </div>
          <div className="flex-1 flex min-h-0">
            <RunList
              runs={runs}
              running={running}
              chosen={earlier ? chosen : null}
              latest={latest}
              onChoose={(start) => setChosen(start === latest && !running ? null : start)}
            />
            <pre className="flex-1 min-w-0 overflow-auto p-4 whitespace-pre-wrap break-words font-mono leading-relaxed selectable">
              {log === null ? "Reading…" : log || "This run wrote nothing."}
            </pre>
          </div>
        </>
      )}
    </div>
  );
}
