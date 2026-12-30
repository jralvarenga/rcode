// Adapted from T3 Code (MIT), apps/desktop/src/preview/BrowserImport/FirefoxCookies.ts.
//! Firefox's cookie database, which Zen keeps too. Its values aren't
//! encrypted.

use super::{
    Blocked, Read,
    cookie::{Cookie, Entry, Partition, SameSite, Secret},
};
use rusqlite::Connection;

/// From this schema, `expiry` counts milliseconds.
const EXPIRY_IN_MILLISECONDS: i64 = 16;
/// Schemas 10 to 14 made `sameSite` Lax by default, and kept what the site
/// said in `rawSameSite`.
const RAW_SAME_SITE: std::ops::RangeInclusive<i64> = 10..=14;

pub struct Row {
    host: String,
    name: String,
    value: String,
    path: String,
    expiry: i64,
    secure: bool,
    http_only: bool,
    same_site: Option<i64>,
    raw_same_site: Option<i64>,
    attributes: String,
}

pub struct Rows {
    pub rows: Vec<Row>,
    version: i64,
}

impl Rows {
    fn expires(&self, row: &Row) -> Option<f64> {
        (row.expiry > 0).then(|| {
            if self.version >= EXPIRY_IN_MILLISECONDS {
                (row.expiry / 1000) as f64
            } else {
                row.expiry as f64
            }
        })
    }

    pub fn entries(&self) -> impl Iterator<Item = Entry> + '_ {
        self.rows.iter().map(|row| Entry {
            host: row.host.clone(),
            expires: self.expires(row),
        })
    }
}

pub fn rows(connection: &Connection) -> Result<Rows, Blocked> {
    let failed = |_| Blocked::UnknownFormat;
    let version: i64 = connection
        .query_row("pragma user_version", [], |row| row.get(0))
        .map_err(failed)?;
    let columns = super::columns(connection, "moz_cookies")?;
    let required = [
        "host",
        "name",
        "value",
        "path",
        "expiry",
        "isSecure",
        "isHttpOnly",
    ];
    if !required.iter().all(|column| columns.contains(*column)) {
        return Err(Blocked::UnknownFormat);
    }
    let optional = |column: &str| {
        if columns.contains(column) {
            column.to_owned()
        } else {
            "null".to_owned()
        }
    };
    let raw_same_site = if RAW_SAME_SITE.contains(&version) {
        optional("rawSameSite")
    } else {
        "null".into()
    };
    let attributes = if columns.contains("originAttributes") {
        "originAttributes"
    } else {
        "''"
    };
    let sql = format!(
        "select host, name, value, path, expiry, isSecure, isHttpOnly, {}, {raw_same_site},
            {attributes} from moz_cookies",
        optional("sameSite"),
    );
    let mut statement = connection.prepare(&sql).map_err(failed)?;
    let rows = statement
        .query_map([], |row| {
            Ok(Row {
                host: row.get(0)?,
                name: row.get(1)?,
                value: row.get(2)?,
                path: row.get(3)?,
                expiry: row.get(4)?,
                secure: row.get::<_, i64>(5)? != 0,
                http_only: row.get::<_, i64>(6)? != 0,
                same_site: row.get(7)?,
                raw_same_site: row.get(8)?,
                attributes: row.get(9)?,
            })
        })
        .map_err(failed)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(failed)?;
    Ok(Rows { rows, version })
}

pub fn cookies(rows: Rows, wanted: impl Fn(&str) -> bool, now: f64) -> Read {
    let mut read = Read::default();
    for row in &rows.rows {
        let expires = rows.expires(row);
        if !wanted(&row.host) || expires.is_some_and(|expires| expires <= now) {
            continue;
        }
        // Containers and private windows have no place in rcode's browser:
        // bringing them in would mix sessions that were kept apart.
        let Ok(partition) = partition(&row.attributes) else {
            read.unreadable(&row.host);
            continue;
        };
        read.cookies.push(Cookie {
            host: row.host.clone(),
            name: row.name.clone(),
            value: Secret(row.value.clone()),
            path: if row.path.is_empty() {
                "/".into()
            } else {
                row.path.clone()
            },
            secure: row.secure,
            http_only: row.http_only,
            same_site: same_site(row.same_site, row.raw_same_site),
            expires,
            partition,
        });
    }
    read
}

/// Unknown values stay unspecified, since `None` would let a cookie go with
/// requests from other sites.
fn same_site(value: Option<i64>, raw: Option<i64>) -> SameSite {
    match (value, raw) {
        (Some(1), Some(0)) => SameSite::Unspecified,
        (Some(0), _) => SameSite::None,
        (Some(1), _) => SameSite::Lax,
        (Some(2), _) => SameSite::Strict,
        _ => SameSite::Unspecified,
    }
}

/// The partition of a cookie from its origin attributes, like
/// `^partitionKey=%28https%2Cexample.com%29`. An error for any other
/// attribute, a container's or a private window's.
fn partition(attributes: &str) -> Result<Option<Partition>, ()> {
    let Some(pairs) = attributes.strip_prefix('^') else {
        return if attributes.is_empty() {
            Ok(None)
        } else {
            Err(())
        };
    };
    let mut partition = None;
    for pair in pairs.split('&') {
        let (name, value) = pair.split_once('=').ok_or(())?;
        if name != "partitionKey" {
            return Err(());
        }
        let decoded = percent_decode(value).ok_or(())?;
        let inner = decoded
            .strip_prefix('(')
            .and_then(|key| key.strip_suffix(')'))
            .ok_or(())?;
        let mut parts = inner.split(',');
        let scheme = parts.next().ok_or(())?;
        let host = parts.next().ok_or(())?;
        if !matches!(scheme, "https" | "http") || host.is_empty() {
            return Err(());
        }
        let mut cross_site_ancestor = false;
        for part in parts {
            match part {
                "f" => cross_site_ancestor = true,
                port if port.parse::<u16>().is_ok() => {}
                _ => return Err(()),
            }
        }
        partition = Some(Partition {
            top_level_site: format!("{scheme}://{host}"),
            cross_site_ancestor,
        });
    }
    Ok(partition)
}

fn percent_decode(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let hex = text.get(index + 1..index + 3)?;
            decoded.push(u8::from_str_radix(hex, 16).ok()?);
            index += 3;
        } else {
            decoded.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(decoded).ok()
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// A Firefox database with made-up cookies, in the shape of `version`.
    pub fn jar(path: &std::path::Path, version: i64) -> Connection {
        let connection = Connection::open(path).unwrap();
        connection
            .execute_batch(&format!(
                "pragma user_version = {version};
                create table moz_cookies (id integer primary key, originAttributes text not null default '',
                    name text, value text, host text, path text, expiry integer, lastAccessed integer,
                    creationTime integer, isSecure integer, isHttpOnly integer, sameSite integer,
                    rawSameSite integer, schemeMap integer);"
            ))
            .unwrap();
        connection
    }

    pub fn add(connection: &Connection, host: &str, name: &str, expiry: i64, attributes: &str) {
        connection
            .execute(
                "insert into moz_cookies (originAttributes, name, value, host, path, expiry,
                    isSecure, isHttpOnly, sameSite, rawSameSite)
                values (?1, ?2, 'value', ?3, '/', ?4, 1, 0, 1, 0)",
                rusqlite::params![attributes, name, host, expiry],
            )
            .unwrap();
    }

    #[test]
    fn reads_cookies_and_leaves_containers_out() {
        let folder = tempfile::tempdir().unwrap();
        let connection = jar(&folder.path().join("cookies.sqlite"), 16);
        add(&connection, ".example.com", "sid", 1_900_000_000_000, "");
        add(
            &connection,
            "chips.dev",
            "p",
            1_900_000_000_000,
            "^partitionKey=%28https%2Ctop.dev%29",
        );
        add(
            &connection,
            "box.dev",
            "c",
            1_900_000_000_000,
            "^userContextId=1",
        );
        add(
            &connection,
            "private.dev",
            "c",
            1_900_000_000_000,
            "^privateBrowsingId=1",
        );
        add(&connection, "old.dev", "c", 1_000, "");
        let read = cookies(rows(&connection).unwrap(), |_| true, 1_700_000_000.0);
        let names: Vec<_> = read
            .cookies
            .iter()
            .map(|cookie| cookie.name.as_str())
            .collect();
        assert_eq!(names, ["sid", "p"]);
        assert_eq!(read.cookies[0].expires, Some(1_900_000_000.0));
        assert_eq!(read.cookies[0].value, Secret("value".into()));
        assert_eq!(
            read.cookies[1].partition,
            Some(Partition {
                top_level_site: "https://top.dev".into(),
                cross_site_ancestor: false
            })
        );
        assert_eq!(read.skipped, 2);
        assert_eq!(read.skipped_hosts, ["box.dev", "private.dev"]);
    }

    #[test]
    fn reads_older_schemas() {
        let folder = tempfile::tempdir().unwrap();
        let connection = jar(&folder.path().join("cookies.sqlite"), 12);
        add(&connection, "a.com", "a", 1_900_000_000, "");
        let read = cookies(rows(&connection).unwrap(), |_| true, 0.0);
        assert_eq!(read.cookies[0].expires, Some(1_900_000_000.0), "in seconds");
        assert_eq!(
            read.cookies[0].same_site,
            SameSite::Unspecified,
            "Lax by default, unspecified by the site"
        );
    }

    #[test]
    fn reads_partition_keys() {
        assert_eq!(partition(""), Ok(None));
        assert_eq!(
            partition("^partitionKey=(https,a.com,8443,f)"),
            Ok(Some(Partition {
                top_level_site: "https://a.com".into(),
                cross_site_ancestor: true
            }))
        );
        assert_eq!(partition("^partitionKey=(file,x)"), Err(()));
        assert_eq!(
            partition("^userContextId=2&partitionKey=(https,a.com)"),
            Err(())
        );
        assert_eq!(partition("junk"), Err(()));
    }

    #[test]
    fn refuses_what_isnt_a_firefox_database() {
        let folder = tempfile::tempdir().unwrap();
        let other = Connection::open(folder.path().join("other")).unwrap();
        other
            .execute_batch("create table moz_cookies (a);")
            .unwrap();
        assert!(matches!(rows(&other), Err(Blocked::UnknownFormat)));
    }
}
