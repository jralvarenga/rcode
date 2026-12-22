//! Reads the models each CLI offers, from the CLI itself.
use super::{
    ProviderId,
    environment::{self, Environment},
    locate::{Cli, Flavor, locate},
    probe,
};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    path::Path,
    sync::atomic::AtomicBool,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const TIMEOUT: Duration = Duration::from_secs(30);

/// Effort ids from lightest to heaviest, with the label the picker shows.
const EFFORTS: [(&str, &str); 9] = [
    ("none", "None"),
    ("minimal", "Minimal"),
    ("low", "Low"),
    ("medium", "Medium"),
    ("high", "High"),
    ("xhigh", "Extra high"),
    ("max", "Max"),
    ("ultra", "Ultra"),
    ("persistent", "Persistent"),
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Effort {
    id: String,
    label: String,
    /// The model id to pass for this effort, for CLIs that put it in the id.
    model_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    id: String,
    name: String,
    note: Option<String>,
    is_default: bool,
    efforts: Vec<Effort>,
    default_effort: Option<String>,
}

fn effort(id: &str) -> Effort {
    let label = EFFORTS
        .iter()
        .find(|(known, _)| *known == id)
        .map_or_else(|| capitalize(id), |(_, label)| (*label).to_owned());
    Effort {
        id: id.to_owned(),
        label,
        model_id: None,
    }
}

fn capitalize(text: &str) -> String {
    let mut chars = text.chars();
    chars.next().map_or_else(String::new, |first| {
        first.to_uppercase().chain(chars).collect()
    })
}

fn text(value: &Value, key: &str) -> Option<String> {
    value[key]
        .as_str()
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

fn parse_codex(value: &Value) -> Vec<Model> {
    let models = value["data"].as_array().map_or(&[][..], Vec::as_slice);
    models
        .iter()
        .filter(|model| model["hidden"] != true)
        .filter_map(|model| {
            let id = text(model, "model").or_else(|| text(model, "id"))?;
            let efforts = model["supportedReasoningEfforts"]
                .as_array()
                .map_or(&[][..], Vec::as_slice);
            Some(Model {
                name: text(model, "displayName").unwrap_or_else(|| id.clone()),
                id,
                note: None,
                is_default: model["isDefault"] == true,
                efforts: efforts
                    .iter()
                    .filter_map(|item| item["reasoningEffort"].as_str())
                    .map(effort)
                    .collect(),
                default_effort: text(model, "defaultReasoningEffort"),
            })
        })
        .collect()
}

/// Claude lists its default twice: as `default` and under its own name.
fn parse_claude(value: &Value) -> Vec<Model> {
    let items = value["response"]["models"]
        .as_array()
        .map_or(&[][..], Vec::as_slice);
    let default = items
        .iter()
        .find(|item| item["value"] == "default")
        .and_then(|item| text(item, "resolvedModel"));
    let named_default = default.as_ref().is_some_and(|default| {
        items
            .iter()
            .any(|item| item["value"] != "default" && item["resolvedModel"] == **default)
    });
    items
        .iter()
        .filter(|item| !(named_default && item["value"] == "default"))
        .filter_map(|item| {
            let id = text(item, "value")?;
            let efforts = item["supportedEffortLevels"]
                .as_array()
                .map_or(&[][..], Vec::as_slice);
            Some(Model {
                name: text(item, "displayName").unwrap_or_else(|| id.clone()),
                note: None,
                is_default: id == "default"
                    || (named_default && text(item, "resolvedModel") == default),
                id,
                efforts: efforts
                    .iter()
                    .filter_map(Value::as_str)
                    .map(effort)
                    .collect(),
                default_effort: None,
            })
        })
        .collect()
}

/// Reads ACP's model state: `availableModels` and `currentModelId`.
fn parse_acp(state: &Value) -> Vec<Model> {
    let models = state["availableModels"]
        .as_array()
        .map_or(&[][..], Vec::as_slice);
    models
        .iter()
        .filter_map(|model| {
            let id = text(model, "modelId")?;
            let efforts = model["_meta"]["reasoningEfforts"]
                .as_array()
                .map_or(&[][..], Vec::as_slice);
            let mut levels: Vec<_> = efforts
                .iter()
                .filter_map(|item| item["value"].as_str())
                .map(effort)
                .collect();
            levels.sort_by_key(|level| rank(&level.id));
            Some(Model {
                name: text(model, "name").unwrap_or_else(|| id.clone()),
                note: None,
                is_default: state["currentModelId"] == *id,
                id,
                efforts: levels,
                default_effort: efforts
                    .iter()
                    .find(|item| item["default"] == true)
                    .and_then(|item| text(item, "value")),
            })
        })
        .collect()
}

fn rank(id: &str) -> usize {
    EFFORTS
        .iter()
        .position(|(known, _)| *known == id)
        .unwrap_or(EFFORTS.len())
}

/// One line of a `models` command: an id and the name shown for it.
struct Row {
    id: String,
    label: String,
    is_default: bool,
}

/// Reads `id - Name` (Cursor), `id   Name` (Antigravity) and `* id` (Grok).
fn parse_row(line: &str) -> Option<Row> {
    // Cursor pads some names with zero-width spaces.
    let line: String = line
        .chars()
        .filter(|c| !matches!(c, '\u{200b}'..='\u{200d}' | '\u{feff}'))
        .collect();
    let line = line.trim();
    let (line, bullet) = match line.strip_prefix("* ").or_else(|| line.strip_prefix("- ")) {
        Some(rest) => (rest.trim(), true),
        None => (line, false),
    };
    let (line, is_default) = match line.strip_suffix("(default)") {
        Some(rest) => (rest.trim(), true),
        None => (line, false),
    };
    let (id, label) = match line.split_once(" - ").or_else(|| line.split_once("  ")) {
        Some((id, label)) => (id.trim(), label.trim()),
        None if bullet => (line, line),
        None => return None,
    };
    let valid = !id.is_empty()
        && !label.is_empty()
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-._/:@".contains(c));
    valid.then(|| Row {
        id: id.to_owned(),
        label: label.to_owned(),
        is_default,
    })
}

/// A listed row and the effort its id carries, if any.
type FamilyRow = (Row, Option<&'static str>);

struct Variant {
    /// The id without its effort, which every effort of a model shares.
    family: String,
    effort: Option<&'static str>,
}

/// Splits the effort out of an id like `gpt-5.5-extra-high-fast`.
fn parse_variant(id: &str) -> Variant {
    let mut parts: Vec<&str> = id.split('-').collect();
    let mut tail = Vec::new();
    for suffix in ["fast", "thinking"] {
        if parts.len() > 1 && parts.last() == Some(&suffix) {
            parts.pop();
            tail.insert(0, suffix);
        }
    }
    let mut effort = parts
        .last()
        .filter(|_| parts.len() > 1)
        .and_then(|last| EFFORTS.iter().find(|(known, _)| known == last))
        .map(|(known, _)| *known);
    if effort.is_some() {
        parts.pop();
        if effort == Some("high") && parts.last() == Some(&"extra") {
            parts.pop();
            effort = Some("xhigh");
        }
    }
    parts.extend(tail);
    Variant {
        family: parts.join("-"),
        effort,
    }
}

/// Removes an effort from a name, or returns `None` when it isn't in it.
fn without_effort(label: &str, id: &str) -> Option<String> {
    let words: &[&str] = match id {
        "xhigh" => &["(XHigh)", "(Extra High)", "Extra High", "XHigh"],
        "none" => &["(None)", "None"],
        "minimal" => &["(Minimal)", "Minimal"],
        "low" => &["(Low)", "Low"],
        "medium" => &["(Medium)", "Medium"],
        "high" => &["(High)", "High"],
        "max" => &["(Max)", "Max"],
        "ultra" => &["(Ultra)", "Ultra"],
        "persistent" => &["(Persistent)", "Persistent"],
        _ => &[],
    };
    let padded = format!(" {label} ");
    words.iter().find_map(|word| {
        let index = padded.rfind(&format!(" {word} "))?;
        let rest = format!("{} {}", &padded[..index], &padded[index + word.len() + 2..]);
        Some(rest.split_whitespace().collect::<Vec<_>>().join(" "))
    })
}

/// Turns a `models` listing into models, joining the efforts of each one.
fn parse_list(output: &str) -> Vec<Model> {
    let mut families: Vec<(String, Vec<FamilyRow>)> = Vec::new();
    for row in output.lines().filter_map(parse_row) {
        let variant = parse_variant(&row.id);
        match families
            .iter_mut()
            .find(|(family, _)| *family == variant.family)
        {
            Some((_, rows)) => rows.push((row, variant.effort)),
            None => families.push((variant.family, vec![(row, variant.effort)])),
        }
    }
    families
        .into_iter()
        .filter_map(|(family, rows)| join_family(family, rows))
        .collect()
}

fn join_family(family: String, rows: Vec<FamilyRow>) -> Option<Model> {
    let is_default = rows.iter().any(|(row, _)| row.is_default);
    if rows.len() == 1 {
        let (row, _) = rows.into_iter().next()?;
        let (name, note) = split_note(&row.label);
        return Some(Model {
            id: row.id,
            name,
            note,
            is_default,
            efforts: Vec::new(),
            default_effort: None,
        });
    }

    let mut name = None;
    let mut default_effort = None;
    let mut efforts = Vec::new();
    for (row, level) in &rows {
        // An id without an effort is the medium of its family.
        let level = level.unwrap_or("medium");
        match without_effort(&row.label, level) {
            Some(stripped) => {
                name.get_or_insert(stripped);
            }
            // The CLI leaves the effort out of the name of its default.
            None => {
                name = Some(row.label.clone());
                default_effort = Some(level.to_owned());
            }
        }
        efforts.push(Effort {
            model_id: Some(row.id.clone()),
            ..effort(level)
        });
    }
    efforts.sort_by_key(|level| rank(&level.id));
    let (name, note) = split_note(&name?);
    Some(Model {
        id: family,
        name,
        note,
        is_default,
        efforts,
        default_effort,
    })
}

fn split_note(label: &str) -> (String, Option<String>) {
    label.strip_suffix("(NO ZDR)").map_or_else(
        || (label.to_owned(), None),
        |name| {
            (
                name.trim().to_owned(),
                Some("No zero data retention".into()),
            )
        },
    )
}

fn listed(env: &Environment, path: &Path) -> Vec<Model> {
    probe::run(env, path, &["models"], &AtomicBool::new(false))
        .filter(super::process::Capture::success)
        .map(|output| parse_list(&String::from_utf8_lossy(&output.stdout)))
        .unwrap_or_default()
}

fn read(id: ProviderId, env: &Environment, cli: &Cli) -> Result<Vec<Model>, String> {
    let cancel = AtomicBool::new(false);
    let ask = |follow_up| probe::exchange(id, env, cli, follow_up, TIMEOUT, &cancel);
    let models = match id {
        ProviderId::Openai => ask(Some(("model/list", json!({"limit": 100}))))
            .map(|value| parse_codex(&value))
            .unwrap_or_default(),
        ProviderId::Claude => ask(None)
            .map(|value| parse_claude(&value))
            .unwrap_or_default(),
        ProviderId::Grok if cli.flavor == Flavor::LegacyAgent => listed(env, &cli.path),
        ProviderId::Grok => {
            let models = ask(None)
                .map(|value| parse_acp(&value["_meta"]["modelState"]))
                .unwrap_or_default();
            if models.is_empty() {
                listed(env, &cli.path)
            } else {
                models
            }
        }
        ProviderId::Antigravity => listed(env, &cli.path),
        // Gemini CLI only names its models once a session is open. An empty
        // folder keeps it from scanning any files.
        ProviderId::Gemini => {
            let nonce = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos();
            let folder = std::env::temp_dir().join(format!("rcode-models-{nonce}"));
            std::fs::create_dir(&folder)
                .map_err(|error| format!("Could not create a temporary folder: {error}"))?;
            let models = ask(Some((
                "session/new",
                json!({"cwd": folder, "mcpServers": []}),
            )))
            .map(|value| parse_acp(&value["models"]))
            .unwrap_or_default();
            let _ = std::fs::remove_dir_all(folder);
            models
        }
    };
    Ok(models)
}

pub(super) fn list(id: ProviderId) -> Result<Vec<Model>, String> {
    let env = environment::get(false);
    let cli = locate(id, &env, &AtomicBool::new(false)).ok_or("The CLI isn't installed.")?;
    let models = read(id, &env, &cli)?;
    if models.is_empty() {
        return Err("The CLI didn't list any models. Check its sign-in, then try again.".into());
    }
    Ok(models)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(model: &Model) -> Vec<(&str, Option<&str>)> {
        model
            .efforts
            .iter()
            .map(|effort| (effort.id.as_str(), effort.model_id.as_deref()))
            .collect()
    }

    #[test]
    fn joins_the_efforts_of_cursor_models() {
        let models = parse_list(
            "Available models\n\nauto - Auto (default)\n\
             gpt-5.3-codex-low - Codex 5.3 Low\ngpt-5.3-codex - Codex 5.3\n\
             gpt-5.5-none-fast - GPT-5.5 None Fast\ngpt-5.5-medium-fast - GPT-5.5 Fast\n\
             gpt-5.5-extra-high-fast - GPT-5.5 Extra High Fast\u{200b}\n\
             claude-4.6-opus-low-thinking - Claude Opus 4.6 1M Low Thinking\n\
             claude-4.6-opus-high-thinking - Claude Opus 4.6 1M Thinking\n\
             claude-fable-5-thinking-low - Claude Fable 5 1M Low Thinking (NO ZDR)\n\
             claude-fable-5-thinking-max - Claude Fable 5 1M Max Thinking (NO ZDR)\n\
             kimi-k2.7-code - Kimi K2.7 Code\n\n\
             Tip: use --model <id> (or /model <id> in interactive mode) to switch.",
        );
        let names: Vec<_> = models.iter().map(|model| model.name.as_str()).collect();
        assert_eq!(
            names,
            [
                "Auto",
                "Codex 5.3",
                "GPT-5.5 Fast",
                "Claude Opus 4.6 1M Thinking",
                "Claude Fable 5 1M Thinking",
                "Kimi K2.7 Code"
            ]
        );
        assert!(models[0].is_default && models[0].efforts.is_empty());
        assert_eq!(
            ids(&models[1]),
            [
                ("low", Some("gpt-5.3-codex-low")),
                ("medium", Some("gpt-5.3-codex"))
            ]
        );
        assert_eq!(
            ids(&models[2]),
            [
                ("none", Some("gpt-5.5-none-fast")),
                ("medium", Some("gpt-5.5-medium-fast")),
                ("xhigh", Some("gpt-5.5-extra-high-fast"))
            ]
        );
        assert_eq!(models[2].default_effort.as_deref(), Some("medium"));
        assert_eq!(models[3].default_effort.as_deref(), Some("high"));
        assert_eq!(models[4].note.as_deref(), Some("No zero data retention"));
    }

    #[test]
    fn reads_antigravity_and_grok_listings() {
        let models = parse_list(
            "gemini-4-neon-xhigh           Gemini Neon (XHigh)\n\
             gemini-4-neon-low             Gemini Neon (Low)\n\
             gemini-pro-orchestrator       Orchestrator (Carbon)\n",
        );
        assert_eq!(models[0].name, "Gemini Neon");
        assert_eq!(
            ids(&models[0]),
            [
                ("low", Some("gemini-4-neon-low")),
                ("xhigh", Some("gemini-4-neon-xhigh"))
            ]
        );
        assert_eq!(models[1].name, "Orchestrator (Carbon)");

        let grok = parse_list(
            "You are not authenticated.\n\nDefault model: grok-4.6\n\nAvailable models:\n  * grok-4.6 (default)\n  - grok-4.5\n",
        );
        assert_eq!(grok.len(), 2);
        assert!(grok[0].is_default && !grok[1].is_default);
    }

    #[test]
    fn keeps_every_effort_out_of_the_name() {
        let models = parse_list(
            "gpt-9-low - GPT 9 Low\ngpt-9-ultra - GPT 9 Ultra\ngpt-9-persistent - GPT 9 Persistent\n",
        );
        assert_eq!(models[0].name, "GPT 9");
        assert_eq!(models[0].default_effort, None);
    }

    #[test]
    fn reads_protocol_replies() {
        let codex = parse_codex(&json!({"data":[
            {"model":"gpt-a","displayName":"GPT A","hidden":false,"isDefault":true,
             "defaultReasoningEffort":"low",
             "supportedReasoningEfforts":[{"reasoningEffort":"low"},{"reasoningEffort":"xhigh"}]},
            {"model":"gpt-b","hidden":true}
        ]}));
        assert_eq!(codex.len(), 1);
        assert_eq!(codex[0].efforts[1].label, "Extra high");

        let claude = parse_claude(&json!({"response":{"models":[
            {"value":"default","resolvedModel":"opus-x","displayName":"Default (recommended)"},
            {"value":"opus","resolvedModel":"opus-x","displayName":"Opus","supportedEffortLevels":["low","max"]},
            {"value":"haiku","resolvedModel":"haiku-x","displayName":"Haiku"}
        ]}}));
        assert_eq!(claude.len(), 2);
        assert!(claude[0].is_default && claude[0].id == "opus");
        assert!(claude[1].efforts.is_empty());

        let acp = parse_acp(&json!({"currentModelId":"g","availableModels":[
            {"modelId":"g","name":"G","_meta":{"reasoningEfforts":[
                {"value":"high","default":true},{"value":"low","default":false}]}}
        ]}));
        assert!(acp[0].is_default);
        assert_eq!(acp[0].efforts[0].id, "low");
        assert_eq!(acp[0].default_effort.as_deref(), Some("high"));
        assert!(parse_acp(&Value::Null).is_empty());
    }

    #[test]
    #[ignore]
    fn live_models() {
        for provider in &super::super::PROVIDERS {
            match list(provider.id) {
                Ok(models) => {
                    let mut ids: Vec<_> = models
                        .iter()
                        .flat_map(|model| {
                            let efforts = model.efforts.iter().filter_map(|e| e.model_id.clone());
                            let own = efforts.clone().next().is_none().then(|| model.id.clone());
                            efforts.chain(own)
                        })
                        .collect();
                    let total = ids.len();
                    ids.sort();
                    ids.dedup();
                    assert_eq!(ids.len(), total, "a model id is listed twice");
                    println!("{:?}: {} models, {total} ids", provider.id, models.len());
                    // Two ids must never compete for one effort of a model.
                    for model in &models {
                        let mut levels: Vec<_> = model.efforts.iter().map(|e| &e.id).collect();
                        levels.dedup();
                        assert_eq!(levels.len(), model.efforts.len(), "{}", model.id);
                    }
                    for model in models {
                        let efforts: Vec<_> = model.efforts.iter().map(|e| &e.id).collect();
                        println!(
                            "  {} | {} | default={} {:?} {:?}",
                            model.id, model.name, model.is_default, model.default_effort, efforts
                        );
                    }
                }
                Err(error) => println!("{:?}: {error}", provider.id),
            }
        }
    }
}
