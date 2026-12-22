//! Line diffs of the edits an agent makes, for the ones that only report the
//! text before and after.
use serde::{Deserialize, Serialize};

const CONTEXT: usize = 3;
/// Past this many line pairs, the middle is shown as one replaced block.
const MAX_CELLS: usize = 250_000;
const MAX_LINES: usize = 600;

/// What happened to the file as a whole.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Change {
    /// It surely wasn't there before.
    Created,
    #[default]
    Edited,
    Deleted,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    pub path: String,
    pub change: Change,
    /// Lines prefixed with `+`, `-` or a space. `@@` separates distant parts.
    pub lines: Vec<String>,
    pub added: usize,
    pub removed: usize,
    /// Whether it isn't text, so it has no lines.
    pub is_binary: bool,
}

impl FileDiff {
    pub fn from_lines(path: &str, lines: impl IntoIterator<Item = String>) -> Self {
        let mut diff = Self {
            path: path.to_owned(),
            change: Change::Edited,
            lines: Vec::new(),
            added: 0,
            removed: 0,
            is_binary: false,
        };
        // A huge file is counted, but only its start is kept.
        for line in lines {
            diff.added += usize::from(line.starts_with('+'));
            diff.removed += usize::from(line.starts_with('-'));
            if diff.lines.len() < MAX_LINES {
                diff.lines.push(line);
            }
        }
        diff
    }

    pub fn created(path: &str, text: &str) -> Self {
        let lines = text.lines().map(|line| format!("+{line}"));
        Self {
            change: Change::Created,
            ..Self::from_lines(path, lines)
        }
    }

    pub fn deleted(path: &str, text: &str) -> Self {
        let lines = text.lines().map(|line| format!("-{line}"));
        Self {
            change: Change::Deleted,
            ..Self::from_lines(path, lines)
        }
    }

    /// Reads the hunks of a unified diff, without its file headers.
    pub fn from_patch(path: &str, patch: &str) -> Self {
        let mut in_hunk = false;
        let lines = patch.lines().filter_map(|line| {
            if line.starts_with("@@") {
                in_hunk = true;
                return Some("@@".to_owned());
            }
            (in_hunk && !line.starts_with('\\')).then(|| {
                if line.is_empty() {
                    " ".to_owned()
                } else {
                    line.to_owned()
                }
            })
        });
        Self::from_lines(path, trim_separators(lines))
    }

    pub fn between(path: &str, old: &str, new: &str) -> Self {
        let old: Vec<_> = old.lines().collect();
        let new: Vec<_> = new.lines().collect();
        let start = old.iter().zip(&new).take_while(|(a, b)| a == b).count();
        let end = old[start..]
            .iter()
            .rev()
            .zip(new[start..].iter().rev())
            .take_while(|(a, b)| a == b)
            .count();
        let mut lines: Vec<_> = old[..start].iter().map(|line| (' ', *line)).collect();
        changes(
            &old[start..old.len() - end],
            &new[start..new.len() - end],
            &mut lines,
        );
        lines.extend(old[old.len() - end..].iter().map(|line| (' ', *line)));
        Self::from_lines(path, with_context(&lines))
    }
}

/// The shortest way from `old` to `new`, by their longest common subsequence.
fn changes<'a>(old: &[&'a str], new: &[&'a str], lines: &mut Vec<(char, &'a str)>) {
    let width = new.len() + 1;
    if old.len() * new.len() > MAX_CELLS {
        lines.extend(old.iter().map(|line| ('-', *line)));
        lines.extend(new.iter().map(|line| ('+', *line)));
        return;
    }
    let mut common = vec![0_u32; (old.len() + 1) * width];
    for i in (0..old.len()).rev() {
        for j in (0..new.len()).rev() {
            common[i * width + j] = if old[i] == new[j] {
                common[(i + 1) * width + j + 1] + 1
            } else {
                common[(i + 1) * width + j].max(common[i * width + j + 1])
            };
        }
    }
    let (mut i, mut j) = (0, 0);
    while i < old.len() || j < new.len() {
        if i < old.len() && j < new.len() && old[i] == new[j] {
            lines.push((' ', old[i]));
            i += 1;
            j += 1;
        } else if j == new.len()
            || (i < old.len() && common[(i + 1) * width + j] >= common[i * width + j + 1])
        {
            lines.push(('-', old[i]));
            i += 1;
        } else {
            lines.push(('+', new[j]));
            j += 1;
        }
    }
}

/// Keeps the lines around each change and marks what was left out.
fn with_context(lines: &[(char, &str)]) -> Vec<String> {
    let mut keep = vec![false; lines.len()];
    for (index, _) in lines
        .iter()
        .enumerate()
        .filter(|(_, (sign, _))| *sign != ' ')
    {
        let end = (index + CONTEXT + 1).min(lines.len());
        keep[index.saturating_sub(CONTEXT)..end].fill(true);
    }
    let mut result = Vec::new();
    for (index, (sign, line)) in lines.iter().enumerate() {
        if keep[index] {
            if index > 0 && !keep[index - 1] && !result.is_empty() {
                result.push("@@".to_owned());
            }
            result.push(format!("{sign}{line}"));
        }
    }
    result
}

fn trim_separators(lines: impl Iterator<Item = String>) -> impl Iterator<Item = String> {
    lines
        .enumerate()
        .filter(|(index, line)| *index > 0 || line != "@@")
        .map(|(_, line)| line)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_unchanged_lines_out_of_distant_changes() {
        let old = "a\n1\n2\n3\n4\n5\n6\n7\n8\nz";
        let new = "b\n1\n2\n3\n4\n5\n6\n7\n8\ny\nx";
        let diff = FileDiff::between("f", old, new);
        assert_eq!(
            diff.lines,
            [
                "-a", "+b", " 1", " 2", " 3", "@@", " 6", " 7", " 8", "-z", "+y", "+x"
            ]
        );
        assert_eq!((diff.added, diff.removed), (3, 2));
    }

    #[test]
    fn reads_a_unified_patch_without_headers() {
        let diff = FileDiff::from_patch(
            "a.txt",
            "--- a/a.txt\n+++ b/a.txt\n@@ -1,2 +1,2 @@\n one\n-two\n+2\n\\ No newline at end of file\n",
        );
        assert_eq!(diff.lines, [" one", "-two", "+2"]);
        assert_eq!((diff.added, diff.removed), (1, 1));
    }

    #[test]
    fn a_huge_file_is_counted_but_not_kept() {
        let diff = FileDiff::created("f", &"a\n".repeat(5000));
        assert_eq!((diff.added, diff.lines.len()), (5000, MAX_LINES));
    }

    #[test]
    fn an_identical_text_has_no_lines() {
        assert!(FileDiff::between("f", "a\nb", "a\nb").lines.is_empty());
        assert_eq!(FileDiff::between("f", "", "a").lines, ["+a"]);
    }
}
