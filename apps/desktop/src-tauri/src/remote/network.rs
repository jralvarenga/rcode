//! The addresses other devices can reach this computer at.
use serde::Serialize;
use std::net::{IpAddr, Ipv4Addr};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AddressKind {
    /// Reached over Tailscale, which encrypts what goes through it.
    Tailscale,
    /// Reached from the same Wi-Fi or wired network, unencrypted.
    Local,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Address {
    pub address: Ipv4Addr,
    pub kind: AddressKind,
}

/// Networks between this computer and its own virtual machines or containers.
const VIRTUAL: [&str; 6] = ["bridge", "br-", "docker", "veth", "vmnet", "vnic"];

/// This computer's addresses, Tailscale's first since they work from anywhere.
pub fn addresses() -> Vec<Address> {
    let found = if_addrs::get_if_addrs().unwrap_or_default();
    let mut addresses: Vec<Address> = found
        .iter()
        .filter(|network| !VIRTUAL.iter().any(|name| network.name.starts_with(name)))
        .filter_map(|network| match network.ip() {
            IpAddr::V4(address) => kind(address).map(|kind| Address { address, kind }),
            IpAddr::V6(_) => None,
        })
        .collect();
    addresses.sort_by_key(|found| (found.kind == AddressKind::Local, found.address));
    addresses.dedup();
    addresses
}

fn kind(address: Ipv4Addr) -> Option<AddressKind> {
    if is_tailscale(address) {
        Some(AddressKind::Tailscale)
    } else if address.is_private() {
        Some(AddressKind::Local)
    } else {
        None
    }
}

/// 100.64.0.0/10, which Tailscale gives its devices.
fn is_tailscale(address: Ipv4Addr) -> bool {
    let [first, second, ..] = address.octets();
    first == 100 && (64..128).contains(&second)
}

/// Whether a device is on this computer's own networks. rcode never answers the
/// open internet, even when a router forwards its port.
pub fn is_nearby(address: IpAddr) -> bool {
    match address.to_canonical() {
        IpAddr::V4(address) => {
            address.is_loopback()
                || address.is_private()
                || address.is_link_local()
                || is_tailscale(address)
        }
        IpAddr::V6(address) => address.is_loopback(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_only_nearby_devices() {
        for near in [
            "127.0.0.1",
            "192.168.1.8",
            "10.2.3.4",
            "100.101.2.3",
            "169.254.1.1",
        ] {
            assert!(is_nearby(near.parse().unwrap()), "{near}");
        }
        for far in [
            "8.8.8.8",
            "100.128.0.1",
            "100.63.0.1",
            "172.32.0.1",
            "2606:4700::1",
        ] {
            assert!(!is_nearby(far.parse().unwrap()), "{far}");
        }
        assert!(is_nearby("::ffff:192.168.1.8".parse().unwrap()));
    }

    #[test]
    fn tells_tailscale_from_the_local_network() {
        assert_eq!(
            kind("100.64.0.1".parse().unwrap()),
            Some(AddressKind::Tailscale)
        );
        assert_eq!(
            kind("192.168.0.2".parse().unwrap()),
            Some(AddressKind::Local)
        );
        assert_eq!(kind("127.0.0.1".parse().unwrap()), None);
        assert_eq!(kind("8.8.8.8".parse().unwrap()), None);
    }
}
