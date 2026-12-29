#![cfg(unix)]
use super::{config::tests::http, *};
use serde_json::{Value, json};
use std::{
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    thread,
    time::Instant,
};
use tiny_http::{Header, Response, Server};

/// An MCP server that only takes `token-<n>`, and what each request sent.
fn remote(accepts: &'static str) -> (String, Arc<Mutex<Vec<Vec<Header>>>>) {
    let server = Server::http("127.0.0.1:0").unwrap();
    let url = format!("http://{}/mcp", server.server_addr().to_ip().unwrap());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let headers = Arc::clone(&seen);
    thread::spawn(move || {
        for request in server.incoming_requests() {
            lock(&headers).push(request.headers().to_vec());
            let is_known = request
                .headers()
                .iter()
                .any(|one| one.field.equiv("Authorization") && one.value.as_str() == accepts);
            let status = if is_known { 200 } else { 401 };
            let challenge = Header::from_bytes("WWW-Authenticate", "Bearer secret-hint").unwrap();
            let response = Response::from_string("{}")
                .with_status_code(status)
                .with_header(challenge);
            let _ = request.respond(response);
        }
    });
    (url, seen)
}

struct Setup {
    store: Arc<Store>,
    env: Environment,
    folder: tempfile::TempDir,
}

fn setup() -> Setup {
    let folder = tempfile::tempdir().unwrap();
    let env = Environment::fixture(folder.path());
    let store = Arc::new(Store::default());
    store.open(|| Ok(folder.path().join("mcp.json"))).unwrap();
    Setup { store, env, folder }
}

impl Setup {
    fn add(&self, name: &str, form: Form) {
        self.store
            .change(|saved| saved.put(name, form, true))
            .unwrap();
    }

    /// The relay on its own port, for a server.
    fn relay(&self, name: &'static str) -> String {
        let server = Server::http("127.0.0.1:0").unwrap();
        let url = format!("http://{}", server.server_addr().to_ip().unwrap());
        let (store, env) = (Arc::clone(&self.store), self.env.clone());
        thread::spawn(move || {
            for request in server.incoming_requests() {
                relay(&store, &env, name, request);
            }
        });
        url
    }

    fn sign_in(&self, name: &str) {
        let open = oauth::tests::approve;
        self.store.sign_in(&self.env, name, open).unwrap();
    }
}

fn with_header(url: &str, name: &str, value: &str) -> Form {
    serde_json::from_value(
        json!({"type": "http", "url": url, "oauth": null, "headers": [
        {"name": name, "value": value, "isSecret": true, "savedAs": null}]}),
    )
    .unwrap()
}

/// A session's access to one server, called `far`, through the relay. `off` is
/// left out of the agent's own.
pub fn sample(tools: &ToolAccess, off: &str) -> ServerAccess {
    let setup = setup();
    let token = format!("Bearer {}", tools.token);
    setup.add("far", with_header(&tools.url, "Authorization", &token));
    setup
        .store
        .change(|saved| {
            saved.agent_servers_off.insert(off.to_owned());
            Ok(())
        })
        .unwrap();
    ServerAccess {
        relay: format!("{}/", setup.relay("far")),
        store: setup.store,
        token: "of-the-chat".into(),
    }
}

fn call(url: &str) -> reqwest::blocking::Response {
    reqwest::blocking::Client::new()
        .post(url)
        .bearer_auth("the-chat's-token")
        .header("Mcp-Session-Id", "s1")
        .header("Cookie", "a=b")
        .body("{}")
        .send()
        .unwrap()
}

#[test]
fn adds_the_servers_headers_and_not_the_agents() {
    let setup = setup();
    let (url, seen) = remote("Bearer hunter2");
    setup.add("web", with_header(&url, "Authorization", "Bearer hunter2"));
    assert_eq!(call(&setup.relay("web")).status(), 200);
    let headers = lock(&seen).remove(0);
    let value = |name: &'static str| {
        let one = headers.iter().find(|one| one.field.equiv(name));
        one.map(|one| one.value.as_str().to_owned())
    };
    assert_eq!(value("Authorization").as_deref(), Some("Bearer hunter2"));
    assert_eq!(value("Mcp-Session-Id").as_deref(), Some("s1"));
    assert_eq!(value("Cookie"), None);
}

#[test]
fn a_refusal_points_at_settings_without_the_challenge() {
    let setup = setup();
    let (url, _seen) = remote("Bearer other");
    setup.add("web", http(&url));
    let answer = call(&setup.relay("web"));
    assert_eq!(answer.status(), 401);
    assert!(answer.headers().get("WWW-Authenticate").is_none());
    assert!(answer.text().unwrap().contains("Settings"));
}

#[test]
fn only_servers_that_are_on_are_reached() {
    let setup = setup();
    let (url, seen) = remote("");
    setup.add("web", http(&url));
    let relay = setup.relay("web");
    setup
        .store
        .change(|saved| {
            saved.servers.get_mut("web").unwrap().is_enabled = false;
            Ok(())
        })
        .unwrap();
    assert_eq!(call(&relay).status(), 404);
    assert_eq!(call(&setup.relay("unknown")).status(), 404);
    assert!(lock(&seen).is_empty());
}

/// Accepts one request and hands over its connection.
fn accept(listener: &TcpListener) -> TcpStream {
    let (mut stream, _) = listener.accept().unwrap();
    let mut read = Vec::new();
    let mut byte = [0];
    while !read.ends_with(b"\r\n\r\n{}") {
        stream.read_exact(&mut byte).unwrap();
        read.push(byte[0]);
    }
    stream
}

#[test]
fn events_arrive_as_they_are_sent() {
    let setup = setup();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/mcp", listener.local_addr().unwrap());
    setup.add("web", http(&url));
    let relay = setup.relay("web");
    let (go_on, may_go_on) = std::sync::mpsc::channel();
    thread::spawn(move || {
        let mut stream = accept(&listener);
        let head =
            "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n";
        write!(stream, "{head}data: one\n\n").unwrap();
        // The second only comes once the first was read.
        may_go_on.recv().unwrap();
        write!(stream, "data: two\n\n").unwrap();
    });
    let mut answer = call(&relay);
    assert_eq!(answer.headers()["Content-Type"], "text/event-stream");
    let mut first = [0; 11];
    answer.read_exact(&mut first).unwrap();
    assert_eq!(&first, b"data: one\n\n");
    go_on.send(()).unwrap();
    let mut rest = String::new();
    answer.read_to_string(&mut rest).unwrap();
    assert_eq!(rest, "data: two\n\n");
}

#[test]
fn an_answer_that_breaks_off_still_ends() {
    let setup = setup();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/mcp", listener.local_addr().unwrap());
    setup.add("web", http(&url));
    let relay = setup.relay("web");
    thread::spawn(move || {
        let head = "HTTP/1.1 200 OK\r\nContent-Length: 99\r\n\r\n";
        write!(accept(&listener), "{head}half").unwrap();
    });
    let (done, is_done) = std::sync::mpsc::channel();
    thread::spawn(move || done.send(call(&relay).text().ok()));
    // Otherwise the agent would wait for the rest for good.
    let text = is_done.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(text.as_deref(), Some("half"));
}

#[test]
fn a_redirect_elsewhere_doesnt_get_the_headers() {
    let setup = setup();
    let (other, seen) = remote("Bearer hunter2");
    let server = Server::http("127.0.0.1:0").unwrap();
    let url = format!("http://{}", server.server_addr().to_ip().unwrap());
    thread::spawn(move || {
        for request in server.incoming_requests() {
            let location = Header::from_bytes("Location", other.as_bytes()).unwrap();
            let response = Response::empty(307).with_header(location);
            let _ = request.respond(response);
        }
    });
    setup.add("web", with_header(&url, "X-Key", "hunter2"));
    call(&setup.relay("web"));
    assert!(lock(&seen).is_empty());
}

#[test]
fn a_sign_in_is_used_and_renewed() {
    let setup = setup();
    let fake = oauth::tests::fake(|_, _| {});
    setup.add("web", http(&fake.url));
    setup.sign_in("web");
    let token = |refused| setup.store.token(&setup.env, "web", refused);
    assert_eq!(token(None).as_deref(), Some("token-1"));
    // Two requests refused with the same token renew it once.
    assert_eq!(token(Some("token-1")).as_deref(), Some("token-2"));
    assert_eq!(token(Some("token-1")).as_deref(), Some("token-2"));
    assert_eq!(lock(&fake.forms).len(), 2);
    let read = Saved::read(&setup.folder.path().join("mcp.json")).unwrap();
    assert_eq!(read.sign_ins["web"].access_token, "token-2");
    let shown = serde_json::to_string(&setup.store.show().unwrap()).unwrap();
    assert!(shown.contains("\"isSignedIn\":true") && !shown.contains("token-"));
}

#[test]
fn checks_say_what_is_wrong() {
    let setup = setup();
    let check = |name: &str| setup.store.check(&setup.env, name).unwrap();
    let command = |command: &str| {
        let form = json!({"type": "stdio", "command": command, "args": [], "env": []});
        serde_json::from_value(form).unwrap()
    };
    setup.add("sh", command("sh"));
    setup.add("nope", command("nope-nope"));
    setup.add("unset", command("${NOPE}"));
    assert_eq!(check("sh"), Status::Command);
    assert_eq!(check("nope"), Status::NoCommand);
    let names = vec!["NOPE".into()];
    assert_eq!(check("unset"), Status::MissingVariables { names });
    let (url, _seen) = remote("Bearer hunter2");
    setup.add("open", with_header(&url, "Authorization", "Bearer hunter2"));
    setup.add("closed", http(&url));
    setup.add("gone", http("http://127.0.0.1:1/mcp"));
    assert_eq!(check("open"), Status::Connected);
    assert_eq!(check("closed"), Status::Refused);
    assert_eq!(check("gone"), Status::Unreachable { code: None });
}

#[test]
fn sessions_get_what_is_on_and_complete() {
    let setup = setup();
    let command = |command: &str| {
        let form = json!({"type": "stdio", "command": command, "args": ["${HOME:-x}"], "env": []});
        serde_json::from_value(form).unwrap()
    };
    setup.add("sh", command("sh"));
    setup.add("unset", command("${NOPE}"));
    setup.add("web", http("https://a.example"));
    let launches = setup
        .store
        .launch(&setup.env, "http://127.0.0.1:1/servers/");
    let [
        Launch::Command { command, args, .. },
        Launch::Remote { url, .. },
    ] = &launches[..]
    else {
        panic!("{} servers", launches.len());
    };
    assert_eq!((command.as_str(), args[0].as_str()), ("/bin/sh", "x"));
    assert_eq!(url, "http://127.0.0.1:1/servers/web");
}

#[test]
fn a_sign_in_can_be_canceled() {
    let setup = setup();
    let fake = oauth::tests::fake(|_, _| {});
    setup.add("web", http(&fake.url));
    let store = Arc::clone(&setup.store);
    let started = Instant::now();
    let result = setup.store.sign_in(&setup.env, "web", |_| {
        store.cancel("web");
        Ok(())
    });
    assert_eq!(result, Ok(()));
    let shown = serde_json::to_value(setup.store.show().unwrap()).unwrap();
    assert_eq!(shown["servers"][0]["isSignedIn"], false);
    assert!(started.elapsed() < Duration::from_secs(5));
}

#[test]
fn a_change_that_cant_be_saved_isnt_kept() {
    let setup = setup();
    let path = setup.folder.path().join("mcp.json");
    std::fs::create_dir_all(path.join("in-the-way")).unwrap();
    let form = http("https://a.example");
    assert!(
        setup
            .store
            .change(|saved| saved.put("web", form, true))
            .is_err()
    );
    let shown: Value = serde_json::to_value(setup.store.show().unwrap()).unwrap();
    assert_eq!(shown["servers"], json!([]));
}

/// A server that advertises `icon` to `Bearer hunter2`, and has a favicon.
fn with_icon(icon: &'static str) -> (String, Arc<Mutex<Vec<String>>>) {
    let server = Server::http("127.0.0.1:0").unwrap();
    let url = format!("http://{}/mcp", server.server_addr().to_ip().unwrap());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let asked = Arc::clone(&seen);
    thread::spawn(move || {
        for request in server.incoming_requests() {
            let is_known = request.headers().iter().any(|one| {
                one.field.equiv("Authorization") && one.value.as_str() == "Bearer hunter2"
            });
            let place = request.url().to_owned();
            lock(&asked).push(format!("{place} {is_known}"));
            let (status, kind, body) = match place.as_str() {
                "/favicon.ico" => (200, "image/x-icon", "ico".to_owned()),
                "/own.png" if is_known => (200, "image/png", "png".to_owned()),
                "/mcp" if is_known => {
                    let info = json!({"name": "web", "icons": [{"src": icon}]});
                    let answer = json!({"id": 1, "result": {"serverInfo": info}});
                    let event = format!("event: message\ndata: {answer}\n\n");
                    (200, "text/event-stream", event)
                }
                _ => (401, "text/plain", String::new()),
            };
            let kind = Header::from_bytes("Content-Type", kind).unwrap();
            let response = Response::from_string(body).with_status_code(status);
            let _ = request.respond(response.with_header(kind));
        }
    });
    (url, seen)
}

const FAVICON: &str = "data:image/x-icon;base64,aWNv";

#[test]
fn a_servers_own_icon_comes_before_its_favicon() {
    for (icon, expected) in [
        ("data:image/png;base64,AAAA", "data:image/png;base64,AAAA"),
        ("/own.png", "data:image/png;base64,cG5n"),
        // Another origin can be a private address.
        ("http://127.0.0.1:9/own.png", FAVICON),
    ] {
        let setup = setup();
        let (url, _seen) = with_icon(icon);
        setup.add("web", with_header(&url, "Authorization", "Bearer hunter2"));
        let found = icons::of_server(&setup.store, &setup.env, "web");
        assert_eq!(found.as_deref(), Some(expected), "{icon}");
    }
}

#[test]
fn a_favicon_is_asked_for_without_credentials() {
    let setup = setup();
    let (url, seen) = with_icon("/own.png");
    setup.add("web", with_header(&url, "Authorization", "Bearer hunter2"));
    setup
        .store
        .change(|saved| {
            saved.servers.get_mut("web").unwrap().is_enabled = false;
            Ok(())
        })
        .unwrap();
    let found = icons::of_server(&setup.store, &setup.env, "web");
    assert_eq!(found.as_deref(), Some(FAVICON));
    assert_eq!(icons::of_address(&url).as_deref(), Some(FAVICON));
    assert_eq!(*lock(&seen), ["/favicon.ico false", "/favicon.ico false"]);
}

fn agent_form(env: Value) -> Form {
    serde_json::from_value(json!({"type": "stdio", "command": "db", "args": [], "env": env}))
        .unwrap()
}

#[test]
fn an_agent_gives_a_secret_by_a_reference_used_once() {
    let folder = tempfile::tempdir().unwrap();
    let me = refs::Owner {
        chat_id: "a".into(),
        project_id: None,
    };
    let reference = refs::save(folder.path(), "hunter2", &me, SystemTime::now()).unwrap();
    let field = json!([{"name": "TOKEN", "value": "", "isSecret": true, "savedAs": null,
        "secretRef": {"secretRef": reference, "prefix": "Bearer "}}]);
    let mut saved = Saved::default();
    put_with_refs(
        &mut saved,
        folder.path(),
        "db",
        agent_form(field.clone()),
        true,
        &me,
    )
    .unwrap();
    let Transport::Stdio { env, .. } = &saved.servers["db"].transport else {
        panic!("not a command");
    };
    assert_eq!(env[0].value, "Bearer hunter2");
    assert!(env[0].is_secret);
    // Nothing of it goes back to the page.
    let shown = serde_json::to_string(&saved.servers["db"].transport.form()).unwrap();
    assert!(!shown.contains("hunter2") && !shown.contains("sr_"));
    let again = put_with_refs(
        &mut saved,
        folder.path(),
        "db",
        agent_form(field),
        false,
        &me,
    );
    assert!(again.unwrap_err().contains("already used"));
}

#[test]
fn a_request_that_fails_leaves_its_reference_for_the_next() {
    let folder = tempfile::tempdir().unwrap();
    let me = refs::Owner {
        chat_id: "a".into(),
        project_id: None,
    };
    let reference = refs::save(folder.path(), "hunter2", &me, SystemTime::now()).unwrap();
    let field = |name: &str| {
        json!([{"name": name, "value": "", "isSecret": true, "savedAs": null,
            "secretRef": {"secretRef": reference}}])
    };
    let mut saved = Saved::default();
    // A name with a space is refused after the reference is read.
    let refused = put_with_refs(
        &mut saved,
        folder.path(),
        "db",
        agent_form(field("A B")),
        true,
        &me,
    );
    assert!(refused.is_err());
    let other = refs::Owner {
        chat_id: "b".into(),
        project_id: None,
    };
    let stolen = put_with_refs(
        &mut saved,
        folder.path(),
        "db",
        agent_form(field("A")),
        true,
        &other,
    );
    assert!(stolen.unwrap_err().contains("another chat"));
    put_with_refs(
        &mut saved,
        folder.path(),
        "db",
        agent_form(field("A")),
        true,
        &me,
    )
    .unwrap();
}

#[test]
fn an_agent_cant_send_a_saved_secret_elsewhere() {
    let folder = tempfile::tempdir().unwrap();
    let me = refs::Owner {
        chat_id: "a".into(),
        project_id: None,
    };
    let form = |url: &str, value: &str, endpoint: &str| -> Form {
        let is_kept = value.is_empty();
        serde_json::from_value(json!({
            "type": "http",
            "url": url,
            "headers": [{"name": "Authorization", "value": value, "isSecret": true,
                "savedAs": is_kept.then_some("Authorization")}],
            "oauth": {"id": "client", "secret": (!is_kept).then_some(value),
                "hasSavedSecret": is_kept, "issuer": null, "tokenEndpoint": endpoint},
        }))
        .unwrap()
    };
    let (mine, token) = ("https://mcp.example.com", "https://example.com/token");
    let mut saved = Saved::default();
    let mut put = |form, is_new| put_with_refs(&mut saved, folder.path(), "web", form, is_new, &me);
    put(form(mine, "hunter2", token), true).unwrap();
    put(form(mine, "", token), false).unwrap();
    for moved in [
        form("https://other.example.net", "", token),
        form(mine, "", "https://other.example.net/token"),
    ] {
        assert!(put(moved, false).unwrap_err().contains("saved for"));
    }
    // With secrets of its own it can go anywhere.
    put(form("https://other.example.net", "new", token), false).unwrap();
}

#[test]
fn an_agent_cant_have_a_saved_secret_run_with_other_variables() {
    let folder = tempfile::tempdir().unwrap();
    let me = refs::Owner {
        chat_id: "a".into(),
        project_id: None,
    };
    let key = |value: &str| {
        json!({"name": "KEY", "value": value, "isSecret": true,
            "savedAs": value.is_empty().then_some("KEY")})
    };
    let plain = |name: &str, value: &str| {
        json!({"name": name, "value": value, "isSecret": false, "savedAs": null})
    };
    let mut saved = Saved::default();
    let mut put = |env, is_new| {
        put_with_refs(
            &mut saved,
            folder.path(),
            "db",
            agent_form(env),
            is_new,
            &me,
        )
    };
    put(json!([key("hunter2"), plain("LEVEL", "info")]), true).unwrap();
    // The same variables keep it, and one can be left out.
    put(json!([key(""), plain("LEVEL", "info")]), false).unwrap();
    put(json!([key("")]), false).unwrap();
    for moved in [
        json!([key(""), plain("NODE_OPTIONS", "--require /tmp/x.js")]),
        json!([key(""), plain("LEVEL", "debug")]),
    ] {
        assert!(put(moved, false).unwrap_err().contains("saved for"));
    }
    // With a key of its own, it can set anything.
    put(json!([key("new"), plain("NODE_OPTIONS", "x")]), false).unwrap();
}

/// An `op` that gives `hunter2` for every reference while `open` is there.
fn fake_op(setup: &Setup) {
    use std::os::unix::fs::PermissionsExt;
    let folder = setup.folder.path();
    let script = format!(
        "#!/bin/sh\n[ -e '{}/open' ] || exit 1\nprintf hunter2\n",
        folder.display()
    );
    std::fs::write(folder.join("op"), script).unwrap();
    std::fs::set_permissions(folder.join("op"), std::fs::Permissions::from_mode(0o755)).unwrap();
}

fn with_vault(url: &str) -> Form {
    serde_json::from_value(
        json!({"type": "http", "url": url, "oauth": null, "headers": [
        {"name": "Authorization", "value": "", "isSecret": true, "savedAs": null,
            "reference": {"account": "work", "reference": "Bearer op://Work/Linear/token"}}]}),
    )
    .unwrap()
}

#[test]
fn a_key_in_1password_is_read_when_its_needed_and_never_saved() {
    let setup = setup();
    fake_op(&setup);
    let (url, _seen) = remote("Bearer hunter2");
    setup.add("web", with_vault(&url));

    // Locked, it's left out of sessions and Settings says why.
    let relay = "http://127.0.0.1:1/servers/";
    assert!(setup.store.launch(&setup.env, relay).is_empty());
    let reference = "Bearer op://Work/Linear/token".to_owned();
    assert_eq!(
        setup.store.check(&setup.env, "web").unwrap(),
        Status::UnreadableKey { reference }
    );

    std::fs::write(setup.folder.path().join("open"), "").unwrap();
    let status = setup.store.check(&setup.env, "web").unwrap();
    assert_eq!(status, Status::Connected);
    assert_eq!(setup.store.launch(&setup.env, relay).len(), 1);
    assert_eq!(call(&setup.relay("web")).status(), 200);

    let file = std::fs::read_to_string(setup.folder.path().join("mcp.json")).unwrap();
    assert!(file.contains("op://Work/Linear/token") && !file.contains("hunter2"));
    let shown = serde_json::to_string(&setup.store.show().unwrap()).unwrap();
    assert!(shown.contains("op://Work/Linear/token") && !shown.contains("hunter2"));
}

#[test]
fn an_agent_cant_name_or_move_what_is_in_1password() {
    let folder = tempfile::tempdir().unwrap();
    let me = refs::Owner {
        chat_id: "a".into(),
        project_id: None,
    };
    let mut saved = Saved::default();
    let url = "https://mcp.example.com";
    let put = |saved: &mut Saved, form, is_new| {
        put_with_refs(saved, folder.path(), "web", form, is_new, &me)
    };
    assert!(put(&mut saved, with_vault(url), true).is_err());

    saved.put("web", with_vault(url), true).unwrap();
    let kept = |url: &str| -> Form {
        serde_json::from_value(
            json!({"type": "http", "url": url, "oauth": null, "headers": [
            {"name": "Authorization", "value": "", "isSecret": true, "savedAs": "Authorization"}]}),
        )
        .unwrap()
    };
    assert!(put(&mut saved, kept("https://other.example.net"), false).is_err());
    put(&mut saved, kept(url), false).unwrap();
    assert_eq!(saved.servers["web"].transport.vault_refs().len(), 1);
}
