//! T3 Connect.
#![allow(dead_code)]
mod clerk;
mod dpop;
mod http;
mod jose;
mod mint_keys;
mod proofs;
mod relay;

/// Milliseconds since 1970.
pub fn now_ms() -> i64 {
    super::now()
}
