// Adapted from T3 Code (MIT), apps/desktop/src/preview/BrowserImport/SafariCookies.ts.
//! Safari's `Cookies.binarycookies`, read from memory.

use super::{
    Blocked, Read,
    cookie::{Cookie, Entry, SameSite, Secret},
};

/// Safari counts seconds from 2001.
const APPLE_EPOCH_OFFSET_SECONDS: f64 = 978_307_200.0;
const PAGE_HEADER: usize = 12;
const RECORD_HEADER: usize = 56;
const SECURE: u32 = 0x1;
const HTTP_ONLY: u32 = 0x4;

fn u32_be(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(bytes.get(at..at + 4)?.try_into().ok()?))
}

fn u32_le(bytes: &[u8], at: usize) -> Option<usize> {
    Some(u32::from_le_bytes(bytes.get(at..at + 4)?.try_into().ok()?) as usize)
}

fn f64_le(bytes: &[u8], at: usize) -> Option<f64> {
    Some(f64::from_le_bytes(bytes.get(at..at + 8)?.try_into().ok()?))
}

fn c_string(bytes: &[u8], start: usize) -> String {
    let rest = &bytes[start..];
    let end = rest
        .iter()
        .position(|byte| *byte == 0)
        .unwrap_or(rest.len());
    String::from_utf8_lossy(&rest[..end]).into_owned()
}

/// Every cookie of the file. Any page or record out of its bounds makes the
/// whole file unknown, rather than inventing cookies from what's there.
pub fn parse(bytes: &[u8]) -> Result<Vec<Cookie>, Blocked> {
    parse_checked(bytes).ok_or(Blocked::UnknownFormat)
}

fn parse_checked(bytes: &[u8]) -> Option<Vec<Cookie>> {
    if bytes.get(..4)? != b"cook" {
        return None;
    }
    let pages = u32_be(bytes, 4)? as usize;
    let mut start = 8usize.checked_add(pages.checked_mul(4)?)?;
    if start > bytes.len() {
        return None;
    }
    let sizes: Vec<usize> = (0..pages)
        .map(|index| u32_be(bytes, 8 + index * 4).map(|size| size as usize))
        .collect::<Option<_>>()?;
    let mut cookies = Vec::new();
    for size in sizes {
        let end = start.checked_add(size)?;
        if size < PAGE_HEADER || end > bytes.len() {
            return None;
        }
        let page = &bytes[start..end];
        start = end;
        // The body of a page is little-endian.
        let count = u32_le(page, 4)?;
        let table_end = PAGE_HEADER.checked_add(count.checked_mul(4)?)?;
        if table_end > page.len() {
            return None;
        }
        let mut records = Vec::with_capacity(count);
        for index in 0..count {
            let record_start = u32_le(page, 8 + index * 4)?;
            if record_start < table_end || record_start + RECORD_HEADER > page.len() {
                return None;
            }
            let record_size = u32_le(page, record_start)?;
            let record_end = record_start.checked_add(record_size)?;
            if record_size < RECORD_HEADER || record_end > page.len() {
                return None;
            }
            records.push((record_start, record_end));
        }
        let mut sorted = records.clone();
        sorted.sort_unstable();
        if sorted.windows(2).any(|pair| pair[1].0 < pair[0].1) {
            return None;
        }
        for (record_start, record_end) in records {
            let record = &page[record_start..record_end];
            let flags = u32_le(record, 8)? as u32;
            let offsets = [16, 20, 24, 28].map(|at| u32_le(record, at));
            let [Some(host), Some(name), Some(path), Some(value)] = offsets else {
                return None;
            };
            if [host, name, path, value]
                .iter()
                .any(|offset| *offset < RECORD_HEADER || *offset >= record.len())
            {
                return None;
            }
            let expiry = f64_le(record, 40)?;
            let host = c_string(record, host);
            let name = c_string(record, name);
            if host.is_empty() || name.is_empty() {
                continue;
            }
            let path = c_string(record, path);
            cookies.push(Cookie {
                host,
                name,
                value: Secret(c_string(record, value)),
                path: if path.is_empty() { "/".into() } else { path },
                secure: flags & SECURE != 0,
                http_only: flags & HTTP_ONLY != 0,
                // Safari's SameSite flags aren't documented, and guessing
                // `None` would let it go with requests from other sites.
                same_site: SameSite::Lax,
                expires: (expiry > 0.0 && expiry.is_finite())
                    .then(|| expiry.floor() + APPLE_EPOCH_OFFSET_SECONDS),
                partition: None,
            });
        }
    }
    // Pages end with an 8-byte checksum and an optional length-prefixed plist.
    let trailer = bytes.len() - start;
    let valid = trailer == 0
        || trailer == 8
        || (trailer >= 12 && Some(trailer) == u32_be(bytes, start + 8).map(|n| 12 + n as usize));
    valid.then_some(cookies)
}

pub fn entries(cookies: &[Cookie]) -> impl Iterator<Item = Entry> + '_ {
    cookies.iter().map(|cookie| Entry {
        host: cookie.host.clone(),
        expires: cookie.expires,
    })
}

pub fn chosen(cookies: Vec<Cookie>, wanted: impl Fn(&str) -> bool, now: f64) -> Read {
    let mut read = Read::default();
    read.cookies = cookies
        .into_iter()
        .filter(|cookie| wanted(&cookie.host) && !cookie.expires.is_some_and(|end| end <= now))
        .collect();
    read
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub struct Made<'a> {
        pub host: &'a str,
        pub name: &'a str,
        pub value: &'a str,
        pub flags: u32,
        pub expiry: f64,
    }

    /// A `Cookies.binarycookies` with made-up cookies on one page.
    pub fn binary(cookies: &[Made]) -> Vec<u8> {
        let records: Vec<Vec<u8>> = cookies
            .iter()
            .map(|made| {
                let mut strings = Vec::new();
                let mut offsets = Vec::new();
                for text in [made.host, made.name, "/", made.value] {
                    offsets.push((RECORD_HEADER + strings.len()) as u32);
                    strings.extend_from_slice(text.as_bytes());
                    strings.push(0);
                }
                let size = (RECORD_HEADER + strings.len()) as u32;
                let mut record = Vec::new();
                record.extend(size.to_le_bytes());
                record.extend(0u32.to_le_bytes());
                record.extend(made.flags.to_le_bytes());
                record.extend(0u32.to_le_bytes());
                for offset in offsets {
                    record.extend(offset.to_le_bytes());
                }
                record.extend([0; 8]);
                record.extend(made.expiry.to_le_bytes());
                record.extend(0f64.to_le_bytes());
                record.extend(strings);
                record
            })
            .collect();
        let mut page = vec![0, 0, 1, 0];
        page.extend((records.len() as u32).to_le_bytes());
        let mut at = 8 + records.len() * 4 + 4;
        for record in &records {
            page.extend((at as u32).to_le_bytes());
            at += record.len();
        }
        page.extend([0; 4]);
        for record in records {
            page.extend(record);
        }
        let mut file = b"cook".to_vec();
        file.extend(1u32.to_be_bytes());
        file.extend((page.len() as u32).to_be_bytes());
        file.extend(page);
        file.extend([0; 8]);
        file
    }

    #[test]
    fn reads_made_up_cookies() {
        let file = binary(&[
            Made {
                host: ".example.com",
                name: "sid",
                value: "s3cret",
                flags: SECURE | HTTP_ONLY,
                expiry: 900_000_000.5,
            },
            Made {
                host: "a.org",
                name: "b",
                value: "c",
                flags: 0,
                expiry: 0.0,
            },
        ]);
        let cookies = parse(&file).unwrap();
        assert_eq!(cookies.len(), 2);
        assert_eq!(cookies[0].host, ".example.com");
        assert_eq!(cookies[0].value, Secret("s3cret".into()));
        assert!(cookies[0].secure && cookies[0].http_only);
        assert_eq!(cookies[0].expires, Some(1_878_307_200.0));
        assert_eq!(cookies[1].expires, None);
        assert!(!cookies[1].secure);
        let read = chosen(cookies, |host| host == "a.org", 0.0);
        assert_eq!(read.cookies.len(), 1);
    }

    #[test]
    fn refuses_a_damaged_file() {
        let file = binary(&[Made {
            host: "a.com",
            name: "n",
            value: "v",
            flags: 0,
            expiry: 0.0,
        }]);
        assert!(matches!(parse(b"nope"), Err(Blocked::UnknownFormat)));
        assert!(matches!(
            parse(&file[..file.len() - 20]),
            Err(Blocked::UnknownFormat)
        ));
        let mut overlapping = file.clone();
        // The record's size runs past its page.
        let record = 8 + 4 + 16;
        overlapping[record..record + 4].copy_from_slice(&9999u32.to_le_bytes());
        assert!(matches!(parse(&overlapping), Err(Blocked::UnknownFormat)));
    }
}
