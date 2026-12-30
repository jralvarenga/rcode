// Partly adapted from T3 Code (MIT), apps/desktop/src/preview/BrowserImport/CookieDatabase.ts.
//! A cookie read from another browser, and how it goes into rcode's.

use serde::Serialize;
use serde_json::{Map, Value, json};
use std::{collections::BTreeMap, fmt};

/// A cookie's value. It never leaves Rust, so it never prints.
#[derive(Clone, PartialEq, Eq)]
pub struct Secret(pub String);

impl fmt::Debug for Secret {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("Secret(…)")
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SameSite {
    /// Left out, so the browser applies its own default. Guessing `None`
    /// would let it go with requests from other sites.
    Unspecified,
    None,
    Lax,
    Strict,
}

/// The top-level site a partitioned cookie belongs to (CHIPS).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Partition {
    /// Scheme and registrable host, `https://example.com`.
    pub top_level_site: String,
    pub cross_site_ancestor: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Cookie {
    /// As the browser keeps it: with a leading dot for a domain cookie,
    /// without for a host-only one.
    pub host: String,
    pub name: String,
    pub value: Secret,
    pub path: String,
    pub secure: bool,
    pub http_only: bool,
    pub same_site: SameSite,
    /// Seconds since 1970, or none for a cookie that ends with the session.
    pub expires: Option<f64>,
    pub partition: Option<Partition>,
}

/// What can be said of a cookie without reading its value, for the list of
/// sites.
#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub host: String,
    pub expires: Option<f64>,
}

impl Entry {
    pub fn is_expired(&self, now: f64) -> bool {
        self.expires.is_some_and(|expires| expires <= now)
    }
}

pub fn bare_host(host: &str) -> &str {
    host.strip_prefix('.').unwrap_or(host)
}

/// The site a host belongs to: its registrable domain, or the host itself
/// for `localhost`, an address or a public suffix.
pub fn site_of(host: &str) -> String {
    let host = bare_host(host).trim_end_matches('.').to_ascii_lowercase();
    let host = host.trim_start_matches('[').trim_end_matches(']');
    if host.parse::<std::net::IpAddr>().is_ok() {
        return host.to_owned();
    }
    psl::domain_str(host).unwrap_or(host).to_owned()
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Site {
    pub site: String,
    pub cookies: usize,
}

/// The sites of the cookies that haven't expired, most cookies first.
pub fn sites(entries: impl IntoIterator<Item = Entry>, now: f64) -> Vec<Site> {
    let mut counts = BTreeMap::<String, usize>::new();
    for entry in entries {
        if !entry.is_expired(now) {
            *counts.entry(site_of(&entry.host)).or_default() += 1;
        }
    }
    let mut sites: Vec<_> = counts
        .into_iter()
        .map(|(site, cookies)| Site { site, cookies })
        .collect();
    sites.sort_by(|a, b| b.cookies.cmp(&a.cookies).then(a.site.cmp(&b.site)));
    sites
}

impl Cookie {
    pub fn site(&self) -> String {
        site_of(&self.host)
    }

    /// The cookie as the DevTools protocol's `Storage.setCookies` takes it.
    pub fn to_param(&self) -> Value {
        let mut param = Map::new();
        param.insert("name".into(), json!(self.name));
        param.insert("value".into(), json!(self.value.0));
        param.insert("path".into(), json!(self.path));
        param.insert("secure".into(), json!(self.secure));
        param.insert("httpOnly".into(), json!(self.http_only));
        if self.host.starts_with('.') {
            param.insert("domain".into(), json!(self.host));
        } else {
            // A host-only cookie is set by address, or it would cover the
            // host's subdomains too.
            let host = bare_host(&self.host);
            let authority = if host.contains(':') && !host.starts_with('[') {
                format!("[{host}]")
            } else {
                host.to_owned()
            };
            let scheme = if self.secure { "https" } else { "http" };
            param.insert(
                "url".into(),
                json!(format!("{scheme}://{authority}{}", self.path)),
            );
        }
        let same_site = match self.same_site {
            SameSite::Unspecified => None,
            SameSite::None => Some("None"),
            SameSite::Lax => Some("Lax"),
            SameSite::Strict => Some("Strict"),
        };
        if let Some(same_site) = same_site {
            param.insert("sameSite".into(), json!(same_site));
        }
        if let Some(expires) = self.expires {
            param.insert("expires".into(), json!(expires));
        }
        if let Some(partition) = &self.partition {
            param.insert(
                "partitionKey".into(),
                json!({
                    "topLevelSite": partition.top_level_site,
                    "hasCrossSiteAncestor": partition.cross_site_ancestor,
                }),
            );
        }
        Value::Object(param)
    }
}

#[cfg(test)]
pub fn cookie(host: &str, name: &str) -> Cookie {
    Cookie {
        host: host.into(),
        name: name.into(),
        value: Secret("v".into()),
        path: "/".into(),
        secure: true,
        http_only: false,
        same_site: SameSite::Unspecified,
        expires: None,
        partition: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn groups_hosts_by_their_site() {
        assert_eq!(site_of(".mail.google.com"), "google.com");
        assert_eq!(site_of("accounts.google.co.uk"), "google.co.uk");
        assert_eq!(site_of("localhost"), "localhost");
        assert_eq!(site_of("127.0.0.1"), "127.0.0.1");
        assert_eq!(site_of("[::1]"), "::1");
        let entry = |host: &str, expires| Entry {
            host: host.into(),
            expires,
        };
        let listed = sites(
            [
                entry(".github.com", None),
                entry("github.com", Some(200.0)),
                entry("gist.github.com", Some(50.0)),
                entry("example.org", None),
            ],
            100.0,
        );
        assert_eq!(
            listed,
            [
                Site {
                    site: "github.com".into(),
                    cookies: 2
                },
                Site {
                    site: "example.org".into(),
                    cookies: 1
                },
            ],
            "the expired one is left out"
        );
    }

    #[test]
    fn keeps_every_attribute_for_the_browser() {
        let mut domain = cookie(".example.com", "sid");
        domain.http_only = true;
        domain.same_site = SameSite::Lax;
        domain.expires = Some(1_900_000_000.0);
        domain.path = "/app".into();
        assert_eq!(
            domain.to_param(),
            json!({
                "name": "sid", "value": "v", "path": "/app", "secure": true,
                "httpOnly": true, "domain": ".example.com", "sameSite": "Lax",
                "expires": 1_900_000_000.0,
            })
        );

        let mut host_only = cookie("example.com", "__Host-a");
        host_only.secure = false;
        let param = host_only.to_param();
        assert_eq!(param["url"], "http://example.com/");
        assert!(
            param.get("domain").is_none(),
            "a host-only cookie has no domain"
        );
        assert!(
            param.get("sameSite").is_none(),
            "unspecified stays unspecified"
        );
        assert!(param.get("expires").is_none(), "a session cookie stays one");

        let mut partitioned = cookie("::1", "p");
        partitioned.partition = Some(Partition {
            top_level_site: "https://top.example".into(),
            cross_site_ancestor: true,
        });
        let param = partitioned.to_param();
        assert_eq!(param["url"], "https://[::1]/");
        assert_eq!(
            param["partitionKey"],
            json!({ "topLevelSite": "https://top.example", "hasCrossSiteAncestor": true })
        );
    }

    #[test]
    fn never_prints_a_value() {
        let mut secret = cookie("a.com", "n");
        secret.value = Secret("hunter2".into());
        assert!(!format!("{secret:?}").contains("hunter2"));
    }
}
