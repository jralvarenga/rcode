//! DPoP proofs (RFC 9449) as T3 Code's apps make them: ES256 with the key in
//! the header. A session made through T3 Connect is bound to its key, so a
//! token that leaks is no use without the key that the app keeps.
//!
//! Adapted from T3 Code's `packages/shared/src/dpop.ts` (MIT).
use super::jose::{decode, sha256};
use p256::ecdsa::{Signature, VerifyingKey, signature::Verifier};
use serde_json::Value;

/// How far a proof's time may be from this computer's, either way.
pub const MOST_SKEW_SECONDS: i64 = 300;

/// Why a proof was refused, in the words T3 Code's apps read.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Failure {
    InvalidProof,
    KeyMismatch,
    RequestMismatch,
    TokenMismatch,
    TimeWindow,
    Replay,
}

impl Failure {
    pub fn reason(self) -> &'static str {
        match self {
            Self::InvalidProof => "invalid_proof",
            Self::KeyMismatch => "key_mismatch",
            Self::RequestMismatch => "request_mismatch",
            Self::TokenMismatch => "token_mismatch",
            Self::TimeWindow => "time_window",
            Self::Replay => "replay",
        }
    }
}

/// A proof that holds, and what makes it one of a kind.
#[derive(Debug, PartialEq, Eq)]
pub struct Proof {
    pub thumbprint: String,
    pub jti: String,
    pub iat: i64,
}

impl Proof {
    /// What is kept so the same proof can't be used twice.
    pub fn replay_key(&self) -> String {
        sha256(&format!("{}:{}", self.thumbprint, self.jti))
    }
}

/// What the proof has to match.
pub struct Expected<'a> {
    pub method: &'a str,
    /// The request's address without its query, as `request_url` makes it.
    pub url: &'a str,
    pub thumbprint: Option<&'a str>,
    pub access_token: Option<&'a str>,
    pub now_seconds: i64,
}

/// The P-256 key's thumbprint, from its coordinates as the JWK has them.
pub fn thumbprint(x: &str, y: &str) -> String {
    sha256(&format!(
        r#"{{"crv":"P-256","kty":"EC","x":"{x}","y":"{y}"}}"#
    ))
}

/// The hash a proof carries of the token it goes with.
pub fn token_hash(token: &str) -> String {
    sha256(token)
}

/// Checks a proof in the order T3 Code does, so the same mistake gets the
/// same reason.
pub fn verify(proof: Option<&str>, expected: &Expected) -> Result<Proof, Failure> {
    let proof = proof.map(str::trim).filter(|proof| !proof.is_empty());
    let parts: Vec<&str> = proof.ok_or(Failure::InvalidProof)?.split('.').collect();
    let [head, body, signature] = parts[..] else {
        return Err(Failure::InvalidProof);
    };
    if head.is_empty() || body.is_empty() || signature.is_empty() {
        return Err(Failure::InvalidProof);
    }
    let header = json(head).ok_or(Failure::InvalidProof)?;
    let claims = json(body).ok_or(Failure::InvalidProof)?;
    let jwk = &header["jwk"];
    if header["typ"] != "dpop+jwt"
        || header["alg"] != "ES256"
        || jwk["kty"] != "EC"
        || jwk["crv"] != "P-256"
        || jwk.get("d").is_some()
    {
        return Err(Failure::InvalidProof);
    }
    let (Some(x), Some(y)) = (text(&jwk["x"]), text(&jwk["y"])) else {
        return Err(Failure::InvalidProof);
    };
    let (Some(htm), Some(htu), Some(jti)) = (
        text(&claims["htm"]),
        text(&claims["htu"]),
        text(&claims["jti"]),
    ) else {
        return Err(Failure::InvalidProof);
    };
    let Some(iat) = claims["iat"].as_i64() else {
        return Err(Failure::InvalidProof);
    };
    let ath = claims.get("ath");
    if ath.is_some_and(|ath| !ath.is_string()) {
        return Err(Failure::InvalidProof);
    }
    let thumbprint = thumbprint(x, y);
    if expected
        .thumbprint
        .is_some_and(|wanted| wanted != thumbprint)
    {
        return Err(Failure::KeyMismatch);
    }
    if !htm.eq_ignore_ascii_case(expected.method) || htu != expected.url {
        return Err(Failure::RequestMismatch);
    }
    if let Some(token) = expected.access_token
        && ath.and_then(Value::as_str) != Some(token_hash(token).as_str())
    {
        return Err(Failure::TokenMismatch);
    }
    let key = public_key(x, y).ok_or(Failure::InvalidProof)?;
    let signature = decode(signature)
        .and_then(|bytes| Signature::from_slice(&bytes).ok())
        .ok_or(Failure::InvalidProof)?;
    key.verify(format!("{head}.{body}").as_bytes(), &signature)
        .map_err(|_| Failure::InvalidProof)?;
    if (expected.now_seconds - iat).abs() > MOST_SKEW_SECONDS {
        return Err(Failure::TimeWindow);
    }
    Ok(Proof {
        thumbprint,
        jti: jti.to_owned(),
        iat,
    })
}

fn json(part: &str) -> Option<Value> {
    let value: Value = serde_json::from_slice(&decode(part)?).ok()?;
    value.is_object().then_some(value)
}

fn text(value: &Value) -> Option<&str> {
    value.as_str().filter(|text| !text.is_empty())
}

fn public_key(x: &str, y: &str) -> Option<VerifyingKey> {
    let (x, y) = (decode(x)?, decode(y)?);
    if x.len() != 32 || y.len() != 32 {
        return None;
    }
    let mut point = vec![0x04];
    point.extend(x);
    point.extend(y);
    VerifyingKey::from_sec1_bytes(&point).ok()
}

/// A request's address as its app saw it: https when the tunnel says so, with
/// the host it asked for, without the query.
pub fn request_url(is_https: bool, host: &str, path: &str) -> Option<String> {
    let host = host.trim().to_ascii_lowercase();
    if host.is_empty() || host.contains(['/', '?', '#', '@', ' ']) {
        return None;
    }
    let (scheme, default_port) = if is_https {
        ("https", ":443")
    } else {
        ("http", ":80")
    };
    let host = host.strip_suffix(default_port).unwrap_or(&host);
    let path = path.split(['?', '#']).next().unwrap_or("/");
    let path = if path.starts_with('/') { path } else { "/" };
    Some(format!("{scheme}://{host}{path}"))
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::remote::connect::jose::encode;
    use p256::ecdsa::{SigningKey, signature::Signer};
    use serde_json::json;

    /// An app's key, which makes proofs as T3 Code's apps do.
    pub struct FakeApp(pub SigningKey);

    impl FakeApp {
        pub fn new(seed: u8) -> Self {
            let mut bytes = [seed; 32];
            bytes[0] = 1;
            Self(SigningKey::from_slice(&bytes).unwrap())
        }

        fn coordinates(&self) -> (String, String) {
            let point = self.0.verifying_key().to_sec1_point(false);
            let bytes = point.as_bytes();
            (encode(&bytes[1..33]), encode(&bytes[33..65]))
        }

        pub fn thumbprint(&self) -> String {
            let (x, y) = self.coordinates();
            thumbprint(&x, &y)
        }

        pub fn proof(&self, method: &str, url: &str, token: Option<&str>, iat: i64) -> String {
            let (x, y) = self.coordinates();
            let header = json!({
                "typ": "dpop+jwt",
                "alg": "ES256",
                "jwk": { "kty": "EC", "crv": "P-256", "x": x, "y": y },
            });
            let mut claims = json!({
                "htm": method,
                "htu": url,
                "jti": super::super::jose::uuid().unwrap(),
                "iat": iat,
            });
            if let Some(token) = token {
                claims["ath"] = token_hash(token).into();
            }
            self.sign(&header, &claims)
        }

        pub fn sign(&self, header: &Value, claims: &Value) -> String {
            let input = format!(
                "{}.{}",
                encode(header.to_string().as_bytes()),
                encode(claims.to_string().as_bytes())
            );
            let signature: Signature = self.0.sign(input.as_bytes());
            format!("{input}.{}", encode(&signature.to_bytes()))
        }
    }

    const URL: &str = "https://example.trycloudflare.com/api/auth/session";

    fn expected<'a>(thumbprint: Option<&'a str>, token: Option<&'a str>) -> Expected<'a> {
        Expected {
            method: "GET",
            url: URL,
            thumbprint,
            access_token: token,
            now_seconds: 1_000_000,
        }
    }

    #[test]
    fn a_proof_holds() {
        let app = FakeApp::new(3);
        let proof = app.proof("get", URL, Some("token"), 1_000_000);
        let found = verify(
            Some(&proof),
            &expected(Some(&app.thumbprint()), Some("token")),
        )
        .unwrap();
        assert_eq!(found.thumbprint, app.thumbprint());
        assert_eq!(found.iat, 1_000_000);
    }

    #[test]
    fn says_why_a_proof_fails() {
        let app = FakeApp::new(3);
        let other = FakeApp::new(4);
        let good = || app.proof("GET", URL, Some("token"), 1_000_000);
        let check = |proof: &str, thumbprint: Option<&str>, token: Option<&str>| {
            verify(Some(proof), &expected(thumbprint, token)).unwrap_err()
        };
        assert_eq!(
            verify(None, &expected(None, None)).unwrap_err(),
            Failure::InvalidProof
        );
        assert_eq!(check("a.b", None, None), Failure::InvalidProof);
        assert_eq!(
            check(&good(), Some(&other.thumbprint()), None),
            Failure::KeyMismatch
        );
        let post = app.proof("POST", URL, Some("token"), 1_000_000);
        assert_eq!(check(&post, None, None), Failure::RequestMismatch);
        let elsewhere = app.proof(
            "GET",
            "https://other.example/api/auth/session",
            None,
            1_000_000,
        );
        assert_eq!(check(&elsewhere, None, None), Failure::RequestMismatch);
        assert_eq!(
            check(&good(), None, Some("another")),
            Failure::TokenMismatch
        );
        let unbound = app.proof("GET", URL, None, 1_000_000);
        assert_eq!(check(&unbound, None, Some("token")), Failure::TokenMismatch);
        let old = app.proof("GET", URL, None, 1_000_000 - MOST_SKEW_SECONDS - 1);
        assert_eq!(check(&old, None, None), Failure::TimeWindow);
        let early = app.proof("GET", URL, None, 1_000_000 + MOST_SKEW_SECONDS + 1);
        assert_eq!(check(&early, None, None), Failure::TimeWindow);
        // Signed by another key than the one in its header.
        let parts: Vec<String> = good().split('.').map(str::to_owned).collect();
        let theirs: Vec<String> = other
            .proof("GET", URL, Some("token"), 1_000_000)
            .split('.')
            .map(str::to_owned)
            .collect();
        let forged = format!("{}.{}.{}", parts[0], parts[1], theirs[2]);
        assert_eq!(check(&forged, None, None), Failure::InvalidProof);
    }

    #[test]
    fn refuses_a_header_that_isnt_dpops() {
        let app = FakeApp::new(3);
        let (x, y) = app.coordinates();
        let claims = json!({ "htm": "GET", "htu": URL, "jti": "1", "iat": 1_000_000 });
        for header in [
            json!({ "typ": "jwt", "alg": "ES256", "jwk": { "kty": "EC", "crv": "P-256", "x": x, "y": y } }),
            json!({ "typ": "dpop+jwt", "alg": "ES384", "jwk": { "kty": "EC", "crv": "P-256", "x": x, "y": y } }),
            json!({ "typ": "dpop+jwt", "alg": "ES256", "jwk": { "kty": "EC", "crv": "P-256", "x": x, "y": y, "d": "secret" } }),
            json!({ "typ": "dpop+jwt", "alg": "ES256", "jwk": { "kty": "EC", "crv": "P-256", "x": format!("{x}A"), "y": y } }),
        ] {
            let proof = app.sign(&header, &claims);
            assert_eq!(
                verify(Some(&proof), &expected(None, None)).unwrap_err(),
                Failure::InvalidProof
            );
        }
    }

    #[test]
    fn makes_the_address_an_app_signed() {
        assert_eq!(
            request_url(true, "Example.com:443", "/ws?wsTicket=1&dpop=2").unwrap(),
            "https://example.com/ws"
        );
        assert_eq!(
            request_url(false, "127.0.0.1:4000", "/oauth/token").unwrap(),
            "http://127.0.0.1:4000/oauth/token"
        );
        assert!(request_url(true, "evil.com/x", "/").is_none());
    }

    /// Made with Bun's WebCrypto (`crypto.subtle`, ECDSA P-256 SHA-256), not
    /// with rcode's own code.
    #[test]
    fn checks_a_proof_made_elsewhere() {
        let fixture = include_str!("fixtures/dpop.json");
        let fixture: Value = serde_json::from_str(fixture).unwrap();
        let text = |key: &str| fixture[key].as_str().unwrap();
        let found = verify(
            Some(text("proof")),
            &Expected {
                method: "POST",
                url: text("htu"),
                thumbprint: Some(text("thumbprint")),
                access_token: Some(text("accessToken")),
                now_seconds: fixture["iat"].as_i64().unwrap(),
            },
        )
        .unwrap();
        assert_eq!(found.thumbprint, text("thumbprint"));
    }
}
