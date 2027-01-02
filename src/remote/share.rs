//! What a connected Mac may ask of this one besides its window: how its
//! projects stand and to sync them (`repos`), and the files on it.
//!
//! Reading any file is a lot to give away. It adds nothing here, because the
//! same token already opens a terminal through `tunnel`. That is only so
//! while the desktop app's daemon runs, so without it these do not exist.

use super::http::Request;
use super::transfer;
use crate::repos;
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::net::{Shutdown, TcpStream};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const PREFIX: &str = "/desktop/";
pub const REPOS: &str = "/desktop/repos";
pub const FILES: &str = "/desktop/files";
pub const TREE: &str = "/desktop/tree";
pub const FILE: &str = "/desktop/file";
/// The automation hub here, which listens on loopback only (see `hub`).
pub const HUB: &str = "/desktop/hub";
/// How its jobs went, and an agent to fix one (see `hub`).
pub const HUB_HISTORY: &str = "/desktop/hub/history";
pub const HUB_FIX: &str = "/desktop/hub/fix";
/// Update Workbench here and restart it, or how that is going (see `update`).
pub const UPDATE: &str = "/desktop/update";

/// Something to do to one project on one Mac.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Act {
    /// "publish" | "follow" | "get"
    pub action: String,
    pub key: String,
    pub branch: Option<String>,
    /// For "get": where to get it from, and where it goes below home.
    pub remote: String,
    pub home_path: Option<String>,
}

pub fn act(act: &Act) -> Result<repos::Outcome> {
    let branch = act.branch.as_deref();
    match act.action.as_str() {
        "publish" => repos::publish(&act.key, branch),
        "follow" => repos::follow(&act.key, branch.context("which branch?")?),
        "get" => repos::get(&act.remote, act.home_path.as_deref(), branch),
        other => anyhow::bail!("cannot {other}"),
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Entry {
    pub name: String,
    pub folder: bool,
    pub size: u64,
    /// Unix seconds.
    pub modified: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Listing {
    pub path: String,
    pub parent: Option<String>,
    pub entries: Vec<Entry>,
}

/// What is in a folder, folders first. Hidden files are left out: they are
/// where keys and settings live, and nobody browses for those.
pub fn list(path: &str) -> Result<Listing> {
    let path = expand(path)?;
    let mut entries: Vec<Entry> = std::fs::read_dir(&path)
        .with_context(|| format!("cannot open {}", path.display()))?
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            let meta = std::fs::metadata(entry.path()).ok()?;
            (!name.starts_with('.')).then(|| Entry {
                folder: meta.is_dir(),
                size: if meta.is_dir() { 0 } else { meta.len() },
                modified: meta
                    .modified()
                    .ok()
                    .and_then(|at| at.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|at| at.as_secs())
                    .unwrap_or_default(),
                name,
            })
        })
        .collect();
    entries.sort_by_key(|e| (!e.folder, e.name.to_lowercase()));
    Ok(Listing {
        parent: path.parent().map(|p| p.to_string_lossy().into_owned()),
        path: path.to_string_lossy().into_owned(),
        entries,
    })
}

/// `~` and `~/x` as you would type them, on the Mac they are meant for.
pub fn expand(path: &str) -> Result<PathBuf> {
    let home = dirs::home_dir().context("no home folder")?;
    let path = match path {
        "" | "~" => home,
        path => match path.strip_prefix("~/") {
            Some(rest) => home.join(rest),
            None => PathBuf::from(path),
        },
    };
    anyhow::ensure!(path.is_absolute(), "not a full path: {}", path.display());
    Ok(path)
}

// ---------------------------------------------------------------------------
// Answering
// ---------------------------------------------------------------------------

/// One authorized request, on a thread of its own: a clone or a large video
/// takes minutes.
pub fn serve(mut request: Request, mut stream: TcpStream) {
    let url = request.url().to_string();
    let (path, query) = url.split_once('?').unwrap_or((&url, ""));
    let params: Vec<(String, String)> = url::form_urlencoded::parse(query.as_bytes())
        .into_owned()
        .collect();
    let value = |key: &str| {
        params
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.as_str())
            .unwrap_or_default()
    };
    let _ = stream.set_write_timeout(Some(Duration::from_secs(60)));
    let answer = match (request.method().as_str(), path) {
        _ if !super::tunnel::available() => Err((404, "not found".to_string())),
        ("GET", REPOS) => json(Ok(repos::status(value("fetch") == "1"))),
        ("POST", REPOS) => {
            let mut body = Vec::new();
            let _ = request.as_reader().take(16 * 1024).read_to_end(&mut body);
            match serde_json::from_slice::<Act>(&body) {
                Ok(asked) => json(act(&asked)),
                Err(_) => Err((400, "unreadable request".into())),
            }
        }
        ("POST", HUB) => {
            let mut body = Vec::new();
            let _ = request.as_reader().take(64 * 1024).read_to_end(&mut body);
            let wait = Duration::from_secs(60);
            match super::hub::here(value("method"), value("path"), &body, wait) {
                (200 | 201, answer) => Ok(answer),
                refused => Err(refused),
            }
        }
        ("GET", HUB_HISTORY) => json(super::hub::history_here(value("slug"))),
        ("POST", HUB_FIX) => {
            let mut body = Vec::new();
            let _ = request.as_reader().take(4096).read_to_end(&mut body);
            let asked: serde_json::Value = serde_json::from_slice(&body).unwrap_or_default();
            let text = |key: &str| asked.get(key).and_then(serde_json::Value::as_str);
            json(super::hub::fix_here(text("slug").unwrap_or_default(), text("agent")))
        }
        #[cfg(unix)]
        ("GET", UPDATE) => json(crate::update::status()),
        #[cfg(unix)]
        ("POST", UPDATE) => {
            let mut body = Vec::new();
            let _ = request.as_reader().take(1024).read_to_end(&mut body);
            match serde_json::from_slice(&body) {
                Ok(ask) => json(crate::update::start(&ask, None)),
                Err(_) => Err((400, "unreadable request".into())),
            }
        }
        ("GET", FILES) => json(list(value("path"))),
        ("GET", TREE) => json(expand(value("path")).and_then(|path| transfer::collect(&[path]))),
        ("GET", FILE) => {
            match expand(value("path")).and_then(|path| send_file(&path, &mut stream)) {
                Ok(()) => {
                    let _ = stream.shutdown(Shutdown::Both);
                    return;
                }
                Err(err) => Err((404, format!("{err:#}"))),
            }
        }
        _ => Err((404, "not found".to_string())),
    };
    let (code, body) = match answer {
        Ok(body) => (200, body),
        Err((code, reason)) => (code, reason),
    };
    let head = format!(
        "HTTP/1.1 {code} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body.as_bytes());
    let _ = stream.shutdown(Shutdown::Both);
}

fn json<T: Serialize>(answer: Result<T>) -> Result<String, (u16, String)> {
    answer
        .and_then(|answer| Ok(serde_json::to_string(&answer)?))
        .map_err(|err| (422, format!("{err:#}")))
}

/// Fails only before the first byte went out.
fn send_file(path: &Path, stream: &mut TcpStream) -> Result<()> {
    let file =
        std::fs::File::open(path).with_context(|| format!("cannot read {}", path.display()))?;
    let meta = file.metadata()?;
    anyhow::ensure!(meta.is_file(), "{} is not a file", path.display());
    let head = format!(
        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        meta.len()
    );
    stream.write_all(head.as_bytes())?;
    // A file cut short is noticed there: fewer bytes come than were promised.
    let _ = std::io::copy(&mut file.take(meta.len()), stream);
    Ok(())
}
