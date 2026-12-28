//! What a paired device reads of a terminal: text it can draw as it is.

/// How much of the end is a letter that hasn't arrived whole.
pub fn unfinished(bytes: &[u8]) -> usize {
    for back in 1..=bytes.len().min(3) {
        let byte = bytes[bytes.len() - back];
        // The rest of a letter: its first byte comes before.
        if byte & 0b1100_0000 == 0b1000_0000 {
            continue;
        }
        let length = match byte {
            0xC2..=0xDF => 2,
            0xE0..=0xEF => 3,
            0xF0..=0xF4 => 4,
            _ => 1,
        };
        return if length > back { back } else { 0 };
    }
    0
}

/// Takes out what asks the terminal something. In a replay the program that
/// asked is long gone, and the answer would be typed in the shell instead.
pub fn without_queries(bytes: &[u8]) -> Vec<u8> {
    let mut kept = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        if bytes[at] != 0x1b {
            kept.push(bytes[at]);
            at += 1;
            continue;
        }
        let (length, is_query) = match bytes.get(at + 1) {
            Some(b'[') => control(&bytes[at..]),
            Some(kind @ (b']' | b'P')) => string(&bytes[at..], *kind),
            Some(b'Z') => (2, true),
            _ => (1, false),
        };
        if !is_query {
            kept.extend_from_slice(&bytes[at..at + length]);
        }
        at += length;
    }
    kept
}

/// `ESC [`, its numbers, and the letter that says what it is.
fn control(bytes: &[u8]) -> (usize, bool) {
    let Some(end) = bytes[2..]
        .iter()
        .position(|byte| !(0x20..=0x3f).contains(byte))
    else {
        return (bytes.len(), false);
    };
    let body = &bytes[2..2 + end];
    let is_query = match bytes[2 + end] {
        // What it is, and where its cursor is.
        b'c' | b'n' => !body.starts_with(b">") || bytes[2 + end] == b'c',
        // Its modes, its version, its keyboard and its size.
        b'p' => body.ends_with(b"$"),
        b'q' => body.starts_with(b">"),
        b'u' => body.starts_with(b"?"),
        b't' => {
            let first = body.split(|byte| *byte == b';').next().unwrap_or_default();
            std::str::from_utf8(first)
                .ok()
                .and_then(|number| number.parse::<u16>().ok())
                .is_some_and(|number| (11..=21).contains(&number))
        }
        _ => false,
    };
    (2 + end + 1, is_query)
}

/// `ESC ]` or `ESC P`, until the mark that ends it.
fn string(bytes: &[u8], kind: u8) -> (usize, bool) {
    let mut at = 2;
    while at < bytes.len() {
        let end = match bytes[at] {
            0x07 => 1,
            0x1b if bytes.get(at + 1) == Some(&b'\\') => 2,
            _ => {
                at += 1;
                continue;
            }
        };
        let body = &bytes[2..at];
        let is_query = if kind == b'P' {
            body.starts_with(b"$q") || body.starts_with(b"+q")
        } else {
            // The colors, and what was copied.
            let code = body.split(|byte| *byte == b';').next().unwrap_or_default();
            let asks = body.ends_with(b";?") || body.windows(3).any(|part| part == b";?;");
            asks && matches!(code, b"4" | b"5" | b"52" | [b'1', b'0'..=b'9'])
        };
        return (at + end, is_query);
    }
    // It never ends, so only its start is taken as it is.
    (2, false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_a_letter_that_is_not_whole() {
        let word = "añ🙂".as_bytes();
        let left: Vec<_> = (0..=word.len())
            .map(|end| unfinished(&word[..end]))
            .collect();
        assert_eq!(left, [0, 0, 1, 0, 1, 2, 3, 0]);
        // What isn't a letter at all is never waited for.
        assert_eq!(unfinished(&[0xff]), 0);
        assert_eq!(unfinished(&[0x80, 0x80, 0x80, 0x80]), 0);
    }

    #[test]
    fn takes_out_only_what_asks() {
        let asks = "\x1b[c\x1b[>c\x1b[6n\x1b[?2026$p\x1b[>q\x1b[?u\x1b[14t\x1b]11;?\x07\
            \x1b]4;1;?\x1b\\\x1bP$qm\x1b\\\x1bZ";
        assert_eq!(without_queries(asks.as_bytes()), b"");
        let draws = "\x1b[1;31mred\x1b[0m\x1b]0;what?;?\x07\x1b[2 q\x1b[>4;1m\x1b[>1u\x1b]8;;https://a.b/?q\x1b\\x\x1b[2J";
        assert_eq!(without_queries(draws.as_bytes()), draws.as_bytes());
        for open in ["\x1b", "\x1b[", "\x1b[12", "\x1b]0;x"] {
            assert_eq!(without_queries(open.as_bytes()), open.as_bytes());
        }
    }
}
