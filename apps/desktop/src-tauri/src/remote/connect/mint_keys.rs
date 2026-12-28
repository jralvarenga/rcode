//! The keys T3's relay signs its requests with. Linking pins one, and the
//! relay can move to others through manifests that a key already trusted
//! signs, each with a higher generation.
//!
//! Adapted from T3 Code's `apps/server/src/cloud/CloudMintKeys.ts` and
//! `packages/shared/src/relayJwt.ts` (MIT).
use super::jose::{self, RelayKey};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;

const MANIFEST_TYP: &str = "t3-relay-key-manifest+jwt";
const MOST_KEYS: usize = 8;
/// Manifests read from one answer.
pub const MOST_MANIFESTS: usize = 256;
pub const REFRESH_EVERY_MS: i64 = 60 * 1000;
const FAILURE_BACKOFF_MS: i64 = 2 * 1000;
pub const PROACTIVE_REFRESH_MS: i64 = 24 * 60 * 60 * 1000;
pub const READINESS_EVERY_MS: i64 = 24 * 60 * 60 * 1000;
pub const READINESS_SOONEST_MS: i64 = 60 * 1000;
pub const READINESS_FAILURE_MS: i64 = 10 * 60 * 1000;

/// A key as manifests list it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListedKey {
    pub kid: String,
    /// The OKP key's `x`, for Ed25519 keys, the only kind rcode checks with.
    pub x: String,
}

/// What is kept of the keys: the manifest reached, bound to the pinned key it
/// came from, so linking again starts over.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeySet {
    pub root: String,
    pub generation: u64,
    pub keys: Vec<ListedKey>,
}

/// What a token's key is.
#[derive(Debug, PartialEq, Eq)]
pub enum Lookup {
    Found(RelayKey),
    /// A key with this id may come in a manifest rcode hasn't read yet.
    Unknown,
    /// Never trusted.
    Refused,
}

impl KeySet {
    /// Only the pinned key, as a new link has.
    pub fn pinned(pem: &str) -> Option<Self> {
        let key = RelayKey::from_pem(pem)?;
        Some(Self {
            root: pem.trim().to_owned(),
            generation: 0,
            keys: vec![ListedKey {
                kid: key.thumbprint(),
                x: key.x(),
            }],
        })
    }

    /// The kept set when it still belongs to this pinned key, else a new one.
    pub fn for_root(kept: Option<Self>, pem: &str) -> Option<Self> {
        match kept {
            Some(kept) if kept.root == pem.trim() => Some(kept),
            _ => Self::pinned(pem),
        }
    }

    fn usable(&self) -> Vec<(String, RelayKey)> {
        self.keys
            .iter()
            .filter_map(|key| Some((key.kid.clone(), RelayKey::from_x(&key.x)?)))
            .collect()
    }

    pub fn usable_count(&self) -> usize {
        self.usable().len()
    }

    pub fn kids(&self) -> Vec<String> {
        self.usable().into_iter().map(|(kid, _)| kid).collect()
    }

    /// Finds the key a token names. One without a `kid` is from a relay that
    /// predates them, and may use only the pinned key, until it's retired.
    pub fn lookup(&self, kid: Option<&str>) -> Lookup {
        let usable = self.usable();
        match kid {
            None if self.generation == 0 => usable
                .into_iter()
                .next()
                .map_or(Lookup::Refused, |(_, key)| Lookup::Found(key)),
            None => Lookup::Refused,
            Some(kid) => usable
                .into_iter()
                .find(|(known, _)| known == kid)
                .map_or(Lookup::Unknown, |(_, key)| Lookup::Found(key)),
        }
    }

    /// Follows manifests in order. One that doesn't hold is skipped, as T3
    /// Code does, and the set reached is returned.
    pub fn follow(&self, issuer: &str, manifests: &[Value]) -> Self {
        let mut set = self.clone();
        for token in manifests.iter().take(MOST_MANIFESTS) {
            let Some(token) = token.as_str() else {
                continue;
            };
            if let Some(next) = set.verify_manifest(issuer, token) {
                set = next;
            }
        }
        set
    }

    fn verify_manifest(&self, issuer: &str, token: &str) -> Option<Self> {
        let header = jose::header(token)?;
        let kid = header["kid"].as_str()?;
        let Lookup::Found(signer) = self.lookup(Some(kid)) else {
            return None;
        };
        let verified = jose::verify(token, &signer)?;
        if verified.header["typ"] != MANIFEST_TYP {
            return None;
        }
        let claims = verified.claims;
        if claims["iss"].as_str() != Some(normalize_issuer(issuer).as_str()) {
            return None;
        }
        let generation = claims["gen"]
            .as_u64()
            .filter(|generation| *generation >= 1)?;
        if generation <= self.generation {
            return None;
        }
        let listed = claims["keys"].as_array()?;
        if listed.is_empty() || listed.len() > MOST_KEYS {
            return None;
        }
        let mut kids = HashSet::new();
        let mut keys = Vec::new();
        for key in listed {
            let kid = key["kid"].as_str()?;
            let alg = key["alg"].as_str()?;
            if !kids.insert(kid) || !key["jwk"].is_object() {
                return None;
            }
            if let Some(key) = import(kid, alg, &key["jwk"])? {
                keys.push(key);
            }
        }
        Some(Self {
            root: self.root.clone(),
            generation,
            keys,
        })
    }
}

/// `Some(None)` for a key of another algorithm, which is skipped, and `None`
/// for one that doesn't hold, which spoils its manifest.
fn import(kid: &str, alg: &str, jwk: &Value) -> Option<Option<ListedKey>> {
    if jwk.get("kid").is_some_and(|own| own != kid) || jwk.get("alg").is_some_and(|own| own != alg)
    {
        return None;
    }
    if alg != "EdDSA" && alg != "Ed25519" {
        return Some(None);
    }
    if jwk["kty"] != "OKP" || jwk["crv"] != "Ed25519" {
        return None;
    }
    let key = RelayKey::from_x(jwk["x"].as_str()?)?;
    (key.thumbprint() == kid).then(|| {
        Some(ListedKey {
            kid: kid.to_owned(),
            x: key.x(),
        })
    })
}

pub fn normalize_issuer(issuer: &str) -> String {
    issuer.trim().trim_end_matches('/').to_owned()
}

/// When rcode may ask the relay for keys again.
#[derive(Debug, Default)]
pub struct Refresh {
    pub next_at: i64,
    pub failures: u32,
    pub last_success_at: Option<i64>,
    pub readiness_at: i64,
}

impl Refresh {
    pub fn can_try(&self, now: i64) -> bool {
        now >= self.next_at
    }

    pub fn succeeded(&mut self, now: i64) {
        self.failures = 0;
        self.next_at = now + REFRESH_EVERY_MS;
        self.last_success_at = Some(now);
    }

    pub fn failed(&mut self, now: i64) {
        let wait = FAILURE_BACKOFF_MS.saturating_mul(1 << self.failures.min(10));
        self.next_at = now + wait.min(REFRESH_EVERY_MS);
        self.failures += 1;
    }

    /// Whether a daily look is due after a proof that held.
    pub fn is_stale(&self, now: i64) -> bool {
        self.can_try(now)
            && self
                .last_success_at
                .is_none_or(|at| now - at > PROACTIVE_REFRESH_MS)
    }

    /// The wait the relay asked for, kept between a minute and a day.
    pub fn readiness_wait(retry_after_seconds: Option<i64>) -> i64 {
        retry_after_seconds.map_or(READINESS_EVERY_MS, |seconds| {
            seconds
                .saturating_mul(1000)
                .clamp(READINESS_SOONEST_MS, READINESS_EVERY_MS)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::remote::connect::jose::tests::FakeRelayKey;
    use serde_json::json;

    const ISSUER: &str = "https://relay.example";

    fn listed(key: &FakeRelayKey) -> Value {
        let public = key.public();
        json!({
            "kid": public.thumbprint(),
            "alg": "EdDSA",
            "jwk": { "kty": "OKP", "crv": "Ed25519", "x": public.x() },
        })
    }

    fn manifest(signer: &FakeRelayKey, generation: u64, keys: Vec<Value>) -> Value {
        let kid = signer.public().thumbprint();
        json!(signer.sign(
            MANIFEST_TYP,
            Some(&kid),
            &json!({ "iss": ISSUER, "gen": generation, "keys": keys }),
        ))
    }

    #[test]
    fn rotates_to_a_key_the_trusted_one_names() {
        let (root, next) = (FakeRelayKey::new(1), FakeRelayKey::new(2));
        let set = KeySet::pinned(&root.pem()).unwrap();
        assert_eq!(set.lookup(None), Lookup::Found(root.public()));
        let next_kid = next.public().thumbprint();
        assert_eq!(set.lookup(Some(&next_kid)), Lookup::Unknown);
        let both = manifest(&root, 1, vec![listed(&root), listed(&next)]);
        let set = set.follow(&format!("{ISSUER}/"), &[both]);
        assert_eq!(set.generation, 1);
        assert_eq!(set.lookup(Some(&next_kid)), Lookup::Found(next.public()));
        // Past generation 0, a token must name its key.
        assert_eq!(set.lookup(None), Lookup::Refused);
        // The new key retires the old one.
        let only_next = manifest(&next, 2, vec![listed(&next)]);
        let set = set.follow(ISSUER, &[only_next]);
        assert_eq!(
            set.lookup(Some(&root.public().thumbprint())),
            Lookup::Unknown
        );
        assert_eq!(set.usable_count(), 1);
    }

    #[test]
    fn skips_manifests_that_dont_hold() {
        let (root, stranger) = (FakeRelayKey::new(1), FakeRelayKey::new(3));
        let set = KeySet::pinned(&root.pem()).unwrap();
        let mut bad_kid = listed(&stranger);
        bad_kid["kid"] = "not-its-thumbprint".into();
        let mut disagreeing = listed(&stranger);
        disagreeing["jwk"]["kid"] = "other".into();
        let other_issuer = json!(root.sign(
            MANIFEST_TYP,
            Some(&root.public().thumbprint()),
            &json!({ "iss": "https://elsewhere", "gen": 1, "keys": [listed(&stranger)] }),
        ));
        let wrong_typ = json!(root.sign(
            "jwt",
            Some(&root.public().thumbprint()),
            &json!({ "iss": ISSUER, "gen": 1, "keys": [listed(&stranger)] }),
        ));
        for bad in [
            manifest(&stranger, 1, vec![listed(&stranger)]),
            manifest(&root, 0, vec![listed(&stranger)]),
            manifest(&root, 1, vec![bad_kid]),
            manifest(&root, 1, vec![disagreeing]),
            manifest(&root, 1, vec![listed(&stranger), listed(&stranger)]),
            manifest(&root, 1, vec![listed(&stranger); 9]),
            other_issuer,
            wrong_typ,
            json!(42),
        ] {
            assert_eq!(set.follow(ISSUER, &[bad]), set);
        }
        // A key of another algorithm is skipped, not a reason to refuse.
        let other = json!({ "kid": "pq", "alg": "ML-DSA-65", "jwk": { "kty": "AKP", "pub": "x" } });
        let set = set.follow(ISSUER, &[manifest(&root, 1, vec![listed(&root), other])]);
        assert_eq!((set.generation, set.usable_count()), (1, 1));
    }

    #[test]
    fn linking_again_starts_over() {
        let (root, other) = (FakeRelayKey::new(1), FakeRelayKey::new(2));
        let set = KeySet::pinned(&root.pem()).unwrap();
        let moved = set.follow(ISSUER, &[manifest(&root, 1, vec![listed(&other)])]);
        assert_eq!(
            KeySet::for_root(Some(moved.clone()), &root.pem()),
            Some(moved.clone())
        );
        assert_eq!(
            KeySet::for_root(Some(moved), &other.pem())
                .unwrap()
                .generation,
            0
        );
    }

    #[test]
    fn asks_again_at_a_measured_pace() {
        let mut refresh = Refresh::default();
        assert!(refresh.can_try(0) && refresh.is_stale(0));
        refresh.failed(0);
        assert_eq!(refresh.next_at, 2000);
        refresh.failed(2000);
        assert_eq!(refresh.next_at, 6000);
        for _ in 0..10 {
            refresh.failed(10_000);
        }
        assert_eq!(refresh.next_at, 10_000 + REFRESH_EVERY_MS);
        refresh.succeeded(100_000);
        assert!(!refresh.can_try(100_000 + REFRESH_EVERY_MS - 1));
        assert!(!refresh.is_stale(100_000 + REFRESH_EVERY_MS));
        assert!(refresh.is_stale(100_001 + PROACTIVE_REFRESH_MS));
        assert_eq!(Refresh::readiness_wait(None), READINESS_EVERY_MS);
        assert_eq!(Refresh::readiness_wait(Some(1)), READINESS_SOONEST_MS);
        assert_eq!(Refresh::readiness_wait(Some(120)), 120_000);
    }
}
