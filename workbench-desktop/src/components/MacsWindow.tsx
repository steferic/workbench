import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  ChevronLeft,
  File as FileIcon,
  Folder,
  FolderGit2,
  RefreshCw,
  X,
} from "lucide-react";
import type { DesktopSnapshot } from "../types";
import { daemon, isTauriEnv } from "../lib/daemon";

export type MacsTab = "projects" | "files";

/** Files dropped on a Mac in the sidebar, to send there at once. */
export interface FileDrop {
  mac: string;
  paths: string[];
}

interface Props {
  open: boolean;
  initialTab: MacsTab;
  drop: FileDrop | null;
  snapshot: DesktopSnapshot;
  onClose: () => void;
  onOpenMachines: () => void;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const macName = (mac: string) => mac || "This Mac";
const dim = { color: "var(--wb-fg-dim)" };
const faint = { color: "var(--wb-fg-faint)" };
const card = { backgroundColor: "var(--wb-bg)", borderColor: "var(--wb-border)" };

function Button({
  primary,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs shrink-0 disabled:opacity-40 ${
        primary ? "font-semibold" : "wb-hover border"
      }`}
      style={
        primary
          ? { backgroundColor: "var(--wb-fg)", color: "var(--wb-on-accent)" }
          : { borderColor: "var(--wb-border-strong)", color: "var(--wb-fg)" }
      }
    />
  );
}

/** Your Macs together: the projects they share, and files between them. */
export function MacsWindow({
  open,
  initialTab,
  drop,
  snapshot,
  onClose,
  onOpenMachines,
}: Props) {
  const [tab, setTab] = useState<MacsTab>(initialTab);
  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);
  // On the window: a button that goes away takes the focus with it.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  if (!open) return null;
  return (
    <div
      className="wb-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-label="Sync and files"
        className="wb-modal w-[760px] max-w-[95vw] h-[600px] max-h-[90vh] rounded-xl border flex flex-col overflow-hidden text-xs"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center gap-1 px-4 pt-2 border-b shrink-0"
          style={{ borderColor: "var(--wb-border)" }}
        >
          {(
            [
              ["projects", "Projects", FolderGit2],
              ["files", "Files", ArrowLeftRight],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className="inline-flex items-center gap-1.5 px-3 py-2 border-b-2 font-medium"
              style={{
                borderColor: tab === id ? "var(--wb-accent)" : "transparent",
                color: tab === id ? "var(--wb-fg)" : "var(--wb-fg-dim)",
              }}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={onClose}
            className="ml-auto p-1"
            style={dim}
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        {snapshot.machines.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3" style={dim}>
            Connect another Mac to share projects and files with it.
            <Button primary onClick={onOpenMachines}>
              Add a Mac
            </Button>
          </div>
        ) : tab === "projects" ? (
          <Projects />
        ) : (
          <Files snapshot={snapshot} drop={drop} />
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

interface Repo {
  remote: string;
  home_path: string | null;
  branch: string | null;
  published: boolean;
}

interface Copy {
  mac: string;
  main: boolean;
  text: string;
  state: "same" | "sync" | "stuck" | "missing";
  can_push: boolean;
  repo: Repo | null;
}

interface Project {
  key: string;
  name: string;
  branch: string | null;
  copies: Copy[];
}

interface Overview {
  macs: { name: string; main: boolean; error: string | null }[];
  projects: Project[];
  local_only: string[];
}

interface Outcome {
  result: "changed" | "same" | "blocked";
  text: string;
}

const STATE_COLOR: Record<Copy["state"], string> = {
  same: "var(--wb-success)",
  sync: "var(--wb-accent)",
  stuck: "var(--wb-warning)",
  missing: "var(--wb-inactive)",
};

function Projects() {
  const [seen, setSeen] = useState<Overview | null>(null);
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  /** What the last sync did, by project and Mac, until the next look. */
  const [results, setResults] = useState<Record<string, Record<string, Outcome>>>({});

  const look = useCallback(async (fetch: boolean) => {
    setLooking(true);
    try {
      setSeen(await daemon.cmd<Overview>("repos.overview", { fetch }));
      setError(null);
    } catch (err) {
      setError(message(err));
    } finally {
      setLooking(false);
    }
  }, []);

  // What git already knows shows at once; GitHub's answer follows.
  useEffect(() => {
    void look(false).then(() => look(true));
  }, [look]);

  const main = seen?.macs.find((m) => m.main);

  const during = async (project: Project, work: () => Promise<Record<string, Outcome>>) => {
    setBusy((prev) => new Set(prev).add(project.key));
    let result: Record<string, Outcome>;
    try {
      result = await work();
    } catch (err) {
      result = { "": { result: "blocked", text: message(err) } };
    }
    setResults((prev) => ({ ...prev, [project.key]: result }));
    setBusy((prev) => {
      const next = new Set(prev);
      next.delete(project.key);
      return next;
    });
  };

  const syncProject = async (project: Project, macs?: string[]) => {
    const steps = await daemon.cmd<(Outcome & { mac: string })[]>("repos.sync", {
      key: project.key,
      branch: project.branch,
      main: main?.name ?? "",
      macs: macs ?? project.copies.filter((c) => c.repo && !c.main).map((c) => c.mac),
    });
    return Object.fromEntries(steps.map((s) => [s.mac, s]));
  };

  const sync = async (projects: Project[]) => {
    const queue = [...projects];
    // A few at a time: each one is git and the network on every Mac.
    await Promise.all(
      [0, 1, 2, 3].map(async () => {
        for (let next = queue.shift(); next; next = queue.shift()) {
          const project = next;
          await during(project, () => syncProject(project));
        }
      }),
    );
    await look(false);
  };

  const push = async (project: Project, mac: string) => {
    await during(project, async () => ({
      [mac]: await daemon.cmd<Outcome>("repos.act", {
        mac,
        action: "publish",
        key: project.key,
      }),
    }));
    await look(true);
  };

  const get = async (project: Project, mac: string) => {
    await during(project, async () => {
      const leader = project.copies.find((c) => c.main && c.repo);
      const source = leader ?? project.copies.find((c) => c.repo);
      if (leader && !leader.repo?.published && project.branch) {
        const first = await syncProject(project, []);
        if (Object.values(first).some((o) => o.result === "blocked")) return first;
      }
      return {
        [mac]: await daemon.cmd<Outcome>("repos.act", {
          mac,
          action: "get",
          key: project.key,
          remote: source?.repo?.remote,
          home_path: source?.repo?.home_path,
          branch: source?.repo?.branch,
        }),
      };
    });
    await look(false);
  };

  const canSync = (p: Project) =>
    Boolean(main && p.branch && p.copies.some((c) => c.main && c.repo));
  const outOfSync = (p: Project) =>
    p.copies.some((c) => c.state === "sync" || c.state === "stuck");
  const projects = useMemo(
    () =>
      [...(seen?.projects ?? [])].sort((a, b) => Number(outOfSync(b)) - Number(outOfSync(a))),
    [seen],
  );
  const pending = projects.filter(
    (p) => canSync(p) && p.copies.some((c) => c.state === "sync"),
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="px-4 py-3 flex items-center gap-2 shrink-0">
        <div className="min-w-0 flex-1" style={dim}>
          {!seen ? (
            "Looking at your Macs…"
          ) : main ? (
            <>
              Your Macs follow <b style={{ color: "var(--wb-fg)" }}>{macName(main.name)}</b>.
              Syncing pushes its commits to GitHub and updates the others.
            </>
          ) : (
            "Choose the Mac the others should follow."
          )}
        </div>
        {seen && !main && (
          <Button
            primary
            onClick={() =>
              void daemon.cmd("repos.make_main").then(() => look(false), (e) => setError(message(e)))
            }
          >
            Make this the main Mac
          </Button>
        )}
        {main?.name && (
          <Button
            onClick={() =>
              void daemon.cmd("repos.make_main").then(() => look(false), (e) => setError(message(e)))
            }
          >
            Follow this Mac instead
          </Button>
        )}
        <button
          type="button"
          onClick={() => void look(true)}
          disabled={looking}
          className="wb-hover p-1.5 rounded-md"
          style={dim}
          title="Check GitHub again"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${looking ? "animate-spin" : ""}`} />
        </button>
        {main && (
          <Button
            primary
            disabled={pending.length === 0 || busy.size > 0}
            onClick={() => void sync(pending)}
          >
            {pending.length > 0 ? `Sync all (${pending.length})` : "Sync all"}
          </Button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-4 pb-4 space-y-1.5">
        {error && <div style={{ color: "var(--wb-error)" }}>{error}</div>}
        {seen?.macs
          .filter((m) => m.error)
          .map((m) => (
            <div key={m.name} style={{ color: "var(--wb-warning)" }}>
              {macName(m.name)}: {m.error}
            </div>
          ))}
        {projects.map((project) => {
          const working = busy.has(project.key);
          const done = results[project.key] ?? {};
          return (
            <div key={project.key} className="px-3 py-2 rounded-lg border" style={card}>
              <div className="flex items-center gap-2">
                <span className="font-medium truncate">{project.name}</span>
                <span className="font-mono text-[10.5px] truncate flex-1" style={faint}>
                  {project.branch}
                </span>
                {canSync(project) && (
                  <Button disabled={working} onClick={() => void sync([project])}>
                    {working ? "Syncing…" : "Sync"}
                  </Button>
                )}
              </div>
              <div className="mt-1 space-y-0.5">
                {project.copies.map((copy) => {
                  const outcome = done[copy.mac];
                  const failed = outcome?.result === "blocked";
                  return (
                    <div key={copy.mac} className="flex items-center gap-2 min-h-[22px]">
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: STATE_COLOR[copy.state] }}
                      />
                      <span className="w-20 truncate shrink-0">{macName(copy.mac)}</span>
                      <span
                        className="flex-1 min-w-0"
                        style={failed ? { color: "var(--wb-warning)" } : dim}
                      >
                        {failed ? `left alone: ${outcome.text}` : copy.text}
                        {outcome?.result === "changed" && ` · ${outcome.text}`}
                      </span>
                      {copy.state === "missing" && (
                        <button
                          type="button"
                          disabled={working}
                          onClick={() => void get(project, copy.mac)}
                          className="wb-hover px-1.5 py-0.5 rounded disabled:opacity-40"
                          style={{ color: "var(--wb-accent)" }}
                        >
                          {copy.mac ? "Get it there" : "Get it here"}
                        </button>
                      )}
                      {copy.can_push && (
                        <button
                          type="button"
                          disabled={working}
                          onClick={() => void push(project, copy.mac)}
                          className="wb-hover px-1.5 py-0.5 rounded disabled:opacity-40"
                          style={{ color: "var(--wb-accent)" }}
                          title={`Put ${macName(copy.mac)}’s commits on GitHub`}
                        >
                          Push them
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
        {seen && seen.local_only.length > 0 && (
          <div className="pt-1" style={faint}>
            Not on GitHub, so they can’t sync: {seen.local_only.join(", ")}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

interface Entry {
  name: string;
  folder: boolean;
  size: number;
}

interface Listing {
  path: string;
  parent: string | null;
  entries: Entry[];
}

function size(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (bytes >= 1000 && i < units.length - 1) {
    bytes /= 1000;
    i += 1;
  }
  return `${i === 0 ? bytes : bytes.toFixed(1)} ${units[i]}`;
}

function Files({ snapshot, drop }: { snapshot: DesktopSnapshot; drop: FileDrop | null }) {
  const macs = ["", ...snapshot.machines.map((m) => m.name)];
  const [from, setFrom] = useState("");
  const [to, setTo] = useState(drop?.mac ?? macs[1] ?? "");
  const [listing, setListing] = useState<Listing | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ name: string; sent: number; total: number } | null>(
    null,
  );
  const [copying, setCopying] = useState(false);
  const [done, setDone] = useState<{ to: string; folder: string; paths: string[] } | null>(null);
  const asked = useRef(0);

  const go = useCallback(async (mac: string, path: string) => {
    const turn = ++asked.current;
    setError(null);
    try {
      const next = await daemon.cmd<Listing>("files.list", { mac, path });
      if (turn !== asked.current) return;
      setListing(next);
      setPicked(new Set());
    } catch (err) {
      if (turn === asked.current) setError(message(err));
    }
  }, []);

  useEffect(() => {
    setListing(null);
    void go(from, "~");
  }, [from, go]);

  const copy = useCallback(async (source: string, paths: string[], target: string) => {
    setCopying(true);
    setDone(null);
    setError(null);
    const timer = window.setInterval(() => {
      void daemon
        .cmd<{ name: string; sent: number; total: number } | null>("files.progress")
        .then(setProgress, () => {});
    }, 400);
    try {
      const res = await daemon.cmd<{ folder: string; paths: string[] }>("files.copy", {
        from: source,
        paths,
        to: target,
      });
      setDone({ to: target, ...res });
      setPicked(new Set());
    } catch (err) {
      setError(message(err));
    } finally {
      window.clearInterval(timer);
      setProgress(null);
      setCopying(false);
    }
  }, []);

  const started = useRef<FileDrop | null>(null);
  useEffect(() => {
    if (!drop || started.current === drop) return;
    started.current = drop;
    setFrom("");
    setTo(drop.mac);
    void copy("", drop.paths, drop.mac);
  }, [drop, copy]);

  const chooseFrom = (mac: string) => {
    setFrom(mac);
    if (mac === to) setTo(from);
  };
  const chooseTo = (mac: string) => {
    setTo(mac);
    if (mac === from) chooseFrom(to);
  };

  const reveal = async () => {
    if (!done || !isTauriEnv()) return;
    const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
    await revealItemInDir(done.paths.length === 1 ? done.paths[0] : done.folder).catch((err) =>
      setError(message(err)),
    );
  };

  const picker = (label: string, value: string, choose: (mac: string) => void) => (
    <label className="flex items-center gap-2">
      <span style={dim}>{label}</span>
      <select
        value={value}
        disabled={copying}
        onChange={(e) => choose(e.target.value)}
        className="px-2 py-1 rounded-md border outline-none"
        style={{ ...card, color: "var(--wb-fg)" }}
      >
        {macs.map((mac) => (
          <option key={mac} value={mac}>
            {macName(mac)}
          </option>
        ))}
      </select>
    </label>
  );

  const places = [
    ["Home", "~"],
    ["Inbox", "~/Workbench Inbox"],
    ...snapshot.workspaces
      .filter((ws) => (ws.machine ?? "") === from && !ws.global)
      .map((ws) => [ws.name, ws.path]),
  ];
  const join = (name: string) => `${listing?.path.replace(/\/$/, "")}/${name}`;
  const percent = progress?.total ? Math.floor((100 * progress.sent) / progress.total) : 0;

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="px-4 py-3 flex items-center gap-3 shrink-0">
        {picker("From", from, chooseFrom)}
        {picker("to", to, chooseTo)}
        <span className="flex-1" />
        <Button
          primary
          disabled={picked.size === 0 || copying}
          onClick={() => void copy(from, [...picked].map(join), to)}
        >
          {picked.size > 0 ? `Copy ${picked.size} to ${macName(to)}` : "Copy"}
        </Button>
      </div>

      <div
        className="flex-1 min-h-0 flex border-t"
        style={{ borderColor: "var(--wb-border)" }}
      >
        <div
          className="w-[150px] shrink-0 overflow-y-auto p-2 border-r"
          style={{ borderColor: "var(--wb-border)" }}
        >
          {places.map(([name, path]) => (
            <button
              key={path}
              type="button"
              onClick={() => void go(from, path)}
              className="wb-hover block w-full text-left truncate px-2 py-1 rounded-md"
              style={dim}
              title={path}
            >
              {name}
            </button>
          ))}
        </div>
        <div className="flex-1 min-w-0 flex flex-col">
          <div className="flex items-center gap-1 px-2 py-1.5 shrink-0" style={faint}>
            <button
              type="button"
              disabled={!listing?.parent}
              onClick={() => listing?.parent && void go(from, listing.parent)}
              className="wb-hover p-1 rounded disabled:opacity-30"
              aria-label="Up one folder"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono text-[11px] truncate">{listing?.path ?? "Opening…"}</span>
          </div>
          <div className="flex-1 overflow-y-auto px-2 pb-2">
            {listing?.entries.map((entry) => {
              const on = picked.has(entry.name);
              const toggle = () =>
                setPicked((prev) => {
                  const next = new Set(prev);
                  if (!next.delete(entry.name)) next.add(entry.name);
                  return next;
                });
              return (
                <div
                  key={entry.name}
                  className="wb-hover flex items-center gap-2 px-2 h-7 rounded-md"
                  style={{ backgroundColor: on ? "var(--wb-selection)" : undefined }}
                >
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={toggle}
                    aria-label={`Select ${entry.name}`}
                  />
                  <button
                    type="button"
                    onClick={() => (entry.folder ? void go(from, join(entry.name)) : toggle())}
                    className="flex-1 min-w-0 flex items-center gap-2 text-left"
                  >
                    {entry.folder ? (
                      <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--wb-accent)" }} />
                    ) : (
                      <FileIcon className="w-3.5 h-3.5 shrink-0" style={faint} />
                    )}
                    <span className="truncate">{entry.name}</span>
                  </button>
                  {!entry.folder && (
                    <span className="tabular-nums" style={faint}>
                      {size(entry.size)}
                    </span>
                  )}
                </div>
              );
            })}
            {listing?.entries.length === 0 && (
              <div className="px-2 py-4" style={faint}>
                This folder is empty.
              </div>
            )}
          </div>
        </div>
      </div>

      {(copying || done || error) && (
        <div
          className="px-4 py-2.5 border-t shrink-0 flex items-center gap-3"
          style={{ borderColor: "var(--wb-border)" }}
        >
          {copying ? (
            <>
              <div className="flex-1 min-w-0">
                <div className="truncate" style={dim}>
                  {progress?.total
                    ? `${progress.name} · ${size(progress.sent)} of ${size(progress.total)}`
                    : "Starting…"}
                </div>
                <div
                  className="h-1 mt-1.5 rounded-full overflow-hidden"
                  style={{ backgroundColor: "var(--wb-selection)" }}
                >
                  <div
                    className="h-full"
                    style={{ width: `${percent}%`, backgroundColor: "var(--wb-accent)" }}
                  />
                </div>
              </div>
              <Button onClick={() => void daemon.cmd("files.stop")}>Stop</Button>
            </>
          ) : error ? (
            <span style={{ color: "var(--wb-error)" }}>{error}</span>
          ) : (
            done && (
              <>
                <span className="flex-1 min-w-0 selectable" style={dim}>
                  Copied {done.paths.length} {done.paths.length === 1 ? "file" : "files"} to{" "}
                  {macName(done.to)}:{" "}
                  <span className="font-mono break-all">
                    {done.paths.length === 1 ? done.paths[0] : done.folder}
                  </span>
                </span>
                {done.to === "" && isTauriEnv() && (
                  <Button onClick={() => void reveal()}>Show in Finder</Button>
                )}
              </>
            )
          )}
        </div>
      )}
    </div>
  );
}
