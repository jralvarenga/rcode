// Adapted from T3 Code (MIT), apps/desktop/src/preview/BrowserImport/ChromiumCookies.ts.
//! Chromium's cookie database: Chrome, Edge, Brave, Arc and the others.

use super::{
    Blocked, Read,
    cookie::{Cookie, Entry, Partition, SameSite, Secret},
    keys::{Key, Keys},
};
use aes::cipher::{BlockDecryptMut, KeyIvInit, block_padding::Pkcs7};
use rusqlite::Connection;
use sha2::{Digest, Sha256};

/// Microseconds from 1601, when Chromium's clock starts, to 1970.
const WEBKIT_EPOCH_OFFSET_SECONDS: i64 = 11_644_473_600;
/// OSCrypt's CBC mode uses 16 spaces for every record.
const IV: [u8; 16] = [b' '; 16];
/// From this version, the plaintext starts with the SHA-256 of its host.
const DOMAIN_BOUND: i64 = 24;

type Decryptor = cbc::Decryptor<aes::Aes128>;

/// A row as it's kept, its value still encrypted.
pub struct Row {
    host: String,
    name: String,
    value: String,
    encrypted: Vec<u8>,
    path: String,
    expires: Option<f64>,
    secure: bool,
    http_only: bool,
    same_site: i64,
    top_frame_site: String,
    cross_site_ancestor: bool,
}

pub struct Rows {
    pub rows: Vec<Row>,
    version: i64,
}

impl Rows {
    pub fn entries(&self) -> impl Iterator<Item = Entry> + '_ {
        self.rows.iter().map(|row| Entry {
            host: row.host.clone(),
            expires: row.expires,
        })
    }
}

/// Reads every cookie of a copy, without decrypting any.
pub fn rows(connection: &Connection) -> Result<Rows, Blocked> {
    let failed = |_| Blocked::UnknownFormat;
    let tables: i64 = connection
        .query_row(
            "select count(*) from sqlite_master where type = 'table'",
            [],
            |row| row.get(0),
        )
        .map_err(failed)?;
    // Chromium razes a damaged jar to a file without tables, and makes it
    // again with its next write.
    if tables == 0 {
        return Ok(Rows {
            rows: Vec::new(),
            version: 0,
        });
    }
    let version: String = connection
        .query_row("select value from meta where key = 'version'", [], |row| {
            row.get::<_, rusqlite::types::Value>(0)
                .map(|value| match value {
                    rusqlite::types::Value::Integer(number) => number.to_string(),
                    rusqlite::types::Value::Text(text) => text,
                    _ => String::new(),
                })
        })
        .map_err(failed)?;
    let version: i64 = version.trim().parse().map_err(|_| Blocked::UnknownFormat)?;
    let columns = super::columns(connection, "cookies")?;
    let required = [
        "host_key",
        "name",
        "value",
        "encrypted_value",
        "path",
        "expires_utc",
        "is_secure",
        "is_httponly",
    ];
    if !required.iter().all(|column| columns.contains(*column)) {
        return Err(Blocked::UnknownFormat);
    }
    let optional = |column: &str, default: &str| {
        if columns.contains(column) {
            column.to_owned()
        } else {
            default.to_owned()
        }
    };
    let sql = format!(
        "select host_key, name, value, encrypted_value, path, expires_utc, is_secure,
            is_httponly, {}, {}, {}, {} from cookies",
        optional("samesite", "-1"),
        optional("top_frame_site_key", "''"),
        optional("has_cross_site_ancestor", "0"),
        // Older versions keep a session cookie's end anyway, so this tells.
        optional("is_persistent", "1"),
    );
    let mut statement = connection.prepare(&sql).map_err(failed)?;
    let rows = statement
        .query_map([], |row| {
            let expires: i64 = row.get(5)?;
            let is_persistent: i64 = row.get(11)?;
            Ok(Row {
                host: row.get(0)?,
                name: row.get(1)?,
                value: row.get(2)?,
                encrypted: row.get(3)?,
                path: row.get(4)?,
                expires: (expires > 0 && is_persistent != 0)
                    .then(|| (expires / 1_000_000 - WEBKIT_EPOCH_OFFSET_SECONDS) as f64),
                secure: row.get::<_, i64>(6)? != 0,
                http_only: row.get::<_, i64>(7)? != 0,
                same_site: row.get(8)?,
                top_frame_site: row.get(9)?,
                cross_site_ancestor: row.get::<_, i64>(10)? != 0,
            })
        })
        .map_err(failed)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(failed)?;
    Ok(Rows { rows, version })
}

/// Decrypts the rows of the chosen sites. What can't be decrypted or set is
/// counted with its host.
pub fn decrypt(
    rows: Rows,
    keys: &Keys,
    is_mac: bool,
    wanted: impl Fn(&str) -> bool,
    now: f64,
) -> Result<Read, Blocked> {
    let mut read = Read::default();
    let mut needed_v11 = false;
    for row in rows.rows {
        if !wanted(&row.host) || row.expires.is_some_and(|expires| expires <= now) {
            continue;
        }
        let partition = if row.top_frame_site.is_empty() {
            None
        } else if let Some(site) = top_level_site(&row.top_frame_site) {
            Some(Partition {
                top_level_site: site,
                cross_site_ancestor: row.cross_site_ancestor,
            })
        } else {
            read.unreadable(&row.host);
            continue;
        };
        let value = if row.encrypted.is_empty() {
            Some(row.value.clone())
        } else {
            needed_v11 |= row.encrypted.starts_with(b"v11") && keys.v11.is_none();
            decrypt_value(&row.encrypted, keys, &row.host, rows.version, is_mac)
        };
        let Some(value) = value else {
            read.unreadable(&row.host);
            continue;
        };
        read.cookies.push(Cookie {
            path: if row.path.is_empty() {
                "/".into()
            } else {
                row.path
            },
            host: row.host,
            name: row.name,
            value: Secret(value),
            secure: row.secure,
            http_only: row.http_only,
            same_site: match row.same_site {
                0 => SameSite::None,
                1 => SameSite::Lax,
                2 => SameSite::Strict,
                _ => SameSite::Unspecified,
            },
            expires: row.expires,
            partition,
        });
    }
    // Nothing could be read because the keyring had no answer: say why.
    if read.cookies.is_empty()
        && needed_v11
        && let Some(blocked) = keys.v11_blocked
    {
        return Err(blocked);
    }
    Ok(read)
}

/// `https://example.com` from a partition key, or none for one rcode can't
/// give the browser, like an opaque origin's.
fn top_level_site(key: &str) -> Option<String> {
    let (scheme, host) = key.split_once("://")?;
    let valid_host = !host.is_empty()
        && host
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || "-.[]:".contains(char));
    (matches!(scheme, "https" | "http") && valid_host).then(|| key.to_owned())
}

pub fn decrypt_value(
    encrypted: &[u8],
    keys: &Keys,
    host: &str,
    version: i64,
    is_mac: bool,
) -> Option<String> {
    let (prefix, payload) = encrypted.split_at(encrypted.len().min(3));
    let plain = match prefix {
        b"v10" => {
            let tries = [
                keys.v10.as_ref(),
                (!is_mac).then_some(keys.empty.as_ref()).flatten(),
            ];
            tries
                .into_iter()
                .flatten()
                .find_map(|key| cbc(payload, key))
        }
        b"v11" if !is_mac => [keys.v11.as_ref(), keys.empty.as_ref()]
            .into_iter()
            .flatten()
            .find_map(|key| cbc(payload, key)),
        b"v11" => None,
        // Values from before Chromium encrypted them.
        _ => Some(encrypted.to_vec()),
    }?;
    let plain = if version >= DOMAIN_BOUND {
        let hash = Sha256::digest(host.as_bytes());
        plain.strip_prefix(hash.as_slice())?.to_vec()
    } else {
        plain
    };
    String::from_utf8(plain).ok()
}

fn cbc(payload: &[u8], key: &Key) -> Option<Vec<u8>> {
    Decryptor::new(&key.0.into(), &IV.into())
        .decrypt_padded_vec_mut::<Pkcs7>(payload)
        .ok()
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::browser::import::keys::{linux_keys, mac_keys};
    use aes::cipher::BlockEncryptMut;

    type Encryptor = cbc::Encryptor<aes::Aes128>;

    pub fn encrypt(prefix: &str, plain: &[u8], key: &Key) -> Vec<u8> {
        let sealed =
            Encryptor::new(&key.0.into(), &IV.into()).encrypt_padded_vec_mut::<Pkcs7>(plain);
        [prefix.as_bytes(), &sealed].concat()
    }

    /// A Chrome jar with made-up cookies, in the shape of `version`.
    pub fn jar(path: &std::path::Path, version: i64) -> Connection {
        let connection = Connection::open(path).unwrap();
        connection
            .execute_batch(&format!(
                "create table meta (key text primary key, value text);
                insert into meta values ('version', '{version}');
                create table cookies (creation_utc integer, host_key text, top_frame_site_key text,
                    name text, value text, encrypted_value blob, path text, expires_utc integer,
                    is_secure integer, is_httponly integer, last_access_utc integer,
                    has_expires integer, is_persistent integer, priority integer,
                    samesite integer, source_scheme integer, has_cross_site_ancestor integer);"
            ))
            .unwrap();
        connection
    }

    pub fn add(
        connection: &Connection,
        host: &str,
        name: &str,
        encrypted: &[u8],
        expires_unix: i64,
        partition: &str,
    ) {
        let expires = if expires_unix == 0 {
            0
        } else {
            (expires_unix + WEBKIT_EPOCH_OFFSET_SECONDS) * 1_000_000
        };
        connection
            .execute(
                "insert into cookies values (0, ?1, ?2, ?3, '', ?4, '/', ?5, 1, 1, 0, 1, ?6, 1, 1, 2, 1)",
                rusqlite::params![host, partition, name, encrypted, expires, (expires != 0) as i64],
            )
            .unwrap();
    }

    fn bound(host: &str, value: &str) -> Vec<u8> {
        [Sha256::digest(host.as_bytes()).as_slice(), value.as_bytes()].concat()
    }

    #[test]
    fn decrypts_a_mac_jar_with_its_key() {
        let folder = tempfile::tempdir().unwrap();
        let keys = mac_keys("made-up passphrase");
        let key = keys.v10.as_ref().unwrap();
        let connection = jar(&folder.path().join("Cookies"), 24);
        let future = 1_900_000_000;
        add(
            &connection,
            ".example.com",
            "sid",
            &encrypt("v10", &bound(".example.com", "s3cret"), key),
            future,
            "",
        );
        add(
            &connection,
            "example.com",
            "session",
            &encrypt("v10", &bound("example.com", "x"), key),
            0,
            "",
        );
        add(
            &connection,
            "other.org",
            "old",
            &encrypt("v10", &bound("other.org", "x"), key),
            1_000,
            "",
        );
        add(
            &connection,
            "chips.dev",
            "p",
            &encrypt("v10", &bound("chips.dev", "y"), key),
            future,
            "https://top.dev",
        );
        add(
            &connection,
            "bad.dev",
            "b",
            b"v10garbage-not-a-block",
            future,
            "",
        );
        add(
            &connection,
            "opaque.dev",
            "o",
            &encrypt("v10", &bound("opaque.dev", "z"), key),
            future,
            "chrome-extension://x",
        );
        let other = mac_keys("another passphrase");
        add(
            &connection,
            "wrong.dev",
            "w",
            &encrypt("v10", &bound("wrong.dev", "z"), other.v10.as_ref().unwrap()),
            future,
            "",
        );

        let rows = rows(&connection).unwrap();
        assert_eq!(rows.rows.len(), 7);
        let read = decrypt(rows, &keys, true, |_| true, 1_700_000_000.0).unwrap();
        let names: Vec<_> = read
            .cookies
            .iter()
            .map(|cookie| cookie.name.as_str())
            .collect();
        assert_eq!(
            names,
            ["sid", "session", "p"],
            "the expired one is left out"
        );
        assert_eq!(read.cookies[0].value, Secret("s3cret".into()));
        assert_eq!(read.cookies[0].same_site, SameSite::Lax);
        assert!(read.cookies[0].http_only && read.cookies[0].secure);
        assert_eq!(read.cookies[0].expires, Some(future as f64));
        assert_eq!(read.cookies[1].expires, None, "a session cookie");
        assert_eq!(
            read.cookies[2].partition,
            Some(Partition {
                top_level_site: "https://top.dev".into(),
                cross_site_ancestor: true
            })
        );
        assert_eq!(read.skipped, 3);
        assert_eq!(read.skipped_hosts, ["bad.dev", "opaque.dev", "wrong.dev"]);
    }

    #[test]
    fn reads_only_the_chosen_sites() {
        let folder = tempfile::tempdir().unwrap();
        let keys = mac_keys("k");
        let key = keys.v10.as_ref().unwrap();
        let connection = jar(&folder.path().join("Cookies"), 20);
        add(
            &connection,
            ".a.com",
            "a",
            &encrypt("v10", b"1", key),
            0,
            "",
        );
        add(&connection, "b.com", "b", &encrypt("v10", b"2", key), 0, "");
        let read = decrypt(
            rows(&connection).unwrap(),
            &keys,
            true,
            |host| host.ends_with("a.com"),
            0.0,
        )
        .unwrap();
        assert_eq!(read.cookies.len(), 1);
        assert_eq!(
            read.cookies[0].value,
            Secret("1".into()),
            "no domain hash before version 24"
        );
    }

    #[test]
    fn decrypts_linux_values_with_each_key() {
        let keys = linux_keys(Some("keyring secret"));
        let v10 = encrypt("v10", b"ten", keys.v10.as_ref().unwrap());
        let v11 = encrypt("v11", b"eleven", keys.v11.as_ref().unwrap());
        let empty = encrypt("v11", b"empty", keys.empty.as_ref().unwrap());
        assert_eq!(
            decrypt_value(&v10, &keys, "h", 20, false).as_deref(),
            Some("ten")
        );
        assert_eq!(
            decrypt_value(&v11, &keys, "h", 20, false).as_deref(),
            Some("eleven")
        );
        assert_eq!(
            decrypt_value(&empty, &keys, "h", 20, false).as_deref(),
            Some("empty")
        );
        assert_eq!(
            decrypt_value(b"plain", &keys, "h", 20, false).as_deref(),
            Some("plain")
        );
        assert_eq!(
            decrypt_value(&v11, &keys, "h", 20, true),
            None,
            "macOS has no v11"
        );
    }

    #[test]
    fn says_why_when_the_keyring_had_no_answer() {
        let folder = tempfile::tempdir().unwrap();
        let mut keys = linux_keys(None);
        keys.v11_blocked = Some(Blocked::KeychainUnavailable);
        let sealed = encrypt(
            "v11",
            b"x",
            &crate::browser::import::keys::derive(b"other", 1),
        );
        let connection = jar(&folder.path().join("Cookies"), 20);
        add(&connection, "a.com", "a", &sealed, 0, "");
        let result = decrypt(rows(&connection).unwrap(), &keys, false, |_| true, 0.0);
        assert!(matches!(result, Err(Blocked::KeychainUnavailable)));
    }

    #[test]
    fn tells_an_empty_jar_from_an_unknown_one() {
        let folder = tempfile::tempdir().unwrap();
        let empty = Connection::open(folder.path().join("razed")).unwrap();
        assert!(rows(&empty).unwrap().rows.is_empty());
        let unknown = Connection::open(folder.path().join("unknown")).unwrap();
        unknown.execute_batch("create table other (a);").unwrap();
        assert!(matches!(rows(&unknown), Err(Blocked::UnknownFormat)));
        let old = Connection::open(folder.path().join("old")).unwrap();
        old.execute_batch(
            "create table meta (key, value); insert into meta values ('version', 9);
            create table cookies (host_key, name, value, encrypted_value, path, expires_utc,
                is_secure, is_httponly);
            insert into cookies values ('a.com', 'n', 'plain', x'', '/', 0, 0, 0);",
        )
        .unwrap();
        let read = decrypt(rows(&old).unwrap(), &Keys::default(), true, |_| true, 0.0).unwrap();
        assert_eq!(read.cookies[0].value, Secret("plain".into()));
        assert_eq!(read.cookies[0].same_site, SameSite::Unspecified);
    }
}
