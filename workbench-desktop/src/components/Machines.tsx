import { useCallback, useEffect, useState } from "react";
import { Laptop, RefreshCw, Trash2 } from "lucide-react";
import type { DesktopSnapshot, FoundMachine, MachineView, PairRequest } from "../types";
import { daemon } from "../lib/daemon";

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function machineColor(m: MachineView): string {
  if (m.status === "online") return "var(--wb-success)";
  return m.status === "offline" ? "var(--wb-error)" : "var(--wb-warning)";
}

/** The same six digits show on both Macs, so you know who is asking. */
function Code({ value }: { value: string }) {
  return (
    <span
      className="font-mono text-lg font-semibold tabular-nums tracking-wider"
      style={{ color: "var(--wb-fg)" }}
    >
      {value}
    </span>
  );
}

function PrimaryButton(props: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      className="px-3 py-1 rounded-md text-xs font-semibold disabled:opacity-50 shrink-0"
      style={{ backgroundColor: "var(--wb-fg)", color: "var(--wb-on-accent)" }}
    />
  );
}

/** Another Mac asks to connect to this one. Nothing is shared until Allow. */
export function PairRequestDialog({ request }: { request: PairRequest }) {
  const [error, setError] = useState<string | null>(null);
  const answer = (allow: boolean) => {
    setError(null);
    daemon
      .cmd("machines.pair_answer", { code: request.code, allow })
      .catch((err) => setError(message(err)));
  };
  return (
    <div className="wb-backdrop fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div
        role="alertdialog"
        aria-label={`${request.name} wants to connect`}
        className="wb-modal w-[380px] max-w-[94vw] rounded-xl border p-5 space-y-3 text-xs"
      >
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Laptop className="w-4 h-4" />
          {request.name} wants to connect
        </div>
        <p style={{ color: "var(--wb-fg-dim)" }}>
          It will be able to see and control the projects, agents and terminals on this Mac.
          Allow it only if it shows this code:
        </p>
        <div className="text-center py-1">
          <Code value={request.code} />
        </div>
        {error && <p style={{ color: "var(--wb-error)" }}>{error}</p>}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => answer(false)}
            className="wb-hover px-3 py-1 rounded-md"
            style={{ color: "var(--wb-fg-dim)" }}
          >
            Don’t allow
          </button>
          <PrimaryButton onClick={() => answer(true)}>Allow</PrimaryButton>
        </div>
      </div>
    </div>
  );
}

const WHY_NOT: Record<string, string> = {
  older: "Update Workbench on that Mac first",
  closed: "The Workbench app isn’t open there",
  asleep: "Not answering. It may be asleep",
  offline: "Offline",
};

/** Settings → Machines: the Macs you have, and connecting another. */
export function MachinesPanel({ snapshot }: { snapshot: DesktopSnapshot }) {
  const { machines, pairing } = snapshot;
  const [found, setFound] = useState<FoundMachine[] | null>(null);
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [linkName, setLinkName] = useState("");
  const [link, setLink] = useState("");
  const [linkBusy, setLinkBusy] = useState(false);

  const look = useCallback(async () => {
    setLooking(true);
    setError(null);
    try {
      const res = await daemon.cmd<{ machines: FoundMachine[] }>("machines.discover");
      setFound(res.machines);
    } catch (err) {
      setError(message(err));
    } finally {
      setLooking(false);
    }
  }, []);

  // Again whenever a Mac was connected or removed: its row changes.
  const names = machines.map((m) => m.name).join(" ");
  useEffect(() => {
    void look();
  }, [look, names]);

  const run = (method: string, params: Record<string, unknown> = {}) => {
    setError(null);
    daemon.cmd(method, params).catch((err) => setError(message(err)));
  };

  const addLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setLinkBusy(true);
    setError(null);
    try {
      await daemon.cmd("machines.add_link", { name: linkName, link });
      setLink("");
      setLinkName("");
    } catch (err) {
      setError(message(err));
    } finally {
      setLinkBusy(false);
    }
  };

  const others = (found ?? []).filter((f) => f.state !== "connected");
  const waiting = pairing?.status === "waiting";
  const card = { backgroundColor: "var(--wb-bg)", borderColor: "var(--wb-border)" };
  const dim = { color: "var(--wb-fg-dim)" };

  return (
    <div className="space-y-4 text-xs">
      {machines.length > 0 && (
        <section className="space-y-1.5">
          <h3 className="font-semibold">Connected</h3>
          {machines.map((m) => (
            <div
              key={m.name}
              className="flex items-center gap-2.5 px-3 py-2 rounded-lg border"
              style={card}
            >
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: machineColor(m) }}
              />
              <div className="min-w-0 flex-1">
                <div className="font-medium">{m.name}</div>
                <div className="text-[11px] break-words" style={dim}>
                  {m.status === "offline"
                    ? `Can’t reach it${m.error ? `: ${m.error}` : ""}`
                    : m.status === "connecting"
                      ? "Connecting…"
                      : `${m.agents} ${m.agents === 1 ? "agent" : "agents"} running${
                          m.desktop
                            ? ""
                            : " · update Workbench there to open its projects here"
                        }`}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (removing === m.name) {
                    setRemoving(null);
                    run("machines.remove", { name: m.name });
                  } else {
                    setRemoving(m.name);
                  }
                }}
                onBlur={() => setRemoving(null)}
                className="wb-hover inline-flex items-center gap-1 px-2 py-1 rounded-md shrink-0"
                style={{ color: removing === m.name ? "var(--wb-error)" : "var(--wb-fg-faint)" }}
                title={`Remove ${m.name} from this Mac`}
              >
                <Trash2 className="w-3 h-3" />
                {removing === m.name && "Remove?"}
              </button>
            </div>
          ))}
        </section>
      )}

      <section className="space-y-1.5">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">Add a Mac</h3>
          <button
            type="button"
            onClick={() => void look()}
            disabled={looking}
            className="wb-hover inline-flex items-center gap-1 px-2 py-1 rounded-md"
            style={dim}
          >
            <RefreshCw className={`w-3 h-3 ${looking ? "animate-spin" : ""}`} />
            {looking ? "Looking…" : "Look again"}
          </button>
        </div>

        {pairing && (
          <div
            className="px-3 py-2.5 rounded-lg border flex items-center gap-3"
            style={{ ...card, borderColor: "var(--wb-accent)" }}
          >
            <div className="min-w-0 flex-1">
              {waiting ? (
                <>
                  Press <b>Allow</b> in Workbench on {pairing.name}. It shows this code:
                </>
              ) : pairing.status === "connected" ? (
                <>Connected to {pairing.name}.</>
              ) : pairing.status === "declined" ? (
                <>{pairing.name} did not allow it.</>
              ) : (
                <>
                  Could not connect to {pairing.name}. {pairing.error}
                </>
              )}
            </div>
            {waiting && <Code value={pairing.code} />}
            <button
              type="button"
              onClick={() => run("machines.pair_dismiss")}
              className="wb-hover px-2 py-1 rounded-md shrink-0"
              style={dim}
            >
              {waiting ? "Cancel" : "OK"}
            </button>
          </div>
        )}

        {error && <div style={{ color: "var(--wb-error)" }}>{error}</div>}

        {others.map((f) => (
          <div
            key={f.url}
            className="flex items-center gap-2.5 px-3 py-2 rounded-lg border"
            style={card}
          >
            <Laptop className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--wb-fg-faint)" }} />
            <div className="min-w-0 flex-1 font-medium truncate">{f.name}</div>
            {f.state === "ready" ? (
              <PrimaryButton
                disabled={waiting}
                onClick={() => run("machines.pair", { name: f.short, url: f.url })}
              >
                Connect
              </PrimaryButton>
            ) : (
              <span style={{ color: "var(--wb-fg-faint)" }}>{WHY_NOT[f.state] ?? f.state}</span>
            )}
          </div>
        ))}
        {found && others.length === 0 && !error && (
          <div style={dim}>
            {found.length > 0
              ? "All your computers on Tailscale are connected."
              : "No other computers on your Tailscale account."}
          </div>
        )}
        {!snapshot.phone_url && (
          <div style={{ color: "var(--wb-warning)" }}>
            Other Macs can’t reach this one yet: Tailscale isn’t connected here, or remote_port is
            0 in the Workbench config.
          </div>
        )}
      </section>

      <details>
        <summary className="cursor-pointer" style={dim}>
          Use a link instead
        </summary>
        <form onSubmit={(e) => void addLink(e)} className="pt-2 space-y-2">
          <div style={dim}>
            For a Mac that isn’t listed, or runs an older Workbench: paste the link shown under
            Settings → Phone QR there.
          </div>
          <div className="flex gap-2">
            <input
              value={linkName}
              onChange={(e) => setLinkName(e.target.value)}
              placeholder="Name"
              aria-label="Name for this Mac"
              className="wb-input w-28 px-2.5 py-1 rounded-md border outline-none"
              style={card}
            />
            <input
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="http://100.x.y.z:8765/?t=…"
              aria-label="Link from that Mac"
              className="wb-input flex-1 px-2.5 py-1 rounded-md border outline-none"
              style={card}
            />
            <PrimaryButton type="submit" disabled={linkBusy || !link.trim()}>
              {linkBusy ? "Checking…" : "Add"}
            </PrimaryButton>
          </div>
        </form>
      </details>
    </div>
  );
}
