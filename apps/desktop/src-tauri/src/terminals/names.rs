//! Says what a process is the way a person would: `vite --host`, not
//! `node /Users/me/app/node_modules/.bin/vite --host`.

const SHELLS: [&str; 10] = [
    "bash", "zsh", "fish", "sh", "dash", "ksh", "mksh", "tcsh", "csh", "nu",
];
const INTERPRETERS: [&str; 7] = ["node", "bun", "deno", "python", "ruby", "php", "tsx"];
/// File names that say nothing about what they start.
const ENTRY_POINTS: [&str; 7] = ["index", "cli", "main", "bin", "start", "run", "server"];

/// The last part of a path, without a login shell's dash.
fn base_name(program: &str) -> &str {
    let program = program.strip_prefix('-').unwrap_or(program);
    program.rsplit('/').next().unwrap_or(program)
}

/// Splits a command into its program and the rest. Programs can have spaces
/// in their path, which only `program`, read from the system, tells apart.
fn split<'a>(command: &'a str, program: Option<&'a str>) -> (&'a str, &'a str) {
    if let Some(program) = program
        && let Some(rest) = command.strip_prefix(program)
        && (rest.is_empty() || rest.starts_with(' '))
    {
        return (program, rest.trim());
    }
    match command.split_once(char::is_whitespace) {
        Some((program, rest)) => (program, rest.trim()),
        None => (command, ""),
    }
}

/// Whether a command is a shell, running a script or not.
pub fn is_shell(command: &str) -> bool {
    SHELLS.contains(&base_name(split(command, None).0))
}

/// Whether a command is a shell that waits for the person at its prompt.
pub fn is_prompt(command: &str) -> bool {
    if !is_shell(command) {
        return false;
    }
    let mut words = split(command, None).1.split_whitespace();
    while let Some(word) = words.next() {
        match word {
            // Editors start their terminals with a script of their own.
            "-C" | "--init-command" => return true,
            "-o" | "+o" | "-O" | "+O" | "--rcfile" | "--init-file" => {
                words.next();
            }
            _ if word.starts_with("--") => {}
            _ if word.starts_with('-') && !word.contains('c') => {}
            _ => return false,
        }
    }
    true
}

/// Whether a name is an interpreter's, such as `python3.13`.
fn is_interpreter(name: &str) -> bool {
    let name = name
        .trim_end_matches(|letter: char| letter.is_ascii_digit() || letter == '.')
        .to_ascii_lowercase();
    INTERPRETERS.contains(&name.as_str())
}

/// What a script at a path is called: its package when the file's own name
/// says nothing.
fn script_name(path: &str) -> &str {
    let file = base_name(path);
    let stem = [".js", ".mjs", ".cjs", ".ts", ".py", ".rb", ".php"]
        .iter()
        .find_map(|extension| file.strip_suffix(extension))
        .unwrap_or(file);
    if !ENTRY_POINTS.contains(&stem) {
        return stem;
    }
    let Some((_, inside)) = path.rsplit_once("/node_modules/") else {
        return file;
    };
    let end = if inside.starts_with('@') {
        inside.match_indices('/').nth(1)
    } else {
        inside.match_indices('/').next()
    };
    end.map_or(stem, |(at, _)| &inside[..at])
}

/// A command as it was typed, more or less.
pub fn short_command(command: &str, program: Option<&str>) -> String {
    let (first, rest) = split(command, program);
    let name = base_name(first);
    let join = |name: &str, rest: &str| format!("{name} {rest}").trim().to_owned();
    if !is_interpreter(name) {
        return join(name, rest);
    }
    let (script, after) = match rest.split_once(char::is_whitespace) {
        Some((script, after)) => (script, after.trim()),
        None => (rest, ""),
    };
    if script == "-m" {
        return after.to_owned();
    }
    // One the person named by hand stays as they wrote it.
    if script.starts_with('/') || script.contains("node_modules/") {
        return join(script_name(script), after);
    }
    join(name, rest)
}

/// Known servers, by a word of their command. The first match counts, so the
/// specific ones go before what they are built on.
const SERVERS: [(&str, &str); 48] = [
    ("next-server", "Next.js"),
    ("next", "Next.js"),
    ("nuxt", "Nuxt"),
    ("nuxi", "Nuxt"),
    ("astro", "Astro"),
    ("storybook", "Storybook"),
    ("expo", "Expo"),
    ("metro", "Metro"),
    ("gatsby", "Gatsby"),
    ("remix", "Remix"),
    ("react-router", "React Router"),
    ("svelte-kit", "SvelteKit"),
    ("ng", "Angular"),
    ("vite", "Vite"),
    ("rolldown-vite", "Vite"),
    ("vitest", "Vitest"),
    ("webpack", "webpack"),
    ("webpack-dev-server", "webpack"),
    ("rspack", "Rspack"),
    ("rsbuild", "Rsbuild"),
    ("parcel", "Parcel"),
    ("wrangler", "Wrangler"),
    ("workerd", "Wrangler"),
    ("convex", "Convex"),
    ("json-server", "JSON Server"),
    ("http-server", "http-server"),
    ("serve", "serve"),
    ("uvicorn", "Uvicorn"),
    ("gunicorn", "Gunicorn"),
    ("hypercorn", "Hypercorn"),
    ("manage.py", "Django"),
    ("flask", "Flask"),
    ("fastapi", "FastAPI"),
    ("jupyter-lab", "Jupyter"),
    ("jupyter-notebook", "Jupyter"),
    ("http.server", "Python HTTP server"),
    ("rails", "Rails"),
    ("puma", "Puma"),
    ("artisan", "Laravel"),
    ("nginx", "nginx"),
    ("caddy", "Caddy"),
    ("ollama", "Ollama"),
    ("postgres", "PostgreSQL"),
    ("redis-server", "Redis"),
    ("valkey-server", "Valkey"),
    ("mongod", "MongoDB"),
    ("mysqld", "MySQL"),
    ("docker", "Docker"),
];

/// Servers a browser has nothing to show for.
const DATABASES: [&str; 6] = [
    "PostgreSQL",
    "Redis",
    "Valkey",
    "MongoDB",
    "MySQL",
    "Docker",
];

/// What a server is: the tool it's known by, or its program's name.
pub fn server_name(command: &str, program: Option<&str>) -> String {
    let (first, rest) = split(command, program);
    // Its flags and arguments past the script say how, not what.
    let words = [first]
        .into_iter()
        .chain(rest.split_whitespace().take(3))
        .map(|word| word.trim_end_matches(':'));
    let known = words.clone().find_map(|word| {
        let names = [
            Some(base_name(word)),
            Some(script_name(word)),
            package_name(word),
        ];
        SERVERS
            .iter()
            .find(|(server, _)| names.contains(&Some(*server)))
    });
    if let Some((_, name)) = known {
        return (*name).to_owned();
    }
    let short = short_command(command, program);
    let name = short.split_whitespace().next().unwrap_or("Server");
    match name {
        "node" => "Node".into(),
        "bun" => "Bun".into(),
        "deno" => "Deno".into(),
        _ if name.to_ascii_lowercase().starts_with("python") => "Python".into(),
        "ruby" => "Ruby".into(),
        "php" => "PHP".into(),
        _ => name.to_owned(),
    }
}

/// The package a file belongs to.
fn package_name(path: &str) -> Option<&str> {
    let (_, inside) = path.rsplit_once("/node_modules/")?;
    inside.split('/').next()
}

/// Agent CLIs open ports to talk to themselves, which serve nobody else.
const AGENTS: [&str; 12] = [
    "claude",
    "codex",
    "grok",
    "cursor-agent",
    "gemini",
    "agy",
    "opencode",
    "copilot",
    "pi",
    "kiro-cli",
    "fx",
    "muse",
];

/// Whether a command is an agent's CLI.
pub fn is_agent(command: &str, program: Option<&str>) -> bool {
    let short = short_command(command, program);
    let name = short.split_whitespace().next().unwrap_or_default();
    AGENTS.contains(&name)
}

/// Whether a server is worth opening in a browser.
pub fn is_web(name: &str, port: u16) -> bool {
    // 9229 and those after it are Node's debugger.
    !DATABASES.contains(&name) && !(9229..=9239).contains(&port)
}

/// The app at a program's path, on macOS: the outermost one, so a helper
/// inside an editor counts as the editor.
pub fn app_bundle(program: &str) -> Option<(&str, &str)> {
    let end = program.find(".app/")?;
    let bundle = &program[..end + ".app".len()];
    Some((base_name(&program[..end]), bundle))
}

/// The name of a program that isn't an app, like `tmux` or `sshd`.
pub fn host_name(command: &str, program: Option<&str>) -> String {
    let name = base_name(split(command, program).0).trim_end_matches(':');
    match name {
        "sshd" | "sshd-session" => "SSH".into(),
        // What `screen` calls the part of it that stays in the background.
        "SCREEN" => "screen".into(),
        _ => name.to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_shell_waiting_is_told_from_one_that_works() {
        for idle in [
            "-/bin/zsh",
            "-zsh",
            "/bin/zsh -il",
            "/bin/zsh -o nopromptsp",
            "/bin/bash --init-file /Applications/Code.app/shell.sh",
            "fish --init-command source x.fish",
        ] {
            assert!(is_prompt(idle), "{idle}");
        }
        for busy in [
            "bash dev.sh",
            "/bin/zsh -c bun dev",
            "sh -lc make",
            "vim",
            "/bin/bash --noprofile --norc -c exec -l /bin/zsh",
        ] {
            assert!(!is_prompt(busy), "{busy}");
        }
    }

    #[test]
    fn commands_read_like_they_were_typed() {
        let cases = [
            ("bun dev", "bun dev"),
            ("npm run dev  ", "npm run dev"),
            (
                "node /Users/me/app/node_modules/.bin/vite --host",
                "vite --host",
            ),
            ("node /opt/homebrew/bin/pnpm dev", "pnpm dev"),
            (
                "node /app/node_modules/@tauri-apps/cli/tauri.js dev",
                "tauri dev",
            ),
            (
                "node /app/node_modules/@scope/tool/cli.js up",
                "@scope/tool up",
            ),
            ("node /app/node_modules/tool/index.js up", "tool up"),
            ("node server.js --port 1", "node server.js --port 1"),
            (
                "/opt/homebrew/bin/python3.13 -m http.server 80",
                "http.server 80",
            ),
            ("/usr/bin/vim notes.md", "vim notes.md"),
        ];
        for (command, wanted) in cases {
            assert_eq!(short_command(command, None), wanted);
        }
        let program = "/Users/me/Library/Application Support/x/tool";
        assert_eq!(
            short_command(&format!("{program} serve"), Some(program)),
            "tool serve"
        );
    }

    #[test]
    fn servers_have_the_name_people_know() {
        let cases = [
            ("node /app/node_modules/.bin/vite --port 1420", "Vite"),
            ("node /app/node_modules/vite/bin/vite.js", "Vite"),
            ("next-server (v16.1.0)", "Next.js"),
            ("node /app/node_modules/next/dist/bin/next dev", "Next.js"),
            (
                "/opt/homebrew/opt/python/bin/python3.13 -m http.server",
                "Python HTTP server",
            ),
            ("python manage.py runserver", "Django"),
            ("postgres: checkpointer", "PostgreSQL"),
            ("node server.js", "Node"),
            ("bun run src/index.ts", "Bun"),
            ("./target/debug/api", "api"),
            // Named in an argument that isn't what runs.
            ("./api --log warn --note a --proxy vite", "api"),
        ];
        for (command, wanted) in cases {
            assert_eq!(server_name(command, None), wanted, "{command}");
        }
        assert!(is_agent("/Users/me/.local/bin/claude --settings x", None));
        assert!(is_agent("node /opt/homebrew/bin/codex", None));
        assert!(!is_agent("bun dev claude", None));
        assert!(is_web("Vite", 5173));
        assert!(!is_web("PostgreSQL", 5432));
        assert!(!is_web("Node", 9229));
    }

    #[test]
    fn a_helper_belongs_to_its_app() {
        let helper = "/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper (Plugin).app/Contents/MacOS/Code Helper (Plugin)";
        assert_eq!(
            app_bundle(helper),
            Some(("Visual Studio Code", "/Applications/Visual Studio Code.app"))
        );
        assert_eq!(app_bundle("/usr/bin/tmux"), None);
        assert_eq!(host_name("tmux: server", None), "tmux");
        assert_eq!(host_name("sshd: me@ttys001", None), "SSH");
    }
}
