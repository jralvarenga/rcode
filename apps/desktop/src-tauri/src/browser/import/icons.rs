//! The icons a browser already keeps of the sites it opened, for the list of
//! sites to import. They're read from its own files, so no site is asked.

use super::{
    Blocked, columns,
    cookie::site_of,
    resolve, snapshot,
    sources::{Engine, Places},
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use reqwest::Url;
use rusqlite::Connection;
use std::{
    cmp::Reverse,
    collections::{BTreeMap, HashMap, HashSet},
};

const LARGEST_ICON: usize = 128 * 1024;
/// They show at 16 points, on screens with two pixels in each.
const WANTED_WIDTH: i64 = 32;

/// An icon, and a page it was seen on.
struct Seen {
    page: String,
    /// The row that holds the picture.
    picture: i64,
    /// Shared by every size of the same icon.
    icon: i64,
    width: i64,
}

/// The icons of the sites that have one, as data URLs. Safari's aren't read,
/// since how it keeps them isn't documented.
pub fn read(
    places: &Places,
    source: &str,
    profile: &str,
    wanted: &HashSet<String>,
) -> Result<BTreeMap<String, String>, Blocked> {
    let (source, cookies) = resolve(places, source, profile)?;
    let file = match source.engine {
        Engine::Safari => return Ok(BTreeMap::new()),
        Engine::Firefox => "favicons.sqlite",
        Engine::Chromium => "Favicons",
    };
    // Chromium's cookies can be one folder further in, in `Network`.
    let database = cookies
        .ancestors()
        .skip(1)
        .take(2)
        .map(|folder| folder.join(file))
        .find(|path| path.is_file());
    let Some(database) = database else {
        return Ok(BTreeMap::new());
    };
    let copy = snapshot::copy_database(&database)?;
    let connection = copy.open()?;
    let (seen, picture) = match source.engine {
        Engine::Firefox => (
            firefox(&connection)?,
            "select data from moz_icons where id = ?1",
        ),
        _ => (
            chromium(&connection)?,
            "select image_data from favicon_bitmaps where id = ?1",
        ),
    };
    let mut pictures = connection
        .prepare(picture)
        .map_err(|_| Blocked::UnknownFormat)?;
    Ok(choose(seen, wanted)
        .into_iter()
        .filter_map(|(site, id)| {
            let bytes: Vec<u8> = pictures.query_row([id], |row| row.get(0)).ok()?;
            Some((site, data_url(&bytes)?))
        })
        .collect())
}

fn rows(connection: &Connection, query: &str) -> Result<Vec<Seen>, Blocked> {
    let failed = |_| Blocked::UnknownFormat;
    let mut statement = connection.prepare(query).map_err(failed)?;
    statement
        .query_map([], |row| {
            Ok(Seen {
                page: row.get(0)?,
                picture: row.get(1)?,
                icon: row.get(2)?,
                width: row.get(3)?,
            })
        })
        .map_err(failed)?
        .collect::<Result<_, _>>()
        .map_err(failed)
}

fn chromium(connection: &Connection) -> Result<Vec<Seen>, Blocked> {
    columns(connection, "icon_mapping")?;
    rows(
        connection,
        "select m.page_url, b.id, b.icon_id, b.width
         from icon_mapping m join favicon_bitmaps b on b.icon_id = m.icon_id
         where length(b.image_data) > 0",
    )
}

/// An icon at a site's root, `/favicon.ico`, isn't tied to any page, so its
/// own address stands for one.
fn firefox(connection: &Connection) -> Result<Vec<Seen>, Blocked> {
    columns(connection, "moz_icons")?;
    rows(
        connection,
        "select p.page_url, i.id, i.id, i.width
         from moz_pages_w_icons p
         join moz_icons_to_pages t on t.page_id = p.id
         join moz_icons i on i.id = t.icon_id
         where length(i.data) > 0
         union all
         select icon_url, id, id, width from moz_icons
         where root = 1 and length(data) > 0",
    )
}

/// How well a page stands for its site, the lowest best: its front page, then
/// any page of its own, then the subdomains, which often have other icons.
fn distance(url: &Url, host: &str, site: &str) -> u8 {
    let is_own = host == site || host.strip_prefix("www.") == Some(site);
    let is_front = matches!(url.path(), "/" | "/favicon.ico");
    match (is_own, is_front) {
        (true, true) => 0,
        (true, false) => 1,
        (false, true) => 2,
        (false, false) => 3,
    }
}

/// The picture of each wanted site: the icon most of its closest pages have,
/// in the smallest size that is sharp.
fn choose(seen: Vec<Seen>, wanted: &HashSet<String>) -> BTreeMap<String, i64> {
    // Each site's icons: their closest page, how many pages, and their sizes.
    type Icons = HashMap<i64, (u8, usize, Vec<(i64, i64)>)>;
    let mut sites = BTreeMap::<String, Icons>::new();
    for Seen {
        page,
        picture,
        icon,
        width,
    } in seen
    {
        let Ok(url) = Url::parse(&page) else { continue };
        let Some(host) = url.host_str() else { continue };
        let site = site_of(host);
        if !wanted.contains(&site) {
            continue;
        }
        let distance = distance(&url, host, &site);
        let (closest, pages, sizes) = sites
            .entry(site)
            .or_default()
            .entry(icon)
            .or_insert_with(|| (distance, 0, Vec::new()));
        if distance < *closest {
            (*closest, *pages) = (distance, 0);
        }
        if distance == *closest {
            *pages += 1;
        }
        if !sizes.contains(&(width, picture)) {
            sizes.push((width, picture));
        }
    }
    sites
        .into_iter()
        .filter_map(|(site, icons)| {
            let (_, (_, _, sizes)) = icons
                .into_iter()
                .min_by_key(|(icon, (closest, pages, _))| (*closest, Reverse(*pages), *icon))?;
            let (_, picture) = sizes.into_iter().min_by_key(|(width, _)| {
                if *width >= WANTED_WIDTH {
                    (false, *width)
                } else {
                    (true, -*width)
                }
            })?;
            Some((site, picture))
        })
        .collect()
}

/// A picture as an address the page can show, or nothing when it's another
/// kind of file. An SVG shown as an image runs no scripts.
fn data_url(bytes: &[u8]) -> Option<String> {
    if bytes.len() > LARGEST_ICON {
        return None;
    }
    let kind = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "png"
    } else if bytes.starts_with(&[0, 0, 1, 0]) {
        "x-icon"
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        "jpeg"
    } else if bytes.starts_with(b"GIF8") {
        "gif"
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        "webp"
    } else if std::str::from_utf8(bytes).is_ok_and(|text| text.contains("<svg")) {
        "svg+xml"
    } else {
        return None;
    };
    Some(format!(
        "data:image/{kind};base64,{}",
        STANDARD.encode(bytes)
    ))
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::browser::import::sources::{Os, tests::places};
    use rusqlite::params;

    fn png(name: &str) -> Vec<u8> {
        [b"\x89PNG\r\n\x1a\n", name.as_bytes()].concat()
    }

    fn shown(name: &str) -> String {
        format!("data:image/png;base64,{}", STANDARD.encode(png(name)))
    }

    fn sites(names: &[&str]) -> HashSet<String> {
        names.iter().map(|name| (*name).to_owned()).collect()
    }

    #[test]
    fn reads_the_icon_of_a_sites_front_page_from_chrome() {
        let home = tempfile::tempdir().unwrap();
        let root = home
            .path()
            .join("Library/Application Support/Google/Chrome");
        std::fs::create_dir_all(root.join("Default/Network")).unwrap();
        std::fs::write(root.join("Default/Network/Cookies"), "").unwrap();
        let database = root.join("Default/Favicons");
        let connection = Connection::open(&database).unwrap();
        connection
            .execute_batch(
                "create table icon_mapping (id integer primary key, page_url, icon_id integer);
                 create table favicon_bitmaps (id integer primary key, icon_id integer,
                    image_data blob, width integer, height integer);",
            )
            .unwrap();
        let icon = |id: i64, pages: &[&str], sizes: &[(i64, &str)]| {
            for page in pages {
                connection
                    .execute(
                        "insert into icon_mapping (page_url, icon_id) values (?1, ?2)",
                        params![page, id],
                    )
                    .unwrap();
            }
            for (width, name) in sizes {
                connection
                    .execute(
                        "insert into favicon_bitmaps (icon_id, image_data, width, height)
                         values (?1, ?2, ?3, ?3)",
                        params![id, png(name), width],
                    )
                    .unwrap();
            }
        };
        icon(
            1,
            &["https://mail.example.com/", "https://mail.example.com/a"],
            &[(32, "mail")],
        );
        icon(
            2,
            &["https://www.example.com/"],
            &[(16, "small"), (64, "large"), (32, "sharp")],
        );
        icon(3, &["https://docs.example.org/x"], &[(16, "docs")]);
        icon(4, &["https://secret.dev/"], &[(32, "secret")]);
        drop(connection);
        let before = std::fs::read(&database).unwrap();

        let found = read(
            &places(home.path(), Os::Mac),
            "chrome",
            "Default",
            &sites(&["example.com", "example.org", "nothing.dev"]),
        )
        .unwrap();
        assert_eq!(
            found,
            BTreeMap::from([
                ("example.com".to_owned(), shown("sharp")),
                ("example.org".to_owned(), shown("docs")),
            ]),
            "only the sites asked for"
        );
        assert_eq!(std::fs::read(&database).unwrap(), before);
    }

    #[test]
    fn reads_firefoxs_icons_with_those_at_a_sites_root() {
        let home = tempfile::tempdir().unwrap();
        let root = home.path().join("Library/Application Support/Firefox");
        std::fs::create_dir_all(root.join("p")).unwrap();
        std::fs::write(
            root.join("profiles.ini"),
            "[Profile0]\nName=me\nIsRelative=1\nPath=p\n",
        )
        .unwrap();
        std::fs::write(root.join("p/cookies.sqlite"), "").unwrap();
        let connection = Connection::open(root.join("p/favicons.sqlite")).unwrap();
        connection
            .execute_batch(
                "create table moz_icons (id integer primary key, icon_url, width integer,
                    root integer, data blob);
                 create table moz_pages_w_icons (id integer primary key, page_url);
                 create table moz_icons_to_pages (page_id integer, icon_id integer);
                 insert into moz_pages_w_icons values (1, 'https://example.com/a');
                 insert into moz_icons_to_pages values (1, 1);",
            )
            .unwrap();
        let add = |id: i64, url: &str, root: bool, data: &[u8]| {
            connection
                .execute(
                    "insert into moz_icons values (?1, ?2, 65535, ?3, ?4)",
                    params![id, url, root, data],
                )
                .unwrap();
        };
        add(1, "https://cdn.net/i.svg", false, b"<svg></svg>");
        add(2, "https://root.org/favicon.ico", true, &png("root"));
        add(3, "https://page.dev/favicon.ico", true, b"<html>");
        drop(connection);

        let found = read(
            &places(home.path(), Os::Mac),
            "firefox",
            "p",
            &sites(&["example.com", "root.org", "page.dev"]),
        )
        .unwrap();
        assert_eq!(
            found.keys().collect::<Vec<_>>(),
            ["example.com", "root.org"]
        );
        assert!(found["example.com"].starts_with("data:image/svg+xml;base64,"));
        assert_eq!(found["root.org"], shown("root"));
    }

    #[test]
    fn a_profile_without_icons_has_none() {
        let home = tempfile::tempdir().unwrap();
        let root = home
            .path()
            .join("Library/Application Support/Google/Chrome/Default");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("Cookies"), "").unwrap();
        let found = read(
            &places(home.path(), Os::Mac),
            "chrome",
            "Default",
            &sites(&["example.com"]),
        );
        assert_eq!(found, Ok(BTreeMap::new()));
    }
}
