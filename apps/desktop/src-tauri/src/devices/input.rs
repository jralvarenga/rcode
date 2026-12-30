//! Touches, keys and buttons, in the messages each platform's helper takes.
//! After T3 Code's device stream client.
use super::Platform;
use serde::Deserialize;
use serde_json::{Value, json};
use tokio_tungstenite::tungstenite::Message;

/// serve-emu's own limit for one piece of text.
const MAX_ANDROID_TEXT: usize = 300;
/// The messages a simulator gets before it has to say it took them. The hub
/// hangs up on one with too many waiting, and what was typed is lost.
pub const IOS_BATCH: usize = 100;
const SHIFT: u8 = 0xe1;
const OPTION: u8 = 0xe2;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Begin,
    Move,
    End,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Button {
    Home,
    Back,
    Recents,
    Lock,
    Enter,
    Backspace,
    Delete,
    Tab,
    Escape,
    Up,
    Down,
    Left,
    Right,
}

/// What the person or an agent does to a screen. Places go from 0 to 1.
#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Input {
    Touch { phase: Phase, x: f64, y: f64 },
    Press { button: Button },
    Text { text: String },
}

/// How far a simulator's screen is turned. Its picture and its touches never
/// turn with it.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum Turn {
    #[default]
    Upright,
    Left,
    Right,
    Over,
}

impl Turn {
    /// Reads it from what the hub says about the screen.
    pub fn read(screen: &Value) -> Self {
        // Some apps turn what is already drawn turned.
        if screen["width"].as_f64() > screen["height"].as_f64() {
            return Self::Upright;
        }
        match screen["orientation"].as_str() {
            Some("landscape_left") => Self::Left,
            Some("landscape_right") => Self::Right,
            Some("portrait_upside_down") => Self::Over,
            _ => Self::Upright,
        }
    }

    /// How to turn the picture to see it upright, clockwise.
    pub fn degrees(self) -> i16 {
        match self {
            Self::Upright => 0,
            Self::Left => 90,
            Self::Right => -90,
            Self::Over => 180,
        }
    }

    /// Where a place on the screen as it's seen is on the unturned one.
    pub fn unturned(self, x: f64, y: f64) -> (f64, f64) {
        match self {
            Self::Upright => (x, y),
            Self::Left => (y, 1.0 - x),
            Self::Right => (1.0 - y, x),
            Self::Over => (1.0 - x, 1.0 - y),
        }
    }
}

fn tagged(tag: u8, body: &Value) -> Message {
    let mut bytes = vec![tag];
    bytes.extend(body.to_string().into_bytes());
    Message::Binary(bytes.into())
}

/// Asks a simulator to say when everything sent before is done.
pub fn flush(id: u64) -> Message {
    tagged(0x11, &json!({"requestId": id}))
}

/// Pastes in a simulator, which takes any text, unlike its keyboard.
pub fn paste(id: u64, text: &str) -> Message {
    tagged(0x12, &json!({"requestId": id, "text": text}))
}

pub fn touch(platform: Platform, phase: Phase, x: f64, y: f64) -> Message {
    let (x, y) = (x.clamp(0.0, 1.0), y.clamp(0.0, 1.0));
    match platform {
        Platform::Ios => {
            let phase = match phase {
                Phase::Begin => "begin",
                Phase::Move => "move",
                Phase::End => "end",
            };
            tagged(0x03, &json!({"type": phase, "x": x, "y": y}))
        }
        Platform::Android => {
            let action = match phase {
                Phase::Begin => "down",
                Phase::Move => "move",
                Phase::End => "up",
            };
            let body = json!({"type": "touch", "action": action, "x": x, "y": y, "ack": false});
            Message::text(body.to_string())
        }
    }
}

/// The messages for a button or key, or why the platform has none.
pub fn press(platform: Platform, button: Button) -> Result<Vec<Message>, String> {
    match platform {
        Platform::Ios => {
            let name = match button {
                Button::Home => "home",
                Button::Recents => "app_switcher",
                Button::Lock => "lock",
                Button::Back => {
                    return Err("iOS has no Back button. Tap the app’s own, or swipe right from the left edge.".into());
                }
                _ => return Ok(ios_key(ios_usage(button), &[])),
            };
            Ok(vec![tagged(0x04, &json!({"button": name}))])
        }
        Platform::Android => Ok(vec![Message::text(android_press(button).to_string())]),
    }
}

/// serve-emu's gesture for a button or key.
pub fn android_press(button: Button) -> Value {
    let keycode = match button {
        Button::Home => return json!({"type": "home", "ack": false}),
        Button::Back => return json!({"type": "back", "ack": false}),
        Button::Recents => return json!({"type": "recents", "ack": false}),
        Button::Lock => return json!({"type": "power", "ack": false}),
        Button::Up => 19,
        Button::Down => 20,
        Button::Left => 21,
        Button::Right => 22,
        Button::Tab => 61,
        Button::Enter => 66,
        Button::Backspace => 67,
        Button::Escape => 111,
        Button::Delete => 112,
    };
    json!({"type": "key", "keycode": keycode, "ack": false})
}

/// The USB key of a button that is on a keyboard.
fn ios_usage(button: Button) -> u8 {
    match button {
        Button::Enter => 0x28,
        Button::Escape => 0x29,
        Button::Backspace => 0x2a,
        Button::Tab => 0x2b,
        Button::Delete => 0x4c,
        Button::Right => 0x4f,
        Button::Left => 0x50,
        Button::Down => 0x51,
        Button::Up => 0x52,
        Button::Home | Button::Back | Button::Recents | Button::Lock => 0,
    }
}

/// A key, held down with others.
fn ios_key(usage: u8, held: &[u8]) -> Vec<Message> {
    let key = |phase: &str, usage: u8| tagged(0x06, &json!({"type": phase, "usage": usage}));
    let mut keys: Vec<_> = held.iter().map(|usage| key("down", *usage)).collect();
    keys.extend([key("down", usage), key("up", usage)]);
    keys.extend(held.iter().rev().map(|usage| key("up", *usage)));
    keys
}

/// Where a character is on a US keyboard, and whether it needs Shift.
fn us_key(character: char) -> Option<(u8, bool)> {
    const PLAIN: &str = "1234567890\n\x1b\x08\t -=[]\\\0;'`,./";
    const SHIFTED: &str = "!@#$%^&*()\0\0\0\0\0_+{}|\0:\"~<>?";
    if character.is_ascii_lowercase() {
        return Some((character as u8 - b'a' + 0x04, false));
    }
    if character.is_ascii_uppercase() {
        return Some((character as u8 - b'A' + 0x04, true));
    }
    let find = |keys: &str| {
        let at = keys.chars().position(|key| key == character)?;
        u8::try_from(at).ok().map(|at| 0x1e + at)
    };
    if character == '\0' {
        return None;
    }
    find(PLAIN)
        .map(|usage| (usage, false))
        .or_else(|| find(SHIFTED).map(|usage| (usage, true)))
}

/// The keys for a character, which can be two for one with an accent, or
/// `None` when a US keyboard doesn't have it.
fn ios_character(character: char) -> Option<Vec<Message>> {
    if let Some((usage, shifted)) = us_key(character) {
        return Some(ios_key(usage, if shifted { &[SHIFT] } else { &[] }));
    }
    let special = match character {
        '¡' => Some(('1', false)),
        '¿' => Some(('/', true)),
        'ç' => Some(('c', false)),
        'Ç' => Some(('c', true)),
        'ß' => Some(('s', false)),
        '€' => Some(('2', true)),
        '£' => Some(('3', false)),
        '–' => Some(('-', false)),
        '—' => Some(('-', true)),
        '…' => Some((';', false)),
        _ => None,
    };
    if let Some((key, shifted)) = special {
        let held: &[u8] = if shifted { &[SHIFT, OPTION] } else { &[OPTION] };
        return Some(ios_key(us_key(key)?.0, held));
    }
    // The key of the accent, and the letters it goes on.
    const ACCENTS: [(char, &str, &str); 5] = [
        ('e', "áéíóúÁÉÍÓÚ", "aeiouAEIOU"),
        ('`', "àèìòùÀÈÌÒÙ", "aeiouAEIOU"),
        ('i', "âêîôûÂÊÎÔÛ", "aeiouAEIOU"),
        ('u', "äëïöüÄËÏÖÜ", "aeiouAEIOU"),
        ('n', "ñÑãõÃÕ", "nNaoAO"),
    ];
    let (accent, letter) = ACCENTS.iter().find_map(|(accent, letters, plain)| {
        let at = letters.chars().position(|letter| letter == character)?;
        Some((*accent, plain.chars().nth(at)?))
    })?;
    let mut keys = ios_key(us_key(accent)?.0, &[OPTION]);
    keys.extend(ios_character(letter)?);
    Some(keys)
}

/// Text as a simulator's keys, or the first character it has no key for. The
/// hub can paste too, but says it did on simulators where nothing arrives.
pub fn ios_keys(text: &str) -> Result<Vec<Message>, char> {
    let mut keys = Vec::new();
    for character in text.replace("\r\n", "\n").chars() {
        keys.extend(ios_character(character).ok_or(character)?);
    }
    Ok(keys)
}

/// The messages for text the person types. What a simulator has no keys for is
/// pasted, which not every iOS version takes.
pub fn text(platform: Platform, text: &str) -> Vec<Message> {
    match platform {
        Platform::Ios => ios_keys(text).unwrap_or_else(|_| vec![paste(1, text)]),
        Platform::Android => android_pieces(text)
            .into_iter()
            .map(|piece| {
                Message::text(json!({"type": "text", "text": piece, "ack": false}).to_string())
            })
            .collect(),
    }
}

/// Text in pieces serve-emu takes, never cut inside a character.
pub fn android_pieces(text: &str) -> Vec<String> {
    let mut pieces = Vec::<String>::new();
    for character in text.chars() {
        match pieces.last_mut() {
            Some(piece) if piece.len() + character.len_utf8() <= MAX_ANDROID_TEXT => {
                piece.push(character);
            }
            _ => pieces.push(character.into()),
        }
    }
    pieces
}

impl Input {
    pub fn messages(&self, platform: Platform, turn: Turn) -> Vec<Message> {
        match self {
            Self::Touch { phase, x, y } => {
                let (x, y) = turn.unturned(*x, *y);
                vec![touch(platform, *phase, x, y)]
            }
            Self::Press { button } => press(platform, *button).unwrap_or_default(),
            Self::Text { text: typed } => text(platform, typed),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_a_us_keyboard() {
        let keys = [
            ('a', 0x04, false),
            ('Z', 0x1d, true),
            ('1', 0x1e, false),
            ('0', 0x27, false),
            (')', 0x27, true),
            ('\n', 0x28, false),
            (' ', 0x2c, false),
            ('-', 0x2d, false),
            ('_', 0x2d, true),
            ('\\', 0x31, false),
            ('|', 0x31, true),
            (';', 0x33, false),
            (':', 0x33, true),
            ('"', 0x34, true),
            ('/', 0x38, false),
            ('?', 0x38, true),
        ];
        for (character, usage, shifted) in keys {
            assert_eq!(us_key(character), Some((usage, shifted)), "{character:?}");
        }
        assert_eq!(us_key('ñ'), None);
        assert_eq!(us_key('\0'), None);
    }

    #[test]
    fn types_in_a_simulator() {
        let sent = |text: &str| -> Vec<(bool, u64)> {
            let keys = ios_keys(text).unwrap();
            let read = |key: Message| {
                let body: Value = serde_json::from_slice(&key.into_data()[1..]).unwrap();
                (body["type"] == "down", body["usage"].as_u64().unwrap())
            };
            keys.into_iter().map(read).collect()
        };
        assert_eq!(sent("a"), [(true, 4), (false, 4)]);
        assert_eq!(sent("\r\n"), sent("\n"));
        // Option and E, and then E with Shift.
        let accent = [(true, 0xe2), (true, 8), (false, 8), (false, 0xe2)];
        assert_eq!(sent("É"), [&accent[..], &sent("E")].concat());
        assert_eq!(sent("¿").len(), 6);
        assert_eq!(ios_keys("hi 🙂 there").unwrap_err(), '🙂');
        let pasted = text(Platform::Ios, "🙂");
        assert_eq!((pasted.len(), pasted[0].clone().into_data()[0]), (1, 0x12));
    }

    #[test]
    fn follows_a_turned_screen() {
        let read = |orientation: &str, width: u32, height: u32| {
            Turn::read(&json!({"orientation": orientation, "width": width, "height": height}))
        };
        // The top left as it's seen, on the upright picture.
        for (orientation, degrees, place) in [
            ("portrait", 0, (0.0, 0.0)),
            ("landscape_left", 90, (0.0, 1.0)),
            ("landscape_right", -90, (1.0, 0.0)),
            ("portrait_upside_down", 180, (1.0, 1.0)),
        ] {
            let turn = read(orientation, 1206, 2622);
            assert_eq!(turn.degrees(), degrees, "{orientation}");
            assert_eq!(turn.unturned(0.0, 0.0), place, "{orientation}");
        }
        assert_eq!(read("landscape_left", 2622, 1206), Turn::Upright);
    }

    #[test]
    fn cuts_long_text_between_characters() {
        let pieces = android_pieces(&"ñ".repeat(200));
        assert_eq!(
            pieces.iter().map(String::len).collect::<Vec<_>>(),
            [300, 100]
        );
        assert!(android_pieces("").is_empty());
    }

    #[test]
    fn keeps_touches_on_the_screen() {
        let message = touch(Platform::Android, Phase::Begin, 1.5, -1.0);
        let sent: Value = serde_json::from_str(message.to_text().unwrap()).unwrap();
        assert_eq!((&sent["x"], &sent["y"]), (&json!(1.0), &json!(0.0)));
        assert!(press(Platform::Ios, Button::Back).is_err());
    }
}
