//! The side-specific state is sampled without an input tap.
use objc2_core_graphics::{CGEventSource, CGEventSourceStateID, CGEventType};

pub(super) fn pair_mask(binding: &str) -> Option<u64> {
    // Device-dependent bits from IOLLEvent.h.
    match binding {
        "pair-shift" => Some(0x02 | 0x04),
        "pair-control" => Some(0x01 | 0x2000),
        "pair-option" => Some(0x20 | 0x40),
        "pair-command" => Some(0x08 | 0x10),
        _ => None,
    }
}

#[link(name = "Carbon", kind = "framework")]
unsafe extern "C" {
    fn IsSecureEventInputEnabled() -> u8;
}

/// Whether an app asked macOS to hide keys from everyone else, as a password
/// field does.
pub(super) fn is_secure_input() -> bool {
    // It takes nothing and only reads a flag of the window server.
    unsafe { IsSecureEventInputEnabled() != 0 }
}

pub(super) fn keyboard() -> (u64, u32) {
    let session = CGEventSourceStateID::CombinedSessionState;
    (
        CGEventSource::flags_state(session).0,
        CGEventSource::counter_for_event_type(session, CGEventType::KeyDown),
    )
}

#[derive(Default)]
pub(super) struct Pair {
    idle: Option<u32>,
    used: bool,
}

impl Pair {
    pub(super) fn update(&mut self, mask: u64, flags: u64, key_downs: u32) -> bool {
        let held = flags & mask;
        if held == 0 {
            self.idle = Some(key_downs);
            self.used = false;
        }
        // Wait until both sides have been released. A held key at startup or
        // a rollover while typing must never take a picture.
        const SIDES: u64 = 0x207f;
        if held != mask || self.used {
            return false;
        }
        self.used = true;
        self.idle == Some(key_downs) && flags & SIDES == mask
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pair_requires_a_clean_press_and_full_release() {
        let mut pair = Pair::default();
        let shift = pair_mask("pair-shift").unwrap();
        assert!(!pair.update(shift, shift, 10));
        assert!(!pair.update(shift, 0, 10));
        assert!(!pair.update(shift, 2, 10));
        assert!(pair.update(shift, shift, 10));
        assert!(!pair.update(shift, 2, 10));
        assert!(!pair.update(shift, shift, 10));
        assert!(!pair.update(shift, 0, 10));
        assert!(!pair.update(shift, shift, 11));
        assert!(!pair.update(shift, 0, 11));
        assert!(!pair.update(shift, shift | 1, 11));
    }
}
