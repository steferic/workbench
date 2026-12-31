use crate::models::AgentType;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

// Global hotkeys are swallowed before the focused agent ever sees them, so
// they have to stay off keys Claude/Codex need. Everything lives on the
// vertical Alt+arrow axis (Shift = wider scope: agent → workspace): both are
// clean CSI encodings in every terminal, free at the macOS level (unlike
// Ctrl+arrows, which switch Spaces), and they deliberately leave Option+←/→
// alone — macOS terminals encode those as the readline word-motions ESC b /
// ESC f, which agents need for word-jump inside their composers.
const GLOBAL_HOTKEY_DEFAULTS: [(&str, &str); 12] = [
    ("CyclePrevWorkspace", "Alt-Shift-Up"),
    ("CycleNextWorkspace", "Alt-Shift-Down"),
    ("CyclePrevSession", "Alt-Up"),
    ("CycleNextSession", "Alt-Down"),
    ("InitiateQuit", "Ctrl-q"),
    ("TestToast", "F2"),
    ("ToggleDebugOverlay", "F11"),
    ("EnterConfigWindow", "F1"),
    ("ForceRedraw", "F5"),
    ("ToggleDesk", "F3"),
    ("OpenJobs", "F4"),
    ("OpenMachines", "F10"),
];

/// Older defaults, moved forward so a saved config keeps working. Each entry
/// points at the *current* binding rather than the next one in the chain, so
/// the order of this table never matters.
const LEGACY_GLOBAL_HOTKEY_MIGRATIONS: [(&str, &str, &str); 11] = [
    ("CycleNextWorkspace", "Ctrl-z", "Alt-Shift-Down"),
    ("CyclePrevWorkspace", "Ctrl-Shift-z", "Alt-Shift-Up"),
    ("CycleNextSession", "Ctrl-x", "Alt-Down"),
    ("CycleNextSession", "Ctrl-s", "Alt-Down"),
    ("CyclePrevSession", "Ctrl-Shift-s", "Alt-Up"),
    ("CyclePrevWorkspace", "F6", "Alt-Shift-Up"),
    ("CycleNextWorkspace", "F7", "Alt-Shift-Down"),
    ("CyclePrevSession", "F8", "Alt-Up"),
    ("CycleNextSession", "F9", "Alt-Down"),
    // Alt+Left/Right never arrived from macOS terminals (they encode
    // Option+arrows as ESC b / ESC f), and are now left to the agents.
    ("CyclePrevWorkspace", "Alt-Left", "Alt-Shift-Up"),
    ("CycleNextWorkspace", "Alt-Right", "Alt-Shift-Down"),
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentConfig {
    pub command: String,
    pub display_name: String,
    pub badge: String,
    pub hotkey: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// Bill this agent to an API key instead of the CLI's own login: a shell
    /// command that prints the key, run each time the agent starts and
    /// handed to it as `ANTHROPIC_API_KEY`. A command rather than the key so
    /// that the secret stays wherever it is kept (a keychain, a password
    /// manager) and never sits in this file. An agent that cannot get its
    /// key does not start; it is never quietly put on the login instead.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub api_key_cmd: Option<String>,
}

impl AgentConfig {
    /// The key command, if one is actually set. An empty string is what
    /// clearing the field in a hand-edited file leaves behind.
    pub fn api_key_cmd(&self) -> Option<&str> {
        self.api_key_cmd
            .as_deref()
            .map(str::trim)
            .filter(|cmd| !cmd.is_empty())
    }

    /// The name this entry answers to where an agent is asked for by name (a
    /// job's `agent`): its command, or `<command>-api` when it is billed to
    /// an API key, so asking for `claude` never lands on the paid one.
    pub fn provider_label(&self) -> String {
        match self.api_key_cmd() {
            Some(_) => format!("{}-api", self.command),
            None => self.command.clone(),
        }
    }

    /// The agent this entry starts.
    ///
    /// A built-in command is its built-in agent unless the entry bills to an
    /// API key. That one has to be told apart on screen and has to remember
    /// its key command, so it is a custom agent running the same CLI.
    /// Everything that decides how an agent is driven keys off the command,
    /// so it is still a full Claude (or Codex) session.
    pub fn agent_type(&self) -> AgentType {
        let api_key_cmd = self.api_key_cmd().map(str::to_string);
        match (self.command.as_str(), &api_key_cmd) {
            ("claude", None) => AgentType::Claude,
            ("gemini", None) => AgentType::Gemini,
            ("codex", None) => AgentType::Codex,
            ("grok", None) => AgentType::Grok,
            _ => AgentType::Custom {
                command: self.command.clone(),
                display_name: self.display_name.clone(),
                badge: self.badge.clone(),
                api_key_cmd,
            },
        }
    }
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct UserConfig {
    #[serde(default = "default_agents")]
    pub agents: Vec<AgentConfig>,
    #[serde(default = "default_global_hotkeys")]
    pub global_hotkeys: HashMap<String, String>,
    #[serde(default = "default_scrollback_mb")]
    pub scrollback_mb: usize,
    /// Port for the phone view, served on the Tailscale address only. Set to
    /// 0 to turn it off.
    #[serde(default = "default_remote_port")]
    pub remote_port: u16,
    /// Secret in the phone's bookmark. Generated on first use and kept, so the
    /// bookmark survives restarts; delete the line to rotate it.
    #[serde(default)]
    pub remote_token: String,
    /// Minutes of manager idleness before workbench wakes it to reassess its
    /// project's objectives on its own. 0 turns the heartbeat off. Wakes are
    /// also capped per day (`manager_wake_daily_cap`) — a heartbeat is a
    /// budget, not a metronome with your API bill.
    #[serde(default = "default_manager_wake_minutes")]
    pub manager_wake_minutes: u64,
    /// Most heartbeat wakes any one manager gets per day.
    #[serde(default = "default_manager_wake_daily_cap")]
    pub manager_wake_daily_cap: u32,
    /// Make each project's dev servers reachable from the phone, on the
    /// tailnet address and their own port number (see `crate::ports`). Only
    /// processes running inside a project are ever forwarded, so databases and
    /// the like are left alone. Set to false to forward nothing.
    #[serde(default = "default_true")]
    pub expose_dev_servers: bool,
    /// Warn when one agent, with everything it started, holds more memory
    /// than this. Two Claude sessions once grew to 54 GB between them over a
    /// day and a half and ran the Mac out of memory without a word. Only a
    /// warning: stopping an agent mid-turn loses its work, so that stays your
    /// call (`workbench kill`). 0 turns the warning off.
    #[serde(default = "default_agent_memory_limit_mb")]
    pub agent_memory_limit_mb: u64,
    /// Other Macs running Workbench on the tailnet, whose agents this one
    /// shows in its Machines window and on the phone. Each entry is that
    /// Mac's phone view: its address and its `remote_token`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub machines: Vec<MachineConfig>,
    /// When you made this the main Mac, whose projects the others follow
    /// (see `repos`), in unix seconds. The newest wins when two Macs say so,
    /// so making another one the main Mac needs nothing changed here.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub sync_main_since: u64,
    #[serde(default = "default_true")]
    pub use_alternate_screen: bool,

    // Derived terminal-history retention limit.
    #[serde(skip)]
    pub live_scrollback_rows: usize,
    /// Max committed transcript lines per redraw-style agent (Claude/Codex
    /// scrollback). Derived from scrollback_mb like the raw buffer.
    #[serde(skip)]
    pub transcript_max_lines: usize,
}

fn default_agents() -> Vec<AgentConfig> {
    vec![
        AgentConfig {
            command: "claude".into(),
            display_name: "Claude".into(),
            badge: "C".into(),
            hotkey: "1".into(),
            enabled: true,
            api_key_cmd: None,
        },
        AgentConfig {
            command: "gemini".into(),
            display_name: "Gemini".into(),
            badge: "G".into(),
            hotkey: "2".into(),
            enabled: true,
            api_key_cmd: None,
        },
        AgentConfig {
            command: "codex".into(),
            display_name: "Codex".into(),
            badge: "X".into(),
            hotkey: "3".into(),
            enabled: true,
            api_key_cmd: None,
        },
        AgentConfig {
            command: "grok".into(),
            display_name: "Grok".into(),
            badge: "K".into(),
            hotkey: "4".into(),
            enabled: true,
            api_key_cmd: None,
        },
        AgentConfig {
            command: "opencode".into(),
            display_name: "opencode".into(),
            badge: "O".into(),
            hotkey: "5".into(),
            enabled: true,
            api_key_cmd: None,
        },
        AgentConfig {
            command: "hermes".into(),
            display_name: "Hermes".into(),
            badge: "H".into(),
            hotkey: "6".into(),
            enabled: true,
            api_key_cmd: None,
        },
        AgentConfig {
            command: "pi".into(),
            display_name: "Pi".into(),
            badge: "P".into(),
            hotkey: "7".into(),
            enabled: true,
            api_key_cmd: None,
        },
    ]
}

pub fn global_hotkey_actions() -> &'static [&'static str] {
    &[
        "CyclePrevWorkspace",
        "CycleNextWorkspace",
        "CyclePrevSession",
        "CycleNextSession",
        "InitiateQuit",
        "TestToast",
        "ToggleDebugOverlay",
        "EnterConfigWindow",
        "ForceRedraw",
        "ToggleDesk",
        "OpenJobs",
        "OpenMachines",
    ]
}

pub fn ordered_global_hotkey_actions(hotkeys: &HashMap<String, String>) -> Vec<String> {
    let mut actions: Vec<String> = global_hotkey_actions()
        .iter()
        .filter(|action| hotkeys.contains_key(**action))
        .map(|action| (*action).to_string())
        .collect();

    let mut extras: Vec<String> = hotkeys
        .keys()
        .filter(|action| !global_hotkey_actions().contains(&action.as_str()))
        .cloned()
        .collect();
    extras.sort();
    actions.extend(extras);
    actions
}

fn default_global_hotkeys() -> HashMap<String, String> {
    GLOBAL_HOTKEY_DEFAULTS
        .iter()
        .map(|(action, key)| ((*action).to_string(), (*key).to_string()))
        .collect()
}

fn canonicalize_hotkey(key: &str) -> Option<String> {
    use crate::config::keybindings::KeyCombo;

    let trimmed = key.trim();
    if trimmed.is_empty() {
        return Some(String::new());
    }

    KeyCombo::parse(trimmed).map(|combo| combo.display())
}

fn migrate_legacy_global_hotkeys(hotkeys: &mut HashMap<String, String>) {
    for (action, old_key, new_key) in LEGACY_GLOBAL_HOTKEY_MIGRATIONS {
        if hotkeys
            .get(action)
            .map(|key| key.eq_ignore_ascii_case(old_key))
            .unwrap_or(false)
        {
            hotkeys.insert(action.to_string(), new_key.to_string());
        }
    }
}

pub fn normalize_global_hotkeys(hotkeys: &mut HashMap<String, String>) {
    migrate_legacy_global_hotkeys(hotkeys);

    for (action, default_key) in GLOBAL_HOTKEY_DEFAULTS {
        hotkeys
            .entry(action.to_string())
            .or_insert_with(|| default_key.to_string());
    }

    let mut seen_keys: HashMap<String, String> = HashMap::new();

    for (action, default_key) in GLOBAL_HOTKEY_DEFAULTS {
        let configured_key = hotkeys.get(action).cloned().unwrap_or_default();
        let canonical_key =
            canonicalize_hotkey(&configured_key).unwrap_or_else(|| default_key.to_string());

        if canonical_key.is_empty() {
            hotkeys.insert(action.to_string(), canonical_key);
            continue;
        }

        if seen_keys.contains_key(&canonical_key) {
            hotkeys.insert(action.to_string(), String::new());
            continue;
        }

        seen_keys.insert(canonical_key.clone(), action.to_string());
        hotkeys.insert(action.to_string(), canonical_key);
    }
}

fn default_scrollback_mb() -> usize {
    2
}

fn default_manager_wake_minutes() -> u64 {
    30
}

fn default_manager_wake_daily_cap() -> u32 {
    10
}

fn default_agent_memory_limit_mb() -> u64 {
    4096
}

pub const DEFAULT_REMOTE_PORT: u16 = 8765;

fn is_zero(n: &u64) -> bool {
    *n == 0
}

fn default_remote_port() -> u16 {
    DEFAULT_REMOTE_PORT
}

impl UserConfig {
    /// Derive the internal scrollback parameters from the single `scrollback_mb` value.
    /// Call this after loading config from disk.
    pub fn apply_scrollback_derived(&mut self) {
        let mb = self.scrollback_mb.clamp(1, 16);
        self.scrollback_mb = mb;
        // Live scrollback rows: scale proportionally (1 MB = 200 rows)
        self.live_scrollback_rows = (mb * 200).clamp(200, 4000);
        // Transcript history: a styled line is ~100-300 bytes, so give it a
        // budget in the same ballpark as the raw buffer instead of reusing
        // the (much smaller) replay parser height — the old coupling capped
        // Claude scrollback at 500/MB lines and silently ate early history.
        self.transcript_max_lines = (mb * 4000).clamp(4000, 64_000);
    }
}

impl Default for UserConfig {
    fn default() -> Self {
        let mut config = Self {
            agents: default_agents(),
            global_hotkeys: default_global_hotkeys(),
            scrollback_mb: default_scrollback_mb(),
            remote_port: default_remote_port(),
            manager_wake_minutes: default_manager_wake_minutes(),
            manager_wake_daily_cap: default_manager_wake_daily_cap(),
            remote_token: String::new(),
            expose_dev_servers: true,
            agent_memory_limit_mb: default_agent_memory_limit_mb(),
            machines: Vec::new(),
            sync_main_since: 0,
            use_alternate_screen: default_true(),
            live_scrollback_rows: 0,
            transcript_max_lines: 0,
        };
        config.apply_scrollback_derived();
        config
    }
}

/// Another Workbench, reached through its phone view.
///
/// ```toml
/// [[machines]]
/// name = "mbp6"
/// url = "http://100.104.213.62:8765"
/// token = "…its remote_token…"
/// ```
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MachineConfig {
    /// Short: it prefixes that Mac's projects here (`zeta-studio @ mbp6`).
    pub name: String,
    pub url: String,
    pub token: String,
}

pub fn get_user_config_path() -> anyhow::Result<PathBuf> {
    let config_dir = dirs::config_dir()
        .ok_or_else(|| anyhow::anyhow!("Could not find config directory"))?
        .join("workbench");
    if !config_dir.exists() {
        fs::create_dir_all(&config_dir)?;
    }
    Ok(config_dir.join("user_config.toml"))
}

pub fn load_user_config() -> UserConfig {
    let mut config = match get_user_config_path() {
        Ok(path) if path.exists() => match fs::read_to_string(&path) {
            Ok(s) => match toml::from_str(&s) {
                Ok(cfg) => cfg,
                Err(e) => {
                    eprintln!("Failed to parse user_config.toml: {}", e);
                    UserConfig::default()
                }
            },
            Err(e) => {
                eprintln!("Failed to read user_config.toml: {}", e);
                UserConfig::default()
            }
        },
        _ => UserConfig::default(),
    };
    normalize_global_hotkeys(&mut config.global_hotkeys);
    config.apply_scrollback_derived();
    config
}

pub fn save_user_config(config: &UserConfig) -> anyhow::Result<()> {
    let path = get_user_config_path()?;
    let mut config_to_save = config.clone();
    normalize_global_hotkeys(&mut config_to_save.global_hotkeys);
    let contents = toml::to_string_pretty(&config_to_save)?;
    fs::write(&path, contents)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_global_hotkeys_migrates_legacy_defaults() {
        let mut hotkeys = HashMap::from([
            ("CycleNextWorkspace".to_string(), "Ctrl-z".to_string()),
            ("CyclePrevWorkspace".to_string(), "Ctrl-Shift-z".to_string()),
            ("CycleNextSession".to_string(), "Ctrl-s".to_string()),
            ("CyclePrevSession".to_string(), "Ctrl-Shift-s".to_string()),
            ("InitiateQuit".to_string(), "Ctrl-q".to_string()),
            ("TestToast".to_string(), "F2".to_string()),
            ("ToggleDebugOverlay".to_string(), "F11".to_string()),
            ("EnterConfigWindow".to_string(), "F1".to_string()),
        ]);

        normalize_global_hotkeys(&mut hotkeys);

        assert_eq!(
            hotkeys.get("CyclePrevWorkspace"),
            Some(&"Alt-Shift-Up".to_string())
        );
        assert_eq!(
            hotkeys.get("CycleNextWorkspace"),
            Some(&"Alt-Shift-Down".to_string())
        );
        assert_eq!(hotkeys.get("CyclePrevSession"), Some(&"Alt-Up".to_string()));
        assert_eq!(
            hotkeys.get("CycleNextSession"),
            Some(&"Alt-Down".to_string())
        );
    }

    /// The F-key era: configs saved between the Ctrl-* and Alt-arrow defaults.
    #[test]
    fn normalize_global_hotkeys_migrates_the_function_key_defaults() {
        let mut hotkeys = HashMap::from([
            ("CyclePrevWorkspace".to_string(), "F6".to_string()),
            ("CycleNextWorkspace".to_string(), "F7".to_string()),
            ("CyclePrevSession".to_string(), "F8".to_string()),
            ("CycleNextSession".to_string(), "F9".to_string()),
        ]);

        normalize_global_hotkeys(&mut hotkeys);

        assert_eq!(
            hotkeys.get("CyclePrevWorkspace"),
            Some(&"Alt-Shift-Up".to_string())
        );
        assert_eq!(
            hotkeys.get("CycleNextWorkspace"),
            Some(&"Alt-Shift-Down".to_string())
        );
        assert_eq!(hotkeys.get("CyclePrevSession"), Some(&"Alt-Up".to_string()));
        assert_eq!(
            hotkeys.get("CycleNextSession"),
            Some(&"Alt-Down".to_string())
        );
    }

    /// A hand-picked binding that is not a previous default is left alone.
    #[test]
    fn normalize_global_hotkeys_keeps_custom_bindings() {
        let mut hotkeys = HashMap::from([("CycleNextSession".to_string(), "F5".to_string())]);

        normalize_global_hotkeys(&mut hotkeys);

        assert_eq!(hotkeys.get("CycleNextSession"), Some(&"F5".to_string()));
    }

    #[test]
    fn normalize_global_hotkeys_clears_duplicates_deterministically() {
        let mut hotkeys = default_global_hotkeys();
        hotkeys.insert("CyclePrevSession".to_string(), "Alt-Shift-Down".to_string());

        normalize_global_hotkeys(&mut hotkeys);

        assert_eq!(
            hotkeys.get("CycleNextWorkspace"),
            Some(&"Alt-Shift-Down".to_string())
        );
        assert_eq!(hotkeys.get("CyclePrevSession"), Some(&String::new()));
    }

    /// The entry as the README gives it, read from the file and written back
    /// (the settings window rewrites the whole file on every edit).
    #[test]
    fn an_api_key_command_is_read_from_the_file_and_kept_on_save() {
        let file = r#"
[[agents]]
command = "claude"
display_name = "Claude"
badge = "C"
hotkey = "1"

[[agents]]
command = "claude"
display_name = "Claude API"
badge = "A"
hotkey = "0"
api_key_cmd = "security find-generic-password -s anthropic-api-key -w"
"#;
        let config: UserConfig = toml::from_str(file).unwrap();
        assert_eq!(config.agents[0].api_key_cmd(), None);
        assert_eq!(config.agents[0].agent_type(), AgentType::Claude);
        assert_eq!(
            config.agents[1].api_key_cmd(),
            Some("security find-generic-password -s anthropic-api-key -w")
        );
        assert_eq!(config.agents[1].provider_label(), "claude-api");

        let saved = toml::to_string(&config).unwrap();
        let again: UserConfig = toml::from_str(&saved).unwrap();
        assert_eq!(
            again.agents[1].api_key_cmd(),
            config.agents[1].api_key_cmd()
        );
        // An entry without one gains no empty field.
        assert_eq!(saved.matches("api_key_cmd").count(), 1);
    }
}
