//! The same project on several Macs: how each copy stands, and syncing them
//! all from the main one. `repos` does the work on each Mac.

use super::peers;
use super::share::{self, Act};
use crate::config::user_config::{load_user_config, MachineConfig};
use crate::repos::{self, count, Outcome, Repo, Status};
use anyhow::{bail, Context, Result};
use serde::Serialize;
use std::time::Duration;

#[derive(Debug, Clone, Serialize)]
pub struct Mac {
    /// Its name here; empty for this Mac.
    pub name: String,
    pub main: bool,
    /// Why its projects are not listed.
    pub error: Option<String>,
}

/// One project on one Mac.
#[derive(Debug, Clone, Serialize)]
pub struct Copy {
    pub mac: String,
    pub main: bool,
    pub text: String,
    /// "same" | "sync" (syncing would change it) | "stuck" | "missing"
    pub state: &'static str,
    /// It has commits no other Mac can get, which pushing would share.
    pub can_push: bool,
    pub repo: Option<Repo>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Project {
    pub key: String,
    pub name: String,
    /// The branch the main Mac is on.
    pub branch: Option<String>,
    pub copies: Vec<Copy>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Overview {
    pub macs: Vec<Mac>,
    pub projects: Vec<Project>,
    /// Projects on this Mac that cannot sync, because they are not on GitHub.
    pub local_only: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Step {
    pub mac: String,
    #[serde(flatten)]
    pub outcome: Outcome,
}

/// Look at every Mac at once. `fetch` has each one ask GitHub first.
pub fn overview(fetch: bool) -> Overview {
    let others = load_user_config().machines;
    let answers: Vec<(String, Result<Status>)> = std::thread::scope(|scope| {
        let looks: Vec<_> = others
            .iter()
            .map(|config| (config, scope.spawn(move || ask_status(config, fetch))))
            .collect();
        let mut answers = vec![(String::new(), Ok(repos::status(fetch)))];
        for (config, look) in looks {
            let answer = look
                .join()
                .unwrap_or_else(|_| Err(anyhow::anyhow!("could not look")));
            answers.push((config.name.clone(), answer));
        }
        answers
    });
    compare(answers)
}

fn compare(answers: Vec<(String, Result<Status>)>) -> Overview {
    let main = answers
        .iter()
        .filter_map(|(name, answer)| Some((answer.as_ref().ok()?.main_since, name)))
        .filter(|(since, _)| *since > 0)
        .max()
        .map(|(_, name)| name.clone());
    let mut macs = Vec::new();
    let mut seen: Vec<(String, Vec<Repo>)> = Vec::new();
    let mut local_only = Vec::new();
    for (name, answer) in answers {
        macs.push(Mac {
            main: main.as_ref() == Some(&name),
            error: answer.as_ref().err().map(|err| format!("{err:#}")),
            name: name.clone(),
        });
        let Ok(status) = answer else { continue };
        if name.is_empty() {
            let unshared = status.repos.iter().filter(|r| r.key.is_empty());
            local_only.extend(unshared.map(|r| r.name.clone()));
        }
        seen.push((name, status.repos));
    }

    let mut keys: Vec<String> = seen
        .iter()
        .flat_map(|(_, repos)| repos.iter().map(|r| r.key.clone()))
        .filter(|key| !key.is_empty())
        .collect();
    keys.sort();
    keys.dedup();
    let mut projects: Vec<Project> = keys
        .into_iter()
        .map(|key| {
            let on = |mac: &str| {
                let (_, repos) = seen.iter().find(|(name, _)| name == mac)?;
                repos.iter().find(|r| r.key == key)
            };
            let leader = main.as_deref().and_then(on);
            let copies = seen
                .iter()
                .map(|(mac, _)| {
                    let is_main = main.as_ref() == Some(mac);
                    let repo = on(mac);
                    let (state, text) = match repo {
                        None => ("missing", "not there".to_string()),
                        Some(repo) if is_main || leader.is_none() => stands(repo),
                        Some(repo) => stands_against(repo, leader.expect("checked")),
                    };
                    Copy {
                        mac: mac.clone(),
                        main: is_main,
                        can_push: !is_main && repo.is_some_and(|r| r.unpushed > 0),
                        repo: repo.cloned(),
                        state,
                        text,
                    }
                })
                .collect::<Vec<_>>();
            Project {
                name: leader
                    .or_else(|| copies.iter().find_map(|c| c.repo.as_ref()))
                    .map(|r| r.name.clone())
                    .unwrap_or_default(),
                branch: leader.and_then(|r| r.branch.clone()),
                copies,
                key,
            }
        })
        .collect();
    projects.sort_by_key(|p| p.name.to_lowercase());
    Overview {
        macs,
        projects,
        local_only,
    }
}

/// How a copy stands with GitHub.
fn stands(repo: &Repo) -> (&'static str, String) {
    let Some(branch) = &repo.branch else {
        return ("stuck", "no branch is checked out".into());
    };
    let (state, mut text) = if !repo.published {
        ("sync", format!("{branch} is not on GitHub yet"))
    } else {
        match (repo.unpushed, repo.behind) {
            (0, 0) => ("same", "up to date".to_string()),
            (n, 0) => ("sync", format!("{} to push", count(n, "commit"))),
            (0, n) => ("sync", format!("{} to get", count(n, "commit"))),
            _ => ("stuck", "differs from GitHub; merge it first".to_string()),
        }
    };
    if repo.uncommitted > 0 {
        text.push_str(&format!(
            ", {} not committed",
            count(repo.uncommitted, "file")
        ));
    }
    (state, text)
}

/// How a copy stands with the main Mac's.
fn stands_against(repo: &Repo, main: &Repo) -> (&'static str, String) {
    let level = repo.branch == main.branch && repo.head == main.head;
    if repo.unpushed > 0 && !level {
        let branch = repo.branch.as_deref().unwrap_or("no branch");
        let text = format!("{} only there, on {branch}", count(repo.unpushed, "commit"));
        return ("stuck", text);
    }
    if level {
        return match repo.uncommitted {
            0 => ("same", "up to date".into()),
            n => (
                "same",
                format!("up to date, {} not committed", count(n, "file")),
            ),
        };
    }
    if repo.busy {
        return ("stuck", "out of date; an agent is working in it".into());
    }
    if repo.uncommitted > 0 {
        let files = count(repo.uncommitted, "file");
        return ("stuck", format!("out of date, {files} not committed"));
    }
    if repo.branch != main.branch {
        let branch = repo.branch.as_deref().unwrap_or("no branch");
        return ("sync", format!("on {branch}"));
    }
    ("sync", "out of date".into())
}

/// Push the project from the main Mac, then bring `macs` to the same commit.
/// Stops after the first step when the main Mac's copy could not be pushed:
/// the others would follow something older.
pub fn sync(key: &str, branch: &str, main: &str, macs: &[String]) -> Vec<Step> {
    let step = |mac: &str, action: &str| {
        let act = Act {
            action: action.into(),
            key: key.into(),
            branch: Some(branch.into()),
            ..Default::default()
        };
        Step {
            mac: mac.into(),
            outcome: act_on(mac, &act).unwrap_or_else(|err| repos::blocked(format!("{err:#}"))),
        }
    };
    let first = step(main, "publish");
    if first.outcome.result == "blocked" {
        return vec![first];
    }
    let mut steps = vec![first];
    std::thread::scope(|scope| {
        let step = &step;
        let following: Vec<_> = macs
            .iter()
            .filter(|mac| *mac != main)
            .map(|mac| scope.spawn(move || step(mac, "follow")))
            .collect();
        steps.extend(following.into_iter().filter_map(|f| f.join().ok()));
    });
    steps
}

/// Everything `sync` needs for a project, from how it stands now.
pub fn sync_project(project: &Project) -> Result<Vec<Step>> {
    let main = project
        .copies
        .iter()
        .find(|c| c.main && c.repo.is_some())
        .with_context(|| format!("the main Mac does not have {} open", project.name))?;
    let branch = project
        .branch
        .as_deref()
        .context("no branch is checked out on the main Mac")?;
    let macs: Vec<String> = project
        .copies
        .iter()
        .filter(|c| !c.main && c.repo.is_some())
        .map(|c| c.mac.clone())
        .collect();
    Ok(sync(&project.key, branch, &main.mac, &macs))
}

pub fn act_on(mac: &str, act: &Act) -> Result<Outcome> {
    if mac.is_empty() {
        return share::act(act);
    }
    let body = serde_json::to_vec(act)?;
    ask(&machine(mac)?, "POST", share::REPOS, "", &body, repos::LONG)
}

pub fn list_files(mac: &str, path: &str) -> Result<share::Listing> {
    if mac.is_empty() {
        return share::list(path);
    }
    let query = format!("&path={}", peers::encode(path));
    let wait = Duration::from_secs(20);
    ask(&machine(mac)?, "GET", share::FILES, &query, b"", wait)
}

fn ask_status(config: &MachineConfig, fetch: bool) -> Result<Status> {
    let query = if fetch { "&fetch=1" } else { "" };
    let wait = Duration::from_secs(if fetch { 150 } else { 30 });
    ask(config, "GET", share::REPOS, query, b"", wait)
}

pub fn machine(name: &str) -> Result<MachineConfig> {
    load_user_config()
        .machines
        .into_iter()
        .find(|m| m.name == name)
        .with_context(|| format!("no Mac named {name} is connected"))
}

pub fn ask<T: serde::de::DeserializeOwned>(
    config: &MachineConfig,
    method: &str,
    path: &str,
    query: &str,
    body: &[u8],
    wait: Duration,
) -> Result<T> {
    let url = format!("{path}?t={}{query}", peers::encode(&config.token));
    let response = peers::request_within(&config.url, method, &url, &[], Some(body), wait)
        .with_context(|| format!("could not reach {}", config.name))?;
    match response.status {
        200 => serde_json::from_slice(&response.body).context("unreadable answer"),
        404 if response.text() == "not found" => bail!(
            "update Workbench on {}, and open the app there",
            config.name
        ),
        401 => bail!("{} no longer accepts this Mac; add it again", config.name),
        _ => bail!("{}", response.text()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo(branch: &str, head: &str) -> Repo {
        Repo {
            key: "github.com/me/engine".into(),
            name: "engine".into(),
            branch: Some(branch.into()),
            head: head.into(),
            published: true,
            ..Default::default()
        }
    }

    fn on(main_since: u64, repos: Vec<Repo>) -> Result<Status> {
        Ok(Status { main_since, repos })
    }

    #[test]
    fn each_copy_is_measured_against_the_newest_main_mac() {
        let drift = Repo {
            name: "drift".into(),
            ..Default::default()
        };
        let edited = Repo {
            uncommitted: 2,
            ..repo("main", "old")
        };
        let ahead = Repo {
            unpushed: 1,
            ..repo("idea", "x")
        };
        let seen = compare(vec![
            (String::new(), on(20, vec![repo("main", "new"), drift])),
            ("a".into(), on(10, vec![repo("main", "new")])),
            ("b".into(), on(0, vec![repo("main", "old")])),
            ("c".into(), on(0, vec![edited])),
            ("d".into(), on(0, vec![ahead])),
            ("e".into(), on(0, vec![])),
            ("f".into(), Err(anyhow::anyhow!("asleep"))),
        ]);
        assert!(seen.macs[0].main && !seen.macs[1].main, "the later choice");
        assert_eq!(seen.macs[6].error.as_deref(), Some("asleep"));
        assert_eq!(seen.local_only, ["drift"]);
        assert_eq!(seen.projects.len(), 1);
        let project = &seen.projects[0];
        assert_eq!(project.branch.as_deref(), Some("main"));
        let states: Vec<_> = project
            .copies
            .iter()
            .map(|c| (c.state, c.can_push))
            .collect();
        assert_eq!(
            states,
            [
                ("same", false),
                ("same", false),
                ("sync", false),
                ("stuck", false),
                ("stuck", true),
                ("missing", false),
            ]
        );
        assert_eq!(project.copies[4].text, "1 commit only there, on idea");
    }
}
