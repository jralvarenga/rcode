//! What an agent does to a device, one whole action at a time. The page
//! decides whether the agent may, and Rust takes nothing but these actions.
use super::{
    Platform,
    hub::{self, Socket, Target},
    input::{self, Button, Phase, Turn},
    tree::Screen,
};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::Duration;
use tauri::AppHandle;
use tokio_tungstenite::tungstenite::Message;

const STEP: Duration = Duration::from_millis(16);
const MAX_GESTURE: u64 = 5000;
const MAX_TYPED: usize = 10_000;

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum Action {
    /// Touches a place, for longer to hold it.
    Tap {
        x: f64,
        y: f64,
        hold_ms: u64,
    },
    Swipe {
        x: f64,
        y: f64,
        to_x: f64,
        to_y: f64,
        duration_ms: u64,
    },
    Type {
        text: String,
        submit: bool,
    },
    Press {
        button: Button,
    },
    Launch {
        app: String,
        restart: bool,
    },
    Open {
        url: String,
    },
}

/// What is on the screen now.
#[tauri::command]
pub async fn device_elements(
    app: AppHandle,
    platform: Platform,
    id: String,
) -> Result<Screen, String> {
    elements(&hub::target(&app, platform, id).await?).await
}

async fn elements(target: &Target) -> Result<Screen, String> {
    let path = match target.platform {
        Platform::Ios => "ax",
        Platform::Android => "api/accessibility",
    };
    Screen::read(target.platform, &target.get_json(path).await?)
}

/// Does one thing and returns once the device took it.
#[tauri::command]
pub async fn control_device(
    app: AppHandle,
    platform: Platform,
    id: String,
    action: Action,
) -> Result<(), String> {
    match action {
        action @ Action::Press {
            button: Button::Lock,
        } if matches!(platform, Platform::Android) && super::physical::serial(&id).is_some() => {
            super::blocking(move || super::physical::key_or_text(&id, action)).await
        }
        Action::Launch { app: name, restart } => {
            valid_app(&name)?;
            if super::physical::serial(&id).is_some() {
                super::physical::app_on_phone(&name)?;
            }
            super::blocking(move || super::launch_app(platform, &id, &name, restart)).await
        }
        Action::Open { url } => {
            valid_link(&url)?;
            if super::physical::serial(&id).is_some() {
                super::physical::link_on_phone(&url)?;
            }
            super::blocking(move || super::open_link(platform, &id, &url)).await
        }
        Action::Type { ref text, .. } if text.len() > MAX_TYPED => {
            Err("That text is too long to type at once.".into())
        }
        action => {
            let target = hub::target(&app, platform, id).await?;
            match platform {
                Platform::Ios => on_simulator(&target, action).await,
                Platform::Android => on_emulator(&target, action).await,
            }
        }
    }
}

/// A bundle or package id, which can't be read as an option or a command.
fn valid_app(name: &str) -> Result<(), String> {
    let is_valid = name.len() <= 200
        && name.starts_with(|ch: char| ch.is_ascii_alphanumeric())
        && name
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_'));
    if is_valid {
        return Ok(());
    }
    Err("That isn’t an app id, like com.example.app.".into())
}

/// A link with a scheme. Local files stay out, since they aren't links to apps.
fn valid_link(url: &str) -> Result<(), String> {
    let scheme = url.split_once(':').map(|(scheme, _)| scheme);
    let is_valid = scheme.is_some_and(|scheme| {
        scheme.starts_with(|ch: char| ch.is_ascii_alphabetic())
            && scheme
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '+' | '-' | '.'))
            && !["file", "content", "javascript", "intent"]
                .contains(&scheme.to_ascii_lowercase().as_str())
    });
    if is_valid && url.len() <= 4096 && !url.chars().any(|ch| ch.is_control() || ch == ' ') {
        return Ok(());
    }
    Err("That isn’t a link this device can open.".into())
}

async fn on_emulator(target: &Target, action: Action) -> Result<(), String> {
    match action {
        Action::Tap { x, y, hold_ms: 0 } => {
            let body = json!({"x": x, "y": y});
            target.post("api/tap", &body).await
        }
        // One that doesn't move is how it takes a long press.
        Action::Tap { x, y, hold_ms } => {
            let duration = hold_ms.min(MAX_GESTURE);
            let body = json!({"x1": x, "y1": y, "x2": x, "y2": y, "durationMs": duration});
            target.post("api/swipe", &body).await
        }
        Action::Swipe {
            x,
            y,
            to_x,
            to_y,
            duration_ms,
        } => {
            let duration = duration_ms.min(MAX_GESTURE);
            let body = json!({"x1": x, "y1": y, "x2": to_x, "y2": to_y, "durationMs": duration});
            target.post("api/swipe", &body).await
        }
        Action::Type { text, submit } => {
            for piece in input::android_pieces(&text) {
                target.post("api/text", &json!({"text": piece})).await?;
            }
            if submit {
                return press_emulator(target, Button::Enter).await;
            }
            Ok(())
        }
        Action::Press { button } => press_emulator(target, button).await,
        Action::Launch { .. } | Action::Open { .. } => Ok(()),
    }
}

async fn press_emulator(target: &Target, button: Button) -> Result<(), String> {
    let gesture = input::android_press(button);
    // `api/key` names the buttons, and takes a code for the rest.
    let body = match gesture["keycode"].as_u64() {
        Some(code) => json!({"keycode": code}),
        None => json!({"key": gesture["type"]}),
    };
    target.post("api/key", &body).await
}

async fn on_simulator(target: &Target, action: Action) -> Result<(), String> {
    let mut simulator = Simulator::connect(target).await?;
    match action {
        Action::Tap { x, y, hold_ms } => {
            let hold = hold_ms.clamp(50, MAX_GESTURE);
            simulator.touch(Phase::Begin, x, y).await?;
            tokio::time::sleep(Duration::from_millis(hold)).await;
            simulator.touch(Phase::End, x, y).await?;
        }
        Action::Swipe {
            x,
            y,
            to_x,
            to_y,
            duration_ms,
        } => {
            let steps = (duration_ms.clamp(50, MAX_GESTURE) / STEP.as_millis() as u64).max(3);
            simulator.touch(Phase::Begin, x, y).await?;
            for step in 1..=steps {
                tokio::time::sleep(STEP).await;
                let part = step as f64 / steps as f64;
                let (x, y) = (x + (to_x - x) * part, y + (to_y - y) * part);
                simulator.touch(Phase::Move, x, y).await?;
            }
            simulator.touch(Phase::End, to_x, to_y).await?;
        }
        Action::Type { text, submit } => {
            let keys = input::ios_keys(&text).map_err(|character| {
                format!("A simulator’s keyboard doesn’t have {character}, so nothing was typed.")
            })?;
            for batch in keys.chunks(input::IOS_BATCH) {
                for key in batch {
                    simulator.send(key.clone()).await?;
                }
                simulator.settle().await?;
            }
            if submit {
                simulator.press(Button::Enter).await?;
            }
        }
        Action::Press { button } => simulator.press(button).await?,
        Action::Launch { .. } | Action::Open { .. } => {}
    }
    simulator.settle().await
}

/// A simulator's input, open for one action.
struct Simulator {
    socket: Socket,
    turn: Turn,
    flushes: u64,
}

impl Simulator {
    async fn connect(target: &Target) -> Result<Self, String> {
        let ((), socket) = tokio::join!(super::stream::wake_simulator(target), target.socket());
        let mut simulator = Self {
            socket: socket?,
            turn: Turn::default(),
            flushes: 0,
        };
        let (mut admitted, mut configured) = (false, false);
        while !admitted || !configured {
            let (tag, body) = simulator.next().await?;
            match tag {
                0x83 => admitted = true,
                0x82 => {
                    if body["inputUnavailable"] == true {
                        return Err("The simulator isn’t taking input right now.".into());
                    }
                    configured = true;
                    simulator.turn = Turn::read(&body);
                }
                _ => {}
            }
        }
        Ok(simulator)
    }

    async fn next(&mut self) -> Result<(u8, Value), String> {
        let gone = || "The simulator stopped taking input.".to_owned();
        loop {
            let message = tokio::time::timeout(Duration::from_secs(10), self.socket.next())
                .await
                .map_err(|_| "The simulator took too long to answer.".to_owned())?
                .ok_or_else(gone)?
                .map_err(|_| gone())?;
            if let Message::Binary(bytes) = message
                && let Some((tag, body)) = bytes.split_first()
            {
                return Ok((*tag, serde_json::from_slice(body).unwrap_or_default()));
            }
        }
    }

    async fn send(&mut self, message: Message) -> Result<(), String> {
        self.socket
            .send(message)
            .await
            .map_err(|_| "The simulator stopped taking input.".into())
    }

    async fn touch(&mut self, phase: Phase, x: f64, y: f64) -> Result<(), String> {
        let (x, y) = self.turn.unturned(x, y);
        self.send(input::touch(Platform::Ios, phase, x, y)).await
    }

    async fn press(&mut self, button: Button) -> Result<(), String> {
        for message in input::press(Platform::Ios, button)? {
            self.send(message).await?;
        }
        Ok(())
    }

    /// Waits until everything sent so far is done.
    async fn settle(&mut self) -> Result<(), String> {
        self.flushes += 1;
        let id = self.flushes;
        self.send(input::flush(id)).await?;
        loop {
            let (tag, body) = self.next().await?;
            if tag != 0x91 || body["requestId"] != id {
                continue;
            }
            if body["ok"] == true {
                return Ok(());
            }
            return Err(body["error"]
                .as_str()
                .unwrap_or("The simulator didn’t take the input.")
                .to_owned());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_takes_app_ids() {
        assert!(valid_app("com.example.my-app_2").is_ok());
        for name in ["", "--help", "com.a; rm -rf /", "a b", "$(id)", "../x"] {
            assert!(valid_app(name).is_err(), "{name}");
        }
    }

    #[test]
    fn only_takes_links() {
        for url in ["https://a.com/?b=1&c='2'", "myapp://home", "exp+app://x"] {
            assert!(valid_link(url).is_ok(), "{url}");
        }
        for url in [
            "",
            "home",
            "-n",
            "file:///etc/passwd",
            "Intent://x",
            "my app://x",
            "https://a.com\n",
        ] {
            assert!(valid_link(url).is_err(), "{url}");
        }
    }

    /// Installs the hub in a temporary folder and uses every device that runs.
    #[test]
    #[ignore = "needs Node.js, the network and a running simulator or emulator"]
    fn live_devices() {
        let folder = tempfile::tempdir().unwrap();
        let env = crate::cli::environment::get(false);
        hub::tests::install_for_test(&env, folder.path());
        tauri::async_runtime::block_on(async {
            let running = super::super::running_for_test().await;
            assert!(!running.is_empty(), "start a device first");
            let hub = hub::tests::start_for_test(folder.path());
            for (platform, id) in running {
                let target = hub.device(platform, id);
                for action in [
                    json!({"kind": "press", "button": "home"}),
                    json!({"kind": "swipe", "x": 0.8, "y": 0.5, "toX": 0.2, "toY": 0.5, "durationMs": 200}),
                    json!({"kind": "tap", "x": 0.5, "y": 0.02, "holdMs": 0}),
                ] {
                    let started = std::time::Instant::now();
                    let action = serde_json::from_value(action).unwrap();
                    match platform {
                        Platform::Ios => on_simulator(&target, action).await.unwrap(),
                        Platform::Android => on_emulator(&target, action).await.unwrap(),
                    }
                    println!("{platform:?} took it in {:?}", started.elapsed());
                }
                if matches!(platform, Platform::Ios) {
                    // More than the hub lets wait at once.
                    let text = "a".repeat(1500);
                    let typed = Action::Type {
                        text,
                        submit: false,
                    };
                    on_simulator(&target, typed).await.unwrap();
                }
                let started = std::time::Instant::now();
                let screen = elements(&target).await.unwrap();
                let screen = serde_json::to_value(screen).unwrap();
                let count = screen["elements"].as_array().unwrap().len();
                println!(
                    "{platform:?} read {count} elements in {:?}",
                    started.elapsed()
                );
                assert!(count > 0);
                super::super::stream::tests::watch(target).await;
            }
        });
    }
}
