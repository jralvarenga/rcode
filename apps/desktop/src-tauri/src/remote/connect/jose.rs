//! The small part of JOSE that T3 Connect uses: Ed25519 compact JWS for what
//! rcode and T3's relay sign for each other, and RFC 7638 thumbprints.
//! The signing itself is `ed25519-dalek`'s.
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use ed25519_dalek::{
    Signature, Signer, SigningKey, VerifyingKey,
    pkcs8::{DecodePublicKey, EncodePublicKey, spki::der::pem::LineEnding},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

/// A JWT's parts, once its signature was checked.
#[derive(Debug)]
pub struct Verified {
    pub header: Value,
    pub claims: Value,
}

pub fn encode(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

/// Only the canonical form, so the same bytes can't be written two ways.
pub fn decode(text: &str) -> Option<Vec<u8>> {
    let bytes = URL_SAFE_NO_PAD.decode(text).ok()?;
    (encode(&bytes) == text).then_some(bytes)
}

pub fn sha256(text: &str) -> String {
    encode(&Sha256::digest(text.as_bytes()))
}

pub fn random(bytes: usize) -> Result<Vec<u8>, String> {
    let mut random = vec![0_u8; bytes];
    getrandom::fill(&mut random).map_err(|error| error.to_string())?;
    Ok(random)
}

/// A version 4 UUID, as T3 Code's proofs use for `jti`.
pub fn uuid() -> Result<String, String> {
    let mut bytes = random(16)?;
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    Ok(format!(
        "{}-{}-{}-{}-{}",
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..]
    ))
}

/// This computer's own key, kept as its 32-byte seed.
pub struct EnvironmentKey(SigningKey);

impl EnvironmentKey {
    pub fn generate() -> Result<Self, String> {
        let seed: [u8; 32] = random(32)?
            .try_into()
            .map_err(|_| "rcode couldn't make a key.")?;
        Ok(Self(SigningKey::from_bytes(&seed)))
    }

    pub fn from_seed(seed: &str) -> Option<Self> {
        let seed: [u8; 32] = decode(seed)?.try_into().ok()?;
        Some(Self(SigningKey::from_bytes(&seed)))
    }

    pub fn seed(&self) -> String {
        encode(self.0.as_bytes())
    }

    /// The SPKI PEM the relay keeps, without the line break at its end.
    pub fn public_pem(&self) -> Result<String, String> {
        self.0
            .verifying_key()
            .to_public_key_pem(LineEnding::LF)
            .map(|pem| pem.trim().to_owned())
            .map_err(|error| error.to_string())
    }

    pub fn sign(&self, typ: &str, claims: &Value) -> String {
        sign_with(&self.0, json!({ "alg": "EdDSA", "typ": typ }), claims)
    }
}

/// A key the relay signs with.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RelayKey(VerifyingKey);

impl RelayKey {
    pub fn from_pem(pem: &str) -> Option<Self> {
        // T3 Code also takes PEMs whose line breaks were written as `\n`.
        let pem = pem.replace("\\n", "\n");
        VerifyingKey::from_public_key_pem(pem.trim()).ok().map(Self)
    }

    /// From an OKP JWK of the relay's manifests.
    pub fn from_x(x: &str) -> Option<Self> {
        let bytes: [u8; 32] = decode(x)?.try_into().ok()?;
        VerifyingKey::from_bytes(&bytes).ok().map(Self)
    }

    pub fn x(&self) -> String {
        encode(self.0.as_bytes())
    }

    /// RFC 7638: the hash of the key's required members, in order.
    pub fn thumbprint(&self) -> String {
        let members = format!(r#"{{"crv":"Ed25519","kty":"OKP","x":"{}"}}"#, self.x());
        encode(&Sha256::digest(members.as_bytes()))
    }
}

/// Reads a compact JWS's header without checking it, to find its key.
pub fn header(token: &str) -> Option<Value> {
    let (header, _) = token.split_once('.')?;
    serde_json::from_slice(&decode(header)?).ok()
}

/// Checks an EdDSA compact JWS with one key. Nothing about its claims.
pub fn verify(token: &str, key: &RelayKey) -> Option<Verified> {
    let mut parts = token.split('.');
    let (Some(head), Some(body), Some(signature), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return None;
    };
    let header: Value = serde_json::from_slice(&decode(head)?).ok()?;
    if header["alg"] != "EdDSA" {
        return None;
    }
    let signature: [u8; 64] = decode(signature)?.try_into().ok()?;
    key.0
        .verify_strict(
            format!("{head}.{body}").as_bytes(),
            &Signature::from_bytes(&signature),
        )
        .ok()?;
    let claims: Value = serde_json::from_slice(&decode(body)?).ok()?;
    claims.is_object().then_some(Verified { header, claims })
}

fn sign_with(key: &SigningKey, header: Value, claims: &Value) -> String {
    let input = format!(
        "{}.{}",
        encode(header.to_string().as_bytes()),
        encode(claims.to_string().as_bytes())
    );
    let signature = key.sign(input.as_bytes());
    format!("{input}.{}", encode(&signature.to_bytes()))
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// A relay of tests' own, which signs what the real one would.
    pub struct FakeRelayKey(pub SigningKey);

    impl FakeRelayKey {
        pub fn new(seed: u8) -> Self {
            Self(SigningKey::from_bytes(&[seed; 32]))
        }

        pub fn public(&self) -> RelayKey {
            RelayKey(self.0.verifying_key())
        }

        pub fn pem(&self) -> String {
            self.0
                .verifying_key()
                .to_public_key_pem(LineEnding::LF)
                .unwrap()
        }

        pub fn sign(&self, typ: &str, kid: Option<&str>, claims: &Value) -> String {
            let mut header = json!({ "alg": "EdDSA", "typ": typ });
            if let Some(kid) = kid {
                header["kid"] = kid.into();
            }
            sign_with(&self.0, header, claims)
        }
    }

    #[test]
    fn signs_and_checks() {
        let relay = FakeRelayKey::new(7);
        let token = relay.sign("x+jwt", None, &json!({ "a": 1 }));
        let verified = verify(&token, &relay.public()).unwrap();
        assert_eq!(verified.claims["a"], 1);
        assert_eq!(verified.header["typ"], "x+jwt");
        assert!(verify(&token, &FakeRelayKey::new(8).public()).is_none());
        // A changed claim breaks the signature.
        let parts: Vec<&str> = token.split('.').collect();
        let forged = format!("{}.{}.{}", parts[0], encode(br#"{"a":2}"#), parts[2]);
        assert!(verify(&forged, &relay.public()).is_none());
    }

    #[test]
    fn refuses_another_algorithm() {
        let relay = FakeRelayKey::new(7);
        let header = encode(br#"{"alg":"none","typ":"x+jwt"}"#);
        let body = encode(br#"{"a":1}"#);
        assert!(verify(&format!("{header}.{body}."), &relay.public()).is_none());
        let token = sign_with(&relay.0, json!({ "alg": "ES256" }), &json!({}));
        assert!(verify(&token, &relay.public()).is_none());
    }

    #[test]
    fn keeps_a_key_as_its_seed() {
        let key = EnvironmentKey::generate().unwrap();
        let again = EnvironmentKey::from_seed(&key.seed()).unwrap();
        assert_eq!(key.public_pem().unwrap(), again.public_pem().unwrap());
        let pem = key.public_pem().unwrap();
        assert!(pem.starts_with("-----BEGIN PUBLIC KEY-----") && !pem.ends_with('\n'));
        assert!(RelayKey::from_pem(&pem).is_some());
    }

    #[test]
    fn a_thumbprint_is_rfc_7638s() {
        // RFC 8037 appendix A.3.
        let key = RelayKey::from_x("11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo").unwrap();
        assert_eq!(
            key.thumbprint(),
            "kPrK_qmxVWaYVA9wwBF6Iuo3vVzz7TxHCTwXBygrS4k"
        );
    }

    #[test]
    fn decodes_only_canonical_text() {
        assert_eq!(decode("AQ").unwrap(), vec![1]);
        assert!(decode("AR").is_none());
        assert!(decode("AQ==").is_none());
        assert_eq!(uuid().unwrap().len(), 36);
        assert_eq!(&uuid().unwrap()[14..15], "4");
    }
}
