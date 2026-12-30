// Adapted from T3 Code (MIT), apps/desktop/src/preview/BrowserImport/ChromiumKeys.ts.
//! The keys Chromium browsers encrypt cookies with. They stay in this
//! process, and are wiped when dropped.

use super::Blocked;
use sha1::{Digest, Sha1};

const SALT: &[u8] = b"saltysalt";
#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
const MAC_ITERATIONS: u32 = 1003;
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
const LINUX_ITERATIONS: u32 = 1;
/// Chromium's documented passphrase when Linux has no keyring.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
const LINUX_FALLBACK: &str = "peanuts";

/// A 128-bit AES key, overwritten when dropped.
pub struct Key(pub [u8; 16]);

impl Drop for Key {
    fn drop(&mut self) {
        for byte in &mut self.0 {
            // SAFETY: a valid, aligned reference to a byte of this key.
            unsafe { std::ptr::write_volatile(byte, 0) };
        }
    }
}

#[derive(Default)]
pub struct Keys {
    pub v10: Option<Key>,
    pub v11: Option<Key>,
    /// Why `v11` is missing, when the keyring refused it.
    pub v11_blocked: Option<Blocked>,
    /// Some Linux clients encrypt with an empty passphrase (crbug.com/1195256).
    pub empty: Option<Key>,
}

/// PBKDF2 with HMAC-SHA1 for a 16-byte key, which is one block.
pub fn derive(passphrase: &[u8], iterations: u32) -> Key {
    let mut block = hmac(passphrase, &[SALT, &1u32.to_be_bytes()].concat());
    let mut result = block;
    for _ in 1..iterations {
        block = hmac(passphrase, &block);
        for (out, byte) in result.iter_mut().zip(block) {
            *out ^= byte;
        }
    }
    let mut key = [0; 16];
    key.copy_from_slice(&result[..16]);
    Key(key)
}

fn hmac(key: &[u8], message: &[u8]) -> [u8; 20] {
    let mut padded = [0u8; 64];
    if key.len() > 64 {
        padded[..20].copy_from_slice(&Sha1::digest(key));
    } else {
        padded[..key.len()].copy_from_slice(key);
    }
    let inner_pad: Vec<u8> = padded.iter().map(|byte| byte ^ 0x36).collect();
    let outer_pad: Vec<u8> = padded.iter().map(|byte| byte ^ 0x5c).collect();
    let inner = Sha1::new()
        .chain_update(&inner_pad)
        .chain_update(message)
        .finalize();
    Sha1::new()
        .chain_update(&outer_pad)
        .chain_update(inner)
        .finalize()
        .into()
}

/// Where a Chromium browser keeps the passphrase of its cookie key.
pub struct KeySource {
    pub keychain_service: &'static str,
    pub keychain_account: &'static str,
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    pub linux_application: Option<&'static str>,
}

/// Asks the system for the key. On macOS this can show the keychain's
/// prompt, which names rcode.
pub fn read(source: &KeySource) -> Result<Keys, Blocked> {
    #[cfg(target_os = "macos")]
    {
        let secret = keychain(source.keychain_service, source.keychain_account)?;
        Ok(Keys {
            v10: Some(derive(&secret, MAC_ITERATIONS)),
            ..Keys::default()
        })
    }
    #[cfg(target_os = "linux")]
    {
        let keyring = source.linux_application.map(secret_tool).transpose();
        // A missing keyring or key doesn't stop v10 cookies, but a refusal is
        // the person's answer.
        let (v11, v11_blocked) = match keyring {
            Ok(Some(secret)) => (Some(derive(&secret, LINUX_ITERATIONS)), None),
            Ok(None) => (None, None),
            Err(Blocked::NeedsKeychainApproval) => return Err(Blocked::NeedsKeychainApproval),
            Err(blocked) => (None, Some(blocked)),
        };
        Ok(Keys {
            v10: Some(derive(LINUX_FALLBACK.as_bytes(), LINUX_ITERATIONS)),
            v11,
            v11_blocked,
            empty: Some(derive(b"", LINUX_ITERATIONS)),
        })
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = source;
        Err(Blocked::UnsupportedPlatform)
    }
}

/// Mac keys, for tests, from a made-up passphrase.
#[cfg(test)]
pub fn mac_keys(passphrase: &str) -> Keys {
    Keys {
        v10: Some(derive(passphrase.as_bytes(), MAC_ITERATIONS)),
        ..Keys::default()
    }
}

#[cfg(test)]
pub fn linux_keys(keyring: Option<&str>) -> Keys {
    Keys {
        v10: Some(derive(LINUX_FALLBACK.as_bytes(), LINUX_ITERATIONS)),
        v11: keyring.map(|secret| derive(secret.as_bytes(), LINUX_ITERATIONS)),
        v11_blocked: None,
        empty: Some(derive(b"", LINUX_ITERATIONS)),
    }
}

#[cfg(target_os = "macos")]
fn keychain(service: &str, account: &str) -> Result<Vec<u8>, Blocked> {
    use security_framework::passwords::get_generic_password;
    /// errSecItemNotFound
    const NOT_FOUND: i32 = -25300;
    /// errSecNotAvailable and errSecNoSuchKeychain: no keychain to ask.
    const UNAVAILABLE: [i32; 2] = [-25291, -25294];
    match get_generic_password(service, account) {
        Ok(secret) if secret.is_empty() => Err(Blocked::KeychainItemMissing),
        Ok(secret) => Ok(secret),
        Err(error) if error.code() == NOT_FOUND => Err(Blocked::KeychainItemMissing),
        Err(error) if UNAVAILABLE.contains(&error.code()) => Err(Blocked::KeychainUnavailable),
        // Denied, canceled or not allowed to ask.
        Err(_) => Err(Blocked::NeedsKeychainApproval),
    }
}

/// libsecret's `secret-tool`, which Chromium's own Linux key is kept with.
#[cfg(target_os = "linux")]
fn secret_tool(application: &str) -> Result<Vec<u8>, Blocked> {
    use std::{sync::atomic::AtomicBool, time::Duration};
    let environment = crate::cli::environment::get(false);
    let Some(program) = environment.resolve("secret-tool") else {
        return Err(Blocked::KeychainUnavailable);
    };
    let mut command = environment.command(&program);
    command.args(["lookup", "application", application]);
    let cancel = AtomicBool::new(false);
    // The keyring can ask the person to unlock it, so it gets time.
    let capture = crate::cli::process::run(
        command,
        Duration::from_secs(120),
        &cancel,
        None,
        |_, _, _| false,
    )
    .ok_or(Blocked::KeychainUnavailable)?;
    match capture.status.and_then(|status| status.code()) {
        Some(0) if !capture.stdout.is_empty() => Ok(capture.stdout),
        Some(0 | 1) => Err(Blocked::KeychainItemMissing),
        None => Err(Blocked::NeedsKeychainApproval),
        Some(_) => Err(Blocked::KeychainUnavailable),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn derives_keys_like_chromium() {
        // RFC 6070's first vector: one iteration is one HMAC.
        let block = hmac(
            b"password",
            &[b"salt" as &[u8], &1u32.to_be_bytes()].concat(),
        );
        assert_eq!(block[..4], [0x0c, 0x60, 0xc8, 0x0f], "HMAC-SHA1 is right");
        // Chromium's Linux v10 key, which every Linux tool uses.
        let peanuts = derive(b"peanuts", 1);
        assert_eq!(
            derive(b"mac-pass", MAC_ITERATIONS).0,
            [
                0x25, 0x8d, 0x21, 0x74, 0x45, 0x4b, 0x3e, 0x5f, 0xc4, 0xdc, 0x49, 0x48, 0xd0, 0x24,
                0xe1, 0xa4
            ],
            "many iterations"
        );
        assert_eq!(
            peanuts.0,
            [
                0xfd, 0x62, 0x1f, 0xe5, 0xa2, 0xb4, 0x02, 0x53, 0x9d, 0xfa, 0x14, 0x7c, 0xa9, 0x27,
                0x27, 0x78
            ]
        );
    }
}
