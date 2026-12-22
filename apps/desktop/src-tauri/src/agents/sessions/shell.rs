//! Reads a shell script well enough to know which programs it runs and with
//! what. It never runs anything, and what it can't know is marked `UNKNOWN`.
use std::collections::HashMap;

/// Stands for a part of a word that only the shell would know.
pub const UNKNOWN: char = '\u{1}';
/// What `mktemp` returns, which is always safe to delete.
const TEMP_FILE: &str = "/tmp/mktemp";
const MAX_DEPTH: usize = 20;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Call {
    pub words: Vec<String>,
    /// Files its output replaces or is added to.
    pub writes: Vec<String>,
    /// Text given to it inside the script.
    pub input: Option<String>,
    /// Whether it reads what another program writes.
    pub is_piped: bool,
}

/// Every command of a script, in order. `None` when it can't be read whole.
pub fn read(script: &str, home: &str) -> Option<Vec<Call>> {
    let mut reader = Reader {
        chars: script.chars().collect(),
        at: 0,
        depth: 0,
        home,
        calls: Vec::new(),
        call: Call::default(),
        word: None,
        writes_next: false,
        heredocs: Vec::new(),
        names: HashMap::new(),
    };
    reader.script(None)?;
    Some(reader.calls)
}

struct Reader<'a> {
    chars: Vec<char>,
    at: usize,
    depth: usize,
    home: &'a str,
    calls: Vec<Call>,
    call: Call,
    word: Option<String>,
    /// Whether the next word is the file of a `>`.
    writes_next: bool,
    /// The ends of the texts that start on the next line, with their command.
    heredocs: Vec<(String, usize)>,
    names: HashMap<String, String>,
}

impl Reader<'_> {
    fn peek(&self, ahead: usize) -> Option<char> {
        self.chars.get(self.at + ahead).copied()
    }

    fn push(&mut self, ch: char) {
        self.word.get_or_insert_default().push(ch);
    }

    fn push_str(&mut self, text: &str) {
        self.word.get_or_insert_default().push_str(text);
    }

    /// Whether a `~` here is the home folder, as in `~/a` and `NAME=~/a`.
    fn starts_path(&self) -> bool {
        self.word.as_ref().is_none_or(|word| {
            word.ends_with('=') && assignment(word).is_some_and(|(_, value)| value.is_empty())
        })
    }

    fn end_word(&mut self) {
        let Some(word) = self.word.take() else { return };
        if std::mem::take(&mut self.writes_next) {
            self.call.writes.push(word);
        } else {
            self.call.words.push(word);
        }
    }

    fn end_call(&mut self, pipes: bool) {
        self.end_word();
        self.writes_next = false;
        let call = std::mem::take(&mut self.call);
        self.call.is_piped = pipes;
        self.learn_names(&call.words);
        if !call.words.is_empty() || !call.writes.is_empty() {
            self.calls.push(call);
        }
    }

    /// Follows variables, so a path kept in one is still known.
    fn learn_names(&mut self, words: &[String]) {
        let words = match words.first().map(String::as_str) {
            Some("export" | "local" | "declare" | "readonly" | "typeset") => &words[1..],
            Some("for" | "read" | "unset" | "select") => {
                for name in &words[1..] {
                    self.names.remove(name);
                }
                return;
            }
            _ if words.iter().all(|word| assignment(word).is_some()) => words,
            _ => return,
        };
        for (name, value) in words.iter().filter_map(|word| assignment(word)) {
            // The shell would split it into several words.
            let value = if value.contains(char::is_whitespace) {
                UNKNOWN.to_string()
            } else {
                value.to_owned()
            };
            self.names.insert(name.to_owned(), value);
        }
    }

    fn script(&mut self, end: Option<char>) -> Option<()> {
        self.depth += 1;
        if self.depth > MAX_DEPTH {
            return None;
        }
        while let Some(ch) = self.peek(0) {
            self.at += 1;
            match ch {
                _ if Some(ch) == end => {
                    self.end_call(false);
                    self.depth -= 1;
                    return Some(());
                }
                '\\' => {
                    if let Some(next) = self.peek(0) {
                        self.at += 1;
                        if next != '\n' {
                            self.push(next);
                        }
                    }
                }
                '\'' => self.single()?,
                '"' => self.double()?,
                '$' => self.dollar(false)?,
                '`' => self.backticks()?,
                '~' if self.starts_path() => match self.peek(0) {
                    None | Some('/' | ' ' | '\t' | '\n' | ';' | '&' | '|' | ')') => {
                        self.push_str(self.home);
                    }
                    _ => self.push(UNKNOWN),
                },
                '#' if self.word.is_none() => {
                    while self.peek(0).is_some_and(|ch| ch != '\n') {
                        self.at += 1;
                    }
                }
                ' ' | '\t' | '\r' => self.end_word(),
                '\n' => {
                    self.end_call(false);
                    self.heredoc_texts();
                }
                ';' => self.end_call(false),
                '&' if self.peek(0) == Some('>') => self.end_word(),
                '&' => {
                    if self.peek(0) == Some('&') {
                        self.at += 1;
                    }
                    self.end_call(false);
                }
                '|' => {
                    let is_or = self.peek(0) == Some('|');
                    if is_or || self.peek(0) == Some('&') {
                        self.at += 1;
                    }
                    self.end_call(!is_or);
                }
                '(' => {
                    self.end_call(false);
                    self.script(Some(')'))?;
                }
                ')' => self.end_call(false),
                '>' => self.output()?,
                '<' => self.input()?,
                _ => self.push(ch),
            }
        }
        self.end_call(false);
        self.depth -= 1;
        // A quote or a bracket that never ends.
        end.is_none().then_some(())
    }

    /// Reads a script inside this one, whose result isn't known.
    fn nested(&mut self, end: char) -> Option<()> {
        let call = std::mem::take(&mut self.call);
        let word = self.word.take();
        let writes_next = std::mem::take(&mut self.writes_next);
        self.script(Some(end))?;
        self.call = call;
        self.word = word;
        self.writes_next = writes_next;
        Some(())
    }

    fn single(&mut self) -> Option<()> {
        self.push_str("");
        loop {
            let ch = self.peek(0)?;
            self.at += 1;
            if ch == '\'' {
                return Some(());
            }
            self.push(ch);
        }
    }

    fn double(&mut self) -> Option<()> {
        self.push_str("");
        loop {
            let ch = self.peek(0)?;
            self.at += 1;
            match ch {
                '"' => return Some(()),
                '\\' => {
                    let next = self.peek(0)?;
                    self.at += 1;
                    match next {
                        '\n' => {}
                        '$' | '`' | '"' | '\\' => self.push(next),
                        _ => {
                            self.push('\\');
                            self.push(next);
                        }
                    }
                }
                '$' => self.dollar(true)?,
                '`' => self.backticks()?,
                _ => self.push(ch),
            }
        }
    }

    fn dollar(&mut self, is_quoted: bool) -> Option<()> {
        match self.peek(0) {
            Some('(') => {
                self.at += 1;
                let start = self.at;
                self.nested(')')?;
                let inner: String = self.chars[start..self.at - 1].iter().collect();
                if inner.trim_start().starts_with("mktemp") && !inner.contains(['/', ';', '&']) {
                    self.push_str(TEMP_FILE);
                } else {
                    self.push(UNKNOWN);
                }
            }
            Some('{') => {
                let mut name = String::new();
                loop {
                    self.at += 1;
                    match self.peek(0)? {
                        '}' => break,
                        ch => name.push(ch),
                    }
                }
                self.at += 1;
                self.variable(&name);
            }
            // `$'…'` has its own escapes.
            Some('\'') if !is_quoted => {
                self.at += 1;
                self.push_str("");
                loop {
                    let ch = self.peek(0)?;
                    self.at += 1;
                    match ch {
                        '\'' => break,
                        '\\' => {
                            self.at += 1;
                            self.push(UNKNOWN);
                        }
                        _ => self.push(ch),
                    }
                }
            }
            Some('"') if !is_quoted => {}
            Some(ch) if ch.is_ascii_alphabetic() || ch == '_' => {
                let mut name = String::new();
                while let Some(ch) = self
                    .peek(0)
                    .filter(|ch| ch.is_ascii_alphanumeric() || *ch == '_')
                {
                    name.push(ch);
                    self.at += 1;
                }
                self.variable(&name);
            }
            Some(ch) if ch.is_ascii_digit() || "@*#?!$-".contains(ch) => {
                self.at += 1;
                self.push(UNKNOWN);
            }
            _ => self.push('$'),
        }
        Some(())
    }

    fn variable(&mut self, name: &str) {
        let is_first = self.word.as_ref().is_none_or(String::is_empty);
        if let Some(value) = self.names.get(name).cloned() {
            self.push_str(&value);
        } else {
            match name {
                "HOME" => self.push_str(self.home),
                "PWD" if is_first => self.push('.'),
                "TMPDIR" => self.push_str("/tmp"),
                _ => self.push(UNKNOWN),
            }
        }
    }

    fn backticks(&mut self) -> Option<()> {
        self.nested('`')?;
        self.push(UNKNOWN);
        Some(())
    }

    /// Takes the number in `2>` away from the words.
    fn drop_descriptor(&mut self) {
        let is_number = |word: &String| word.chars().all(|ch| ch.is_ascii_digit());
        if self.word.as_ref().is_some_and(is_number) {
            self.word = None;
        }
        self.end_word();
    }

    fn output(&mut self) -> Option<()> {
        self.drop_descriptor();
        match self.peek(0) {
            Some('(') => {
                self.at += 1;
                self.nested(')')?;
                self.push(UNKNOWN);
                return Some(());
            }
            // `>&2` names no file.
            Some('&')
                if self
                    .peek(1)
                    .is_some_and(|ch| ch.is_ascii_digit() || ch == '-') =>
            {
                self.at += 2;
                return Some(());
            }
            Some('>' | '|' | '&') => self.at += 1,
            _ => {}
        }
        self.writes_next = true;
        Some(())
    }

    fn input(&mut self) -> Option<()> {
        self.drop_descriptor();
        match (self.peek(0), self.peek(1)) {
            (Some('('), _) => {
                self.at += 1;
                self.nested(')')?;
                self.push(UNKNOWN);
            }
            (Some('<'), Some('<')) => self.at += 2,
            (Some('<'), _) => {
                self.at += 1;
                if self.peek(0) == Some('-') {
                    self.at += 1;
                }
                while matches!(self.peek(0), Some(' ' | '\t')) {
                    self.at += 1;
                }
                let mut end = String::new();
                while let Some(ch) = self
                    .peek(0)
                    .filter(|ch| !ch.is_whitespace() && !";&|<>()".contains(*ch))
                {
                    if !matches!(ch, '\'' | '"' | '\\') {
                        end.push(ch);
                    }
                    self.at += 1;
                }
                self.heredocs.push((end, self.calls.len()));
            }
            (Some('&' | '>'), _) => self.at += 1,
            _ => {}
        }
        Some(())
    }

    /// Takes out the texts that `<<` announced on the line before.
    fn heredoc_texts(&mut self) {
        for (end, call) in std::mem::take(&mut self.heredocs) {
            let rest: String = self.chars[self.at..].iter().collect();
            let mut text = String::new();
            let mut length = 0;
            let mut is_closed = false;
            for line in rest.split_inclusive('\n') {
                length += line.chars().count();
                if line.trim() == end {
                    is_closed = true;
                    break;
                }
                text.push_str(line);
            }
            // Without its end it wasn't one, so what follows is still read.
            if is_closed {
                self.at += length;
                if let Some(call) = self.calls.get_mut(call) {
                    call.input = Some(text);
                }
            }
        }
    }
}

/// Splits `NAME=value`.
pub fn assignment(word: &str) -> Option<(&str, &str)> {
    let (name, value) = word.split_once('=')?;
    let is_name = name.starts_with(|ch: char| ch.is_ascii_alphabetic() || ch == '_')
        && name
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '_');
    is_name.then_some((name, value))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(script: &str) -> Vec<Vec<String>> {
        let calls = read(script, "/home/me").unwrap();
        calls.into_iter().map(|call| call.words).collect()
    }

    #[test]
    fn finds_every_command() {
        assert_eq!(
            words("cd a && ls 'b c' | grep \"d e\"; (rm f) # don't"),
            [
                vec!["cd", "a"],
                vec!["ls", "b c"],
                vec!["grep", "d e"],
                vec!["rm", "f"]
            ]
        );
        assert_eq!(
            words("echo \"$(rm a)\" `rm b`")[..2],
            [["rm", "a"], ["rm", "b"]]
        );
        assert!(read("echo 'a", "/").is_none());
    }

    #[test]
    fn follows_what_it_can_know() {
        assert_eq!(
            words("rm ~/a $HOME/b")[0],
            ["rm", "/home/me/a", "/home/me/b"]
        );
        assert_eq!(words("A=/tmp/x; rm $A/b")[1], ["rm", "/tmp/x/b"]);
        assert_eq!(
            words("T=$(mktemp -d)\nrm \"$T\"").last().unwrap()[1],
            TEMP_FILE
        );
        assert_eq!(words("rm $OTHER")[0][1], UNKNOWN.to_string());
        assert_eq!(
            words("A=/tmp; for A in *; do rm $A; done")[2][2],
            UNKNOWN.to_string()
        );
    }

    #[test]
    fn keeps_files_and_texts_apart_from_words() {
        let calls = read("a 2>&1 > out 2>/dev/null\ncat <<'E' > b\ndon't\nE\nls", "/").unwrap();
        assert_eq!(calls[0].words, ["a"]);
        assert_eq!(calls[0].writes, ["out", "/dev/null"]);
        assert_eq!(calls[1].input.as_deref(), Some("don't\n"));
        assert_eq!(calls[1].writes, ["b"]);
        assert_eq!(calls[2].words, ["ls"]);
    }
}
