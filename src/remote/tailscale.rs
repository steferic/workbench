//! The Tailscale command line: this Mac's address, and your other devices.

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use std::net::{IpAddr, Ipv4Addr};
use std::path::PathBuf;
use std::process::{Command, Stdio};

/// Where the CLI is when no `tailscale` is on the PATH. The Mac App Store
/// build installs none: its app binary is the CLI. Without this such a Mac
/// serves no phone view and no other Mac can reach it.
const ELSEWHERE: [&str; 3] = [
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
    "/usr/local/bin/tailscale",
    "/opt/homebrew/bin/tailscale",
];

fn cli() -> Command {
    let on_path = std::env::var_os("PATH").is_some_and(|path| {
        std::env::split_paths(&path).any(|dir| dir.join("tailscale").is_file())
    });
    let program = if on_path {
        PathBuf::from("tailscale")
    } else {
        ELSEWHERE
            .iter()
            .map(PathBuf::from)
            .find(|path| path.is_file())
            .unwrap_or_else(|| PathBuf::from("tailscale"))
    };
    let mut command = Command::new(program);
    // Tells the app binary to be the CLI rather than open its window.
    command.env("TAILSCALE_BE_CLI", "1").stdin(Stdio::null());
    command
}

/// This machine's Tailscale address, if it is on a tailnet.
///
/// Binding here rather than `0.0.0.0` is deliberate: the page is reachable
/// from your own devices and from nothing else, with no firewall rule to get
/// wrong.
pub fn addr() -> Option<IpAddr> {
    let output = cli().args(["ip", "-4"]).output().ok()?;
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .next()?
        .trim()
        .parse()
        .ok()
}

/// A computer signed in to your Tailscale account.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Device {
    /// As its owner named it: `Stefan’s MacBook Pro (6)`.
    pub name: String,
    /// Its short DNS name: `stefans-macbook-pro-6`.
    pub label: String,
    pub ip: Ipv4Addr,
    pub online: bool,
    /// The computer this is running on.
    pub this: bool,
}

/// Your computers on the tailnet, this one first. Phones and tablets cannot
/// run Workbench, and a device someone shared with you is not yours.
pub fn devices() -> Result<Vec<Device>> {
    let output = cli()
        .args(["status", "--json"])
        .output()
        .context("Tailscale is not installed on this Mac")?;
    if !output.status.success() {
        bail!("Tailscale is not running on this Mac");
    }
    parse(&output.stdout)
}

fn parse(json: &[u8]) -> Result<Vec<Device>> {
    #[derive(Deserialize)]
    #[serde(rename_all = "PascalCase")]
    struct Status {
        #[serde(default)]
        backend_state: String,
        #[serde(rename = "Self")]
        this: Option<Node>,
        #[serde(default)]
        peer: Option<std::collections::HashMap<String, Node>>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "PascalCase")]
    struct Node {
        #[serde(default)]
        host_name: String,
        #[serde(rename = "DNSName", default)]
        dns_name: String,
        #[serde(rename = "OS", default)]
        os: String,
        #[serde(rename = "UserID", default)]
        user_id: i64,
        #[serde(default)]
        online: bool,
        #[serde(rename = "TailscaleIPs", default)]
        ips: Option<Vec<IpAddr>>,
    }
    let status: Status =
        serde_json::from_slice(json).context("Tailscale's answer is unreadable")?;
    let Some(this) = status.this.filter(|_| status.backend_state == "Running") else {
        bail!("Tailscale is not connected on this Mac");
    };
    let user = this.user_id;
    let device = |node: Node, this: bool| {
        let ip = node
            .ips
            .unwrap_or_default()
            .into_iter()
            .find_map(|ip| match ip {
                IpAddr::V4(ip) => Some(ip),
                IpAddr::V6(_) => None,
            })?;
        let label = node.dns_name.split('.').next().unwrap_or("").to_string();
        let runs_workbench = ["macos", "linux", "windows"].contains(&&*node.os.to_lowercase());
        (this || (node.user_id == user && runs_workbench)).then_some(Device {
            name: node.host_name,
            label,
            ip,
            online: this || node.online,
            this,
        })
    };
    let mut others: Vec<Device> = status
        .peer
        .unwrap_or_default()
        .into_values()
        .filter_map(|node| device(node, false))
        .collect();
    others.sort_by(|a, b| (!a.online, &a.name).cmp(&(!b.online, &b.name)));
    Ok(device(this, true).into_iter().chain(others).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_your_own_computers_are_listed_this_one_first() {
        let node = |name: &str, os: &str, user: i64, ip: &str, online: bool| {
            serde_json::json!({
                "HostName": name, "DNSName": format!("{}.tail.ts.net.", name.to_lowercase()),
                "OS": os, "UserID": user, "Online": online,
                "TailscaleIPs": ["fd7a::1", ip],
            })
        };
        let json = serde_json::json!({
            "BackendState": "Running",
            "Self": node("Here", "macOS", 7, "100.64.0.1", true),
            "Peer": {
                "a": node("Asleep", "macOS", 7, "100.64.0.2", false),
                "b": node("Studio", "macOS", 7, "100.64.0.3", true),
                "c": node("Phone", "iOS", 7, "100.64.0.4", true),
                "d": node("Friend", "macOS", 8, "100.64.0.5", true),
            },
        });
        let found = parse(json.to_string().as_bytes()).unwrap();
        let names: Vec<_> = found.iter().map(|d| (d.name.as_str(), d.online)).collect();
        assert_eq!(names, [("Here", true), ("Studio", true), ("Asleep", false)]);
        assert!(found[0].this && !found[1].this);
        assert_eq!(found[1].label, "studio");
        assert_eq!(found[1].ip, Ipv4Addr::new(100, 64, 0, 3));

        let stopped = r#"{"BackendState":"Stopped","Self":{"HostName":"Here"},"Peer":null}"#;
        assert!(parse(stopped.as_bytes()).is_err());
    }
}
