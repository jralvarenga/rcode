//! Reads how much of its plan's limits an account has used, from the CLI.
use super::{ProviderId, environment, locate::locate, probe};
use serde::Serialize;
use serde_json::{Value, json};
use std::{sync::atomic::AtomicBool, time::Duration};

const TIMEOUT: Duration = Duration::from_secs(30);
const SESSION_MINUTES: i64 = 5 * 60;
const WEEK_MINUTES: i64 = 7 * 24 * 60;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(untagged)]
enum ResetsAt {
    Millis(i64),
    Iso(String),
}

/// One limit of a plan, such as five hours or a week.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageLimit {
    /// What the limit covers when it isn't the whole plan, such as one model.
    scope: Option<String>,
    window_minutes: Option<i64>,
    used_percent: f64,
    resets_at: Option<ResetsAt>,
}

fn codex_limits(snapshot: &Value, scope: Option<&str>) -> Vec<UsageLimit> {
    ["primary", "secondary"]
        .iter()
        .filter_map(|key| {
            let window = &snapshot[*key];
            Some(UsageLimit {
                scope: scope.map(str::to_owned),
                window_minutes: window["windowDurationMins"].as_i64(),
                used_percent: window["usedPercent"].as_f64()?,
                resets_at: window["resetsAt"]
                    .as_i64()
                    .map(|seconds| ResetsAt::Millis(seconds * 1000)),
            })
        })
        .collect()
}

/// The plan's own limits come first, then the ones with a separate quota.
/// `None` when the reply isn't one we know, which isn't the same as no limits.
fn parse_codex(value: &Value) -> Option<Vec<UsageLimit>> {
    let main = value.get("rateLimits")?;
    let mut limits = codex_limits(main, None);
    if let Some(others) = value["rateLimitsByLimitId"].as_object() {
        for (id, snapshot) in others {
            if main["limitId"] != **id {
                let name = snapshot["limitName"].as_str().unwrap_or(id);
                limits.extend(codex_limits(snapshot, Some(name)));
            }
        }
    }
    Some(limits)
}

fn parse_claude(value: &Value) -> Option<Vec<UsageLimit>> {
    let response = &value["response"];
    if response["rate_limits_available"] == false || response.get("rate_limits")?.is_null() {
        return Some(Vec::new());
    }
    let limits = response["rate_limits"]["limits"].as_array()?;
    limits
        .iter()
        .map(|limit| {
            let scope = &limit["scope"];
            Some(UsageLimit {
                scope: scope["model"]["display_name"]
                    .as_str()
                    .or_else(|| scope["display_name"].as_str())
                    .or_else(|| scope.as_str())
                    .map(str::to_owned),
                window_minutes: match limit["group"].as_str() {
                    Some("session") => Some(SESSION_MINUTES),
                    Some("weekly") => Some(WEEK_MINUTES),
                    _ => None,
                },
                used_percent: limit["percent"].as_f64()?,
                resets_at: limit["resets_at"]
                    .as_str()
                    .map(|date| ResetsAt::Iso(date.to_owned())),
            })
        })
        // One that doesn't fit would go missing without a word.
        .collect()
}

type Parse = fn(&Value) -> Option<Vec<UsageLimit>>;

/// Returns the account's limits, or `None` for a CLI that doesn't report them.
/// An account without limits, such as an API key, has an empty list.
pub(super) fn read(id: ProviderId) -> Result<Option<Vec<UsageLimit>>, String> {
    let (request, parse): (_, Parse) = match id {
        ProviderId::Openai => (
            (
                "account/rateLimits/read",
                json!({"excludeResetCreditDetails": true}),
            ),
            parse_codex,
        ),
        ProviderId::Claude => (("get_usage", json!({})), parse_claude),
        ProviderId::Grok | ProviderId::Antigravity | ProviderId::Gemini => return Ok(None),
    };
    let env = environment::get(false);
    let cancel = AtomicBool::new(false);
    let cli = locate(id, &env, &cancel).ok_or("The CLI isn't installed.")?;
    probe::exchange(id, &env, &cli, Some(request), TIMEOUT, &cancel)
        .and_then(|value| parse(&value))
        .map(Some)
        .ok_or_else(|| "The CLI didn't report its limits. Check its sign-in or update it.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_codex_limits() {
        let main = json!({"limitId":"codex","limitName":null,
            "primary":{"usedPercent":25,"windowDurationMins":300,"resetsAt":1_797_905_743},
            "secondary":null});
        let limits = parse_codex(&json!({
            "rateLimits": main,
            "rateLimitsByLimitId": {
                "codex": main,
                "other": {"limitId":"other","limitName":"Spark",
                    "primary":{"usedPercent":5,"windowDurationMins":10080,"resetsAt":null}}
            }
        }))
        .unwrap();
        assert_eq!(limits.len(), 2);
        assert_eq!(limits[0].scope, None);
        assert_eq!(limits[0].window_minutes, Some(300));
        assert_eq!(
            limits[0].resets_at,
            Some(ResetsAt::Millis(1_797_905_743_000))
        );
        assert_eq!(limits[1].scope.as_deref(), Some("Spark"));
        assert_eq!(parse_codex(&json!({"rateLimits": null})), Some(vec![]));
        assert_eq!(parse_codex(&json!({})), None);
    }

    #[test]
    fn reads_claude_limits() {
        let limits = parse_claude(&json!({"response":{"rate_limits":{"limits":[
            {"group":"session","percent":38,"resets_at":"2026-12-22T02:10:00+00:00","scope":null},
            {"group":"weekly","percent":15,"resets_at":null,"scope":{"model":{"display_name":"Opus"}}}
        ]}}}))
        .unwrap();
        assert_eq!(limits[0].window_minutes, Some(SESSION_MINUTES));
        assert_eq!(
            limits[0].resets_at,
            Some(ResetsAt::Iso("2026-12-22T02:10:00+00:00".into()))
        );
        assert_eq!(limits[1].window_minutes, Some(WEEK_MINUTES));
        assert_eq!(limits[1].scope.as_deref(), Some("Opus"));
        let api_key = json!({"response":{"rate_limits_available":false,"rate_limits":null}});
        assert_eq!(parse_claude(&api_key), Some(vec![]));
        assert_eq!(parse_claude(&json!({"response":{}})), None);
        let odd = json!({"response":{"rate_limits":{"limits":[{"group":"session"}]}}});
        assert_eq!(parse_claude(&odd), None);
    }

    #[test]
    #[ignore]
    fn live_usage() {
        for provider in &super::super::PROVIDERS {
            println!("{:?}: {:?}", provider.id, read(provider.id));
        }
    }
}
