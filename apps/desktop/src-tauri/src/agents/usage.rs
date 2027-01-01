// Grok Build's limit adapted from T3 Code, Copyright (c) 2026 T3 Tools Inc.
// SPDX-License-Identifier: MIT. See THIRD_PARTY_NOTICES.
//! Reads how much of its plan's limits an account has used, from the CLI.
use super::{
    ProviderId, keys,
    locate::{Flavor, locate},
    probe,
};
use crate::cli::process;
use serde::Serialize;
use serde_json::{Value, json};
use std::{path::Path, process::Command, sync::atomic::AtomicBool, time::Duration};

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

/// Cursor's dashboard answers in milliseconds, as a number or a string.
fn millis(value: &Value) -> Option<i64> {
    value
        .as_i64()
        .or_else(|| value.as_str()?.parse().ok())
        .filter(|millis| *millis > 0)
}

/// Grok Build's plan is one billing window (a week, for now) with an overall
/// share, and separate shares for Auto and API models when they differ from it.
fn parse_cursor(value: &Value) -> Option<Vec<UsageLimit>> {
    let plan = value.get("planUsage")?;
    let start = millis(&value["billingCycleStart"]);
    let end = millis(&value["billingCycleEnd"]);
    let window_minutes = start
        .zip(end)
        .map(|(start, end)| (end - start) / 60_000)
        .filter(|minutes| *minutes > 0);
    // Percents may come as numbers or, like the times, as strings.
    let percent = |value: &Value| value.as_f64().or_else(|| value.as_str()?.parse().ok());
    let total = percent(&plan["totalPercentUsed"]);
    let limit = |used_percent, scope: Option<&str>| UsageLimit {
        scope: scope.map(str::to_owned),
        window_minutes,
        used_percent,
        resets_at: end.map(ResetsAt::Millis),
    };
    let mut limits: Vec<_> = total.map(|used| limit(used, None)).into_iter().collect();
    for (key, scope) in [("autoPercentUsed", "Auto"), ("apiPercentUsed", "API")] {
        if let Some(used) = percent(&plan[key])
            && total.is_none_or(|total| (total - used).abs() >= 0.5)
        {
            limits.push(limit(used, Some(scope)));
        }
    }
    // Without a percent we know, the reply isn't one we can read, which isn't
    // the same as a plan without limits.
    (!limits.is_empty()).then_some(limits)
}

/// Cursor's dashboard, the only place `cursor-agent` and Grok Build 2.x read
/// their plan's usage from: neither has a command or protocol method for it.
const CURSOR_USAGE_URL: &str =
    "https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage";

/// The CLIs' own sign-ins. The one exception to never touching a CLI's
/// credentials (FR-AG-3): read for this request, never kept, logged or sent
/// anywhere else.
///
/// Grok Build 2.x keeps its session in its own `auth.json` and refreshes it
/// there, so the keychain copy `cursor-agent` left behind goes stale.
fn grok_session_token(grok_home: &Path) -> Option<String> {
    let text = std::fs::read_to_string(grok_home.join("auth.json")).ok()?;
    session_key(&serde_json::from_str(&text).ok()?)
}

fn session_key(auth: &Value) -> Option<String> {
    let key = auth["cursor::session"]["key"].as_str()?.trim();
    (!key.is_empty()).then(|| key.to_owned())
}

/// `cursor-agent`'s sign-in, from the login keychain.
fn keychain_token(cancel: &AtomicBool) -> Option<String> {
    // Only macOS keeps it in a keychain `security` can read.
    if !cfg!(target_os = "macos") {
        return None;
    }
    let mut command = Command::new("/usr/bin/security");
    command.args([
        "find-generic-password",
        "-s",
        "cursor-access-token",
        "-a",
        "cursor-user",
        "-w",
    ]);
    let capture = process::run(command, Duration::from_secs(10), cancel, None, |_, _, _| {
        false
    })?;
    if !capture.success() {
        return None;
    }
    let token = String::from_utf8(capture.stdout).ok()?.trim().to_owned();
    (!token.is_empty()).then_some(token)
}

/// Asks the dashboard with each sign-in in turn, since one may have expired.
/// `None` when this Grok Build has no Cursor sign-in to read it with.
fn read_cursor(
    flavor: Flavor,
    grok_home: &Path,
    cancel: &AtomicBool,
) -> Result<Option<Vec<UsageLimit>>, String> {
    let mut tokens = Vec::new();
    if flavor == Flavor::Current {
        tokens.extend(grok_session_token(grok_home));
    }
    tokens.extend(keychain_token(cancel).filter(|token| !tokens.contains(token)));
    if tokens.is_empty() {
        return Ok(None);
    }
    let unread = || "Grok Build didn't report its limits. Check its sign-in.".to_owned();
    let client = reqwest::blocking::Client::builder()
        .user_agent("rcode")
        .timeout(Duration::from_secs(10))
        // The token goes to this one URL and nowhere else, not even a redirect.
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| unread())?;
    for token in tokens {
        let reply = client
            .post(CURSOR_USAGE_URL)
            .bearer_auth(token)
            .header("connect-protocol-version", "1")
            .header("x-cursor-client-type", "cli")
            .json(&json!({}))
            .send()
            .and_then(|response| response.error_for_status())
            .and_then(|response| response.json::<Value>());
        if let Some(limits) = reply.ok().as_ref().and_then(parse_cursor) {
            return Ok(Some(limits));
        }
    }
    Err(unread())
}

type Parse = fn(&Value) -> Option<Vec<UsageLimit>>;

/// Returns the account's limits, or `None` for a CLI that doesn't report them.
/// An account without limits, such as an API key, has an empty list.
pub(super) fn read(id: ProviderId) -> Result<Option<Vec<UsageLimit>>, String> {
    let env = keys::environment(id, false);
    let (request, parse): (_, Parse) = match id {
        ProviderId::Openai => (
            (
                "account/rateLimits/read",
                json!({"excludeResetCreditDetails": true}),
            ),
            parse_codex,
        ),
        ProviderId::Claude => (("get_usage", json!({})), parse_claude),
        // The plan isn't what pays for it then.
        ProviderId::Grok if env.has_keys() => return Ok(Some(Vec::new())),
        ProviderId::Grok => {
            let cancel = AtomicBool::new(false);
            let cli = locate(id, &env, &cancel).ok_or("The CLI isn't installed.")?;
            // Grok's own 1.x signs in to x.ai, not Cursor, and can't report it outside its TUI.
            if cli.flavor == Flavor::LegacyGrok {
                return Ok(None);
            }
            let grok_home = env.data_home("GROK_HOME", ".grok");
            return read_cursor(cli.flavor, &grok_home, &cancel);
        }
        _ => return Ok(None),
    };
    if env.has_keys() {
        return Ok(Some(Vec::new()));
    }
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
    fn reads_grok_build_weekly_limit() {
        let limits = parse_cursor(&json!({
            "billingCycleStart": "1797365874796",
            "billingCycleEnd": "1797970674796",
            "planUsage": {"autoPercentUsed": 22.38, "totalPercentUsed": 22.38}
        }))
        .unwrap();
        // Auto matches the total, so it isn't listed twice.
        assert_eq!(
            limits,
            vec![UsageLimit {
                scope: None,
                window_minutes: Some(WEEK_MINUTES),
                used_percent: 22.38,
                resets_at: Some(ResetsAt::Millis(1_797_970_674_796)),
            }]
        );
    }

    #[test]
    fn lists_grok_build_model_shares_that_differ() {
        let limits = parse_cursor(&json!({
            "billingCycleStart": 1_797_365_874_796_i64,
            "billingCycleEnd": 1_797_970_674_796_i64,
            "planUsage": {"totalPercentUsed": 40, "autoPercentUsed": 10, "apiPercentUsed": 60}
        }))
        .unwrap();
        let scopes: Vec<_> = limits.iter().map(|limit| limit.scope.as_deref()).collect();
        assert_eq!(scopes, [None, Some("Auto"), Some("API")]);
    }

    #[test]
    fn grok_build_without_plan_usage_is_unread() {
        assert_eq!(parse_cursor(&json!({"enabled": false})), None);
        assert_eq!(parse_cursor(&json!({"planUsage": {}})), None);
        let strings = parse_cursor(&json!({"planUsage": {"totalPercentUsed": "12.5"}})).unwrap();
        assert_eq!(strings[0].used_percent, 12.5);
        let limits = parse_cursor(&json!({"planUsage": {"totalPercentUsed": 5}})).unwrap();
        assert_eq!(limits[0].window_minutes, None);
        assert_eq!(limits[0].resets_at, None);
    }

    #[test]
    fn reads_grok_build_session_key() {
        let auth = json!({"cursor::session": {"key": " abc ", "auth_mode": "oidc"}});
        assert_eq!(session_key(&auth).as_deref(), Some("abc"));
        assert_eq!(session_key(&json!({"cursor::session": {"key": ""}})), None);
        assert_eq!(session_key(&json!({})), None);
    }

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
