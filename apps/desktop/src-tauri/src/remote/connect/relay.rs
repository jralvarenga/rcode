//! What rcode asks T3's relay: to link this computer, to let its tunnel go,
//! to recover it, and for the relay's newer keys.
//!
//! Adapted from T3 Code's `apps/server/src/cloud/{CloudLink,relayResponse,
//! managedTunnelStartup,CloudMintKeys}.ts` (MIT).
use super::http::{Answer, client, send};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::time::Duration;

const SHORT: Duration = Duration::from_secs(10);
const LINKING: Duration = Duration::from_secs(120);
const KEYS: Duration = Duration::from_secs(3);
const LONGEST_RETRY_AFTER_MS: i64 = 15 * 60 * 1000;

/// Why the relay didn't do it. None of them quotes what the relay sent.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RelayError {
    /// The sign-in or the credential is no longer accepted.
    Unauthorized,
    /// Refused, with the number of computers the account may link when that
    /// is why.
    Forbidden { max_tunnels: Option<u64> },
    /// Refused for good, as asked.
    Rejected,
    /// Not now. Try again, after the wait the relay asked for when it did.
    Unavailable { retry_after_ms: Option<i64> },
}

impl RelayError {
    pub fn describe(&self) -> String {
        match self {
            Self::Unauthorized => "T3 didn't accept the sign-in.".into(),
            Self::Forbidden {
                max_tunnels: Some(most),
            } => format!("Your T3 Code account already has {most} computers linked."),
            Self::Forbidden { max_tunnels: None } => "T3 refused to link this computer.".into(),
            Self::Rejected => "T3 refused the request.".into(),
            Self::Unavailable { .. } => "T3's service couldn't be reached.".into(),
        }
    }
}

/// How the tunnel reaches T3's service.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Runtime {
    pub provider_kind: String,
    pub connector_token: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tunnel_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tunnel_name: Option<String>,
}

/// What linking gives.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Linked {
    pub cloud_user_id: String,
    pub environment_id: String,
    #[serde(default)]
    pub endpoint: Value,
    #[serde(default)]
    pub endpoint_runtime: Option<Runtime>,
    pub relay_issuer: String,
    pub environment_credential: String,
    pub cloud_mint_public_key: String,
}

/// Whether the relay still knows the tunnel.
#[derive(Debug, PartialEq, Eq)]
pub enum Registration {
    Ready,
    RecoveryRequired,
}

pub struct Relay<'a> {
    pub url: &'a str,
}

impl Relay<'_> {
    pub(super) fn at(&self, path: &str) -> String {
        format!("{}{path}", self.url.trim_end_matches('/'))
    }

    pub async fn challenge(&self, user_token: &str) -> Result<String, RelayError> {
        let request = client()
            .post(self.at("/v1/client/environment-link-challenges"))
            .bearer_auth(user_token)
            .json(&flags(json!({})));
        let body = expect(send(request, SHORT).await)?;
        body["challenge"]
            .as_str()
            .filter(|challenge| !challenge.is_empty())
            .map(str::to_owned)
            .ok_or(RelayError::Unavailable {
                retry_after_ms: None,
            })
    }

    pub async fn link(&self, user_token: &str, proof: &str) -> Result<Linked, RelayError> {
        let request = client()
            .post(self.at("/v1/client/environment-links"))
            .bearer_auth(user_token)
            .json(&flags(json!({ "proof": proof })));
        let body = expect(send(request, LINKING).await)?;
        if body["ok"] != true {
            return Err(RelayError::Rejected);
        }
        serde_json::from_value(body).map_err(|_| RelayError::Unavailable {
            retry_after_ms: None,
        })
    }

    pub async fn unlink(&self, user_token: &str, environment_id: &str) -> Result<(), RelayError> {
        let path = format!("/v1/client/environment-links/{}", segment(environment_id));
        let request = client().delete(self.at(&path)).bearer_auth(user_token);
        expect(send(request, SHORT).await).map(|_| ())
    }

    /// Lets the tunnel go, so the account doesn't count it while rcode is
    /// closed. `false` means the relay kept it.
    pub async fn release(
        &self,
        user_token: &str,
        environment_id: &str,
        limit: Duration,
    ) -> Result<bool, RelayError> {
        let path = format!(
            "/v1/client/environment-links/{}/tunnel",
            segment(environment_id)
        );
        let request = client().delete(self.at(&path)).bearer_auth(user_token);
        let body = expect(send(request, limit).await)?;
        Ok(body["ok"] != false)
    }

    pub async fn register(
        &self,
        credential: &str,
        environment_id: &str,
        body: Value,
    ) -> Result<Registration, RelayError> {
        let path = format!(
            "/v1/environments/{}/tunnel/recovery",
            segment(environment_id)
        );
        let request = client()
            .post(self.at(&path))
            .bearer_auth(credential)
            .json(&body);
        let body = expect(send(request, SHORT).await)?;
        match body["status"].as_str() {
            Some("ready") => Ok(Registration::Ready),
            Some("recovery_required") => Ok(Registration::RecoveryRequired),
            _ => Err(RelayError::Unavailable {
                retry_after_ms: None,
            }),
        }
    }

    pub async fn recover(
        &self,
        credential: &str,
        environment_id: &str,
        body: Value,
    ) -> Result<(Value, Runtime), RelayError> {
        let path = format!("/v1/environments/{}/tunnel", segment(environment_id));
        let request = client()
            .post(self.at(&path))
            .bearer_auth(credential)
            .json(&body);
        let mut body = expect(send(request, LINKING).await)?;
        let runtime = serde_json::from_value(body["endpointRuntime"].take()).map_err(|_| {
            RelayError::Unavailable {
                retry_after_ms: None,
            }
        })?;
        Ok((body["endpoint"].take(), runtime))
    }

    /// Manifests after `generation`. None when the relay has no list.
    pub async fn mint_keys(&self, generation: u64) -> Result<Vec<Value>, RelayError> {
        let request = client().get(self.at(&format!("/v1/cloud-mint-keys?after={generation}")));
        let answer = send(request, KEYS).await;
        if answer.as_ref().is_some_and(|answer| answer.status == 404) {
            return Ok(Vec::new());
        }
        let body = expect(answer)?;
        Ok(body["manifests"].as_array().cloned().unwrap_or_default())
    }

    /// Says which keys this computer can check, and gets the manifests that
    /// retire the old one, and when to say it again.
    pub async fn readiness(
        &self,
        credential: &str,
        environment_id: &str,
        generation: u64,
        keys: &[String],
    ) -> Result<(Vec<Value>, Option<i64>), RelayError> {
        let path = format!(
            "/v1/environments/{}/mint-key-readiness",
            segment(environment_id)
        );
        let request = client()
            .post(self.at(&path))
            .bearer_auth(credential)
            .json(&json!({ "generation": generation, "keys": keys }));
        let body = expect(send(request, KEYS).await)?;
        Ok((
            body["manifests"].as_array().cloned().unwrap_or_default(),
            body["retryAfterSeconds"].as_i64(),
        ))
    }
}

fn flags(mut body: Value) -> Value {
    body["notificationsEnabled"] = true.into();
    body["liveActivitiesEnabled"] = true.into();
    body["managedTunnelsEnabled"] = true.into();
    body
}

/// An id inside a path, where only these characters can't change it.
pub(super) fn segment(id: &str) -> String {
    id.chars()
        .map(|letter| {
            if letter.is_ascii_alphanumeric() || "-_.~".contains(letter) {
                letter.to_string()
            } else {
                format!("%{:02X}", letter as u32 & 0xff)
            }
        })
        .collect()
}

fn expect(answer: Option<Answer>) -> Result<Value, RelayError> {
    let answer = answer.ok_or(RelayError::Unavailable {
        retry_after_ms: None,
    })?;
    classify(&answer, super::now_ms()).map(|()| answer.body)
}

/// Sorts an answer as T3 Code does.
pub fn classify(answer: &Answer, now: i64) -> Result<(), RelayError> {
    let status = answer.status;
    if (200..300).contains(&status) {
        return Ok(());
    }
    let tag = answer.body["_tag"].as_str().unwrap_or_default();
    match status {
        401 if tag == "RelayEnvironmentLinkProofExpiredError" => Err(RelayError::Unavailable {
            retry_after_ms: None,
        }),
        401 => Err(RelayError::Unauthorized),
        403 => Err(RelayError::Forbidden {
            max_tunnels: (tag == "RelayEnvironmentLinkLimitExceededError")
                .then(|| answer.body["maxTunnels"].as_u64())
                .flatten(),
        }),
        400..=499 if status != 408 && status != 429 => Err(RelayError::Rejected),
        _ => Err(RelayError::Unavailable {
            retry_after_ms: answer
                .retry_after
                .as_deref()
                .and_then(|value| retry_after(value, now)),
        }),
    }
}

/// Seconds or an HTTP date, up to 15 minutes.
fn retry_after(value: &str, now: i64) -> Option<i64> {
    let value = value.trim();
    let wait = if !value.is_empty() && value.bytes().all(|byte| byte.is_ascii_digit()) {
        value.parse::<i64>().ok()?.saturating_mul(1000)
    } else {
        chrono::DateTime::parse_from_rfc2822(value)
            .ok()?
            .timestamp_millis()
            - now
    };
    (wait > 0).then(|| wait.min(LONGEST_RETRY_AFTER_MS))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answer(status: u16, body: Value, retry_after: Option<&str>) -> Answer {
        Answer {
            status,
            retry_after: retry_after.map(str::to_owned),
            body,
        }
    }

    #[test]
    fn sorts_answers_as_t3_code_does() {
        let check = |status, body, retry| classify(&answer(status, body, retry), 0);
        assert_eq!(check(200, Value::Null, None), Ok(()));
        assert_eq!(check(401, Value::Null, None), Err(RelayError::Unauthorized));
        assert_eq!(
            check(
                401,
                json!({ "_tag": "RelayEnvironmentLinkProofExpiredError" }),
                None
            ),
            Err(RelayError::Unavailable {
                retry_after_ms: None
            })
        );
        assert_eq!(
            check(
                403,
                json!({ "_tag": "RelayEnvironmentLinkLimitExceededError", "maxTunnels": 3 }),
                None
            ),
            Err(RelayError::Forbidden {
                max_tunnels: Some(3)
            })
        );
        assert_eq!(check(404, Value::Null, None), Err(RelayError::Rejected));
        assert_eq!(
            check(429, Value::Null, Some("30")),
            Err(RelayError::Unavailable {
                retry_after_ms: Some(30_000)
            })
        );
        assert_eq!(
            check(503, Value::Null, Some("99999")),
            Err(RelayError::Unavailable {
                retry_after_ms: Some(LONGEST_RETRY_AFTER_MS)
            })
        );
        assert_eq!(
            classify(
                &answer(503, Value::Null, Some("Thu, 01 Jan 1970 00:01:00 GMT")),
                0
            ),
            Err(RelayError::Unavailable {
                retry_after_ms: Some(60_000)
            })
        );
    }

    #[test]
    fn keeps_an_id_inside_its_path() {
        assert_eq!(segment("rcode-a_b"), "rcode-a_b");
        assert_eq!(segment("../x"), "..%2Fx");
    }

    #[test]
    fn tells_no_secret_in_its_reasons() {
        let reason = RelayError::Forbidden {
            max_tunnels: Some(2),
        }
        .describe();
        assert_eq!(
            reason,
            "Your T3 Code account already has 2 computers linked."
        );
    }
}
