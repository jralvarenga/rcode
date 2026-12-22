//! Finds each provider's executable and which generation of it is installed.
use super::{
    ProviderId, Source,
    environment::Environment,
    probe::{run, version},
};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
};

/// Grok Build 2 replaced two CLIs, which still work until they are updated:
/// `cursor-agent` and Grok's own 1.x. The rest only have one flavor.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Flavor {
    Current,
    LegacyAgent,
    LegacyGrok,
}

#[derive(Debug, Clone)]
pub(super) struct Cli {
    pub path: PathBuf,
    pub flavor: Flavor,
    /// Its version, when finding it already took reading that.
    pub version: Option<String>,
}

pub(super) fn locate(id: ProviderId, env: &Environment, cancel: &AtomicBool) -> Option<Cli> {
    let provider = id.definition();
    if id != ProviderId::Grok {
        return env.resolve(provider.binary).map(|path| Cli {
            path,
            flavor: Flavor::Current,
            version: None,
        });
    }

    // Updating relinks some of these names, so any of them can be the new one.
    let mut seen = HashSet::new();
    let mut others = Vec::new();
    for (name, legacy) in [
        ("grok", Flavor::LegacyGrok),
        ("cursor-agent", Flavor::LegacyAgent),
    ] {
        for path in env.resolve_all(name) {
            let target = path.canonicalize().unwrap_or_else(|_| path.clone());
            if !seen.insert(target.clone()) {
                continue;
            }
            let version = run(env, &path, &["--version"], cancel)
                .and_then(|output| version(&output.combined()));
            let is_grok = target
                .file_name()
                .is_some_and(|file| file.to_string_lossy().starts_with("grok"));
            // One that doesn't say its version isn't proof of an old one.
            let flavor = match &version {
                Some(version) if is_unified(version) => Flavor::Current,
                None if is_grok => Flavor::Current,
                _ => legacy,
            };
            let is_sure = version.is_some();
            let cli = Cli {
                path,
                flavor,
                version,
            };
            if flavor == Flavor::Current && is_sure {
                return Some(cli);
            }
            others.push(cli);
        }
    }
    // The first of the best kind: `cursor-agent`, Grok 1.x, then the unsure.
    others.into_iter().min_by_key(|cli| match cli.flavor {
        Flavor::LegacyAgent => 0,
        Flavor::LegacyGrok => 1,
        Flavor::Current => 2,
    })
}

/// Cursor's own versions are dates, such as `2026.11.22-e9042b2`.
fn is_unified(version: &str) -> bool {
    version
        .split('.')
        .next()
        .and_then(|major| major.parse::<u32>().ok())
        .is_some_and(|major| (2..1000).contains(&major))
}

impl Cli {
    pub fn handshake(&self, id: ProviderId) -> &'static [&'static str] {
        match self.flavor {
            Flavor::LegacyAgent => &["acp"],
            _ => id.definition().handshake,
        }
    }

    pub fn sign_in_command(&self, id: ProviderId) -> String {
        let provider = id.definition();
        let binary = match self.flavor {
            Flavor::LegacyAgent => "cursor-agent",
            _ => provider.binary,
        };
        [&[binary], provider.login].concat().join(" ")
    }

    /// Arguments of the CLI's own updater, when it is the one to use.
    pub fn update_args(&self, id: ProviderId) -> Option<&'static [&'static str]> {
        match self.flavor {
            Flavor::LegacyAgent => Some(&["update", "--channel", "grok"]),
            Flavor::LegacyGrok => Some(&["update", "--channel", "unified"]),
            Flavor::Current if source(&self.path) != Source::Native => None,
            Flavor::Current if id == ProviderId::Gemini => None,
            Flavor::Current => Some(&["update"]),
        }
    }

    pub fn update_command(&self, id: ProviderId) -> Option<String> {
        let provider = id.definition();
        if let Some(args) = self.update_args(id) {
            let binary = self.path.file_name()?.to_string_lossy();
            return Some(format!("{binary} {}", args.join(" ")));
        }
        match source(&self.path) {
            Source::App | Source::Native => None,
            Source::Homebrew => provider.brew.map(|name| format!("brew upgrade {name}")),
            Source::Npm => provider
                .npm
                .map(|name| format!("npm install -g {name}@latest")),
            Source::Bun => provider.npm.map(|name| format!("bun add -g {name}@latest")),
            Source::Pnpm => provider
                .npm
                .map(|name| format!("pnpm add -g {name}@latest")),
        }
    }
}

pub(super) fn source(path: &Path) -> Source {
    let canonical = path.canonicalize().unwrap_or_else(|_| path.to_owned());
    let path = canonical.to_string_lossy().replace('\\', "/");
    if path.contains("/Caskroom/") || path.contains("/Cellar/") {
        Source::Homebrew
    } else if path.contains("/Applications/") && path.contains(".app/Contents/") {
        // Claude Code's own installer also uses an app bundle, but keeps it in
        // ~/.local/share, so the bundle alone doesn't mean a desktop app.
        Source::App
    } else if path.contains("/.bun/") {
        Source::Bun
    } else if path.contains("/pnpm/") || path.contains("/.pnpm/") {
        Source::Pnpm
    } else if path.contains("/node_modules/") {
        Source::Npm
    } else {
        Source::Native
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sources() {
        for (path, expected) in [
            (
                "/Applications/ChatGPT.app/Contents/MacOS/codex",
                Source::App,
            ),
            (
                "/Users/me/.local/share/claude/versions/bundles/2.1.354/claude.app/Contents/MacOS/claude",
                Source::Native,
            ),
            ("/opt/homebrew/Cellar/codex/1/bin/codex", Source::Homebrew),
            ("/opt/homebrew/Caskroom/codex/1/codex", Source::Homebrew),
            ("/usr/lib/node_modules/foo/bin", Source::Npm),
            (
                "/Users/me/.bun/install/global/node_modules/foo/bin",
                Source::Bun,
            ),
            (
                "/Users/me/Library/pnpm/global/5/node_modules/foo/bin",
                Source::Pnpm,
            ),
            ("/home/user/bin/agy", Source::Native),
        ] {
            assert_eq!(source(Path::new(path)), expected, "{path}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn prefers_the_new_grok_build_then_cursor_agent() {
        use std::os::unix::fs::PermissionsExt;
        let root = std::env::temp_dir().join(format!("rcode-locate-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let write = |name: &str, version: &str| {
            let path = root.join(name);
            std::fs::write(&path, format!("#!/bin/sh\necho '{version}'\n")).unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
        };
        let env = Environment::fixture(&root);
        let find = || locate(ProviderId::Grok, &env, &AtomicBool::new(false));

        assert!(find().is_none());
        write("grok", "grok 1.0.116 (d45bc0d81417) [stable]");
        let cli = find().unwrap();
        assert_eq!(cli.flavor, Flavor::LegacyGrok);
        assert_eq!(
            cli.update_command(ProviderId::Grok).as_deref(),
            Some("grok update --channel unified")
        );

        write("grok", "try again later");
        assert_eq!(find().unwrap().flavor, Flavor::Current);

        write("grok", "grok 1.0.116 (d45bc0d81417) [stable]");
        write("cursor-agent", "2026.11.22-e9042b2");
        let cli = find().unwrap();
        assert_eq!(cli.flavor, Flavor::LegacyAgent);
        assert_eq!(cli.sign_in_command(ProviderId::Grok), "cursor-agent login");
        assert_eq!(
            cli.update_command(ProviderId::Grok).as_deref(),
            Some("cursor-agent update --channel grok")
        );

        write("grok", "grok 2.0.4 (abc) [unified]");
        let cli = find().unwrap();
        assert_eq!(cli.flavor, Flavor::Current);
        assert_eq!(
            cli.update_command(ProviderId::Grok).as_deref(),
            Some("grok update")
        );
        std::fs::remove_dir_all(root).unwrap();
    }
}
