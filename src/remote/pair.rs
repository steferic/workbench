//! Connecting two Macs without copying a token between them.
//!
//! ```text
//! here    lists your computers on the tailnet; you pick one
//!         POST /pair {id, name}, once a second
//! there   a window says who asks, with six digits both Macs show; Allow
//! here    the next answer carries that Mac's token; it is saved
//!         POST /api/pair-back with this Mac's own, so both list each other
//! ```
//!
//! `/pair` takes no token, because getting one is the point. What guards it:
//! only computers signed in to your own Tailscale account may ask, nothing is
//! given until you press Allow on that Mac, and the token goes only to the
//! address and secret `id` that asked.

use super::{peers, tailscale};
use crate::config::user_config::MachineConfig;
use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::net::IpAddr;
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub const PATH: &str = "/pair";
pub const BACK_PATH: &str = "/api/pair-back";

const ASK_EVERY: Duration = Duration::from_secs(1);
/// The other Mac stopped asking: its window closed, or you cancelled there.
const GONE: Duration = Duration::from_secs(10);
/// How long a question stays up.
const PATIENCE: Duration = Duration::from_secs(180);

/// A Mac asking to connect to this one.
struct Incoming {
    id: String,
    name: String,
    ip: IpAddr,
    first: Instant,
    last: Instant,
    allowed: Option<bool>,
}

/// This Mac asking to connect to another.
struct Outgoing {
    id: String,
    name: String,
    status: &'static str,
    error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct IncomingView {
    pub name: String,
    pub code: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct OutgoingView {
    pub name: String,
    pub code: String,
    /// "waiting" | "connected" | "declined" | "failed"
    pub status: &'static str,
    pub error: Option<String>,
}

static INCOMING: Mutex<Option<Incoming>> = Mutex::new(None);
static OUTGOING: Mutex<Option<Outgoing>> = Mutex::new(None);
/// Macs to save, for the event loop that owns the config.
static CONNECTED: Mutex<Vec<MachineConfig>> = Mutex::new(Vec::new());

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Ask {
    id: String,
    name: String,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Answer {
    /// "hello" | "waiting" | "approved" | "declined"
    status: String,
    token: String,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Back {
    name: String,
    port: u16,
    token: String,
}

/// Six digits from the secret, so you can see both windows mean each other.
fn code(id: &str) -> String {
    let hash = Sha256::digest(id.as_bytes());
    let n = u32::from_be_bytes([hash[0], hash[1], hash[2], hash[3]]) % 1_000_000;
    format!("{:03} {:03}", n / 1000, n % 1000)
}

fn clean(name: &str) -> String {
    let name: String = name.chars().filter(|c| !c.is_control()).take(60).collect();
    match name.trim() {
        "" => "A Mac".into(),
        name => name.into(),
    }
}

// ---------------------------------------------------------------------------
// The Mac being asked
// ---------------------------------------------------------------------------

/// `POST /pair`. An empty question only learns that a Workbench is here.
pub fn asked(peer: Option<IpAddr>, body: &[u8], token: &str) -> Result<String, (u16, String)> {
    // The TUI has no window to ask in, nor projects to open from elsewhere.
    if !super::tunnel::available() {
        return Err((409, "Open the Workbench app on that Mac first.".into()));
    }
    let yours = |ip: IpAddr| {
        tailscale::devices().is_ok_and(|all| all.iter().any(|d| IpAddr::V4(d.ip) == ip))
    };
    let answer = answer(peer, body, token, Instant::now(), yours)?;
    serde_json::to_string(&answer).map_err(|err| (500, err.to_string()))
}

fn answer(
    peer: Option<IpAddr>,
    body: &[u8],
    token: &str,
    now: Instant,
    yours: impl Fn(IpAddr) -> bool,
) -> Result<Answer, (u16, String)> {
    let refuse = |code, why: &str| Err((code, why.to_string()));
    let say = |status: &str| Answer {
        status: status.into(),
        ..Default::default()
    };
    let Ok(ask) = serde_json::from_slice::<Ask>(body) else {
        return refuse(400, "unreadable question");
    };
    if ask.id.is_empty() {
        return Ok(say("hello"));
    }
    if !(32..=64).contains(&ask.id.len()) || !ask.id.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return refuse(400, "unreadable question");
    }
    // Loopback is `tailscale serve`, which hides who is really asking.
    let Some(ip) = peer.filter(|ip| !ip.is_loopback()) else {
        return refuse(403, "ask over the tailnet");
    };
    let known = |incoming: &Option<Incoming>| {
        incoming
            .as_ref()
            .is_some_and(|i| i.id == ask.id && i.ip == ip)
    };
    let is_known = INCOMING.lock().is_ok_and(|mut incoming| {
        expire(&mut incoming, now);
        known(&incoming)
    });
    // Outside the lock: this runs the Tailscale CLI.
    if !is_known && !yours(ip) {
        return refuse(
            403,
            "only computers on your own Tailscale account can connect",
        );
    }
    let Ok(mut incoming) = INCOMING.lock() else {
        return refuse(500, "try again");
    };
    if !known(&incoming) {
        if incoming.is_some() {
            return refuse(409, "another Mac is asking to connect there right now");
        }
        *incoming = Some(Incoming {
            id: ask.id.clone(),
            name: clean(&ask.name),
            ip,
            first: now,
            last: now,
            allowed: None,
        });
    }
    let asking = incoming.as_mut().expect("just set");
    asking.last = now;
    Ok(match asking.allowed {
        None => say("waiting"),
        Some(false) => say("declined"),
        Some(true) => Answer {
            status: "approved".into(),
            token: token.into(),
        },
    })
}

fn expire(incoming: &mut Option<Incoming>, now: Instant) {
    if incoming.as_ref().is_some_and(|i| {
        now.duration_since(i.last) > GONE || now.duration_since(i.first) > PATIENCE
    }) {
        *incoming = None;
    }
}

/// The question to put on screen, until it is answered.
pub fn incoming() -> Option<IncomingView> {
    let mut incoming = INCOMING.lock().ok()?;
    expire(&mut incoming, Instant::now());
    incoming
        .as_ref()
        .filter(|i| i.allowed.is_none())
        .map(|i| IncomingView {
            name: i.name.clone(),
            code: code(&i.id),
        })
}

/// Your answer. `code` is the one on screen, so a click meant for one Mac
/// can never let in another that asked a moment later.
pub fn decide(shown: &str, allow: bool) -> Result<()> {
    let mut incoming = INCOMING.lock().ok().context("try again")?;
    match incoming.as_mut().filter(|i| code(&i.id) == shown) {
        Some(asking) => {
            asking.allowed = Some(allow);
            Ok(())
        }
        None => bail!("That Mac is no longer asking."),
    }
}

/// `POST /api/pair-back`, which needs this Mac's token: the Mac you just
/// allowed gives its own, so this one lists it too.
pub fn connected_back(peer: Option<IpAddr>, body: &[u8]) -> Result<(), (u16, String)> {
    let back: Back =
        serde_json::from_slice(body).map_err(|_| (400, "unreadable body".to_string()))?;
    let Some(ip) = peer.filter(|ip| !ip.is_loopback()) else {
        return Err((403, "ask over the tailnet".into()));
    };
    if back.port == 0 || back.token.is_empty() {
        return Err((400, "no address to connect back to".into()));
    }
    save(MachineConfig {
        name: back.name,
        url: format!("http://{}", std::net::SocketAddr::new(ip, back.port)),
        token: back.token,
    });
    Ok(())
}

// ---------------------------------------------------------------------------
// The Mac asking
// ---------------------------------------------------------------------------

/// What the other Mac needs to list this one, if this one can be reached.
#[derive(Clone)]
pub struct Mine {
    pub port: u16,
    pub token: String,
}

/// Ask the Workbench at `url` to connect, and wait for the answer on a
/// thread. `outgoing` tells how it goes.
pub fn ask(name: String, url: String, mine: Option<Mine>) {
    let id: String = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    if let Ok(mut outgoing) = OUTGOING.lock() {
        *outgoing = Some(Outgoing {
            id: id.clone(),
            name: name.clone(),
            status: "waiting",
            error: None,
        });
    }
    std::thread::spawn(move || {
        let (status, error) = match wait_for_answer(&id, &name, &url, mine) {
            Ok(Some(status)) => (status, None),
            Ok(None) => return,
            Err(err) => ("failed", Some(format!("{err:#}"))),
        };
        if let Ok(mut outgoing) = OUTGOING.lock() {
            if let Some(asking) = outgoing.as_mut().filter(|o| o.id == id) {
                asking.status = status;
                asking.error = error;
            }
        }
    });
}

/// `None` once cancelled.
fn wait_for_answer(
    id: &str,
    name: &str,
    url: &str,
    mine: Option<Mine>,
) -> Result<Option<&'static str>> {
    let started = Instant::now();
    let me = tailscale::devices()?
        .into_iter()
        .find(|d| d.this)
        .context("Tailscale does not know this Mac")?;
    let body = serde_json::to_vec(&Ask {
        id: id.into(),
        name: me.name,
    })?;
    let mut missed = 0;
    while started.elapsed() < PATIENCE {
        if !OUTGOING
            .lock()
            .is_ok_and(|o| o.as_ref().is_some_and(|o| o.id == id))
        {
            return Ok(None);
        }
        let response = match peers::request(url, "POST", PATH, &[], Some(&body)) {
            Ok(response) => response,
            // Wi-Fi drops a request now and then; you may be mid-walk.
            Err(_) if missed < 3 => {
                missed += 1;
                std::thread::sleep(ASK_EVERY);
                continue;
            }
            Err(err) => return Err(err).context("that Mac stopped answering"),
        };
        missed = 0;
        match response.status {
            200 => {}
            401 | 404 => bail!(
                "Workbench on that Mac is too old to be asked. Update it, or paste its phone link."
            ),
            _ => bail!("{}", response.text()),
        }
        let answer: Answer = serde_json::from_slice(&response.body).context("unreadable answer")?;
        match answer.status.as_str() {
            "approved" => {
                save(MachineConfig {
                    name: name.into(),
                    url: url.into(),
                    token: answer.token.clone(),
                });
                if let Some(mine) = mine {
                    let back = serde_json::to_vec(&Back {
                        name: short_name(&me.label),
                        port: mine.port,
                        token: mine.token,
                    })?;
                    let path = format!("{BACK_PATH}?t={}", peers::encode(&answer.token));
                    // This Mac is connected either way; only the other
                    // direction is missing if this fails.
                    match peers::request(url, "POST", &path, &[], Some(&back)) {
                        Ok(response) if response.status == 200 => {}
                        Ok(response) => crate::logger::warn(format!(
                            "{name} did not list this Mac: {}",
                            response.text()
                        )),
                        Err(err) => {
                            crate::logger::warn(format!("{name} did not list this Mac: {err:#}"))
                        }
                    }
                }
                return Ok(Some("connected"));
            }
            "declined" => return Ok(Some("declined")),
            _ => std::thread::sleep(ASK_EVERY),
        }
    }
    bail!("Nobody answered on that Mac.")
}

pub fn outgoing() -> Option<OutgoingView> {
    OUTGOING.lock().ok()?.as_ref().map(|o| OutgoingView {
        name: o.name.clone(),
        code: code(&o.id),
        status: o.status,
        error: o.error.clone(),
    })
}

/// Stop asking, or put away the outcome.
pub fn dismiss() {
    if let Ok(mut outgoing) = OUTGOING.lock() {
        *outgoing = None;
    }
}

fn save(machine: MachineConfig) {
    if let Ok(mut connected) = CONNECTED.lock() {
        connected.push(machine);
    }
}

/// Newly connected Macs, for the event loop to put in the config.
pub fn take_connected() -> Vec<MachineConfig> {
    CONNECTED
        .lock()
        .map(|mut connected| std::mem::take(&mut *connected))
        .unwrap_or_default()
}

// ---------------------------------------------------------------------------
// Finding Macs, and connecting by link
// ---------------------------------------------------------------------------

/// One of your other computers, and whether Workbench answers there.
#[derive(Debug, Clone, Serialize)]
pub struct Found {
    pub name: String,
    /// What to call it here: `mbp6`.
    pub short: String,
    pub url: String,
    /// "ready" | "older" | "closed" | "asleep" | "offline" | "connected"
    pub state: &'static str,
}

/// Look at every computer on your tailnet. Takes up to a few seconds.
pub fn discover(port: u16) -> Result<Vec<Found>> {
    let connected: Vec<String> = peers::get()
        .map(|p| p.machines().into_iter().map(|m| m.config.url).collect())
        .unwrap_or_default();
    let looks: Vec<_> = tailscale::devices()?
        .into_iter()
        .filter(|device| !device.this)
        .map(|device| {
            let connected = connected.clone();
            std::thread::spawn(move || look(device, port, &connected))
        })
        .collect();
    Ok(looks.into_iter().filter_map(|l| l.join().ok()).collect())
}

fn look(device: tailscale::Device, port: u16, connected: &[String]) -> Found {
    let mut found = Found {
        short: short_name(&device.label),
        url: format!("http://{}:{port}", device.ip),
        name: device.name,
        state: "offline",
    };
    let host = format!("http://{}:", device.ip);
    if let Some(url) = connected.iter().find(|url| url.starts_with(&host)) {
        found.url = url.clone();
        found.state = "connected";
        return found;
    }
    if !device.online {
        return found;
    }
    // Together, because a Mac that is asleep takes seconds to give up on.
    let mut ports = vec![port, crate::config::user_config::DEFAULT_REMOTE_PORT];
    ports.dedup();
    let probes: Vec<_> = ports
        .into_iter()
        .map(|port| {
            let url = format!("http://{}:{port}", device.ip);
            std::thread::spawn(move || {
                let answer = peers::request(&url, "POST", PATH, &[], Some(b"{}"));
                (url, answer)
            })
        })
        .collect();
    found.state = "asleep";
    for (url, answer) in probes.into_iter().filter_map(|probe| probe.join().ok()) {
        match answer {
            Ok(response) => {
                found.url = url;
                found.state = match response.status {
                    200 => "ready",
                    409 => "closed",
                    _ => "older",
                };
                break;
            }
            // The Mac itself answered that nothing listens there.
            Err(err) if refused(&err) => found.state = "closed",
            Err(_) => {}
        }
    }
    found
}

fn refused(err: &anyhow::Error) -> bool {
    err.chain()
        .filter_map(|cause| cause.downcast_ref::<std::io::Error>())
        .any(|cause| cause.kind() == std::io::ErrorKind::ConnectionRefused)
}

/// `stefans-macbook-pro-6` → `mbp6`: short, because it prefixes every agent
/// and project of that Mac here.
pub fn short_name(label: &str) -> String {
    let mut name = label.to_lowercase();
    if let Some((owner, rest)) = name.split_once('-') {
        if owner.ends_with('s') && rest.starts_with("mac") {
            name = rest.to_string();
        }
    }
    for (long, short) in [
        ("macbook-pro", "mbp"),
        ("macbook-air", "mba"),
        ("mac-studio", "studio"),
        ("mac-mini", "mini"),
        ("macbook", "mb"),
    ] {
        name = name.replace(long, short);
    }
    if let Some((start, number)) = name.rsplit_once('-') {
        if !number.is_empty() && number.bytes().all(|b| b.is_ascii_digit()) {
            name = format!("{start}{number}");
        }
    }
    name.retain(|c| c.is_ascii_alphanumeric() || c == '-');
    if name.is_empty() {
        name.push_str("mac");
    }
    name
}

/// The address and token in a phone link: `http://100.64.0.3:8765/?t=abc`.
pub fn parse_link(link: &str) -> Result<(String, String)> {
    let wrong = "Paste the whole link from Settings → Phone on that Mac.";
    let url = url::Url::parse(link.trim()).context(wrong)?;
    let token = url
        .query_pairs()
        .find(|(key, _)| key == "t")
        .map(|(_, token)| token.into_owned())
        .filter(|token| !token.is_empty())
        .context(wrong)?;
    let host = url.host_str().context(wrong)?;
    if url.scheme() != "http" {
        bail!("Use the http:// link from Settings → Phone on that Mac.");
    }
    Ok((format!("http://{host}:{}", url.port().unwrap_or(80)), token))
}

/// Connect to a link, checking first that a Workbench there accepts it.
pub fn add_link(name: String, link: &str) -> Result<()> {
    let (url, token) = parse_link(link)?;
    let config = MachineConfig { name, url, token };
    peers::check(&config)?;
    save(config);
    Ok(())
}

/// Give `machine` a name no other Mac has, and put it in the list. A Mac
/// already listed at that address keeps its name and gets the new token.
pub fn merge(machines: &mut Vec<MachineConfig>, mut machine: MachineConfig) -> String {
    if let Some(known) = machines.iter_mut().find(|m| m.url == machine.url) {
        known.token = machine.token;
        return known.name.clone();
    }
    // `~`, `/` and spaces would break the `mbp6~ab12` addresses.
    machine
        .name
        .retain(|c| c.is_ascii_alphanumeric() || "-_.".contains(c));
    machine.name.truncate(30);
    if machine.name.is_empty() {
        machine.name = "mac".into();
    }
    let base = machine.name.clone();
    let mut n = 2;
    while machines.iter().any(|m| m.name == machine.name) {
        machine.name = format!("{base}-{n}");
        n += 1;
    }
    let name = machine.name.clone();
    machines.push(machine);
    name
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::Ipv4Addr;

    #[test]
    fn a_token_goes_only_to_the_mac_you_allowed() {
        let mac = Some(IpAddr::V4(Ipv4Addr::new(100, 64, 0, 3)));
        let other = Some(IpAddr::V4(Ipv4Addr::new(100, 64, 0, 9)));
        let start = Instant::now();
        let ask = |id: &str| {
            serde_json::to_vec(&Ask {
                id: id.into(),
                name: "Studio\u{7}".into(),
            })
            .unwrap()
        };
        let (a, b) = (ask(&"a".repeat(64)), ask(&"b".repeat(64)));
        let at = |peer, body: &[u8], secs, yours: bool| {
            answer(
                peer,
                body,
                "secret",
                start + Duration::from_secs(secs),
                |_| yours,
            )
            .map(|a| (a.status, a.token))
            .map_err(|(code, _)| code)
        };
        let waiting = Ok(("waiting".to_string(), String::new()));

        assert_eq!(at(mac, b"{}", 0, false).unwrap().0, "hello");
        assert_eq!(at(mac, &a, 0, false), Err(403), "not your computer");
        let loopback = Some(IpAddr::V4(Ipv4Addr::LOCALHOST));
        assert_eq!(at(loopback, &a, 0, true), Err(403), "no known sender");
        assert_eq!(at(mac, &ask("short"), 0, true), Err(400));

        assert_eq!(at(mac, &a, 0, true), waiting);
        let shown = incoming().unwrap();
        assert_eq!(
            (shown.name.as_str(), shown.code),
            ("Studio", code(&"a".repeat(64)))
        );
        assert_eq!(at(mac, &b, 1, true), Err(409), "one question at a time");
        assert!(decide("000 000x", true).is_err(), "a stale window");
        assert!(incoming().is_some());

        decide(&code(&"a".repeat(64)), true).unwrap();
        assert!(incoming().is_none(), "answered");
        assert_eq!(at(other, &a, 2, true), Err(409), "same id, other address");
        let approved = Ok(("approved".to_string(), "secret".to_string()));
        assert_eq!(at(mac, &a, 2, true), approved);

        // It stopped asking, so the next Mac may. Declined, it gets nothing.
        assert_eq!(at(other, &b, 20, true), waiting);
        decide(&code(&"b".repeat(64)), false).unwrap();
        let declined = Ok(("declined".to_string(), String::new()));
        assert_eq!(at(other, &b, 21, true), declined);
    }

    #[test]
    fn macs_get_short_names_and_keep_them_apart() {
        assert_eq!(short_name("stefans-macbook-pro-6"), "mbp6");
        assert_eq!(short_name("stefans-macbook-pro"), "mbp");
        assert_eq!(short_name("Annas-Mac-Mini"), "mini");
        assert_eq!(short_name("buildbox"), "buildbox");
        assert_eq!(short_name(""), "mac");

        let mac = |name: &str, host: u8, token: &str| MachineConfig {
            name: name.into(),
            url: format!("http://100.64.0.{host}:8765"),
            token: token.into(),
        };
        let mut all = vec![mac("mbp", 1, "old")];
        assert_eq!(merge(&mut all, mac("m b~p", 2, "t")), "mbp-2");
        assert_eq!(merge(&mut all, mac("other", 1, "new")), "mbp");
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].token, "new", "connecting again renews the token");
    }

    #[test]
    fn a_phone_link_is_an_address_and_a_token() {
        assert_eq!(
            parse_link(" http://100.64.0.3:8765/?t=abc ").unwrap(),
            ("http://100.64.0.3:8765".into(), "abc".into())
        );
        for wrong in [
            "",
            "abc",
            "http://100.64.0.3:8765/",
            "https://a.ts.net/?t=abc",
        ] {
            assert!(parse_link(wrong).is_err(), "{wrong}");
        }
    }
}
