use super::*;
use std::{os::unix::fs::symlink, process::Command};

struct Checkout {
    _dir: tempfile::TempDir,
    _outside: tempfile::TempDir,
    root: PathBuf,
    outside: PathBuf,
}

impl Checkout {
    fn text(&self) -> String {
        self.root.to_string_lossy().into_owned()
    }

    fn write(&self, path: &str, contents: &[u8]) {
        let full = self.root.join(path);
        fs::create_dir_all(full.parent().unwrap()).unwrap();
        fs::write(full, contents).unwrap();
    }
}

fn git(folder: &Path, args: &[&str]) {
    let done = Command::new("git")
        .args([
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@t",
            "-c",
            "commit.gpgsign=false",
        ])
        .args(args)
        .current_dir(folder)
        .output()
        .unwrap();
    assert!(
        done.status.success(),
        "{}",
        String::from_utf8_lossy(&done.stderr)
    );
}

/// A repository with a tracked file, an ignored secret, a nested clone and a
/// file outside it.
fn checkout() -> Checkout {
    let dir = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let outside_path = outside.path().canonicalize().unwrap();
    git(&root, &["init", "-q"]);
    let checkout = Checkout {
        _dir: dir,
        _outside: outside,
        root,
        outside: outside_path,
    };
    checkout.write(".gitignore", b".env\nbuild/\n");
    checkout.write("src/main.rs", b"fn main() {}\n");
    checkout.write(".env", b"TOKEN=secret\n");
    checkout.write("build/out.txt", b"built\n");
    checkout.write("nested/.gitignore", b"local.txt\n");
    checkout.write("nested/local.txt", b"nested secret\n");
    checkout.write("nested/kept.txt", b"kept\n");
    git(&checkout.root.join("nested"), &["init", "-q"]);
    git(&checkout.root, &["add", ".gitignore", "src/main.rs"]);
    git(&checkout.root, &["commit", "-qm", "first"]);
    fs::write(checkout.outside.join("secret.txt"), b"outside\n").unwrap();
    checkout
}

fn read(checkout: &Checkout, path: &str, reads_ignored: bool) -> Result<Contents, String> {
    read_file(
        &checkout.text(),
        &ReadRequest {
            path: path.into(),
            is_base64: false,
            allows_missing: false,
            reads_ignored,
        },
    )
}

fn text_of(contents: Contents) -> String {
    match contents {
        Contents::Text { text, .. } => text,
        other => panic!("not text: {other:?}"),
    }
}

#[test]
fn reads_a_file_of_the_checkout() {
    let checkout = checkout();
    assert_eq!(
        text_of(read(&checkout, "src/main.rs", false).unwrap()),
        "fn main() {}\n"
    );
    assert_eq!(
        text_of(read(&checkout, "./src/main.rs", false).unwrap()),
        "fn main() {}\n"
    );
    let absolute = checkout.root.join("src/main.rs");
    assert!(read(&checkout, &absolute.to_string_lossy(), false).is_ok());
}

#[test]
fn never_leaves_the_folder() {
    let checkout = checkout();
    let outside = checkout.outside.join("secret.txt");
    for path in [
        "../secret.txt",
        "src/../../secret.txt",
        "/etc/passwd",
        &outside.to_string_lossy(),
        "",
        "src/\0main.rs",
    ] {
        assert!(read(&checkout, path, true).is_err(), "{path:?} was read");
    }
    // An encoded path is a name like any other, which isn't there.
    assert!(read(&checkout, "%2e%2e/secret.txt", true).is_err());
    assert!(read(&checkout, "..%2fsecret.txt", true).is_err());
}

#[test]
fn links_count_only_inside_the_folder() {
    let checkout = checkout();
    symlink(
        checkout.outside.join("secret.txt"),
        checkout.root.join("out.txt"),
    )
    .unwrap();
    symlink(&checkout.outside, checkout.root.join("away")).unwrap();
    symlink(
        checkout.root.join("src/main.rs"),
        checkout.root.join("main-link.rs"),
    )
    .unwrap();
    symlink(checkout.root.join(".env"), checkout.root.join("env-link")).unwrap();
    symlink(
        checkout.root.join(".git/config"),
        checkout.root.join("config-link"),
    )
    .unwrap();
    assert!(read(&checkout, "out.txt", true).is_err());
    assert!(read(&checkout, "away/secret.txt", true).is_err());
    assert!(read(&checkout, "config-link", true).is_err());
    assert_eq!(
        text_of(read(&checkout, "main-link.rs", false).unwrap()),
        "fn main() {}\n"
    );
    // A tracked link to a secret is the secret.
    assert!(read(&checkout, "env-link", false).is_err());
    assert!(read(&checkout, "env-link", true).is_ok());
    let listed = entries(&checkout.text(), Some("")).unwrap().entries;
    let names: Vec<&str> = listed.iter().map(|entry| entry.path.as_str()).collect();
    assert!(names.contains(&"main-link.rs"));
    assert!(!names.contains(&"out.txt"));
    assert!(!names.contains(&"away"));
    assert!(!names.contains(&"config-link"));
}

#[test]
fn git_s_own_files_are_never_reached() {
    let checkout = checkout();
    for path in [
        ".git/config",
        ".GIT/config",
        "nested/.git/config",
        "src/../.git/HEAD",
    ] {
        assert!(read(&checkout, path, true).is_err(), "{path} was read");
    }
    assert!(entries(&checkout.text(), Some(".git")).is_err());
    let listed = entries(&checkout.text(), Some("")).unwrap().entries;
    assert!(listed.iter().all(|entry| entry.path != ".git"));
    let nested = entries(&checkout.text(), Some("nested")).unwrap().entries;
    assert!(nested.iter().all(|entry| entry.path != "nested/.git"));
    let everything = entries(&checkout.text(), None).unwrap().entries;
    assert!(everything.iter().all(|entry| !entry.path.contains(".git/")));
}

#[test]
fn ignored_files_are_marked_and_read_only_with_terminals() {
    let checkout = checkout();
    let listed = entries(&checkout.text(), Some("")).unwrap().entries;
    let find = |path: &str| listed.iter().find(|entry| entry.path == path).cloned();
    assert!(find(".env").unwrap().is_ignored);
    assert!(find("build").unwrap().is_ignored);
    assert!(!find("src").unwrap().is_ignored);
    assert!(!find(".gitignore").unwrap().is_ignored);
    assert!(read(&checkout, ".env", false).is_err());
    assert!(read(&checkout, "build/out.txt", false).is_err());
    assert_eq!(
        text_of(read(&checkout, ".env", true).unwrap()),
        "TOKEN=secret\n"
    );
    // A search leaves out what git ignores.
    let all = entries(&checkout.text(), None).unwrap().entries;
    assert!(
        all.iter()
            .all(|entry| entry.path != ".env" && !entry.path.starts_with("build"))
    );
}

#[test]
fn a_repository_in_an_ignored_folder_is_ignored_whole() {
    let checkout = checkout();
    checkout.write(".gitignore", b".env\nprivate/\n");
    checkout.write("private/clone/notes.txt", b"secret\n");
    git(&checkout.root.join("private/clone"), &["init", "-q"]);
    assert!(read(&checkout, "private/clone/notes.txt", false).is_err());
    assert!(read(&checkout, "private/clone/notes.txt", true).is_ok());
    let listed = entries(&checkout.text(), Some("private/clone"))
        .unwrap()
        .entries;
    assert!(listed.iter().all(|entry| entry.is_ignored), "{listed:?}");
}

#[test]
fn a_nested_repository_decides_for_its_own_files() {
    let checkout = checkout();
    let nested = entries(&checkout.text(), Some("nested")).unwrap().entries;
    let local = nested
        .iter()
        .find(|entry| entry.path == "nested/local.txt")
        .unwrap();
    assert!(local.is_ignored);
    let kept = nested
        .iter()
        .find(|entry| entry.path == "nested/kept.txt")
        .unwrap();
    assert!(!kept.is_ignored);
    assert!(read(&checkout, "nested/local.txt", false).is_err());
    assert_eq!(
        text_of(read(&checkout, "nested/kept.txt", false).unwrap()),
        "kept\n"
    );
}

#[test]
fn a_folder_without_git_has_nothing_ignored() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    fs::write(root.join(".env"), b"A=1").unwrap();
    fs::create_dir(root.join(".git")).unwrap();
    fs::write(root.join(".git/x"), b"no").unwrap();
    let text = root.to_string_lossy();
    let request = ReadRequest {
        path: ".env".into(),
        is_base64: false,
        allows_missing: false,
        reads_ignored: false,
    };
    assert!(read_file(&text, &request).is_ok());
    let all = entries(&text, None).unwrap().entries;
    assert_eq!(
        all,
        vec![Entry {
            path: ".env".into(),
            kind: Kind::File,
            is_ignored: false
        }]
    );
}

#[test]
fn binary_large_and_missing_files() {
    let checkout = checkout();
    checkout.write("src/image.png", b"\x89PNG\r\n\x1a\n\0\0");
    checkout.write("src/latin1.txt", &[0x63, 0x61, 0x66, 0xe9]);
    assert_eq!(
        read(&checkout, "src/image.png", false).unwrap(),
        Contents::Binary {
            path: "src/image.png".into()
        }
    );
    assert!(matches!(
        read(&checkout, "src/latin1.txt", false).unwrap(),
        Contents::Binary { .. }
    ));
    let bytes = read_file(
        &checkout.text(),
        &ReadRequest {
            path: "src/image.png".into(),
            is_base64: true,
            allows_missing: false,
            reads_ignored: false,
        },
    )
    .unwrap();
    assert!(
        matches!(bytes, Contents::Bytes { ref base64, size: 10, is_cut: false, .. } if base64 == "iVBORw0KGgoAAA==")
    );
    let mut large = "é".repeat(LARGEST_READ as usize / 2);
    large.push_str("tail");
    checkout.write("src/large.txt", large.as_bytes());
    match read(&checkout, "src/large.txt", false).unwrap() {
        Contents::Text {
            text, size, is_cut, ..
        } => {
            assert!(is_cut);
            assert_eq!(size, large.len() as u64);
            assert_eq!(text.len() as u64, LARGEST_READ);
        }
        other => panic!("{other:?}"),
    }
    assert!(read(&checkout, "src/gone.rs", false).is_err());
    let missing = read_file(
        &checkout.text(),
        &ReadRequest {
            path: "src/gone.rs".into(),
            is_base64: false,
            allows_missing: true,
            reads_ignored: false,
        },
    );
    assert_eq!(
        missing.unwrap(),
        Contents::Missing {
            path: "src/gone.rs".into()
        }
    );
    assert!(read(&checkout, "src", false).is_err());
}

#[test]
fn the_home_folder_and_relative_roots_are_refused() {
    assert!(open_root("relative/folder").is_err());
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        assert!(open_root(&home.to_string_lossy()).is_err());
        if let Some(above) = home.parent() {
            assert!(open_root(&above.to_string_lossy()).is_err());
        }
    }
}

#[test]
fn searches_by_name() {
    let checkout = checkout();
    checkout.write("docs/readme.md", b"hi");
    checkout.write("docs/shot.png", b"\x89PNG\r\n\x1a\n");
    git(&checkout.root, &["add", "docs"]);
    let search = |query: &str, kind, images_only| {
        super::search(
            &checkout.text(),
            &SearchRequest {
                query: query.into(),
                limit: 10,
                kind,
                images_only,
            },
        )
        .unwrap()
        .entries
        .into_iter()
        .map(|entry| entry.path)
        .collect::<Vec<_>>()
    };
    assert_eq!(search("main", None, false)[0], "src/main.rs");
    assert_eq!(search("readme", None, false)[0], "docs/readme.md");
    assert_eq!(search("dcrdm", None, false), vec!["docs/readme.md"]);
    assert_eq!(search("", None, true), vec!["docs/shot.png"]);
    assert_eq!(search("doc", Some(Kind::Directory), false), vec!["docs"]);
    assert!(search("env", None, false).iter().all(|path| path != ".env"));
}

#[test]
fn writes_inside_the_folder_only() {
    let checkout = checkout();
    let write = |path: &str, contents: &str, if_revisions: Option<Vec<String>>, writes_ignored| {
        write_file(
            &checkout.text(),
            &WriteRequest {
                path: path.into(),
                contents: contents.into(),
                is_base64: false,
                if_revisions,
                writes_ignored,
            },
        )
    };
    assert_eq!(
        write("plans/plan.md", "# Plan\n", None, false).unwrap(),
        Written::Saved {
            path: "plans/plan.md".into()
        }
    );
    assert_eq!(
        fs::read_to_string(checkout.root.join("plans/plan.md")).unwrap(),
        "# Plan\n"
    );
    symlink(&checkout.outside, checkout.root.join("away")).unwrap();
    symlink(
        checkout.outside.join("secret.txt"),
        checkout.root.join("link.txt"),
    )
    .unwrap();
    let absolute = checkout.root.join("x.md");
    for path in [
        "../escape.md",
        "away/escape.md",
        "link.txt",
        ".git/hooks/pre-commit",
        "nested/.git/config",
        &absolute.to_string_lossy(),
        "src",
    ] {
        assert!(write(path, "x", None, true).is_err(), "{path} was written");
    }
    assert_eq!(
        fs::read_to_string(checkout.outside.join("secret.txt")).unwrap(),
        "outside\n"
    );
    assert!(!checkout.outside.join("escape.md").exists());
    assert!(write(".env", "TOKEN=x", None, false).is_err());
    assert!(write(".env", "TOKEN=x", None, true).is_ok());
}

#[test]
fn a_save_checks_what_it_replaces() {
    let checkout = checkout();
    let request = |contents: &str, if_revisions| WriteRequest {
        path: "src/main.rs".into(),
        contents: contents.into(),
        is_base64: false,
        if_revisions: Some(if_revisions),
        writes_ignored: false,
    };
    let stale = vec![revision("old text")];
    assert_eq!(
        write_file(&checkout.text(), &request("new", stale)).unwrap(),
        Written::Changed {
            path: "src/main.rs".into()
        }
    );
    let current = vec![revision("fn main() {}\n")];
    assert!(matches!(
        write_file(&checkout.text(), &request("new", current)).unwrap(),
        Written::Saved { .. }
    ));
}

#[test]
fn a_save_keeps_the_files_bom() {
    let checkout = checkout();
    checkout.write("bom.txt", "\u{feff}old".as_bytes());
    let request = WriteRequest {
        path: "bom.txt".into(),
        contents: "new".into(),
        is_base64: false,
        if_revisions: Some(vec![revision("old")]),
        writes_ignored: false,
    };
    assert!(matches!(
        write_file(&checkout.text(), &request).unwrap(),
        Written::Saved { .. }
    ));
    assert_eq!(
        fs::read(checkout.root.join("bom.txt")).unwrap(),
        "\u{feff}new".as_bytes()
    );
}

#[test]
fn revisions_match_t3_code() {
    // `fileContentRevision("héllo 👋")` in T3 Code.
    assert_eq!(
        revision("héllo 👋"),
        format!(
            "8:{}",
            Sha256::digest("héllo 👋".as_bytes())
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect::<String>()
        )
    );
}
