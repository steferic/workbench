import { useEffect, useState } from "react";
import QRCode from "qrcode";
import {
  X,
  Palette,
  Volume2,
  Smartphone,
  Laptop,
  Bot,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Save,
  Send,
  Paperclip,
  Square,
  ShieldAlert,
} from "lucide-react";
import type {
  AgentConfigDto,
  DesktopSnapshot,
  RemoteAgentDetail,
  RemoteAgentDto,
} from "../types";
import { WorkingSpinner } from "./Icons";
import { daemon, isTauriEnv } from "../lib/daemon";
import { normalizeTheme } from "../lib/theme";

interface SettingsModalProps {
  open: boolean;
  snapshot: DesktopSnapshot;
  onClose: () => void;
}

export function SettingsModal({ open, snapshot, onClose }: SettingsModalProps) {
  const [tab, setTab] = useState<"themes" | "agents" | "sounds" | "phone" | "machines">(
    "themes",
  );
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  // Agents config editor state
  const [agentsDraft, setAgentsDraft] = useState<AgentConfigDto[]>([]);
  const [agentsStatus, setAgentsStatus] = useState<string | null>(null);
  const [agentsSaving, setAgentsSaving] = useState(false);

  // Interactive Cross-Mac state
  const [selectedRemoteKey, setSelectedRemoteKey] = useState<string | null>(null);
  const [remoteDetail, setRemoteDetail] = useState<RemoteAgentDetail | null>(null);
  const [remoteReply, setRemoteReply] = useState("");
  const [confirmRemoteKill, setConfirmRemoteKill] = useState(false);

  useEffect(() => {
    if (open) {
      setAgentsDraft(snapshot.agents_config.map((a) => ({ ...a })));
      setAgentsStatus(null);
    }
  }, [open, snapshot.agents_config]);

  useEffect(() => {
    if (!open || !snapshot.phone_url) {
      setQrDataUrl(null);
      return;
    }
    void QRCode.toDataURL(snapshot.phone_url, {
      margin: 2,
      width: 240,
      color: { dark: "#000000", light: "#ffffff" },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(null));
  }, [open, snapshot.phone_url]);

  const selectedRemote: RemoteAgentDto | undefined =
    snapshot.remote_agents.find((r) => r.key === selectedRemoteKey) ??
    snapshot.remote_agents[0];

  // Poll live conversation for the selected remote-Mac agent while Machines tab is open.
  useEffect(() => {
    if (!open || tab !== "machines" || !selectedRemote) {
      setRemoteDetail(null);
      return;
    }
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await daemon.cmd<{ agent: RemoteAgentDetail | null }>(
          "machines.watch",
          { machine: selectedRemote.machine, agent: selectedRemote.id },
        );
        if (!cancelled) {
          setRemoteDetail(res.agent ?? null);
        }
      } catch {
        // ignore transient poll errors
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [open, tab, selectedRemote?.key]);

  if (!open) return null;

  const sounds: Array<[keyof DesktopSnapshot["sounds"], string]> = [
    ["brown_noise", "Brown Noise"],
    ["ocean_waves", "Ocean Waves"],
    ["wind_chimes", "Wind Chimes"],
    ["rainforest_rain", "Rainforest Rain"],
    ["classical_radio", "Classical Radio (WRTI · VLC)"],
  ];

  const updateAgent = (idx: number, patch: Partial<AgentConfigDto>) => {
    setAgentsDraft((prev) =>
      prev.map((a, i) => (i === idx ? { ...a, ...patch } : a)),
    );
    setAgentsStatus(null);
  };

  const moveAgent = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    setAgentsDraft((prev) => {
      if (nextIdx < 0 || nextIdx >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, moved);
      return copy;
    });
    setAgentsStatus(null);
  };

  const addAgent = () => {
    setAgentsDraft((prev) => [
      ...prev,
      {
        command: "",
        display_name: "New Agent",
        badge: "N",
        hotkey: String((prev.length + 1) % 10),
        enabled: true,
        api_key: false,
        api_key_cmd: null,
      },
    ]);
    setAgentsStatus(null);
  };

  const removeAgent = (idx: number) => {
    setAgentsDraft((prev) => prev.filter((_, i) => i !== idx));
    setAgentsStatus(null);
  };

  const saveAgents = async () => {
    setAgentsSaving(true);
    setAgentsStatus(null);
    try {
      await daemon.cmd("config.save_agents", { agents: agentsDraft });
      setAgentsStatus("Saved to user_config.toml");
    } catch (err) {
      setAgentsStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setAgentsSaving(false);
    }
  };

  const handleSendRemoteReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRemote || !remoteReply.trim()) return;
    const text = remoteReply.trim();
    setRemoteReply("");
    await daemon.cmd("machines.reply", { key: selectedRemote.key, text });
  };

  const handleSendRemoteFiles = async () => {
    if (!selectedRemote) return;
    if (isTauriEnv()) {
      const { open: openDialog } = await import("@tauri-apps/plugin-dialog");
      const picked = await openDialog({
        multiple: true,
        directory: false,
        title: `Send files to ${selectedRemote.machine}`,
      });
      const paths = Array.isArray(picked)
        ? picked
        : typeof picked === "string"
          ? [picked]
          : [];
      if (paths.length > 0) {
        await daemon.cmd("machines.send_files", {
          key: selectedRemote.key,
          paths,
        });
      }
    }
  };

  const activePrompt = remoteDetail?.prompt ?? selectedRemote?.prompt ?? null;

  return (
    <div
      className="wb-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
      onMouseDown={onClose}
    >
      <div
        className="wb-modal w-[820px] max-w-[95vw] h-[600px] max-h-[90vh] rounded-xl border flex flex-col overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between px-4 py-3 border-b"
          style={{ borderColor: "var(--wb-border)" }}
        >
          <h2 className="text-sm font-semibold">Settings &amp; Utilities</h2>
          <button type="button" onClick={onClose} style={{ color: "var(--wb-fg-dim)" }}>
            <X className="w-4 h-4" />
          </button>
        </div>

        <div
          className="flex items-center gap-1 px-4 pt-2 border-b text-xs overflow-x-auto shrink-0"
          style={{ borderColor: "var(--wb-border)" }}
        >
          {(
            [
              ["themes", "Themes", Palette],
              ["agents", "Agents", Bot],
              ["sounds", "Sounds", Volume2],
              ["phone", "Phone QR", Smartphone],
              ["machines", `Machines (${snapshot.machines.length})`, Laptop],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border-b-2 font-medium shrink-0"
              style={{
                borderColor: tab === id ? "var(--wb-accent)" : "transparent",
                color: tab === id ? "var(--wb-fg)" : "var(--wb-fg-dim)",
              }}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-4 min-h-0">
          {tab === "themes" && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {snapshot.available_themes.map((raw) => {
                const t = normalizeTheme(raw);
                const selected = t.name === snapshot.theme.name;
                return (
                  <button
                    key={t.name}
                    type="button"
                    onClick={() => void daemon.cmd("theme.set", { mode: t.name })}
                    className="group rounded-xl border overflow-hidden text-left transition-all hover:scale-[1.015]"
                    style={{
                      backgroundColor: t.bg,
                      borderColor: selected ? t.accent : t.border,
                      boxShadow: selected
                        ? `0 0 0 1px ${t.accent}, 0 8px 24px -8px rgba(0,0,0,0.5)`
                        : undefined,
                    }}
                  >
                    {/* Miniature app chrome preview */}
                    <div
                      className="flex h-12 border-b overflow-hidden"
                      style={{ borderColor: t.is_dark ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.08)" }}
                    >
                      <div
                        className="w-10 p-1.5 flex flex-col gap-1 border-r"
                        style={{
                          backgroundColor: t.is_dark ? "rgba(255,255,255,0.03)" : "rgba(0,0,0,0.035)",
                          borderColor: t.is_dark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.07)",
                        }}
                      >
                        <div className="flex gap-0.5">
                          <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: t.error }} />
                          <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: t.warning }} />
                          <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: t.success }} />
                        </div>
                        <div className="h-1.5 rounded-sm w-full mt-0.5" style={{ backgroundColor: t.accent, opacity: 0.45 }} />
                        <div className="h-1 rounded-sm w-4/5" style={{ backgroundColor: t.fg_dim, opacity: 0.35 }} />
                        <div className="h-1 rounded-sm w-3/5" style={{ backgroundColor: t.fg_dim, opacity: 0.25 }} />
                      </div>
                      <div className="flex-1 p-2 flex flex-col justify-center gap-1">
                        <div className="flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: t.success }} />
                          <div className="h-1.5 rounded-sm w-12" style={{ backgroundColor: t.fg, opacity: 0.8 }} />
                        </div>
                        <div className="h-1 rounded-sm w-20" style={{ backgroundColor: t.fg_dim, opacity: 0.45 }} />
                        <div className="h-1 rounded-sm w-14" style={{ backgroundColor: t.special, opacity: 0.7 }} />
                      </div>
                    </div>

                    <div className="px-3 py-2 flex items-center justify-between">
                      <div>
                        <div className="text-xs font-semibold" style={{ color: t.fg }}>
                          {t.name}
                        </div>
                        <div className="text-[10px]" style={{ color: t.fg_dim }}>
                          {t.is_dark ? "Dark" : "Light"}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        {[t.accent, t.success, t.warning, t.error, t.special].map((hex, i) => (
                          <span
                            key={i}
                            className="w-2.5 h-2.5 rounded-full"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {tab === "agents" && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span style={{ color: "var(--wb-fg-dim)" }}>
                  Configure coding agent CLIs, quick-launch badges, hotkeys, and optional API key commands.
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={addAgent}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border text-xs"
                    style={{
                      backgroundColor: "var(--wb-surface-2)",
                      borderColor: "var(--wb-border)",
                      color: "var(--wb-fg)",
                    }}
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Agent
                  </button>
                  <button
                    type="button"
                    disabled={agentsSaving}
                    onClick={() => void saveAgents()}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded text-xs font-semibold disabled:opacity-50"
                    style={{
                      backgroundColor: "var(--wb-accent)",
                      color: "var(--wb-on-accent)",
                    }}
                  >
                    <Save className="w-3.5 h-3.5" />
                    {agentsSaving ? "Saving..." : "Save"}
                  </button>
                </div>
              </div>

              {agentsStatus && (
                <div
                  className="px-3 py-1.5 rounded text-xs border"
                  style={{
                    backgroundColor: "var(--wb-bg)",
                    borderColor: "var(--wb-accent)",
                    color: "var(--wb-accent)",
                  }}
                >
                  {agentsStatus}
                </div>
              )}

              <div className="space-y-2">
                {agentsDraft.map((agent, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-lg border space-y-2 text-xs"
                    style={{
                      backgroundColor: "var(--wb-bg)",
                      borderColor: "var(--wb-border)",
                      opacity: agent.enabled ? 1 : 0.65,
                    }}
                  >
                    <div className="grid grid-cols-12 gap-2 items-center">
                      <label className="col-span-1 flex items-center justify-center" title="Enabled">
                        <input
                          type="checkbox"
                          checked={agent.enabled}
                          onChange={(e) => updateAgent(idx, { enabled: e.target.checked })}
                        />
                      </label>
                      <input
                        value={agent.display_name}
                        onChange={(e) => updateAgent(idx, { display_name: e.target.value })}
                        placeholder="Display Name"
                        className="col-span-3 px-2 py-1 rounded border outline-none"
                        style={{
                          backgroundColor: "var(--wb-surface)",
                          borderColor: "var(--wb-border)",
                          color: "var(--wb-fg)",
                        }}
                      />
                      <input
                        value={agent.command}
                        onChange={(e) => updateAgent(idx, { command: e.target.value })}
                        placeholder="CLI command (e.g. claude)"
                        className="col-span-3 px-2 py-1 rounded border font-mono outline-none"
                        style={{
                          backgroundColor: "var(--wb-surface)",
                          borderColor: "var(--wb-border)",
                          color: "var(--wb-fg)",
                        }}
                      />
                      <input
                        value={agent.badge}
                        onChange={(e) => updateAgent(idx, { badge: e.target.value.slice(0, 3) })}
                        placeholder="Badge"
                        className="col-span-1 px-2 py-1 rounded border font-mono text-center outline-none"
                        style={{
                          backgroundColor: "var(--wb-surface)",
                          borderColor: "var(--wb-border)",
                          color: "var(--wb-accent)",
                        }}
                        title="Badge character"
                      />
                      <input
                        value={agent.hotkey}
                        onChange={(e) => updateAgent(idx, { hotkey: e.target.value.slice(0, 2) })}
                        placeholder="Key"
                        className="col-span-1 px-2 py-1 rounded border font-mono text-center outline-none"
                        style={{
                          backgroundColor: "var(--wb-surface)",
                          borderColor: "var(--wb-border)",
                          color: "var(--wb-fg-dim)",
                        }}
                        title="TUI hotkey"
                      />
                      <div className="col-span-3 flex items-center justify-end gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveAgent(idx, -1)}
                          className="p-1 rounded hover:opacity-80 disabled:opacity-30"
                          style={{ color: "var(--wb-fg-dim)" }}
                          title="Move up"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === agentsDraft.length - 1}
                          onClick={() => moveAgent(idx, 1)}
                          className="p-1 rounded hover:opacity-80 disabled:opacity-30"
                          style={{ color: "var(--wb-fg-dim)" }}
                          title="Move down"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={agentsDraft.length <= 1}
                          onClick={() => removeAgent(idx)}
                          className="p-1 rounded hover:opacity-80 disabled:opacity-30"
                          style={{ color: "var(--wb-error)" }}
                          title="Delete agent"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 pl-8">
                      <span className="text-[11px] shrink-0" style={{ color: "var(--wb-fg-faint)" }}>
                        api_key_cmd:
                      </span>
                      <input
                        value={agent.api_key_cmd ?? ""}
                        onChange={(e) =>
                          updateAgent(idx, {
                            api_key_cmd: e.target.value || null,
                            api_key: e.target.value.trim().length > 0,
                          })
                        }
                        placeholder="Optional shell command printing ANTHROPIC_API_KEY"
                        className="flex-1 px-2 py-1 rounded border font-mono text-[11px] outline-none"
                        style={{
                          backgroundColor: "var(--wb-surface)",
                          borderColor: "var(--wb-border)",
                          color: "var(--wb-fg-dim)",
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === "sounds" && (
            <div className="space-y-2">
              {sounds.map(([key, label]) => {
                const active = snapshot.sounds[key];
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => void daemon.cmd("sound.toggle", { kind: key })}
                    className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg border text-xs"
                    style={{
                      backgroundColor: active ? "var(--wb-selection)" : "var(--wb-bg)",
                      borderColor: active ? "var(--wb-accent)" : "var(--wb-border)",
                      color: "var(--wb-fg)",
                    }}
                  >
                    <span className="font-medium">{label}</span>
                    <span
                      className="px-2 py-0.5 rounded text-[11px] font-semibold"
                      style={{
                        backgroundColor: active ? "var(--wb-success)" : "var(--wb-surface-2)",
                        color: active ? "var(--wb-on-accent)" : "var(--wb-fg-dim)",
                      }}
                    >
                      {active ? "Playing" : "Off"}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {tab === "phone" && (
            <div className="flex flex-col items-center justify-center py-4 space-y-3 text-center">
              {snapshot.phone_url && qrDataUrl ? (
                <>
                  <img
                    src={qrDataUrl}
                    alt="Tailscale Phone QR"
                    className="w-52 h-52 rounded-xl bg-white p-2 shadow"
                  />
                  <div
                    className="text-xs font-mono break-all selectable"
                    style={{ color: "var(--wb-accent)" }}
                  >
                    {snapshot.phone_url}
                  </div>
                  <div className="text-xs max-w-sm" style={{ color: "var(--wb-fg-dim)" }}>
                    Scan with your phone on the same Tailscale tailnet to monitor agents, queue work, and answer prompts on the go.
                  </div>
                </>
              ) : (
                <div className="text-xs max-w-sm" style={{ color: "var(--wb-fg-dim)" }}>
                  Tailscale phone server is not active. Ensure Tailscale is running and `remote_port` is non-zero in `~/.config/workbench/user_config.toml`.
                </div>
              )}
            </div>
          )}

          {tab === "machines" && (
            <div className="flex flex-col h-full gap-3">
              {/* Configured peer Macs summary pills */}
              <div className="flex flex-wrap gap-2 shrink-0">
                {snapshot.machines.length === 0 ? (
                  <div className="text-xs" style={{ color: "var(--wb-fg-dim)" }}>
                    No peer Macs configured in `[[machines]]` inside `~/.config/workbench/user_config.toml`.
                  </div>
                ) : (
                  snapshot.machines.map((m) => (
                    <div
                      key={m.name}
                      className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md border text-xs"
                      style={{
                        backgroundColor: "var(--wb-bg)",
                        borderColor: "var(--wb-border)",
                      }}
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{
                          backgroundColor: m.online ? "var(--wb-success)" : "var(--wb-fg-faint)",
                        }}
                      />
                      <span className="font-medium">{m.name}</span>
                      {m.error && (
                        <span className="text-[11px]" style={{ color: "var(--wb-error)" }}>
                          ({m.error})
                        </span>
                      )}
                    </div>
                  ))
                )}
              </div>

              {snapshot.machines_message && (
                <div
                  className="px-3 py-1.5 rounded border text-xs shrink-0"
                  style={{
                    backgroundColor: "var(--wb-bg)",
                    borderColor: "var(--wb-accent)",
                    color: "var(--wb-accent)",
                  }}
                >
                  {snapshot.machines_message}
                </div>
              )}

              {snapshot.remote_agents.length > 0 && (
                <div className="flex-1 flex gap-3 min-h-0 overflow-hidden">
                  {/* Remote agent list */}
                  <div
                    className="w-[230px] shrink-0 overflow-y-auto space-y-1 pr-1 border-r"
                    style={{ borderColor: "var(--wb-border)" }}
                  >
                    {snapshot.remote_agents.map((ra) => {
                      const active = selectedRemote?.key === ra.key;
                      const dot =
                        ra.status === "blocked"
                          ? "var(--wb-warning)"
                          : ra.status === "idle"
                            ? "rgba(74, 222, 128, 0.65)"
                            : "var(--wb-fg-faint)";
                      return (
                        <button
                          key={ra.key}
                          type="button"
                          onClick={() => {
                            setSelectedRemoteKey(ra.key);
                            setConfirmRemoteKill(false);
                          }}
                          className="w-full text-left p-2 rounded-lg border text-xs"
                          style={{
                            backgroundColor: active ? "var(--wb-selection)" : "transparent",
                            borderColor: active ? "var(--wb-border-focused)" : "transparent",
                          }}
                        >
                          <div className="flex items-center gap-1.5 font-medium truncate">
                            {ra.status === "working" ? (
                              <WorkingSpinner size={11} title="Working..." />
                            ) : (
                              <span
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{ backgroundColor: dot }}
                              />
                            )}
                            <span className="truncate">{ra.alias || ra.provider}</span>
                          </div>
                          <div
                            className="text-[10px] truncate mt-0.5"
                            style={{ color: "var(--wb-fg-dim)" }}
                          >
                            {ra.machine} · {ra.project}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Selected remote agent live conversation & controls */}
                  {selectedRemote && (
                    <div className="flex-1 flex flex-col min-w-0 overflow-hidden gap-2">
                      <div className="flex items-center justify-between text-xs shrink-0">
                        <div className="min-w-0">
                          <span className="font-semibold">
                            {selectedRemote.machine}~{selectedRemote.alias || selectedRemote.id}
                          </span>
                          <span className="ml-2" style={{ color: "var(--wb-fg-dim)" }}>
                            {selectedRemote.project} · {selectedRemote.status}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {isTauriEnv() && (
                            <button
                              type="button"
                              onClick={() => void handleSendRemoteFiles()}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px]"
                              style={{
                                borderColor: "var(--wb-border)",
                                color: "var(--wb-fg)",
                              }}
                              title="Send files to this Mac and tell the agent"
                            >
                              <Paperclip className="w-3 h-3" /> Send Files
                            </button>
                          )}
                          {selectedRemote.status !== "stopped" &&
                            (confirmRemoteKill ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmRemoteKill(false);
                                  void daemon.cmd("machines.kill", {
                                    key: selectedRemote.key,
                                  });
                                }}
                                className="px-2 py-1 rounded text-[11px] font-semibold"
                                style={{ backgroundColor: "var(--wb-danger)", color: "#fff" }}
                              >
                                Confirm Stop
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmRemoteKill(true)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px]"
                                style={{
                                  borderColor: "var(--wb-border)",
                                  color: "var(--wb-error)",
                                }}
                              >
                                <Square className="w-3 h-3" /> Stop
                              </button>
                            ))}
                        </div>
                      </div>

                      {activePrompt && (
                        <div
                          className="p-2.5 rounded-lg border space-y-2 text-xs shrink-0"
                          style={{
                            backgroundColor:
                              "color-mix(in srgb, var(--wb-warning) 12%, transparent)",
                            borderColor: "var(--wb-warning)",
                          }}
                        >
                          <div
                            className="flex items-center gap-1.5 font-semibold"
                            style={{ color: "var(--wb-warning)" }}
                          >
                            <ShieldAlert className="w-3.5 h-3.5" />
                            {activePrompt.question}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {activePrompt.options.map((opt) => (
                              <button
                                key={opt.key}
                                type="button"
                                onClick={() =>
                                  void daemon.cmd("machines.answer", {
                                    key: selectedRemote.key,
                                    answer: opt.key,
                                  })
                                }
                                className="px-2.5 py-1 rounded text-xs font-medium border"
                                style={{
                                  backgroundColor: "var(--wb-surface)",
                                  borderColor: "var(--wb-warning)",
                                  color: "var(--wb-fg)",
                                }}
                              >
                                [{opt.key}] {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      <div
                        className="flex-1 overflow-y-auto rounded-lg border p-3 text-xs space-y-2 selectable"
                        style={{
                          backgroundColor: "var(--wb-bg)",
                          borderColor: "var(--wb-border)",
                        }}
                      >
                        {remoteDetail?.messages && remoteDetail.messages.length > 0 ? (
                          remoteDetail.messages.map((m, i) => (
                            <div key={i} className="space-y-0.5">
                              <div
                                className="text-[10px] font-semibold uppercase"
                                style={{
                                  color:
                                    m.role === "user"
                                      ? "var(--wb-accent)"
                                      : "var(--wb-fg-dim)",
                                }}
                              >
                                {m.role}
                              </div>
                              <div className="whitespace-pre-wrap leading-relaxed">{m.text}</div>
                            </div>
                          ))
                        ) : remoteDetail?.tail && remoteDetail.tail.length > 0 ? (
                          <pre className="whitespace-pre-wrap font-mono">
                            {remoteDetail.tail.join("\n")}
                          </pre>
                        ) : (
                          <div style={{ color: "var(--wb-fg-faint)" }}>
                            Loading conversation from {selectedRemote.machine}...
                          </div>
                        )}
                      </div>

                      <form
                        onSubmit={(e) => void handleSendRemoteReply(e)}
                        className="flex gap-1.5 shrink-0"
                      >
                        <input
                          value={remoteReply}
                          onChange={(e) => setRemoteReply(e.target.value)}
                          placeholder={`Message ${selectedRemote.machine}~${selectedRemote.alias || selectedRemote.id}...`}
                          className="flex-1 px-2.5 py-1.5 rounded-md border text-xs outline-none"
                          style={{
                            backgroundColor: "var(--wb-bg)",
                            borderColor: "var(--wb-border)",
                            color: "var(--wb-fg)",
                          }}
                        />
                        <button
                          type="submit"
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-semibold"
                          style={{
                            backgroundColor: "var(--wb-accent)",
                            color: "var(--wb-on-accent)",
                          }}
                        >
                          <Send className="w-3.5 h-3.5" /> Send
                        </button>
                      </form>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
