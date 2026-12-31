//! Works out which terminals are open, in rcode and outside it, from the
//! processes that run: the command in front, and the servers it started.
use super::{
    names,
    takeover::{self, Conversation, OpenAs, Session},
};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};

/// A process as `ps` lists it.
#[derive(Debug, Clone)]
pub struct Process {
    pub pid: u32,
    pub parent: u32,
    pub group: u32,
    /// The group in front in its terminal.
    pub foreground: Option<u32>,
    pub tty: Option<String>,
    /// Seconds since it started.
    pub elapsed: u64,
    pub command: String,
}

/// A TCP port a process waits for connections on.
#[derive(Debug, Clone)]
pub struct Listener {
    pub pid: u32,
    pub port: u16,
    pub host: String,
}

/// One of rcode's own terminals.
pub struct Own {
    pub id: String,
    pub scope: String,
    pub folder: Option<String>,
    pub pid: u32,
    pub opened_at: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    /// Opened in rcode.
    Own,
    /// A server one of rcode's agents started, without a terminal to show.
    Agent,
    Outside,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Server {
    pub pid: u32,
    pub port: u16,
    pub host: String,
    /// The tool it's known by, like "Vite".
    pub name: String,
    pub is_web: bool,
    /// What to end to stop only this one, when it isn't the command in front:
    /// an agent started it, or it was left in the background.
    pub job: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessRow {
    pub pid: u32,
    pub command: String,
    /// How deep it's under the first one.
    pub depth: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listed {
    pub id: String,
    pub kind: Kind,
    pub pid: u32,
    /// The chat or project it belongs to, only for rcode's own.
    pub scope: Option<String>,
    /// The app it's open in, or the agent that started it.
    pub app: Option<String>,
    /// Where that app is, when it's one with windows that can come to the
    /// front.
    pub app_path: Option<String>,
    pub tty: Option<String>,
    pub shell: Option<String>,
    pub folder: Option<String>,
    /// What runs in it. None while its shell waits at the prompt.
    pub command: Option<String>,
    /// The same, whole.
    pub command_line: Option<String>,
    /// When the command started, or the terminal without one.
    pub started_at: u64,
    pub servers: Vec<Server>,
    pub processes: Vec<ProcessRow>,
    /// The process of the command, to end what was seen and nothing newer.
    pub running: Option<u32>,
    /// The conversation an agent has open in it.
    pub conversation: Option<Conversation>,
    /// How it can go on in rcode.
    pub open_as: Option<OpenAs>,
    /// Whether rcode itself was started from it, and ends with it.
    pub hosts_app: bool,
    #[serde(skip)]
    pub session: Option<Session>,
    /// The words of its command.
    #[serde(skip)]
    pub arguments: Vec<String>,
    /// Where its command was typed. It can work somewhere else since.
    #[serde(skip)]
    pub start_folder: Option<String>,
    /// `tmux` or `screen`, and its server when this is one of its terminals.
    #[serde(skip)]
    pub multiplexer: Option<(&'static str, Option<u32>)>,
}

const MAX_COMMAND: usize = 2000;
const MAX_PROCESSES: usize = 40;
/// Longer than any real chain of parents.
const MAX_DEPTH: usize = 64;

fn cut(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text.to_owned(),
    }
}

/// What is known about the computer at one moment.
pub struct Scan<'a> {
    pub processes: &'a [Process],
    pub listeners: &'a [Listener],
    /// rcode itself.
    pub app: u32,
    /// Milliseconds since 1970.
    pub now: u64,
    pub program: &'a dyn Fn(u32) -> Option<String>,
    pub folder: &'a dyn Fn(u32) -> Option<String>,
    pub arguments: &'a dyn Fn(u32) -> Option<Vec<String>>,
    /// The conversation a Claude Code process has open.
    pub session: &'a dyn Fn(u32) -> Option<Session>,
}

struct Tree<'a> {
    scan: &'a Scan<'a>,
    by_id: HashMap<u32, &'a Process>,
    children: HashMap<u32, Vec<&'a Process>>,
}

impl<'a> Tree<'a> {
    fn new(scan: &'a Scan<'a>) -> Self {
        let mut children: HashMap<u32, Vec<&Process>> = HashMap::new();
        for process in scan.processes {
            children.entry(process.parent).or_default().push(process);
        }
        Self {
            scan,
            by_id: scan.processes.iter().map(|one| (one.pid, one)).collect(),
            children,
        }
    }

    /// A process, the one that started it, and so on up.
    fn chain(&self, pid: u32) -> Vec<&'a Process> {
        let mut chain = Vec::new();
        let mut next = pid;
        while next > 1
            && chain.len() < MAX_DEPTH
            && let Some(process) = self.by_id.get(&next)
        {
            chain.push(*process);
            next = process.parent;
        }
        chain
    }

    fn started_at(&self, process: &Process) -> u64 {
        self.scan.now.saturating_sub(process.elapsed * 1000)
    }

    fn short(&self, process: &Process) -> String {
        let program = (self.scan.program)(process.pid);
        cut(
            &names::short_command(&process.command, program.as_deref()),
            MAX_COMMAND,
        )
    }

    fn server(&self, listener: &Listener) -> Option<Server> {
        let process = self.by_id.get(&listener.pid)?;
        let program = (self.scan.program)(process.pid);
        if names::is_agent(&process.command, program.as_deref()) {
            return None;
        }
        let name = names::server_name(&process.command, program.as_deref());
        Some(Server {
            pid: listener.pid,
            port: listener.port,
            host: listener.host.clone(),
            is_web: names::is_web(&name, listener.port),
            name,
            job: None,
        })
    }

    /// The servers of some listeners by port, each port once: a server's
    /// workers share the port with the one that started them.
    fn servers(&self, listeners: &[&Listener]) -> Vec<Server> {
        let mut sorted = listeners.to_vec();
        sorted.sort_by_key(|one| (one.port, one.pid));
        sorted.dedup_by_key(|one| one.port);
        sorted
            .into_iter()
            .filter_map(|one| self.server(one))
            .collect()
    }

    /// The farthest process up that only runs for a server. None when the
    /// server is part of the command in front, which ends as a whole.
    fn own_job(&self, server: u32, running: &Process) -> Option<u32> {
        let mut job = None;
        let mut is_in_front = false;
        for process in self.chain(server) {
            let program = (self.scan.program)(process.pid);
            if names::is_agent(&process.command, program.as_deref()) {
                return job;
            }
            if process.pid == running.pid {
                return None;
            }
            // What leads the job can be gone from above it.
            is_in_front |= process.group == running.group;
            if names::is_prompt(&process.command)
                || is_login(process)
                || takeover::multiplexer(&process.command).is_some()
                || program.is_some_and(|path| names::app_bundle(&path).is_some())
            {
                break;
            }
            job = Some(process.pid);
        }
        if is_in_front { None } else { job }
    }

    /// A process and everything under it, parents first.
    fn rows(&self, root: u32) -> Vec<ProcessRow> {
        let mut rows = Vec::new();
        let mut seen = HashSet::new();
        let mut left: Vec<(u32, usize)> = vec![(root, 0)];
        while let Some((pid, depth)) = left.pop() {
            // rcode runs in a terminal while it's developed; what is under
            // it has its own place in the list.
            if rows.len() >= MAX_PROCESSES || depth > MAX_DEPTH || !seen.insert(pid) {
                continue;
            }
            let Some(process) = self.by_id.get(&pid) else {
                continue;
            };
            rows.push(ProcessRow {
                pid,
                command: self.short(process),
                depth,
            });
            if pid == self.scan.app {
                continue;
            }
            let children = self.children.get(&pid).into_iter().flatten().rev();
            left.extend(children.map(|child| (child.pid, depth + 1)));
        }
        rows
    }

    /// The app a terminal is open in: the farthest one up that is an app, or
    /// the program that holds it, like tmux.
    fn host(&self, root: &Process) -> Option<(String, Option<String>)> {
        let chain = self.chain(root.parent);
        let app = chain.iter().rev().find_map(|process| {
            let program = (self.scan.program)(process.pid)?;
            names::app_bundle(&program).map(|(name, path)| (name.to_owned(), Some(path.to_owned())))
        });
        app.or_else(|| {
            let process = chain.last()?;
            let program = (self.scan.program)(process.pid);
            Some((names::host_name(&process.command, program.as_deref()), None))
        })
    }

    fn terminal(
        &self,
        tty: &str,
        members: &[&Process],
        listeners: &[&Listener],
        hosts_app: bool,
    ) -> Option<Listed> {
        let is_here = |pid: u32| {
            self.by_id
                .get(&pid)
                .is_some_and(|parent| parent.tty.as_deref() == Some(tty))
        };
        let root = members
            .iter()
            .filter(|one| !is_here(one.parent))
            .min_by_key(|one| (std::cmp::Reverse(one.elapsed), one.pid))?;
        let shell = members
            .iter()
            .filter(|one| names::is_prompt(&one.command))
            .min_by_key(|one| self.chain(one.pid).len());
        let front = members.iter().find_map(|one| one.foreground);
        let in_front = members
            .iter()
            .filter(|one| Some(one.group) == front)
            .min_by_key(|one| (one.pid != one.group, one.pid));
        let mut servers = self.servers(listeners);
        let running = in_front
            .copied()
            .filter(|one| !names::is_prompt(&one.command) && !is_login(one))
            // At the prompt, with a server left in the background.
            .or_else(|| {
                let server = self.by_id.get(&servers.first()?.pid)?;
                Some(self.by_id.get(&server.group).copied().unwrap_or(server))
            });
        for server in &mut servers {
            server.job = running.and_then(|one| self.own_job(server.pid, one));
        }
        let arguments = running
            .and_then(|one| (self.scan.arguments)(one.pid))
            .unwrap_or_default();
        let session = running
            .filter(|one| self.agent_name(one).as_deref() == Some("claude"))
            .and_then(|one| (self.scan.session)(one.pid));
        // Shown by a terminal, or one of the terminals inside it.
        let server = self.by_id.get(&root.parent);
        let multiplexer = running
            .and_then(|one| Some((takeover::multiplexer(&one.command)?, None)))
            .or_else(|| {
                let server = server?;
                Some((takeover::multiplexer(&server.command)?, Some(server.pid)))
            });
        let open_as = match running {
            _ if hosts_app => None,
            _ if multiplexer.is_some() => Some(OpenAs::Attach),
            Some(one) => self.open_as(one, members, session.as_ref(), &arguments),
            None => None,
        };
        let host = self.host(root);
        let at = shell.copied().unwrap_or(root);
        let place = running.unwrap_or(at);
        let started = running.unwrap_or(root);
        Some(Listed {
            id: format!("{tty}:{}", root.pid),
            kind: Kind::Outside,
            pid: root.pid,
            scope: None,
            app_path: host.as_ref().and_then(|(_, path)| path.clone()),
            app: host.map(|(name, _)| name),
            tty: Some(tty.to_owned()),
            shell: shell.map(|one| names::host_name(&one.command, None).replace('-', "")),
            folder: (self.scan.folder)(place.pid).or_else(|| (self.scan.folder)(at.pid)),
            command: running.map(|one| self.short(one)),
            command_line: running.map(|one| cut(&one.command, MAX_COMMAND)),
            started_at: self.started_at(started),
            servers,
            processes: self.rows(if is_login(root) { at.pid } else { root.pid }),
            running: running.map(|one| one.pid),
            conversation: session.as_ref().map(|one| Conversation {
                title: one.title.clone(),
                is_working: one.is_working,
            }),
            open_as,
            hosts_app,
            session,
            arguments,
            start_folder: shell.and_then(|one| (self.scan.folder)(one.pid)),
            multiplexer,
        })
    }

    /// The agent whose CLI a process is, by the name of its command.
    fn agent_name(&self, process: &Process) -> Option<String> {
        let program = (self.scan.program)(process.pid);
        names::is_agent(&process.command, program.as_deref()).then(|| {
            let short = self.short(process);
            short.split_whitespace().next().unwrap_or_default().into()
        })
    }

    /// How a command that runs outside can go on in rcode.
    fn open_as(
        &self,
        running: &Process,
        members: &[&Process],
        session: Option<&Session>,
        arguments: &[String],
    ) -> Option<OpenAs> {
        if let Some(agent) = self.agent_name(running) {
            // Codex only says it in the files it has open, which are slow to
            // read, so they are when it's asked for.
            let is_known = session.is_some()
                || agent == "codex"
                || takeover::session_in(arguments)
                    .is_some_and(|id| takeover::resume_command(&agent, &id).is_some());
            return is_known.then_some(OpenAs::Resume);
        }
        // Several started together are a pipeline, and only the shell knew
        // how they were joined.
        let job = members.iter().filter(|one| one.group == running.group);
        let started = job
            .filter(|one| {
                self.by_id
                    .get(&one.parent)
                    .is_none_or(|parent| parent.group != one.group)
            })
            .count();
        (started == 1 && takeover::quote(arguments, "zsh").is_some()).then_some(OpenAs::Rerun)
    }

    /// The terminal that a terminal belongs to: tools like Turborepo open
    /// some of their own, which nobody ever sees.
    fn holder(&self, tty: &str, members: &[&Process]) -> Option<&'a str> {
        let is_here = |one: &Process| one.tty.as_deref() == Some(tty);
        let holder = members
            .iter()
            .filter_map(|one| self.by_id.get(&one.parent))
            .find(|parent| !is_here(parent))?;
        // An app started from a terminal shows the ones it opens.
        let is_app = holder.pid == self.scan.app
            || (self.scan.program)(holder.pid)
                .is_some_and(|program| names::app_bundle(&program).is_some());
        if is_app { None } else { holder.tty.as_deref() }
    }

    /// What one of rcode's agents runs, from a port it listens on up.
    fn agent_run(&self, listener: &Listener) -> Option<(&'a Process, &'a Process)> {
        let chain = self.chain(listener.pid);
        let app = chain.iter().position(|one| one.pid == self.scan.app)?;
        // The agent's own CLI is right under rcode. Its ports are its own.
        let agent = *chain.get(app.checked_sub(1)?)?;
        let run = chain[..app - 1]
            .iter()
            .rev()
            .find(|one| !names::is_shell(&one.command))?;
        Some((*run, agent))
    }

    fn agent(&self, run: &Process, agent: &Process, listeners: &[&Listener]) -> Listed {
        Listed {
            id: format!("agent:{}", run.pid),
            kind: Kind::Agent,
            pid: run.pid,
            scope: None,
            app: Some(names::host_name(&self.short(agent), None)),
            app_path: None,
            tty: None,
            shell: None,
            folder: (self.scan.folder)(run.pid),
            command: Some(self.short(run)),
            command_line: Some(cut(&run.command, MAX_COMMAND)),
            started_at: self.started_at(run),
            servers: self.servers(listeners),
            processes: self.rows(run.pid),
            running: Some(run.pid),
            conversation: None,
            open_as: None,
            hosts_app: false,
            session: None,
            arguments: Vec::new(),
            start_folder: None,
            multiplexer: None,
        }
    }
}

/// macOS starts a terminal's shell through `login`.
fn is_login(process: &Process) -> bool {
    names::host_name(&process.command, None) == "login"
}

/// The terminal the person sees for one a tool may have opened for itself.
fn seen_in<'a>(holders: &HashMap<&'a str, &'a str>, tty: &'a str) -> &'a str {
    let mut seen = tty;
    for _ in 0..MAX_DEPTH {
        match holders.get(seen) {
            Some(holder) => seen = holder,
            None => break,
        }
    }
    seen
}

/// What a command is made of: its job, and everything that started from it.
pub fn job(processes: &[Process], running: u32) -> Vec<u32> {
    let Some(group) = processes
        .iter()
        .find(|one| one.pid == running)
        .map(|one| one.group)
    else {
        return Vec::new();
    };
    // A prompt can share its group, like in a shell without job control.
    let job = processes
        .iter()
        .filter(|one| one.pid == running || one.group == group)
        .filter(|one| !names::is_prompt(&one.command))
        .map(|one| one.pid)
        .collect();
    with_children(processes, job)
}

/// Processes and everything that started from them. The sessions of `tmux` and
/// `screen` go on without the terminal they were started from.
pub fn with_children(processes: &[Process], mut found: Vec<u32>) -> Vec<u32> {
    let mut at = 0;
    while let Some(parent) = found.get(at).copied() {
        let children = processes
            .iter()
            .filter(|one| one.parent == parent && takeover::multiplexer(&one.command).is_none());
        for child in children {
            if !found.contains(&child.pid) {
                found.push(child.pid);
            }
        }
        at += 1;
    }
    found
}

/// Every open terminal: rcode's own in the order they were opened, then what
/// its agents serve, then the ones outside.
pub fn list(own: &[Own], scan: &Scan) -> Vec<Listed> {
    let tree = Tree::new(scan);
    let mut terminals: BTreeMap<&str, Vec<&Process>> = BTreeMap::new();
    for process in scan.processes {
        if let Some(tty) = &process.tty {
            terminals.entry(tty).or_default().push(process);
        }
    }

    // Under the terminal the person sees, however deep they are.
    let holders: HashMap<&str, &str> = terminals
        .iter()
        .filter_map(|(tty, members)| Some((*tty, tree.holder(tty, members)?)))
        .collect();
    let hosting: HashSet<&str> = tree
        .chain(scan.app)
        .iter()
        .filter_map(|one| Some(seen_in(&holders, one.tty.as_deref()?)))
        .collect();

    let mut in_terminal: HashMap<&str, Vec<&Listener>> = HashMap::new();
    let mut by_agent: BTreeMap<u32, (&Process, &Process, Vec<&Listener>)> = BTreeMap::new();
    for listener in scan.listeners {
        let chain = tree.chain(listener.pid);
        // The nearest terminal up. rcode itself can be in one, which isn't
        // where its agents work.
        let owner = chain
            .iter()
            .find(|one| one.pid == scan.app || one.tty.is_some());
        match owner {
            Some(app) if app.pid == scan.app => {
                if let Some((run, agent)) = tree.agent_run(listener) {
                    by_agent
                        .entry(run.pid)
                        .or_insert_with(|| (run, agent, Vec::new()))
                        .2
                        .push(listener);
                }
            }
            Some(owner) => {
                if let Some(tty) = owner.tty.as_deref() {
                    in_terminal
                        .entry(seen_in(&holders, tty))
                        .or_default()
                        .push(listener);
                }
            }
            None => {}
        }
    }

    let own_ttys: HashMap<u32, &str> = own
        .iter()
        .filter_map(|one| Some((one.pid, tree.by_id.get(&one.pid)?.tty.as_deref()?)))
        .collect();
    let read = |tty: &str| {
        let listeners = in_terminal.get(tty).map_or(&[][..], Vec::as_slice);
        tree.terminal(tty, terminals.get(tty)?, listeners, hosting.contains(tty))
    };

    let mut listed: Vec<Listed> = own
        .iter()
        .map(|one| {
            let found = own_ttys.get(&one.pid).and_then(|tty| read(tty));
            let blank = Listed {
                id: one.id.clone(),
                kind: Kind::Own,
                pid: one.pid,
                scope: Some(one.scope.clone()),
                app: None,
                app_path: None,
                tty: None,
                shell: None,
                folder: one.folder.clone(),
                command: None,
                command_line: None,
                started_at: one.opened_at,
                servers: Vec::new(),
                processes: Vec::new(),
                running: None,
                conversation: None,
                open_as: None,
                hosts_app: false,
                session: None,
                arguments: Vec::new(),
                start_folder: None,
                multiplexer: None,
            };
            match found {
                Some(found) => Listed {
                    id: blank.id,
                    kind: blank.kind,
                    pid: blank.pid,
                    scope: blank.scope,
                    app: None,
                    app_path: None,
                    open_as: None,
                    folder: found.folder.clone().or(blank.folder),
                    ..found
                },
                // Its shell is only starting, or this system can't tell.
                None => blank,
            }
        })
        .collect();
    listed.extend(
        by_agent
            .values()
            .map(|(run, agent, listeners)| tree.agent(run, agent, listeners)),
    );
    let own_ttys: HashSet<&str> = own_ttys.into_values().collect();
    listed.extend(
        terminals
            .keys()
            .filter(|tty| !own_ttys.contains(*tty) && !holders.contains_key(*tty))
            .filter_map(|tty| read(tty)),
    );
    listed
}

#[cfg(test)]
mod tests {
    use super::*;

    const APP: u32 = 100;

    fn process(pid: u32, parent: u32, tty: Option<&str>, front: u32, command: &str) -> Process {
        Process {
            pid,
            parent,
            group: pid,
            foreground: tty.map(|_| front),
            tty: tty.map(Into::into),
            elapsed: 1000 - u64::from(pid.min(999)),
            command: command.into(),
        }
    }

    fn listener(pid: u32, port: u16) -> Listener {
        Listener {
            pid,
            port,
            host: "localhost".into(),
        }
    }

    fn own(id: &str, pid: u32) -> Own {
        Own {
            id: id.into(),
            scope: "chat".into(),
            folder: Some("/started".into()),
            pid,
            opened_at: 5,
        }
    }

    fn read(own: &[Own], processes: &[Process], listeners: &[Listener]) -> Vec<Listed> {
        let program = |pid: u32| match pid {
            50 => Some("/Applications/cmux.app/Contents/MacOS/cmux".to_owned()),
            51 => Some("/Users/me/Apps/Made Up.app/Contents/MacOS/x".to_owned()),
            _ => None,
        };
        let folder = |pid: u32| Some(format!("/work/{pid}"));
        let arguments = |pid: u32| {
            let process = processes.iter().find(|one| one.pid == pid)?;
            Some(process.command.split(' ').map(Into::into).collect())
        };
        let session = |pid: u32| {
            (pid == 62).then(|| Session {
                id: "12345678".into(),
                title: Some("Fix it".into()),
                is_working: true,
                folder: None,
            })
        };
        let scan = Scan {
            processes,
            listeners,
            app: APP,
            now: 1_000_000,
            program: &program,
            folder: &folder,
            arguments: &arguments,
            session: &session,
        };
        list(own, &scan)
    }

    #[test]
    fn an_own_terminal_says_what_it_runs_and_serves() {
        let vite = Process {
            group: 210,
            ..process(
                211,
                210,
                Some("ttys001"),
                210,
                "node /work/node_modules/.bin/vite",
            )
        };
        let processes = [
            process(APP, 1, None, 0, "/x/rcode"),
            process(200, APP, Some("ttys001"), 210, "-zsh"),
            process(210, 200, Some("ttys001"), 210, "bun dev"),
            vite,
        ];
        let found = read(
            &[own("a", 200)],
            &processes,
            &[listener(211, 5173), listener(211, 24678)],
        );
        assert_eq!(found.len(), 1);
        let one = &found[0];
        assert_eq!((one.id.as_str(), one.kind), ("a", Kind::Own));
        assert_eq!(one.scope.as_deref(), Some("chat"));
        assert_eq!(one.command.as_deref(), Some("bun dev"));
        assert_eq!(one.shell.as_deref(), Some("zsh"));
        assert_eq!(one.folder.as_deref(), Some("/work/210"));
        let servers: Vec<_> = one.servers.iter().map(|s| (&*s.name, s.port)).collect();
        assert_eq!(servers, [("Vite", 5173), ("Vite", 24678)]);
        let rows: Vec<_> = one
            .processes
            .iter()
            .map(|p| (&*p.command, p.depth))
            .collect();
        assert_eq!(rows, [("zsh", 0), ("bun dev", 1), ("vite", 2)]);
    }

    #[test]
    fn a_shell_at_its_prompt_runs_nothing() {
        // A prompt theme leaves a copy of the shell behind.
        let processes = [
            process(200, APP, Some("ttys001"), 200, "-/bin/zsh"),
            process(205, 200, Some("ttys001"), 200, "-/bin/zsh"),
        ];
        let found = read(&[own("a", 200)], &processes, &[]);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].command, None);
        assert_eq!(found[0].folder.as_deref(), Some("/work/200"));
    }

    #[test]
    fn a_server_in_the_background_is_not_lost() {
        let processes = [
            process(200, APP, Some("ttys001"), 200, "-zsh"),
            process(210, 200, Some("ttys001"), 200, "node server.js"),
        ];
        let found = read(&[own("a", 200)], &processes, &[listener(210, 3000)]);
        assert_eq!(found[0].command.as_deref(), Some("node server.js"));
        assert_eq!(found[0].servers.len(), 1);
    }

    #[test]
    fn terminals_outside_belong_to_their_app() {
        let processes = [
            process(50, 1, None, 0, "/Applications/cmux.app/Contents/MacOS/cmux"),
            process(
                60,
                50,
                Some("ttys003"),
                62,
                "/usr/bin/login -flp me /bin/zsh",
            ),
            process(61, 60, Some("ttys003"), 62, "-/bin/zsh"),
            process(
                62,
                61,
                Some("ttys003"),
                62,
                "/Users/me/.local/bin/claude --x",
            ),
            process(70, 1, None, 0, "tmux new -s work"),
            process(71, 70, Some("ttys004"), 71, "-zsh"),
        ];
        let found = read(&[], &processes, &[listener(62, 62899)]);
        let seen: Vec<_> = found
            .iter()
            .map(|one| (one.app.as_deref(), one.command.as_deref()))
            .collect();
        assert_eq!(
            seen,
            [(Some("cmux"), Some("claude --x")), (Some("tmux"), None)]
        );
        assert_eq!(found[0].app_path.as_deref(), Some("/Applications/cmux.app"));
        assert_eq!(found[1].app_path, None);
        assert_eq!(found[0].open_as, Some(OpenAs::Resume));
        assert!(found[0].conversation.as_ref().unwrap().is_working);
        assert_eq!(found[1].open_as, Some(OpenAs::Attach));
        assert_eq!(found[1].multiplexer, Some(("tmux", Some(70))));
        assert!(found[0].servers.is_empty(), "a port of the agent itself");
        assert_eq!(found[0].kind, Kind::Outside);
        // `login` is how macOS starts it, not something to show.
        assert_eq!(found[0].processes[0].command, "zsh");
    }

    /// Nothing here is on a list of known names.
    #[test]
    fn any_app_command_and_server_is_found() {
        let processes = [
            process(
                51,
                1,
                None,
                0,
                "/Users/me/Apps/Made Up.app/Contents/MacOS/x",
            ),
            process(60, 51, Some("ttys003"), 62, "-newshell"),
            process(62, 60, Some("ttys003"), 62, "/opt/tools/frobnicate --serve"),
            process(70, 1, None, 0, "/usr/local/bin/someterm"),
            process(71, 70, Some("pts/4"), 71, "/opt/tools/other"),
        ];
        let found = read(&[], &processes, &[listener(62, 7777)]);
        let seen: Vec<_> = found
            .iter()
            .map(|one| (one.app.as_deref(), one.command.as_deref()))
            .collect();
        assert_eq!(
            seen,
            [
                (Some("someterm"), Some("other")),
                (Some("Made Up"), Some("frobnicate --serve"))
            ]
        );
        assert_eq!(found[1].servers[0].name, "frobnicate");
        assert_eq!(found[1].servers[0].port, 7777);
    }

    #[test]
    fn what_an_agent_serves_is_its_own_entry() {
        // rcode is being developed, so it's in a terminal itself.
        let processes = [
            process(60, 50, Some("ttys003"), 90, "-zsh"),
            process(90, 60, Some("ttys003"), 90, "bun tauri dev"),
            process(APP, 90, Some("ttys003"), 90, "target/debug/rcode"),
            process(120, APP, None, 0, "/Users/me/.local/bin/claude -p"),
            process(121, 120, None, 0, "/bin/zsh -c bun dev"),
            process(122, 121, None, 0, "bun dev"),
            process(123, 122, None, 0, "next-server (v16)"),
        ];
        let found = read(&[], &processes, &[listener(123, 3000), listener(120, 4000)]);
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].kind, Kind::Agent);
        assert_eq!(found[0].app.as_deref(), Some("claude"));
        assert_eq!(found[0].command.as_deref(), Some("bun dev"));
        assert_eq!(found[0].servers[0].name, "Next.js");
        assert_eq!(found[1].kind, Kind::Outside);
        assert!(found[1].servers.is_empty());
    }

    #[test]
    fn terminals_a_tool_opens_for_itself_are_part_of_its_own() {
        let nested = |app: u32| {
            [
                process(60, 50, Some("ttys003"), 61, "-zsh"),
                process(61, 60, Some("ttys003"), 61, "turbo run dev"),
                process(70, 61, Some("ttys009"), 70, "bun run dev"),
                process(71, 70, Some("ttys009"), 70, "vite"),
                process(app, 71, Some("ttys009"), 70, "rcode"),
            ]
        };
        let found = read(&[], &nested(999), &[listener(71, 5173)]);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].command.as_deref(), Some("turbo run dev"));
        assert_eq!(found[0].servers[0].port, 5173);
        assert_eq!(found[0].processes.len(), 5);
        assert_eq!(found[0].open_as, Some(OpenAs::Rerun));
        // Where it was typed, not where it works now.
        assert_eq!(found[0].start_folder.as_deref(), Some("/work/60"));
        assert!(!found[0].hosts_app);
        // Ending what rcode runs in would end rcode.
        let found = read(&[], &nested(APP), &[]);
        assert!(found[0].hosts_app);
        assert_eq!(found[0].open_as, None);
    }

    #[test]
    fn own_terminals_read_from_their_processes_alone_are_the_same() {
        let processes = [
            process(APP, 1, None, 0, "/x/rcode"),
            // rcode's own, running Turborepo, which opens a terminal of its own.
            process(200, APP, Some("ttys001"), 210, "-zsh"),
            process(210, 200, Some("ttys001"), 210, "turbo run dev"),
            process(220, 210, Some("ttys009"), 220, "bun run dev"),
            process(221, 220, Some("ttys009"), 220, "node vite"),
            // Another of rcode's, at its prompt.
            process(300, APP, Some("ttys002"), 300, "-zsh"),
            // One outside, and a server an agent started.
            process(60, 50, Some("ttys003"), 61, "-zsh"),
            process(61, 60, Some("ttys003"), 61, "python -m http.server"),
            process(80, APP, None, 0, "claude"),
            process(81, 80, None, 0, "node server.js"),
        ];
        let listeners = [listener(221, 5173), listener(61, 8000), listener(81, 3000)];
        let own = [own("a", 200), own("b", 300)];
        let mine = with_children(&processes, vec![200, 300]);
        let subset: Vec<Process> = processes
            .iter()
            .filter(|one| mine.contains(&one.pid))
            .cloned()
            .collect();
        let near: Vec<Listener> = listeners
            .iter()
            .filter(|one| mine.contains(&one.pid))
            .cloned()
            .collect();

        let whole: Vec<_> = read(&own, &processes, &listeners)
            .into_iter()
            .filter(|one| one.kind == Kind::Own)
            .collect();
        let alone = read(&own, &subset, &near);

        assert_eq!(alone.len(), 2);
        assert!(alone.iter().all(|one| one.kind == Kind::Own));
        let json = |list: &[Listed]| serde_json::to_value(list).unwrap();
        assert_eq!(json(&alone), json(&whole));
        assert_eq!(alone[0].servers[0].port, 5173);
    }

    #[test]
    fn a_pipeline_is_not_started_again() {
        let member = |pid, command| Process {
            group: 210,
            ..process(pid, 200, Some("ttys001"), 210, command)
        };
        let processes = [
            process(200, 51, Some("ttys001"), 210, "-zsh"),
            member(210, "tail -f log"),
            member(211, "grep x"),
        ];
        let found = read(&[], &processes, &[]);
        assert_eq!(found[0].command.as_deref(), Some("tail -f log"));
        assert_eq!(found[0].open_as, None);
        assert_eq!(job(&processes, 210), [210, 211]);
    }

    #[test]
    fn a_job_is_everything_the_command_started() {
        let processes = [
            process(200, 1, Some("ttys001"), 210, "-zsh"),
            process(210, 200, Some("ttys001"), 210, "turbo"),
            process(220, 210, Some("ttys002"), 220, "bun"),
            process(221, 220, None, 0, "vite"),
            process(230, 200, Some("ttys001"), 210, "other"),
        ];
        assert_eq!(job(&processes, 210), [210, 220, 221]);
        assert!(job(&processes, 999).is_empty());
    }

    #[test]
    fn an_own_terminal_that_is_only_starting_is_listed() {
        let found = read(&[own("a", 200)], &[], &[]);
        assert_eq!(found[0].folder.as_deref(), Some("/started"));
        assert_eq!(found[0].started_at, 5);
    }

    #[test]
    fn workers_share_their_servers_port() {
        let processes = [
            process(200, APP, Some("ttys001"), 210, "-zsh"),
            process(210, 200, Some("ttys001"), 210, "gunicorn app"),
            process(211, 210, Some("ttys001"), 210, "gunicorn: worker"),
        ];
        let listeners = [listener(211, 8000), listener(210, 8000)];
        let found = read(&[own("a", 200)], &processes, &listeners);
        assert_eq!(found[0].servers.len(), 1);
        assert_eq!(found[0].servers[0].pid, 210);
    }

    #[test]
    fn a_server_beside_the_command_is_stopped_alone() {
        let tty = Some("ttys001");
        let processes = [
            process(50, 1, None, 0, "cmux"),
            process(60, 50, tty, 62, "-zsh"),
            process(62, 60, tty, 62, "claude"),
            // The agent's shell can share its group.
            Process {
                group: 62,
                ..process(63, 62, tty, 62, "/bin/zsh -c bun_dev")
            },
            process(64, 63, tty, 62, "node /a/node_modules/.bin/vite"),
            // Left in the background by hand.
            process(65, 60, tty, 62, "redis-server"),
        ];
        let listed = read(&[], &processes, &[listener(64, 5173), listener(65, 6379)]);
        let jobs: Vec<_> = listed[0].servers.iter().map(|one| one.job).collect();
        assert_eq!(listed[0].running, Some(62));
        assert_eq!(jobs, [Some(63), Some(65)]);
        assert_eq!(with_children(&processes, vec![63]), [63, 64]);
    }

    #[test]
    fn a_server_of_the_command_ends_with_it() {
        let tty = Some("ttys001");
        let processes = [
            process(60, 50, tty, 61, "-zsh"),
            process(61, 60, tty, 61, "bun dev"),
            process(62, 61, tty, 61, "node /a/node_modules/.bin/vite"),
        ];
        let listed = read(&[], &processes, &[listener(62, 5173)]);
        assert_eq!(listed[0].servers[0].job, None);
    }

    #[test]
    fn leaving_screen_keeps_its_session() {
        let processes = [
            process(210, 200, Some("ttys001"), 210, "screen -S work"),
            process(211, 210, None, 0, "SCREEN -S work"),
            process(212, 211, Some("ttys002"), 212, "-zsh"),
        ];
        assert_eq!(job(&processes, 210), [210]);
    }
}
