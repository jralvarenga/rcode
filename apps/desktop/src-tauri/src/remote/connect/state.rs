//! What T3 Connect keeps in `t3-connect.json`, which only this user can read.
//! None of it ever goes to the page, a log or an argument.
use super::{
    clerk::Tokens,
    jose::EnvironmentKey,
    mint_keys::KeySet,
    proofs::Marks,
    relay::{Linked, Runtime},
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Saved {
    /// This computer's own key, as its seed. It stays when T3 Connect is
    /// turned off, since the relay knows this computer by it.
    environment_key: Option<String>,
    pub tokens: Option<Tokens>,
    /// Whether T3 Connect is on. It stays on while something is in the way.
    pub is_wanted: bool,
    /// Where the tunnel comes in. It stays the same when it can, since the
    /// relay has to confirm another one.
    pub port: Option<u16>,
    pub link: Option<Link>,
    /// What the relay's requests used up, so none works twice.
    pub marks: Marks,
    /// Whether agent activity goes to the phones of the account. It only
    /// works while T3 Connect is on, which turns it off with itself.
    pub phone_notifications: bool,
    /// The chats the relay may still show on a phone, so they are cleared
    /// even after a restart.
    pub phone_rows: BTreeSet<String>,
}

/// This computer's place in the account.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Link {
    pub issuer: String,
    pub user_id: String,
    /// What this computer shows the relay.
    pub credential: String,
    pub mint_public_key: String,
    #[serde(default)]
    pub mint_keys: Option<KeySet>,
    /// None once the tunnel was let go.
    #[serde(default)]
    pub runtime: Option<Runtime>,
    /// The port the relay sends this tunnel to. It only runs for that one, as
    /// another program can have any other.
    #[serde(default)]
    pub confirmed_port: Option<u16>,
}

impl Link {
    pub fn new(linked: Linked, port: u16) -> Self {
        Self {
            issuer: linked.relay_issuer,
            user_id: linked.cloud_user_id,
            credential: linked.environment_credential,
            mint_public_key: linked.cloud_mint_public_key,
            mint_keys: None,
            confirmed_port: linked.endpoint_runtime.is_some().then_some(port),
            runtime: linked.endpoint_runtime,
        }
    }

    pub fn keys(&self) -> Option<KeySet> {
        KeySet::for_root(self.mint_keys.clone(), &self.mint_public_key)
    }
}

impl Saved {
    pub fn key(&self) -> Option<EnvironmentKey> {
        EnvironmentKey::from_seed(self.environment_key.as_deref()?)
    }

    /// This computer's key, made the first time.
    pub fn make_key(&mut self) -> Result<EnvironmentKey, String> {
        match &self.environment_key {
            Some(seed) => EnvironmentKey::from_seed(seed)
                .ok_or_else(|| "This computer's key for T3 Connect can't be read.".into()),
            None => {
                let key = EnvironmentKey::generate()?;
                self.environment_key = Some(key.seed());
                Ok(key)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_same_key() {
        let mut saved = Saved::default();
        assert!(saved.key().is_none());
        let key = saved.make_key().unwrap().seed();
        assert_eq!(saved.make_key().unwrap().seed(), key);
        // A file from another version may have less.
        let read: Saved = serde_json::from_str("{}").unwrap();
        assert_eq!(read, Saved::default());
        let text = serde_json::to_string(&saved).unwrap();
        assert_eq!(serde_json::from_str::<Saved>(&text).unwrap(), saved);
    }
}
