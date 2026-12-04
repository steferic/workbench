//! Structured git diff inspection for desktop code review & inline agent comments.

use serde::{Deserialize, Serialize};
use std::path::Path;
use std::process::Command;

#[derive(Debug, Clone, Serialize)]
pub struct DiffLine {
    /// "ctx" | "add" | "del"
    pub kind: &'static str,
    pub old_line: Option<u32>,
    pub new_line: Option<u32>,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct DiffHunk {
    pub header: String,
    pub old_start: u32,
    pub new_start: u32,
    pub lines: Vec<DiffLine>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DiffFile {
    pub path: String,
    /// "modified" | "added" | "deleted" | "renamed" | "untracked"
    pub status: String,
    pub insertions: usize,
    pub deletions: usize,
    pub binary: bool,
    #[serde(default)]
    pub large: bool,
    #[serde(default)]
    pub truncated: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub total_lines: Option<usize>,
    pub hunks: Vec<DiffHunk>,
}

const DEFAULT_MAX_DIFF_LINES: usize = 1_200;
const MAX_LINE_CHARS: usize = 4_000;
const LARGE_DIFF_LINE_THRESHOLD: usize = 1_200;
const LARGE_UNTRACKED_BYTES: u64 = 180 * 1024;

fn is_noisy_generated_path(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    let name = lower.rsplit('/').next().unwrap_or(&lower);
    matches!(
        name,
        "package-lock.json"
            | "pnpm-lock.yaml"
            | "yarn.lock"
            | "cargo.lock"
            | "bun.lock"
            | "bun.lockb"
            | "composer.lock"
            | "poetry.lock"
            | "gemfile.lock"
    ) || lower.ends_with(".min.js")
        || lower.ends_with(".min.css")
        || lower.ends_with(".map")
        || lower.ends_with(".snap")
}

fn clamp_line_text(text: &str) -> String {
    if text.len() <= MAX_LINE_CHARS {
        return text.to_string();
    }
    let mut end = MAX_LINE_CHARS;
    while !text.is_char_boundary(end) && end > 0 {
        end -= 1;
    }
    format!("{}… (truncated {} chars)", &text[..end], text.len() - end)
}

#[derive(Debug, Clone, Serialize)]
pub struct SessionDiff {
    pub dir: String,
    pub branch: Option<String>,
    pub base_branch: Option<String>,
    pub mode: String,
    pub total_insertions: usize,
    pub total_deletions: usize,
    pub files: Vec<DiffFile>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ReviewComment {
    pub path: String,
    pub line_start: u32,
    #[serde(default)]
    pub line_end: Option<u32>,
    #[serde(default)]
    pub snippet: Option<String>,
    pub comment: String,
}

fn git_output(dir: &Path, args: &[&str]) -> Option<String> {
    let out = Command::new("git")
        .args(args)
        .current_dir(dir)
        .output()
        .ok()?;
    if out.status.success() {
        Some(String::from_utf8_lossy(&out.stdout).to_string())
    } else {
        None
    }
}

fn detect_base_branch(dir: &Path) -> Option<String> {
    if let Some(head) = git_output(dir, &["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]) {
        let trimmed = head.trim();
        if let Some(name) = trimmed.strip_prefix("origin/") {
            return Some(name.to_string());
        }
    }
    for candidate in ["main", "master"] {
        if git_output(dir, &["rev-parse", "--verify", candidate]).is_some() {
            return Some(candidate.to_string());
        }
    }
    None
}

fn resolve_diff_base(dir: &Path, mode: &str, base_branch: Option<&str>) -> Option<String> {
    if mode == "branch" {
        if let Some(base) = base_branch {
            let merge_base = git_output(dir, &["merge-base", base, "HEAD"])
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| base.to_string());
            return Some(merge_base);
        }
    }
    if git_output(dir, &["rev-parse", "--verify", "HEAD"]).is_some() {
        Some("HEAD".to_string())
    } else {
        None
    }
}

fn parse_name_status_z(raw: &[u8]) -> std::collections::HashMap<String, String> {
    let mut map = std::collections::HashMap::new();
    let records: Vec<&[u8]> = raw.split(|&b| b == 0).filter(|r| !r.is_empty()).collect();
    let mut i = 0;
    while i < records.len() {
        let code = String::from_utf8_lossy(records[i]);
        let ch = code.chars().next().unwrap_or('M');
        if ch == 'R' || ch == 'C' {
            if i + 2 < records.len() {
                let to_path = String::from_utf8_lossy(records[i + 2]).into_owned();
                map.insert(to_path, if ch == 'R' { "renamed" } else { "added" }.to_string());
                i += 3;
                continue;
            }
            break;
        }
        if i + 1 < records.len() {
            let path = String::from_utf8_lossy(records[i + 1]).into_owned();
            let status = match ch {
                'A' => "added",
                'D' => "deleted",
                _ => "modified",
            };
            map.insert(path, status.to_string());
            i += 2;
        } else {
            break;
        }
    }
    map
}

fn parse_numstat_z(raw: &[u8]) -> Vec<(String, usize, usize, bool)> {
    let mut out = Vec::new();
    let records: Vec<&[u8]> = raw.split(|&b| b == 0).filter(|r| !r.is_empty()).collect();
    let mut i = 0;
    while i < records.len() {
        let rec = String::from_utf8_lossy(records[i]);
        let mut parts = rec.splitn(3, '\t');
        let Some(ins_s) = parts.next() else {
            i += 1;
            continue;
        };
        let Some(del_s) = parts.next() else {
            i += 1;
            continue;
        };
        let rest_path = parts.next().unwrap_or("");
        let binary = ins_s == "-" || del_s == "-";
        let insertions = ins_s.parse::<usize>().unwrap_or(0);
        let deletions = del_s.parse::<usize>().unwrap_or(0);
        // Under `-z`, renames emit an empty path after the second tab followed by
        // two NUL-terminated paths (old_path, new_path).
        if rest_path.is_empty() {
            if i + 2 < records.len() {
                let new_path = String::from_utf8_lossy(records[i + 2]).into_owned();
                out.push((new_path, insertions, deletions, binary));
                i += 3;
                continue;
            }
            break;
        }
        out.push((rest_path.to_string(), insertions, deletions, binary));
        i += 1;
    }
    out
}

fn git_output_bytes(dir: &Path, args: &[&str]) -> Option<Vec<u8>> {
    let out = Command::new("git")
        .args(args)
        .current_dir(dir)
        .output()
        .ok()?;
    if out.status.success() {
        Some(out.stdout)
    } else {
        None
    }
}

/// Fast, lightweight diff summary (`--numstat` + `--name-status` + untracked list).
/// Never reads file contents or parses hunks, so even 1,000+ changed files return
/// in a few milliseconds without stalling the daemon or UI.
pub fn compute_diff_summary(dir: &Path, mode: &str) -> Result<SessionDiff, String> {
    if !dir.exists() {
        return Err(format!("directory not found: {}", dir.display()));
    }
    let branch = git_output(dir, &["rev-parse", "--abbrev-ref", "HEAD"])
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let base_branch = detect_base_branch(dir);
    let effective_mode = if mode == "branch" { "branch" } else { "working" };
    let base_ref = resolve_diff_base(dir, effective_mode, base_branch.as_deref());

    let mut numstat_args: Vec<&str> = vec!["diff", "--numstat", "-z"];
    let mut status_args: Vec<&str> = vec!["diff", "--name-status", "-z"];
    if let Some(ref b) = base_ref {
        numstat_args.push(b);
        status_args.push(b);
    }

    let numstat_raw = git_output_bytes(dir, &numstat_args).unwrap_or_default();
    let status_raw = git_output_bytes(dir, &status_args).unwrap_or_default();
    let status_map = parse_name_status_z(&status_raw);

    let mut seen = std::collections::HashSet::new();
    let mut files = Vec::new();
    for (path, insertions, deletions, binary) in parse_numstat_z(&numstat_raw) {
        if !seen.insert(path.clone()) {
            continue;
        }
        let status = status_map
            .get(&path)
            .cloned()
            .unwrap_or_else(|| "modified".to_string());
        let large = is_noisy_generated_path(&path)
            || insertions.saturating_add(deletions) > LARGE_DIFF_LINE_THRESHOLD;
        files.push(DiffFile {
            path,
            status,
            insertions,
            deletions,
            binary,
            large,
            truncated: false,
            total_lines: None,
            hunks: Vec::new(),
        });
    }

    // List untracked files via `-z` without reading their bodies until clicked.
    if let Some(untracked_raw) =
        git_output_bytes(dir, &["ls-files", "--others", "--exclude-standard", "-z"])
    {
        for rec in untracked_raw.split(|&b| b == 0).filter(|r| !r.is_empty()) {
            let rel = String::from_utf8_lossy(rec).into_owned();
            if !seen.insert(rel.clone()) {
                continue;
            }
            let full = dir.join(&rel);
            let Ok(meta) = std::fs::metadata(&full) else {
                continue;
            };
            if !meta.is_file() {
                continue;
            }
            let size = meta.len();
            let large = is_noisy_generated_path(&rel) || size > LARGE_UNTRACKED_BYTES;
            // Cheap byte-based line estimate for large untracked files; exact count for small ones.
            let (insertions, binary) = if size == 0 {
                (0, false)
            } else if size > 64 * 1024 {
                let mut probe = [0u8; 1024];
                let is_bin = std::fs::File::open(&full)
                    .and_then(|mut f| std::io::Read::read(&mut f, &mut probe))
                    .map(|n| probe[..n].contains(&0))
                    .unwrap_or(false);
                if is_bin {
                    (0, true)
                } else {
                    (((size / 42).max(1)) as usize, false)
                }
            } else if let Ok(bytes) = std::fs::read(&full) {
                if bytes.iter().take(4096).any(|&b| b == 0) {
                    (0, true)
                } else {
                    (bytes.iter().filter(|&&b| b == b'\n').count().max(1), false)
                }
            } else {
                (0, false)
            };
            files.push(DiffFile {
                path: rel,
                status: "untracked".into(),
                insertions,
                deletions: 0,
                binary,
                large,
                truncated: false,
                total_lines: None,
                hunks: Vec::new(),
            });
        }
    }

    let total_insertions: usize = files.iter().map(|f| f.insertions).sum();
    let total_deletions: usize = files.iter().map(|f| f.deletions).sum();

    Ok(SessionDiff {
        dir: dir.display().to_string(),
        branch,
        base_branch,
        mode: effective_mode.to_string(),
        total_insertions,
        total_deletions,
        files,
    })
}

/// Compute hunks for ONE specific file on demand, with an optional line cap
/// (`max_lines = None` uses `DEFAULT_MAX_DIFF_LINES`; `Some(0)` means unlimited).
pub fn compute_file_diff(
    dir: &Path,
    mode: &str,
    rel_path: &str,
    max_lines: Option<usize>,
) -> Result<DiffFile, String> {
    if !dir.exists() {
        return Err(format!("directory not found: {}", dir.display()));
    }
    let rel = Path::new(rel_path);
    if rel_path.is_empty()
        || rel.is_absolute()
        || rel.components().any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err("invalid file path".into());
    }

    let limit = match max_lines {
        Some(0) => usize::MAX,
        Some(n) => n,
        None => DEFAULT_MAX_DIFF_LINES,
    };

    let base_branch = detect_base_branch(dir);
    let effective_mode = if mode == "branch" { "branch" } else { "working" };
    let base_ref = resolve_diff_base(dir, effective_mode, base_branch.as_deref());

    let mut diff_args: Vec<&str> = vec!["diff", "--no-color", "--unified=3"];
    if let Some(ref b) = base_ref {
        diff_args.push(b);
    }
    diff_args.push("--");
    diff_args.push(rel_path);

    let raw_diff = git_output(dir, &diff_args).unwrap_or_default();
    if !raw_diff.is_empty() {
        if let Some(mut file) = parse_unified_diff(&raw_diff).into_iter().next() {
            apply_line_cap(&mut file, limit);
            return Ok(file);
        }
    }

    // Otherwise check if it's an untracked file on disk.
    let full = dir.join(rel_path);
    let meta = std::fs::metadata(&full).map_err(|_| format!("file not found: {rel_path}"))?;
    if !meta.is_file() {
        return Err(format!("not a regular file: {rel_path}"));
    }
    if meta.len() > 2 * 1024 * 1024 && limit != usize::MAX {
        return Ok(DiffFile {
            path: rel_path.to_string(),
            status: "untracked".into(),
            insertions: 0,
            deletions: 0,
            binary: false,
            large: true,
            truncated: true,
            total_lines: None,
            hunks: Vec::new(),
        });
    }
    let bytes = std::fs::read(&full).map_err(|e| format!("failed to read file: {e}"))?;
    if bytes.iter().take(4096).any(|&b| b == 0) {
        return Ok(DiffFile {
            path: rel_path.to_string(),
            status: "untracked".into(),
            insertions: 0,
            deletions: 0,
            binary: true,
            large: false,
            truncated: false,
            total_lines: None,
            hunks: Vec::new(),
        });
    }
    let text = String::from_utf8_lossy(&bytes);
    let all_lines: Vec<&str> = text.lines().collect();
    let total = all_lines.len();
    let truncated = total > limit;
    let take_count = total.min(limit);
    let lines: Vec<DiffLine> = all_lines
        .into_iter()
        .take(take_count)
        .enumerate()
        .map(|(i, l)| DiffLine {
            kind: "add",
            old_line: None,
            new_line: Some((i + 1) as u32),
            text: clamp_line_text(l),
        })
        .collect();
    Ok(DiffFile {
        path: rel_path.to_string(),
        status: "untracked".into(),
        insertions: total,
        deletions: 0,
        binary: false,
        large: is_noisy_generated_path(rel_path) || total > LARGE_DIFF_LINE_THRESHOLD,
        truncated,
        total_lines: Some(total),
        hunks: if lines.is_empty() {
            Vec::new()
        } else {
            vec![DiffHunk {
                header: format!("@@ -0,0 +1,{total} @@ (new file)"),
                old_start: 0,
                new_start: 1,
                lines,
            }]
        },
    })
}

fn apply_line_cap(file: &mut DiffFile, limit: usize) {
    let total: usize = file.hunks.iter().map(|h| h.lines.len()).sum();
    file.total_lines = Some(total);
    file.large = is_noisy_generated_path(&file.path)
        || file.insertions.saturating_add(file.deletions) > LARGE_DIFF_LINE_THRESHOLD;
    if total <= limit {
        for h in &mut file.hunks {
            for l in &mut h.lines {
                if l.text.len() > MAX_LINE_CHARS {
                    l.text = clamp_line_text(&l.text);
                }
            }
        }
        return;
    }
    file.truncated = true;
    let mut remaining = limit;
    let mut kept_hunks = Vec::new();
    for mut h in std::mem::take(&mut file.hunks) {
        if remaining == 0 {
            break;
        }
        if h.lines.len() > remaining {
            h.lines.truncate(remaining);
        }
        for l in &mut h.lines {
            if l.text.len() > MAX_LINE_CHARS {
                l.text = clamp_line_text(&l.text);
            }
        }
        remaining = remaining.saturating_sub(h.lines.len());
        kept_hunks.push(h);
    }
    file.hunks = kept_hunks;
}

/// Compute a full structured diff for `dir` (retained for tests / small scopes).
pub fn compute_diff(dir: &Path, mode: &str) -> Result<SessionDiff, String> {
    if !dir.exists() {
        return Err(format!("directory not found: {}", dir.display()));
    }
    let branch = git_output(dir, &["rev-parse", "--abbrev-ref", "HEAD"])
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let base_branch = detect_base_branch(dir);

    let effective_mode = if mode == "branch" { "branch" } else { "working" };

    let raw_diff = if effective_mode == "branch" {
        if let Some(base) = &base_branch {
            let merge_base = git_output(dir, &["merge-base", base, "HEAD"])
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| base.clone());
            git_output(dir, &["diff", "--no-color", "--unified=3", &merge_base]).unwrap_or_default()
        } else {
            git_output(dir, &["diff", "--no-color", "--unified=3", "HEAD"]).unwrap_or_default()
        }
    } else {
        // Diff against HEAD covers both staged and unstaged changes together.
        git_output(dir, &["diff", "--no-color", "--unified=3", "HEAD"])
            .or_else(|| git_output(dir, &["diff", "--no-color", "--unified=3"]))
            .unwrap_or_default()
    };

    let mut files = parse_unified_diff(&raw_diff);

    // Include untracked non-ignored files so newly created files are reviewable too.
    if let Some(untracked) = git_output(dir, &["ls-files", "--others", "--exclude-standard"]) {
        for rel in untracked.lines().map(str::trim).filter(|l| !l.is_empty()) {
            if files.iter().any(|f| f.path == rel) {
                continue;
            }
            let full = dir.join(rel);
            let Ok(meta) = std::fs::metadata(&full) else {
                continue;
            };
            if !meta.is_file() {
                continue;
            }
            if meta.len() > 256 * 1024 {
                files.push(DiffFile {
                    path: rel.to_string(),
                    status: "untracked".into(),
                    insertions: 0,
                    deletions: 0,
                    binary: true,
                    large: true,
                    truncated: false,
                    total_lines: None,
                    hunks: Vec::new(),
                });
                continue;
            }
            match std::fs::read(&full) {
                Ok(bytes) => {
                    if bytes.iter().take(4096).any(|&b| b == 0) {
                        files.push(DiffFile {
                            path: rel.to_string(),
                            status: "untracked".into(),
                            insertions: 0,
                            deletions: 0,
                            binary: true,
                            large: false,
                            truncated: false,
                            total_lines: None,
                            hunks: Vec::new(),
                        });
                    } else {
                        let text = String::from_utf8_lossy(&bytes);
                        let lines: Vec<DiffLine> = text
                            .lines()
                            .enumerate()
                            .map(|(i, l)| DiffLine {
                                kind: "add",
                                old_line: None,
                                new_line: Some((i + 1) as u32),
                                text: clamp_line_text(l),
                            })
                            .collect();
                        let count = lines.len();
                        files.push(DiffFile {
                            path: rel.to_string(),
                            status: "untracked".into(),
                            insertions: count,
                            deletions: 0,
                            binary: false,
                            large: is_noisy_generated_path(rel) || count > LARGE_DIFF_LINE_THRESHOLD,
                            truncated: false,
                            total_lines: Some(count),
                            hunks: if count == 0 {
                                Vec::new()
                            } else {
                                vec![DiffHunk {
                                    header: format!("@@ -0,0 +1,{count} @@ (new file)"),
                                    old_start: 0,
                                    new_start: 1,
                                    lines,
                                }]
                            },
                        });
                    }
                }
                Err(_) => continue,
            }
        }
    }

    let total_insertions: usize = files.iter().map(|f| f.insertions).sum();
    let total_deletions: usize = files.iter().map(|f| f.deletions).sum();

    Ok(SessionDiff {
        dir: dir.display().to_string(),
        branch,
        base_branch,
        mode: effective_mode.to_string(),
        total_insertions,
        total_deletions,
        files,
    })
}

fn parse_hunk_header(line: &str) -> Option<(u32, u32)> {
    // Format: @@ -old_start[,old_len] +new_start[,new_len] @@ ...
    let rest = line.strip_prefix("@@ ")?;
    let (coords, _) = rest.split_once(" @@")?;
    let mut parts = coords.split_whitespace();
    let old_part = parts.next()?.strip_prefix('-')?;
    let new_part = parts.next()?.strip_prefix('+')?;
    let old_start = old_part.split(',').next()?.parse::<u32>().ok()?;
    let new_start = new_part.split(',').next()?.parse::<u32>().ok()?;
    Some((old_start, new_start))
}

pub fn parse_unified_diff(raw: &str) -> Vec<DiffFile> {
    let mut files: Vec<DiffFile> = Vec::new();
    let mut current_file: Option<DiffFile> = None;
    let mut current_hunk: Option<DiffHunk> = None;
    let mut old_ln: u32 = 0;
    let mut new_ln: u32 = 0;

    let flush_hunk = |file: &mut Option<DiffFile>, hunk: &mut Option<DiffHunk>| {
        if let (Some(f), Some(h)) = (file.as_mut(), hunk.take()) {
            f.hunks.push(h);
        }
    };
    let flush_file = |files: &mut Vec<DiffFile>,
                      file: &mut Option<DiffFile>,
                      hunk: &mut Option<DiffHunk>| {
        flush_hunk(file, hunk);
        if let Some(f) = file.take() {
            files.push(f);
        }
    };

    for line in raw.lines() {
        if let Some(rest) = line.strip_prefix("diff --git ") {
            flush_file(&mut files, &mut current_file, &mut current_hunk);
            let path = rest
                .split(" b/")
                .nth(1)
                .map(str::to_string)
                .unwrap_or_else(|| rest.to_string());
            current_file = Some(DiffFile {
                path,
                status: "modified".into(),
                insertions: 0,
                deletions: 0,
                binary: false,
                large: false,
                truncated: false,
                total_lines: None,
                hunks: Vec::new(),
            });
            continue;
        }

        let Some(file) = current_file.as_mut() else {
            continue;
        };

        if line.starts_with("new file mode") {
            file.status = "added".into();
        } else if line.starts_with("deleted file mode") {
            file.status = "deleted".into();
        } else if let Some(to) = line.strip_prefix("rename to ") {
            file.status = "renamed".into();
            file.path = to.to_string();
        } else if line.starts_with("Binary files ") || line == "GIT binary patch" {
            file.binary = true;
        } else if line.starts_with("@@ ") {
            flush_hunk(&mut current_file, &mut current_hunk);
            if let Some((os, ns)) = parse_hunk_header(line) {
                old_ln = os;
                new_ln = ns;
                current_hunk = Some(DiffHunk {
                    header: line.to_string(),
                    old_start: os,
                    new_start: ns,
                    lines: Vec::new(),
                });
            }
        } else if let Some(hunk) = current_hunk.as_mut() {
            if let Some(added) = line.strip_prefix('+') {
                hunk.lines.push(DiffLine {
                    kind: "add",
                    old_line: None,
                    new_line: Some(new_ln),
                    text: added.to_string(),
                });
                new_ln += 1;
                file.insertions += 1;
            } else if let Some(removed) = line.strip_prefix('-') {
                hunk.lines.push(DiffLine {
                    kind: "del",
                    old_line: Some(old_ln),
                    new_line: None,
                    text: removed.to_string(),
                });
                old_ln += 1;
                file.deletions += 1;
            } else if let Some(ctx) = line.strip_prefix(' ') {
                hunk.lines.push(DiffLine {
                    kind: "ctx",
                    old_line: Some(old_ln),
                    new_line: Some(new_ln),
                    text: ctx.to_string(),
                });
                old_ln += 1;
                new_ln += 1;
            } else if line.starts_with('\\') {
                // "\ No newline at end of file"
                continue;
            }
        }
    }

    flush_file(&mut files, &mut current_file, &mut current_hunk);
    files
}

/// Format inline code-review comments into a clean, actionable prompt for an agent.
pub fn format_review_prompt(comments: &[ReviewComment]) -> String {
    let mut out = String::from("Please address these code review comments:\n");
    for (idx, c) in comments.iter().enumerate() {
        let loc = match c.line_end {
            Some(end) if end > c.line_start => format!("{}:{}-{}", c.path, c.line_start, end),
            _ => format!("{}:{}", c.path, c.line_start),
        };
        out.push_str(&format!("\n{}. `{loc}`\n", idx + 1));
        if let Some(snippet) = c.snippet.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            out.push_str("```\n");
            out.push_str(snippet);
            out.push_str("\n```\n");
        }
        out.push_str(c.comment.trim());
        out.push('\n');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_unified_diff_with_line_numbers_and_counts() {
        let sample = "\
diff --git a/src/lib.rs b/src/lib.rs
index 1234567..89abcdef 100644
--- a/src/lib.rs
+++ b/src/lib.rs
@@ -10,4 +10,5 @@ fn hello() {
     let a = 1;
-    let b = 2;
+    let b = 20;
+    let c = 30;
     a + b
";
        let files = parse_unified_diff(sample);
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].path, "src/lib.rs");
        assert_eq!(files[0].insertions, 2);
        assert_eq!(files[0].deletions, 1);
        assert_eq!(files[0].hunks.len(), 1);
        let lines = &files[0].hunks[0].lines;
        assert_eq!(lines[0].kind, "ctx");
        assert_eq!(lines[0].old_line, Some(10));
        assert_eq!(lines[1].kind, "del");
        assert_eq!(lines[1].old_line, Some(11));
        assert_eq!(lines[2].kind, "add");
        assert_eq!(lines[2].new_line, Some(11));
        assert_eq!(lines[3].kind, "add");
        assert_eq!(lines[3].new_line, Some(12));
    }

    #[test]
    fn formats_structured_review_prompt() {
        let prompt = format_review_prompt(&[ReviewComment {
            path: "src/app.rs".into(),
            line_start: 42,
            line_end: Some(45),
            snippet: Some("unwrap()".into()),
            comment: "Avoid unwrap here; return Result instead.".into(),
        }]);
        assert!(prompt.contains("`src/app.rs:42-45`"));
        assert!(prompt.contains("Avoid unwrap here"));
    }
}
