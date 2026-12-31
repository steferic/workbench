//! The projects your Macs share, kept the same through GitHub.
//!
//! One Mac is the main one. Syncing a project pushes the main Mac's commits,
//! then moves every other Mac that has the project to the same branch and
//! commit:
//!
//! ```text
//! main Mac ── git push ──▶ GitHub ── git fetch, fast-forward ──▶ other Macs
//! ```
//!
//! Agents work in these folders while this runs, so it only ever does what
//! cannot lose anything: no force, no merge, no stash, no commit made for you.
//! A folder with uncommitted changes, commits of its own, or an agent at work
//! is left as it is, and the reason is said.
//!
//! This module acts on this Mac. `remote::sync` asks the others.

use crate::comms;
use anyhow::{anyhow, bail, Context, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const QUICK: Duration = Duration::from_secs(20);
const NETWORK: Duration = Duration::from_secs(120);
/// A first push or a clone can carry years of video.
pub const LONG: Duration = Duration::from_secs(1800);

/// One project folder, as it is on this Mac.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Repo {
    /// `github.com/owner/name`, lowercase: the same on every Mac, whatever
    /// the folder is called. Empty when it is not on GitHub.
    pub key: String,
    /// The same, spelled as the remote has it, to clone from.
    pub remote: String,
    pub name: String,
    pub path: String,
    /// The path below the home folder, so another Mac can use the same one.
    pub home_path: Option<String>,
    /// `None` when no branch is checked out.
    pub branch: Option<String>,
    pub head: String,
    /// Files with changes that are not committed, new files included.
    pub uncommitted: usize,
    /// Commits here that GitHub does not have, as of the last fetch.
    pub unpushed: usize,
    /// Commits on GitHub's copy of this branch that are not here.
    pub behind: usize,
    /// GitHub has this branch.
    pub published: bool,
    /// An agent is in the middle of something in this folder.
    pub busy: bool,
}

/// Everything another Mac needs to know about this one's projects.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Status {
    /// When you made this the main Mac (unix seconds); 0 if you did not.
    pub main_since: u64,
    pub repos: Vec<Repo>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Outcome {
    /// "changed" | "same" | "blocked"
    pub result: String,
    pub text: String,
}

fn changed(text: impl Into<String>) -> Outcome {
    Outcome {
        result: "changed".into(),
        text: text.into(),
    }
}

fn same(text: impl Into<String>) -> Outcome {
    Outcome {
        result: "same".into(),
        text: text.into(),
    }
}

pub fn blocked(text: impl Into<String>) -> Outcome {
    Outcome {
        result: "blocked".into(),
        text: text.into(),
    }
}

/// `3 commits`, `1 file`.
pub fn count(n: usize, what: &str) -> String {
    format!("{n} {what}{}", if n == 1 { "" } else { "s" })
}

// ---------------------------------------------------------------------------
// git
// ---------------------------------------------------------------------------

fn git(dir: &Path, limit: Duration, args: &[&str]) -> Result<String> {
    let mut command = Command::new("git");
    command
        .arg("-C")
        .arg(dir)
        .args(args)
        // Nobody is at a prompt: fail and say so instead of waiting on one.
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes")
        // `status` must not take the index lock from an agent's own git.
        .env("GIT_OPTIONAL_LOCKS", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command.spawn().context("could not run git")?;
    // Read on threads: a full pipe would otherwise stop git forever.
    let read = |pipe: Option<Box<dyn std::io::Read + Send>>| {
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            if let Some(mut pipe) = pipe {
                let _ = pipe.read_to_end(&mut bytes);
            }
            String::from_utf8_lossy(&bytes).into_owned()
        })
    };
    let out = read(child.stdout.take().map(|p| Box::new(p) as _));
    let err = read(child.stderr.take().map(|p| Box::new(p) as _));
    let deadline = Instant::now() + limit;
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break status;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            bail!("git took too long and was stopped");
        }
        std::thread::sleep(Duration::from_millis(10));
    };
    let (out, err) = (
        out.join().unwrap_or_default(),
        err.join().unwrap_or_default(),
    );
    if status.success() {
        return Ok(out.trim_end().to_string());
    }
    Err(anyhow!(explain(&err)))
}

/// The line of git's complaint that says what is wrong.
fn explain(stderr: &str) -> String {
    let lower = stderr.to_lowercase();
    let signed_out = [
        "terminal prompts disabled",
        "authentication failed",
        "permission denied (publickey",
        "could not read username",
        "repository not found",
        "returned error: 403",
    ];
    if signed_out.iter().any(|s| lower.contains(s)) {
        return "GitHub refused this Mac. Sign in there with `gh auth login`, then try again."
            .into();
    }
    if lower.contains("could not resolve host") || lower.contains("unable to access") {
        return "Could not reach GitHub.".into();
    }
    let line = stderr
        .lines()
        .map(str::trim)
        .find(|l| l.starts_with("fatal:") || l.starts_with("error:") || l.contains("[rejected]"))
        .or_else(|| stderr.lines().map(str::trim).find(|l| !l.is_empty()))
        .unwrap_or("git failed");
    let line = line
        .trim_start_matches("fatal:")
        .trim_start_matches("error:");
    without_password(line.trim())
}

/// A remote's url can hold a token, and git repeats it in its errors.
fn without_password(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find("://") {
        let (before, after) = rest.split_at(at + 3);
        out.push_str(before);
        let end = after
            .find(|c: char| c == '/' || c.is_whitespace())
            .unwrap_or(after.len());
        rest = match after[..end].rfind('@') {
            Some(user) => &after[user + 1..],
            None => after,
        };
    }
    out.push_str(rest);
    out
}

/// `git@github.com:Owner/Name.git` or `https://token@github.com/Owner/Name`
/// → `github.com/Owner/Name`. `None` for a path or anything else that is not
/// on a server.
fn address(url: &str) -> Option<String> {
    let url = url.trim();
    let rest = match url.split_once("://") {
        Some(("https" | "http" | "ssh" | "git", rest)) => rest.to_string(),
        Some(_) => return None,
        None => {
            let (host, path) = url.split_once(':')?;
            if host.contains('/') {
                return None;
            }
            format!("{host}/{path}")
        }
    };
    let (host, path) = rest.split_once('/')?;
    let host = host.rsplit('@').next()?;
    let host = host.split(':').next()?;
    let path = path.trim_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let address = format!("{host}/{path}");
    is_address(&address).then_some(address)
}

/// Another Mac names the repository to clone, so nothing but a plain
/// host and path gets near a command line.
fn is_address(text: &str) -> bool {
    let parts: Vec<&str> = text.split('/').collect();
    parts.len() >= 3
        && parts[0].contains('.')
        && parts.iter().all(|p| {
            !p.is_empty()
                && !p.starts_with(['-', '.'])
                && p.chars()
                    .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
        })
}

// ---------------------------------------------------------------------------
// Looking
// ---------------------------------------------------------------------------

/// The project folders open in Workbench here.
fn folders() -> Vec<PathBuf> {
    let mut folders: Vec<PathBuf> = crate::persistence::saved_workspace_paths()
        .into_iter()
        .filter_map(|path| std::fs::canonicalize(path).ok())
        .collect();
    folders.sort();
    folders.dedup();
    folders
}

/// Folders where an agent is mid-turn, waiting for your answer included.
fn working_in() -> Vec<PathBuf> {
    comms::all_rosters()
        .into_iter()
        .flat_map(|roster| roster.agents)
        .filter(|agent| matches!(agent.status.as_str(), "working" | "blocked"))
        .map(|agent| PathBuf::from(agent.cwd))
        .collect()
}

/// `fetch` asks GitHub first; without it this is what git knew last time.
pub fn status(fetch: bool) -> Status {
    let working = working_in();
    let folders = folders();
    let mut repos: Vec<Repo> = Vec::new();
    // Several at a time: a dozen projects one by one is a noticeable wait.
    for some in folders.chunks(8) {
        std::thread::scope(|scope| {
            let looks: Vec<_> = some
                .iter()
                .map(|folder| scope.spawn(|| look(folder, &working, fetch)))
                .collect();
            repos.extend(looks.into_iter().filter_map(|l| l.join().ok().flatten()));
        });
    }
    // Two workspaces inside one repository are one project here.
    let mut seen = std::collections::HashSet::new();
    repos.retain(|repo| seen.insert(repo.path.clone()));
    Status {
        main_since: crate::config::user_config::load_user_config().sync_main_since,
        repos,
    }
}

fn look(folder: &Path, working: &[PathBuf], fetch: bool) -> Option<Repo> {
    let top = git(folder, QUICK, &["rev-parse", "--show-toplevel"]).ok()?;
    let top = std::fs::canonicalize(top).ok()?;
    let remote = git(&top, QUICK, &["config", "--get", "remote.origin.url"])
        .ok()
        .and_then(|url| address(&url))
        .unwrap_or_default();
    if fetch && !remote.is_empty() {
        let _ = git(&top, NETWORK, &["fetch", "--quiet", "origin"]);
    }
    let branch = git(&top, QUICK, &["symbolic-ref", "--quiet", "--short", "HEAD"]).ok();
    let head = git(&top, QUICK, &["rev-parse", "HEAD"]).unwrap_or_default();
    let (unpushed, behind, published) = match &branch {
        Some(branch) => match compare(&top, "HEAD", branch) {
            Some((ahead, behind)) => (ahead, behind, true),
            None => (only_here(&top, "HEAD"), 0, false),
        },
        None => (only_here(&top, "HEAD"), 0, false),
    };
    let home = dirs::home_dir().and_then(|home| std::fs::canonicalize(home).ok());
    Some(Repo {
        key: remote.to_lowercase(),
        remote,
        name: top
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        home_path: home
            .and_then(|home| Some(top.strip_prefix(home).ok()?.to_string_lossy().into_owned())),
        uncommitted: git(&top, QUICK, &["status", "--porcelain"])
            .map(|out| out.lines().count())
            .unwrap_or_default(),
        // Resolved on both sides: a missed match would pull files out from
        // under an agent.
        busy: working
            .iter()
            .any(|cwd| std::fs::canonicalize(cwd).is_ok_and(|cwd| cwd.starts_with(&top))),
        path: top.to_string_lossy().into_owned(),
        branch,
        head,
        unpushed,
        behind,
        published,
    })
}

/// Commits `rev` has that GitHub's `branch` lacks, and the other way round.
/// `None` when GitHub has no such branch.
fn compare(dir: &Path, rev: &str, branch: &str) -> Option<(usize, usize)> {
    let range = format!("{rev}...refs/remotes/origin/{branch}");
    let out = git(
        dir,
        QUICK,
        &["rev-list", "--left-right", "--count", &range, "--"],
    )
    .ok()?;
    let mut counts = out.split_whitespace().map(|n| n.parse().ok());
    Some((counts.next()??, counts.next()??))
}

/// Commits on `rev` that are on no branch of any remote.
fn only_here(dir: &Path, rev: &str) -> usize {
    git(
        dir,
        QUICK,
        &["rev-list", "--count", rev, "--not", "--remotes"],
    )
    .ok()
    .and_then(|n| n.parse().ok())
    .unwrap_or_default()
}

// ---------------------------------------------------------------------------
// Doing
// ---------------------------------------------------------------------------

/// Two syncs of one folder at once would trip over git's locks.
fn turn(path: &Path) -> Arc<Mutex<()>> {
    static TURNS: Mutex<Option<HashMap<PathBuf, Arc<Mutex<()>>>>> = Mutex::new(None);
    let mut turns = TURNS.lock().unwrap_or_else(|e| e.into_inner());
    turns
        .get_or_insert_with(HashMap::new)
        .entry(path.to_path_buf())
        .or_default()
        .clone()
}

fn find(key: &str) -> Result<PathBuf> {
    if key.is_empty() {
        bail!("this project is not on GitHub");
    }
    folders()
        .iter()
        .filter_map(|folder| look(folder, &[], false))
        .find(|repo| repo.key == key)
        .map(|repo| PathBuf::from(repo.path))
        .ok_or_else(|| anyhow!("that project is not open in Workbench there"))
}

/// Give GitHub this Mac's commits on the branch it is on, and take GitHub's
/// newer ones if there are any.
///
/// `expected` is the branch the caller saw it on, so a branch an agent
/// switched to since is not pushed by surprise.
pub fn publish(key: &str, expected: Option<&str>) -> Result<Outcome> {
    let dir = find(key)?;
    let turn = turn(&dir);
    let _turn = turn.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(expected) = expected {
        let now = git(&dir, QUICK, &["symbolic-ref", "--quiet", "--short", "HEAD"]);
        if now.ok().as_deref() != Some(expected) {
            return Ok(blocked(format!(
                "it is no longer on {expected}; look again"
            )));
        }
    }
    publish_in(&dir, &working_in())
}

fn publish_in(dir: &Path, working: &[PathBuf]) -> Result<Outcome> {
    let repo = look(dir, working, false).context("not a git repository")?;
    let Some(branch) = repo.branch.clone() else {
        return Ok(blocked("no branch is checked out"));
    };
    git(dir, NETWORK, &["fetch", "--quiet", "origin"])?;
    let (ahead, behind) = match compare(dir, "HEAD", &branch) {
        Some(counts) => counts,
        None => {
            push(dir, &branch)?;
            return Ok(changed(format!("put new branch {branch} on GitHub")));
        }
    };
    match (ahead, behind) {
        (0, 0) => Ok(same("up to date")),
        (_, 0) => {
            push(dir, &branch)?;
            Ok(changed(format!("pushed {}", count(ahead, "commit"))))
        }
        (0, _) => forward(dir, &repo, &branch, behind),
        _ => Ok(blocked(format!(
            "{} here and {} on GitHub went different ways on {branch}; merge them first",
            count(ahead, "commit"),
            count(behind, "commit"),
        ))),
    }
}

fn push(dir: &Path, branch: &str) -> Result<()> {
    let refspec = format!("refs/heads/{branch}:refs/heads/{branch}");
    git(
        dir,
        LONG,
        &["push", "--quiet", "--set-upstream", "origin", &refspec],
    )
    .map(|_| ())
}

/// What stops files here from being changed under someone. Looks again rather
/// than trust `repo`, and a look that fails is an error, never "nothing there".
fn in_use(dir: &Path, repo: &Repo) -> Result<Option<Outcome>> {
    if repo.busy {
        return Ok(Some(blocked("an agent is working in it")));
    }
    let files = git(dir, NETWORK, &["status", "--porcelain"])?
        .lines()
        .count();
    Ok((files > 0).then(|| blocked(format!("{} not committed there", count(files, "file")))))
}

fn forward(dir: &Path, repo: &Repo, branch: &str, behind: usize) -> Result<Outcome> {
    if let Some(reason) = in_use(dir, repo)? {
        return Ok(reason);
    }
    let target = format!("refs/remotes/origin/{branch}");
    git(dir, NETWORK, &["merge", "--ff-only", "--quiet", &target])?;
    Ok(changed(format!(
        "got {}{}",
        count(behind, "commit"),
        submodules(dir)
    )))
}

fn submodules(dir: &Path) -> &'static str {
    if !dir.join(".gitmodules").exists() {
        return "";
    }
    let update = ["submodule", "update", "--init", "--recursive", "--quiet"];
    match git(dir, LONG, &update) {
        Ok(_) => "",
        Err(_) => ", but its submodules could not be updated",
    }
}

/// Bring this Mac's copy to GitHub's newest commit of the main Mac's branch.
pub fn follow(key: &str, branch: &str) -> Result<Outcome> {
    let dir = find(key)?;
    let turn = turn(&dir);
    let _turn = turn.lock().unwrap_or_else(|e| e.into_inner());
    follow_in(&dir, branch, &working_in())
}

fn follow_in(dir: &Path, branch: &str, working: &[PathBuf]) -> Result<Outcome> {
    let local = format!("refs/heads/{branch}");
    if branch.starts_with('-') || git(dir, QUICK, &["check-ref-format", &local]).is_err() {
        bail!("not a branch name: {branch}");
    }
    git(dir, NETWORK, &["fetch", "--quiet", "origin"])?;
    let repo = look(dir, working, false).context("not a git repository")?;
    let has_local = git(dir, QUICK, &["rev-parse", "--verify", "--quiet", &local]).is_ok();
    let rev = if has_local { &local } else { "HEAD" };
    let Some((ahead, behind)) = compare(dir, rev, branch) else {
        return Ok(blocked(format!("GitHub has no branch {branch}")));
    };
    if has_local && ahead > 0 {
        return Ok(blocked(format!(
            "{} on {branch} only on that Mac",
            count(ahead, "commit")
        )));
    }
    if repo.branch.as_deref() == Some(branch) {
        return if behind == 0 {
            Ok(same("up to date"))
        } else {
            forward(dir, &repo, branch, behind)
        };
    }

    // Another branch is checked out. Its commits would still be there after
    // switching, but out of sight, so unpushed ones stop it too.
    if let Some(reason) = in_use(dir, &repo)? {
        return Ok(reason);
    }
    let was = repo.branch.as_deref().unwrap_or("no branch");
    let left = only_here(dir, "HEAD");
    if left > 0 {
        return Ok(blocked(format!(
            "it is on {was}, with {} only on that Mac",
            count(left, "commit")
        )));
    }
    if has_local {
        git(dir, NETWORK, &["switch", "--quiet", branch])?;
        let target = format!("refs/remotes/origin/{branch}");
        git(dir, NETWORK, &["merge", "--ff-only", "--quiet", &target])?;
    } else {
        let track = format!("origin/{branch}");
        git(
            dir,
            NETWORK,
            &["switch", "--quiet", "--create", branch, "--track", &track],
        )?;
    }
    Ok(changed(format!(
        "switched from {was} to {branch}{}",
        submodules(dir)
    )))
}

/// Get a project this Mac does not have, in the same place below the home
/// folder as on the Mac that does.
pub fn get(remote: &str, home_path: Option<&str>, branch: Option<&str>) -> Result<Outcome> {
    let home = dirs::home_dir().context("no home folder")?;
    let (dir, text) = get_into(&home, remote, home_path, branch, &urls(remote)?)?;
    crate::daemon::open_quietly(&dir)
        .with_context(|| format!("{text}, but could not open it in Workbench"))?;
    Ok(changed(text))
}

fn urls(remote: &str) -> Result<Vec<String>> {
    if !is_address(remote) {
        bail!("not a repository address: {remote}");
    }
    let (host, path) = remote.split_once('/').context("not an address")?;
    // Whichever way this Mac is signed in.
    Ok(vec![
        format!("https://{host}/{path}.git"),
        format!("git@{host}:{path}.git"),
    ])
}

fn get_into(
    home: &Path,
    remote: &str,
    home_path: Option<&str>,
    branch: Option<&str>,
    urls: &[String],
) -> Result<(PathBuf, String)> {
    let name = remote.rsplit('/').next().unwrap_or(remote);
    let relative = PathBuf::from(match home_path {
        Some(path) if !path.is_empty() => path.to_string(),
        _ => format!("code/{name}"),
    });
    if !relative
        .components()
        .all(|part| matches!(part, Component::Normal(_)))
    {
        bail!("not a folder below the home folder: {}", relative.display());
    }
    let dir = home.join(&relative);
    let turn = turn(&dir);
    let _turn = turn.lock().unwrap_or_else(|e| e.into_inner());
    if dir.exists() {
        let there = git(&dir, QUICK, &["config", "--get", "remote.origin.url"])
            .ok()
            .and_then(|url| address(&url));
        if there.is_some_and(|a| a.eq_ignore_ascii_case(remote)) {
            return Ok((dir, format!("opened ~/{}", relative.display())));
        }
        bail!("something else is already at ~/{}", relative.display());
    }
    let parent = dir.parent().unwrap_or(home);
    std::fs::create_dir_all(parent)?;
    // Beside its place until it is whole, so one cut short is never taken for
    // the project.
    let folder = dir.file_name().unwrap_or_default().to_string_lossy();
    let partial = parent.join(format!(".{folder}.workbench-partial"));
    let target = partial.to_string_lossy().into_owned();
    let mut failed = anyhow!("nowhere to get it from");
    for url in urls {
        let _ = std::fs::remove_dir_all(&partial);
        let mut args = vec!["clone", "--quiet", "--recurse-submodules"];
        if let Some(branch) = branch.filter(|b| !b.is_empty() && !b.starts_with('-')) {
            args.extend(["--branch", branch]);
        }
        args.extend(["--", url, &target]);
        match git(parent, LONG, &args) {
            Ok(_) => {
                std::fs::rename(&partial, &dir)?;
                return Ok((dir, format!("copied to ~/{}", relative.display())));
            }
            Err(err) => failed = err,
        }
    }
    let _ = std::fs::remove_dir_all(&partial);
    Err(failed)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Macs {
        _root: tempfile::TempDir,
        main: PathBuf,
        other: PathBuf,
    }

    fn run(dir: &Path, args: &[&str]) -> String {
        git(dir, QUICK, args).unwrap_or_else(|err| panic!("git {args:?}: {err}"))
    }

    fn commit(dir: &Path, file: &str, text: &str) {
        std::fs::write(dir.join(file), text).unwrap();
        run(dir, &["add", "."]);
        run(dir, &["commit", "--quiet", "-m", file]);
    }

    fn configure(dir: &Path) {
        for (key, value) in [
            ("user.name", "t"),
            ("user.email", "t@example.com"),
            ("commit.gpgsign", "false"),
        ] {
            run(dir, &["config", key, value]);
        }
    }

    /// "GitHub", and two Macs with the same project on main.
    fn macs() -> Macs {
        let root = tempfile::tempdir().unwrap();
        let at = |name: &str| root.path().join(name);
        run(root.path(), &["init", "--quiet", "--bare", "hub.git"]);
        run(root.path(), &["init", "--quiet", "-b", "main", "main"]);
        let main = at("main");
        configure(&main);
        let hub = at("hub.git").to_string_lossy().into_owned();
        run(&main, &["remote", "add", "origin", &hub]);
        commit(&main, "a", "1");
        run(&main, &["push", "--quiet", "origin", "main"]);
        run(
            root.path(),
            &["clone", "--quiet", "-b", "main", &hub, "other"],
        );
        let other = at("other");
        configure(&other);
        Macs {
            main,
            other,
            _root: root,
        }
    }

    fn head(dir: &Path) -> String {
        run(dir, &["rev-parse", "HEAD"])
    }

    #[test]
    fn the_main_macs_commits_and_branch_reach_the_other_one() {
        let m = macs();
        assert_eq!(publish_in(&m.main, &[]).unwrap().result, "same");
        commit(&m.main, "b", "2");
        let pushed = publish_in(&m.main, &[]).unwrap();
        assert_eq!(pushed, changed("pushed 1 commit"));
        let got = follow_in(&m.other, "main", &[]).unwrap();
        assert_eq!(got, changed("got 1 commit"));
        assert_eq!(head(&m.main), head(&m.other));
        assert_eq!(follow_in(&m.other, "main", &[]).unwrap().result, "same");

        // A branch GitHub has never seen.
        run(&m.main, &["switch", "--quiet", "-c", "drops"]);
        commit(&m.main, "c", "3");
        let new = publish_in(&m.main, &[]).unwrap();
        assert_eq!(new, changed("put new branch drops on GitHub"));
        let switched = follow_in(&m.other, "drops", &[]).unwrap();
        assert_eq!(switched, changed("switched from main to drops"));
        assert_eq!(head(&m.main), head(&m.other));

        // Work pushed from the other Mac comes back to the main one.
        commit(&m.other, "d", "4");
        publish_in(&m.other, &[]).unwrap();
        assert_eq!(
            publish_in(&m.main, &[]).unwrap(),
            changed("got 1 commit"),
            "the main Mac takes what is newer on GitHub"
        );
    }

    #[test]
    fn work_on_the_other_mac_is_never_touched() {
        let m = macs();
        commit(&m.main, "a", "new");
        publish_in(&m.main, &[]).unwrap();
        let before = head(&m.other);
        let refused = |working: &[PathBuf]| {
            let outcome = follow_in(&m.other, "main", working).unwrap();
            assert_eq!(outcome.result, "blocked", "{}", outcome.text);
            assert_eq!(head(&m.other), before);
            outcome.text
        };

        assert!(refused(std::slice::from_ref(&m.other)).contains("agent"));
        std::fs::write(m.other.join("a"), "mine").unwrap();
        assert!(refused(&[]).contains("1 file not committed"));
        assert_eq!(std::fs::read(m.other.join("a")).unwrap(), b"mine");
        run(&m.other, &["checkout", "--quiet", "--", "a"]);

        // Commits only there, on the same branch and on another one.
        commit(&m.other, "x", "theirs");
        let theirs = head(&m.other);
        let outcome = follow_in(&m.other, "main", &[]).unwrap();
        assert_eq!(outcome, blocked("1 commit on main only on that Mac"));
        let both = publish_in(&m.other, &[]).unwrap();
        assert!(both.text.contains("went different ways"), "{}", both.text);
        assert_eq!(head(&m.other), theirs, "no merge, no rebase, no force");

        run(&m.other, &["switch", "--quiet", "-c", "idea"]);
        run(&m.other, &["branch", "--quiet", "-D", "main"]);
        let outcome = follow_in(&m.other, "main", &[]).unwrap();
        assert!(outcome.text.contains("it is on idea"), "{}", outcome.text);
        assert!(follow_in(&m.other, "--force", &[]).is_err());
        let gone = follow_in(&m.other, "nope", &[]).unwrap();
        assert_eq!(gone, blocked("GitHub has no branch nope"));
    }

    #[test]
    fn a_project_is_copied_to_the_same_place_and_nothing_is_overwritten() {
        let m = macs();
        let hub = vec![m.main.with_file_name("hub.git").display().to_string()];
        let home = tempfile::tempdir().unwrap();
        let get = |path: Option<&str>| {
            get_into(home.path(), "github.com/me/thing", path, Some("main"), &hub)
        };
        let (dir, text) = get(Some("work/thing")).unwrap();
        assert_eq!(text, "copied to ~/work/thing");
        assert_eq!(head(&dir), head(&m.main));
        assert!(get(None).unwrap().0.ends_with("code/thing"));
        assert!(get(None).is_err(), "that folder is taken by another origin");
        for outside in ["../thing", "/tmp/thing", "a/../../thing"] {
            assert!(get(Some(outside)).is_err(), "{outside}");
        }
    }

    #[test]
    fn a_copy_cut_short_is_not_taken_for_the_project() {
        let m = macs();
        let home = tempfile::tempdir().unwrap();
        let url = run(&m.main, &["config", "--get", "remote.origin.url"]);
        let cut = home.path().join("work/.thing.workbench-partial");
        std::fs::create_dir_all(cut.join("half")).unwrap();
        let get = |urls: &[String]| {
            get_into(
                home.path(),
                "github.com/me/thing",
                Some("work/thing"),
                None,
                urls,
            )
        };
        let nowhere = home.path().join("nowhere").to_string_lossy().into_owned();
        assert!(get(std::slice::from_ref(&nowhere)).is_err());
        assert!(!cut.exists() && !home.path().join("work/thing").exists());
        // The second address is tried when the first one fails.
        let (dir, _) = get(&[nowhere, url]).unwrap();
        assert_eq!(head(&dir), head(&m.main));
        assert!(!cut.exists());
    }

    #[test]
    fn a_folder_git_cannot_check_is_not_called_clean() {
        let m = macs();
        std::fs::write(m.other.join(".git/index"), b"damaged").unwrap();
        assert!(in_use(&m.other, &Repo::default()).is_err());
    }

    #[test]
    fn one_project_has_one_address_and_no_password_in_it() {
        for url in [
            "https://github.com/Me/Video-Engine.git",
            "https://github.com/Me/Video-Engine/",
            "https://me:ghp_secret@github.com/Me/Video-Engine.git",
            "git@github.com:Me/Video-Engine.git",
            "ssh://git@github.com:22/Me/Video-Engine.git",
        ] {
            assert_eq!(
                address(url).as_deref(),
                Some("github.com/Me/Video-Engine"),
                "{url}"
            );
        }
        for url in ["/tmp/hub.git", "../x", "file:///tmp/x", "ext::sh -c x", ""] {
            assert_eq!(address(url), None, "{url}");
        }
        for bad in [
            "--upload-pack=x/a/b",
            "github.com/a/b c",
            "github.com/../b",
            "github.com",
        ] {
            assert!(urls(bad).is_err(), "{bad}");
        }
        let said = explain("fatal: unable to do it 'https://me:ghp_secret@github.com/a/b/'\n");
        assert!(!said.contains("secret"), "{said}");
        assert!(explain("remote: Repository not found.\nfatal: x").contains("gh auth login"));
    }
}
