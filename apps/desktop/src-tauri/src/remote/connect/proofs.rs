//! What T3's relay asks this computer, signed with its mint key, and what
//! rcode answers, signed with its own: whether it's online, and a one-time
//! credential for an app that wants to connect.
//!
//! Adapted from T3 Code's `apps/server/src/cloud/CloudLink.ts` (MIT).
use super::jose::{self, EnvironmentKey, RelayKey};
use super::mint_keys::normalize_issuer;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;

pub const HEALTH_REQUEST: &str = "t3-cloud-health+jwt";
pub const MINT_REQUEST: &str = "t3-cloud-mint+jwt";
const HEALTH_ANSWER: &str = "t3-env-health+jwt";
const MINT_ANSWER: &str = "t3-env-mint+jwt";
pub const LINK_PROOF: &str = "t3-env-link+jwt";
pub const RECOVERY_PROOF: &str = "t3-env-managed-tunnel-recovery+jwt";
/// How long a request may be valid, and how far clocks may differ.
const LONGEST_LIFE_SECONDS: i64 = 300;
const TOLERANCE_SECONDS: i64 = 60;
/// Longer than any request lives, so one used once can't come back.
const KEEP_MARKS_MS: i64 = 24 * 60 * 60 * 1000;
const MOST_MARKS: usize = 20_000;

/// Who this link is between.
pub struct Parties<'a> {
    pub environment_id: &'a str,
    pub cloud_user_id: &'a str,
    pub issuer: &'a str,
}

/// Checks a request from the relay that `key` signed, and its claims.
/// `None` means it's refused. Replays are found apart, with `Marks`.
pub fn check(
    token: &str,
    key: &RelayKey,
    typ: &str,
    parties: &Parties,
    now_seconds: i64,
) -> Option<Value> {
    let verified = jose::verify(token, key)?;
    if verified.header["typ"] != typ {
        return None;
    }
    let claims = verified.claims;
    let audience = format!("t3-env:{}", parties.environment_id);
    let has_audience = match &claims["aud"] {
        Value::String(aud) => *aud == audience,
        Value::Array(auds) => auds.iter().any(|aud| *aud == audience),
        _ => false,
    };
    let (Some(iat), Some(exp)) = (claims["iat"].as_i64(), claims["exp"].as_i64()) else {
        return None;
    };
    let scope = match typ {
        HEALTH_REQUEST => "environment:status",
        MINT_REQUEST => "environment:connect",
        _ => return None,
    };
    let is_valid = claims["iss"].as_str() == Some(normalize_issuer(parties.issuer).as_str())
        && has_audience
        && claims["sub"].as_str() == Some(parties.cloud_user_id)
        && claims["environmentId"].as_str() == Some(parties.environment_id)
        && text(&claims["jti"]).is_some()
        && text(&claims["nonce"]).is_some()
        && claims["scope"] == json!([scope])
        && exp > iat
        && exp - iat <= LONGEST_LIFE_SECONDS
        && iat <= now_seconds + TOLERANCE_SECONDS
        && now_seconds - iat <= LONGEST_LIFE_SECONDS + TOLERANCE_SECONDS
        && now_seconds < exp + TOLERANCE_SECONDS
        && claims["nbf"]
            .as_i64()
            .is_none_or(|nbf| nbf <= now_seconds + TOLERANCE_SECONDS);
    if !is_valid {
        return None;
    }
    if typ == MINT_REQUEST {
        let thumbprint = text(&claims["clientProofKeyThumbprint"])?;
        if claims["cnf"]["jkt"].as_str() != Some(thumbprint) {
            return None;
        }
        if claims.get("deviceId").is_some_and(|id| text(id).is_none()) {
            return None;
        }
    }
    Some(claims)
}

fn text(value: &Value) -> Option<&str> {
    value
        .as_str()
        .map(str::trim)
        .filter(|text| !text.is_empty())
}

/// Hashes of what was used once, until it couldn't be used anyway.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Marks(HashMap<String, i64>);

impl Marks {
    /// Uses up every one of `values` together, or none when any was used.
    pub fn take(&mut self, values: &[String], now: i64) -> bool {
        self.0.retain(|_, until| *until > now);
        let hashes: Vec<String> = values.iter().map(|value| jose::sha256(value)).collect();
        if hashes.iter().any(|hash| self.0.contains_key(hash)) {
            return false;
        }
        // A flood can't grow the file without end. The oldest go first.
        while self.0.len() + hashes.len() > MOST_MARKS {
            let Some(oldest) = self
                .0
                .iter()
                .min_by_key(|(_, until)| **until)
                .map(|(hash, _)| hash.clone())
            else {
                break;
            };
            self.0.remove(&oldest);
        }
        for hash in hashes {
            self.0.insert(hash, now + KEEP_MARKS_MS);
        }
        true
    }

    /// Marks a DPoP proof, which lives only as long as its time window.
    pub fn take_for(&mut self, value: &str, keep_ms: i64, now: i64) -> bool {
        self.0.retain(|_, until| *until > now);
        let hash = jose::sha256(value);
        if self.0.contains_key(&hash) {
            return false;
        }
        self.0.insert(hash, now + keep_ms);
        true
    }
}

/// The marks of one request: its `jti` and its nonce.
pub fn request_marks(kind: &str, claims: &Value) -> Vec<String> {
    vec![
        format!("{kind}-jti:{}", claims["jti"].as_str().unwrap_or_default()),
        format!(
            "{kind}-nonce:{}",
            claims["nonce"].as_str().unwrap_or_default()
        ),
    ]
}

/// The answer to a health check.
pub fn health_answer(
    key: &EnvironmentKey,
    parties: &Parties,
    nonce: &str,
    descriptor: &Value,
    checked_at: &str,
    now_seconds: i64,
) -> Result<Value, String> {
    let proof = key.sign(
        HEALTH_ANSWER,
        &json!({
            "iss": format!("t3-env:{}", parties.environment_id),
            "aud": normalize_issuer(parties.issuer),
            "sub": parties.environment_id,
            "jti": jose::uuid()?,
            "iat": now_seconds,
            "exp": now_seconds + 5 * 60,
            "environmentId": parties.environment_id,
            "requestNonce": nonce,
            "status": "online",
            "descriptor": descriptor,
            "checkedAt": checked_at,
        }),
    );
    Ok(json!({
        "environmentId": parties.environment_id,
        "status": "online",
        "descriptor": descriptor,
        "checkedAt": checked_at,
        "proof": proof,
    }))
}

/// The answer that carries a credential to the app.
pub struct Minted<'a> {
    pub credential: &'a str,
    pub thumbprint: &'a str,
    pub nonce: &'a str,
    pub expires_at_ms: i64,
    pub expires_at: &'a str,
}

pub fn mint_answer(
    key: &EnvironmentKey,
    parties: &Parties,
    minted: &Minted,
    now_seconds: i64,
) -> Result<Value, String> {
    let proof = key.sign(
        MINT_ANSWER,
        &json!({
            "iss": format!("t3-env:{}", parties.environment_id),
            "aud": normalize_issuer(parties.issuer),
            "sub": parties.environment_id,
            "jti": jose::uuid()?,
            "iat": now_seconds,
            "exp": minted.expires_at_ms.div_euclid(1000),
            "environmentId": parties.environment_id,
            "clientProofKeyThumbprint": minted.thumbprint,
            "requestNonce": minted.nonce,
            "credential": minted.credential,
        }),
    );
    Ok(json!({
        "credential": minted.credential,
        "expiresAt": minted.expires_at,
        "proof": proof,
    }))
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::remote::connect::jose::tests::FakeRelayKey;

    pub const ISSUER: &str = "https://relay.example";
    pub const NOW: i64 = 1_800_000_000;

    pub fn parties() -> Parties<'static> {
        Parties {
            environment_id: "rcode-env",
            cloud_user_id: "user_1",
            issuer: "https://relay.example/",
        }
    }

    /// What the relay signs to ask for a credential.
    pub fn mint_claims(thumbprint: &str, now: i64) -> Value {
        json!({
            "iss": ISSUER,
            "aud": "t3-env:rcode-env",
            "sub": "user_1",
            "jti": jose::uuid().unwrap(),
            "iat": now,
            "exp": now + 120,
            "environmentId": "rcode-env",
            "clientProofKeyThumbprint": thumbprint,
            "cnf": { "jkt": thumbprint },
            "nonce": jose::uuid().unwrap(),
            "scope": ["environment:connect"],
        })
    }

    #[test]
    fn takes_a_request_that_holds() {
        let relay = FakeRelayKey::new(1);
        let token = relay.sign(MINT_REQUEST, None, &mint_claims("jkt", NOW));
        assert!(check(&token, &relay.public(), MINT_REQUEST, &parties(), NOW).is_some());
    }

    #[test]
    fn refuses_every_claim_that_doesnt_fit() {
        let relay = FakeRelayKey::new(1);
        let changes: Vec<(&str, Value)> = vec![
            ("iss", json!("https://elsewhere")),
            ("aud", json!("t3-env:another")),
            ("sub", json!("user_2")),
            ("environmentId", json!("another")),
            (
                "scope",
                json!(["environment:connect", "environment:status"]),
            ),
            ("scope", json!(["environment:status"])),
            ("cnf", json!({ "jkt": "other" })),
            ("nonce", json!("")),
            ("jti", Value::Null),
            ("exp", json!(NOW)),
            ("exp", json!(NOW + 301)),
            ("iat", Value::Null),
        ];
        for (claim, value) in changes {
            let mut claims = mint_claims("jkt", NOW);
            claims[claim] = value;
            let token = relay.sign(MINT_REQUEST, None, &claims);
            assert!(
                check(&token, &relay.public(), MINT_REQUEST, &parties(), NOW).is_none(),
                "{claim}"
            );
        }
        let token = relay.sign(MINT_REQUEST, None, &mint_claims("jkt", NOW));
        // Another type, another key, too old or from the future.
        assert!(check(&token, &relay.public(), HEALTH_REQUEST, &parties(), NOW).is_none());
        assert!(
            check(
                &token,
                &FakeRelayKey::new(2).public(),
                MINT_REQUEST,
                &parties(),
                NOW
            )
            .is_none()
        );
        assert!(check(&token, &relay.public(), MINT_REQUEST, &parties(), NOW + 361).is_none());
        let early = relay.sign(MINT_REQUEST, None, &mint_claims("jkt", NOW + 61));
        assert!(check(&early, &relay.public(), MINT_REQUEST, &parties(), NOW).is_none());
        // Within the clock tolerance.
        let soon = relay.sign(MINT_REQUEST, None, &mint_claims("jkt", NOW + 59));
        assert!(check(&soon, &relay.public(), MINT_REQUEST, &parties(), NOW).is_some());
    }

    #[test]
    fn a_request_works_once() {
        let mut marks = Marks::default();
        let claims = mint_claims("jkt", NOW);
        let values = request_marks("mint", &claims);
        assert!(marks.take(&values, 0));
        assert!(!marks.take(&values, 1));
        // A new jti with the same nonce is a replay too.
        let mut again = claims.clone();
        again["jti"] = "new".into();
        assert!(!marks.take(&request_marks("mint", &again), 2));
        // Marks are forgotten once requests that old are refused anyway.
        assert!(marks.take(&values, KEEP_MARKS_MS + 1));
        let text = serde_json::to_string(&marks).unwrap();
        assert!(!text.contains(claims["nonce"].as_str().unwrap()));
    }

    /// Made with Bun's WebCrypto (Ed25519), not with rcode's own code.
    #[test]
    fn checks_a_request_made_elsewhere() {
        let fixture: Value = serde_json::from_str(include_str!("fixtures/relay.json")).unwrap();
        let key = RelayKey::from_pem(fixture["publicKeyPem"].as_str().unwrap()).unwrap();
        assert_eq!(key.thumbprint(), fixture["kid"].as_str().unwrap());
        let parties = Parties {
            environment_id: "fixture-env",
            cloud_user_id: "user_fixture",
            issuer: "https://relay.fixture.example",
        };
        let now = fixture["now"].as_i64().unwrap();
        let token = fixture["token"].as_str().unwrap();
        let claims = check(token, &key, MINT_REQUEST, &parties, now).unwrap();
        assert_eq!(claims["nonce"], "fixture-nonce");
    }

    #[test]
    fn signs_answers_the_relay_can_check() {
        let key = EnvironmentKey::generate().unwrap();
        let public = RelayKey::from_pem(&key.public_pem().unwrap()).unwrap();
        let descriptor = json!({ "environmentId": "rcode-env" });
        let answer = health_answer(&key, &parties(), "n", &descriptor, "now", NOW).unwrap();
        let proof = jose::verify(answer["proof"].as_str().unwrap(), &public).unwrap();
        assert_eq!(proof.header["typ"], HEALTH_ANSWER);
        assert_eq!(proof.claims["descriptor"], answer["descriptor"]);
        assert_eq!(proof.claims["aud"], ISSUER);
        assert_eq!(proof.claims["requestNonce"], "n");
        let minted = Minted {
            credential: "c",
            thumbprint: "t",
            nonce: "n",
            expires_at_ms: NOW * 1000 + 120_999,
            expires_at: "later",
        };
        let answer = mint_answer(&key, &parties(), &minted, NOW).unwrap();
        let proof = jose::verify(answer["proof"].as_str().unwrap(), &public).unwrap();
        assert_eq!(proof.claims["exp"], NOW + 120);
        assert_eq!(proof.claims["credential"], "c");
    }
}
