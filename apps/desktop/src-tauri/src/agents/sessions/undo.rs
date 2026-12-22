//! Takes back the edits of a reply, from the diffs its agent reported.
//!
//! A diff has no copy of the old file, so an edit is only reversed where the
//! file still holds exactly what the agent wrote. Everything is worked out
//! before the first write, and one file that doesn't fit stops them all.
use super::{
    acp::real_path,
    diff::{Change, FileDiff},
};
use std::{
    collections::BTreeMap,
    fs, io,
    path::{Path, PathBuf},
};

/// `None` for a file that isn't there.
type Content = Option<String>;

struct File {
    /// What it's called in messages.
    name: String,
    before: Content,
    after: Content,
}

/// Reverses edits, given in the order they were made, inside these folders only.
/// Paths that aren't absolute start in the first.
pub fn undo(folders: &[PathBuf], diffs: &[FileDiff]) -> Result<(), String> {
    let root = folders
        .first()
        .and_then(|folder| folder.canonicalize().ok())
        .ok_or("The chat's folder doesn't exist anymore.")?;
    let others = folders.iter().skip(1);
    let others: Vec<_> = others
        .filter_map(|folder| folder.canonicalize().ok())
        .collect();
    let mut files: BTreeMap<PathBuf, File> = BTreeMap::new();
    for diff in diffs.iter().rev() {
        let path = real_path(&root.join(&diff.path))
            .filter(|path| {
                path.starts_with(&root) || others.iter().any(|other| path.starts_with(other))
            })
            .ok_or_else(|| format!("{} is outside the chat's folders.", diff.path))?;
        let name = path
            .strip_prefix(&root)
            .unwrap_or(&path)
            .to_string_lossy()
            .into_owned();
        if !files.contains_key(&path) {
            let before = read(&path).map_err(|error| format!("{name} can't be read. {error}"))?;
            let after = before.clone();
            files.insert(
                path.clone(),
                File {
                    name,
                    before,
                    after,
                },
            );
        }
        let file = files.get_mut(&path).expect("it was just added");
        file.after = reverse(file.after.as_deref(), diff)
            .ok_or_else(|| format!("{} has changed since, so nothing was undone.", file.name))?;
    }

    let mut written: Vec<(&PathBuf, &File)> = Vec::new();
    for (path, file) in files.iter().filter(|(_, file)| file.before != file.after) {
        if let Err(error) = write(path, file.after.as_deref()) {
            for (path, file) in written {
                let _ = write(path, file.before.as_deref());
            }
            return Err(format!("{} can't be changed. {error}", file.name));
        }
        written.push((path, file));
    }
    Ok(())
}

fn read(path: &Path) -> io::Result<Content> {
    match fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

fn write(path: &Path, content: Option<&str>) -> io::Result<()> {
    match content {
        Some(text) => fs::write(path, text),
        None => fs::remove_file(path),
    }
}

/// The content before an edit, or `None` when it can't be known for sure.
fn reverse(content: Option<&str>, diff: &FileDiff) -> Option<Content> {
    let count = |sign: char| {
        let lines = diff.lines.iter();
        lines.filter(|line| line.starts_with(sign)).count()
    };
    // Only the start of a huge edit is kept, and nothing of what isn't text.
    if diff.is_binary || (count('+'), count('-')) != (diff.added, diff.removed) {
        return None;
    }
    match (diff.change, content) {
        (Change::Created, Some(text)) => {
            let same = text.lines().eq(diff.lines.iter().map(|line| &line[1..]));
            same.then_some(None)
        }
        (Change::Deleted, None) => Some(Some(
            diff.lines
                .iter()
                .map(|line| format!("{}\n", &line[1..]))
                .collect(),
        )),
        (Change::Edited, Some(text)) => reverse_hunks(text, &diff.lines).map(Some),
        _ => None,
    }
}

fn reverse_hunks(text: &str, lines: &[String]) -> Option<String> {
    let file: Vec<&str> = text.split_inclusive('\n').collect();
    let bare = |line: &str| line.trim_end_matches(['\n', '\r']).to_owned();
    let ending = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let mut hunks = Vec::new();
    for hunk in lines.split(|line| line == "@@") {
        // The other mark is git's note about a missing last line break.
        let hunk: Vec<(char, String)> = hunk
            .iter()
            .filter_map(|line| line.chars().next().zip(line.get(1..)))
            .filter(|(sign, _)| matches!(sign, ' ' | '+' | '-'))
            .map(|(sign, line)| (sign, bare(line)))
            .collect();
        let new: Vec<&String> = hunk
            .iter()
            .filter(|(sign, _)| *sign != '-')
            .map(|(_, line)| line)
            .collect();
        // An edit that filled the whole file may have replaced something else.
        let is_whole = new.len() == file.len() && hunk.iter().all(|(sign, _)| *sign == '+');
        if new.is_empty() || is_whole {
            return None;
        }
        let mut places = file
            .windows(new.len())
            .enumerate()
            .filter(|(_, window)| window.iter().zip(&new).all(|(a, b)| bare(a) == **b))
            .map(|(start, _)| start);
        let start = places.next()?;
        if places.next().is_some() {
            return None;
        }
        hunks.push((start, new.len(), hunk));
    }
    hunks.sort_by_key(|(start, ..)| *start);

    let mut result: Vec<String> = Vec::new();
    let mut at = 0;
    for (start, _, hunk) in hunks {
        // Two parts that overlap can't both be right.
        if start < at {
            return None;
        }
        result.extend(file[at..start].iter().map(|line| (*line).to_owned()));
        at = start;
        for (sign, line) in hunk {
            match sign {
                '-' => result.push(format!("{line}{ending}")),
                sign => {
                    if sign == ' ' {
                        result.push(file[at].to_owned());
                    }
                    at += 1;
                }
            }
        }
    }
    result.extend(file[at..].iter().map(|line| (*line).to_owned()));
    // The old last line can end up in the middle.
    let last = result.len().saturating_sub(1);
    for line in result.iter_mut().take(last) {
        if !line.ends_with('\n') {
            line.push_str(ending);
        }
    }
    Some(result.concat())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("rcode-undo-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(&folder).unwrap();
        folder
    }

    #[test]
    fn puts_edited_created_and_deleted_files_back() {
        let root = folder("all");
        let old = "a\n1\n2\n3\n4\n5\n6\n7\n8\nz\n";
        let new = "b\n1\n2\n3\n4\n5\n6\n7\n8\ny\nx\n";
        fs::write(root.join("edited"), new).unwrap();
        fs::write(root.join("created"), "one\ntwo\n").unwrap();
        let diffs = [
            FileDiff::between("edited", old, new),
            FileDiff::created("created", "one\n"),
            FileDiff::between("created", "one\n", "one\ntwo\n"),
            FileDiff::deleted("deleted", "gone\n"),
        ];
        undo(std::slice::from_ref(&root), &diffs).unwrap();
        assert_eq!(fs::read_to_string(root.join("edited")).unwrap(), old);
        assert!(!root.join("created").exists());
        assert_eq!(fs::read_to_string(root.join("deleted")).unwrap(), "gone\n");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn one_file_that_changed_since_keeps_all_of_them() {
        let root = folder("changed");
        fs::write(root.join("a"), "new\nsame\n").unwrap();
        fs::write(root.join("b"), "mine\nsame\n").unwrap();
        let diffs = [
            FileDiff::between("a", "old\nsame\n", "new\nsame\n"),
            FileDiff::between("b", "old\nsame\n", "new\nsame\n"),
        ];
        assert!(
            undo(std::slice::from_ref(&root), &diffs)
                .unwrap_err()
                .starts_with("b has changed")
        );
        assert_eq!(fs::read_to_string(root.join("a")).unwrap(), "new\nsame\n");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn refuses_what_it_cant_be_sure_of() {
        let edited = |old: &str, new: &str| FileDiff::between("f", old, new);
        // The same lines twice, a file that may have been replaced whole, and
        // an edit too big to have been kept.
        assert_eq!(reverse(Some("x\ny\nx\n"), &edited("o\n", "x\n")), None);
        assert_eq!(reverse(Some("x\n"), &edited("", "x\n")), None);
        let huge = "a\n".repeat(5000);
        assert_eq!(reverse(Some(&huge), &FileDiff::created("f", &huge)), None);
        assert_eq!(
            reverse(Some("other\n"), &FileDiff::created("f", "x\n")),
            None
        );
    }

    #[test]
    fn keeps_line_endings() {
        let diff = FileDiff::between("f", "a\nb\nc", "a\nB\nc");
        let old = reverse(Some("a\r\nB\r\nc"), &diff);
        assert_eq!(old, Some(Some("a\r\nb\r\nc".into())));
    }

    #[test]
    fn stays_inside_the_folder() {
        let root = folder("inside");
        let outside = folder("outside");
        fs::write(outside.join("f"), "x\n").unwrap();
        std::os::unix::fs::symlink(&outside, root.join("link")).unwrap();
        for path in [outside.join("f").to_str().unwrap(), "link/f", "../f"] {
            let error = undo(
                std::slice::from_ref(&root),
                &[FileDiff::created(path, "x\n")],
            )
            .unwrap_err();
            assert!(error.contains("outside"), "{path}: {error}");
        }
        assert!(outside.join("f").exists());
        fs::remove_dir_all(root).unwrap();
        fs::remove_dir_all(outside).unwrap();
    }
}
