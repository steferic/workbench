import { useState } from "react";
import { Folder, Laptop } from "lucide-react";
import {
  failedRun,
  lasted,
  macName,
  projectOf,
  shortName,
  standing,
  tally,
  when,
  type Hub,
  type HubDay,
  type HubJob,
  type HubRun,
} from "../lib/hub";

const dim = { color: "var(--wb-fg-dim)" };
const line = { borderColor: "var(--wb-border)" };

export function MacTag({ mac }: { mac: string }) {
  return (
    <span
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border whitespace-nowrap"
      style={{ ...line, color: "var(--wb-fg)" }}
    >
      <Laptop className="w-3 h-3" style={dim} aria-hidden /> {macName(mac)}
    </span>
  );
}

export function ProjectTag({ name }: { name: string }) {
  return (
    <span className="inline-flex items-center gap-1 min-w-0" style={{ color: "var(--wb-fg)" }}>
      <Folder className="w-3 h-3 shrink-0" style={dim} aria-hidden />
      <span className="truncate">{name}</span>
    </span>
  );
}

/** A bar for each day: full when runs worked, and as much red from below as failed. */
export function DayStrip({ days, className = "" }: { days: HubDay[]; className?: string }) {
  const said = tally(days);
  return (
    <div
      role="img"
      aria-label={
        said ? `${said.ok} of ${said.all} runs worked in ${days.length} days` : "No runs recorded"
      }
      className={`flex items-stretch gap-[2px] ${className}`}
    >
      {days.map(({ day, ok, failed }) => {
        const all = ok + failed;
        const date = new Date(`${day}T12:00:00`).toLocaleDateString([], {
          weekday: "short",
          month: "short",
          day: "numeric",
        });
        return (
          <span
            key={day}
            title={all ? `${date}: ${ok} worked, ${failed} failed` : `${date}: no runs`}
            className="flex-1 min-w-[3px] rounded-[2px] overflow-hidden flex flex-col justify-end"
            style={{ backgroundColor: ok ? "var(--wb-success)" : "var(--wb-border)" }}
          >
            {failed > 0 && (
              <span
                style={{
                  height: `${Math.max(12, (failed / all) * 100)}%`,
                  backgroundColor: "var(--wb-error)",
                }}
              />
            )}
          </span>
        );
      })}
    </div>
  );
}

interface Row {
  hub: Hub;
  job: HubJob;
  key: string;
}

/** Every job at once: whose it is, where it runs and how its month went. */
export function Board({
  rows,
  past,
  nameOf,
  onPick,
}: {
  rows: Row[];
  /** What this window calls a project. */
  nameOf: (project: string) => string;
  past: Record<string, Record<string, HubDay[]> | string>;
  onPick: (key: string) => void;
}) {
  const sorted = [...rows].sort(
    (a, b) =>
      Number(standing(b.job).bad) - Number(standing(a.job).bad) ||
      projectOf(a.job).localeCompare(projectOf(b.job)) ||
      shortName(a.job).localeCompare(shortName(b.job)),
  );
  const silent = [...new Set(rows.map((row) => row.hub.mac))].filter(
    (mac) => typeof past[mac] === "string",
  );
  return (
    <div className="flex-1 min-w-0 overflow-y-auto text-xs">
      {silent.map((mac) => (
        <div key={mac} className="px-4 pt-3" style={{ color: "var(--wb-warning)" }}>
          No history from {macName(mac)}: {past[mac] as string}
        </div>
      ))}
      <table className="w-full table-fixed">
        <thead className="sticky top-0" style={{ backgroundColor: "var(--wb-bg)" }}>
          <tr className="text-left" style={dim}>
            <th className="font-medium pl-4 pr-2 py-2.5 w-[25%]">Job</th>
            <th className="font-medium px-2 w-[18%]">Project</th>
            <th className="font-medium px-2 w-[14%]">Mac</th>
            <th className="font-medium px-2">Last 30 days</th>
            <th className="font-medium pl-2 pr-4 w-[15%] text-right">Now</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map(({ hub, job, key }) => {
            const state = standing(job);
            const known = past[hub.mac];
            const days = known && typeof known === "object" ? known[job.name] : undefined;
            const month = days && tally(days);
            return (
              <tr
                key={key}
                onClick={() => onPick(key)}
                className="wb-hover border-t cursor-pointer"
                style={{ ...line, opacity: hub.error ? 0.65 : 1 }}
              >
                <td className="pl-4 pr-2 py-2">
                  <button type="button" title={job.name} className="block w-full truncate text-left font-medium">
                    {shortName(job)}
                  </button>
                </td>
                <td className="px-2">
                  <ProjectTag name={nameOf(projectOf(job))} />
                </td>
                <td className="px-2">
                  <MacTag mac={hub.mac} />
                </td>
                <td className="px-2">
                  {days && month ? (
                    <div className="flex items-center gap-2">
                      <DayStrip days={days} className="flex-1 h-5" />
                      <span className="w-9 text-right shrink-0" style={dim}>
                        {/* 99.9% is not all of them. */}
                        {month.ok === month.all ? 100 : Math.min(99, Math.round((month.ok / month.all) * 100))}%
                      </span>
                    </div>
                  ) : (
                    <span style={dim}>{known || hub.error ? "No runs" : "Reading…"}</span>
                  )}
                </td>
                <td className="pl-2 pr-4 text-right" style={{ color: state.color }}>
                  {state.text}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const outcome = (run: HubRun) =>
  failedRun(run)
    ? { text: run.status === "timeout" ? "Timed out" : "Failed", color: "var(--wb-error)" }
    : run.status === "success"
      ? { text: "Worked", color: "var(--wb-success)" }
      : run.status === "blocked"
        ? { text: "Skipped", color: "var(--wb-fg-dim)" }
        : { text: "Unknown", color: "var(--wb-fg-dim)" };

export function RunList({
  runs,
  running,
  chosen,
  latest,
  onChoose,
}: {
  runs: HubRun[];
  running: boolean;
  /** Null is what runs now, or the latest. */
  chosen: string | null;
  latest: string | null;
  onChoose: (start: string | null) => void;
}) {
  const [onlyFailed, setOnlyFailed] = useState(false);
  const listed = runs.filter((run) => !onlyFailed || failedRun(run));
  const row = (key: string, active: boolean, pick: () => void, body: React.ReactNode, title?: string) => (
    <button
      key={key}
      type="button"
      aria-pressed={active}
      title={title}
      onClick={pick}
      className="w-full text-left px-2 py-1.5 rounded flex items-center justify-between gap-2"
      style={{ backgroundColor: active ? "var(--wb-selection)" : "transparent" }}
    >
      {body}
    </button>
  );
  return (
    <div className="w-[240px] shrink-0 border-r flex flex-col min-h-0" style={line}>
      <label className="inline-flex items-center gap-1.5 px-4 py-2" style={dim}>
        <input
          type="checkbox"
          checked={onlyFailed}
          onChange={(e) => setOnlyFailed(e.target.checked)}
        />
        Only failed runs
      </label>
      <div className="flex-1 overflow-y-auto px-2 pb-2">
        {running &&
          row(
            "now",
            chosen === null,
            () => onChoose(null),
            <span style={{ color: "var(--wb-accent)" }}>Running now</span>,
          )}
        {listed.map((run, index) => {
          const how = outcome(run);
          const active = running ? chosen === run.start : (chosen ?? latest) === run.start;
          return row(
            `${run.start}:${index}`,
            active,
            () => onChoose(run.start),
            <>
              <span className="truncate">{when(run.start)}</span>
              <span className="shrink-0 inline-flex gap-2">
                <span style={dim}>{lasted(run.duration_sec)}</span>
                <span className="w-14 text-right" style={{ color: how.color }}>
                  {how.text}
                </span>
              </span>
            </>,
            [run.detail, run.trigger && run.trigger !== "heartbeat" ? `started by ${run.trigger}` : null]
              .filter(Boolean)
              .join(", "),
          );
        })}
        {listed.length === 0 && (
          <div className="px-2 py-1" style={dim}>
            {onlyFailed ? "None of the latest runs failed." : "No runs yet."}
          </div>
        )}
      </div>
    </div>
  );
}
