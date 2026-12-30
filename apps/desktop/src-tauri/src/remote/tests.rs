use super::*;
use auth::Introduction;
use futures_util::{SinkExt, StreamExt};
use reqwest::StatusCode;
use serde_json::{Value, json};
use std::time::Duration;
use tokio_tungstenite::{connect_async, tungstenite::Message};

struct Fixture {
    hub: Arc<Hub>,
    host: String,
    notices: Arc<Mutex<Vec<Notice>>>,
    _folder: tempfile::TempDir,
}

async fn serve() -> Fixture {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("remote.json");
    let mut saved = Saved::read(&path).unwrap();
    saved.is_enabled = true;
    let notices = Arc::new(Mutex::new(Vec::new()));
    let seen = notices.clone();
    let hub = Arc::new(Hub::new(
        Access::new(saved),
        path,
        "Studio".into(),
        move |notice| {
            // As when nobody has the seat.
            let is_told = !matches!(&notice, Notice::Asked { method, .. } if method == "nobody");
            lock(&seen).push(notice);
            is_told
        },
    ));
    hub.set_ready();
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let host = format!("127.0.0.1:{}", listener.local_addr().unwrap().port());
    let app = server::router(hub.clone()).into_make_service_with_connect_info::<SocketAddr>();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    Fixture {
        hub,
        host,
        notices,
        _folder: folder,
    }
}

impl Fixture {
    fn url(&self, path: &str) -> String {
        format!("http://{}{path}", self.host)
    }

    async fn pair(&self, code: &str, scope: &str) -> reqwest::Response {
        let form = format!(
            "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Atoken-exchange\
            &subject_token={code}\
            &subject_token_type=urn%3At3%3Aparams%3Aoauth%3Atoken-type%3Aenvironment-bootstrap\
            &scope={scope}&client_label=Phone&client_device_type=mobile"
        );
        reqwest::Client::new()
            .post(self.url("/oauth/token"))
            .header("content-type", "application/x-www-form-urlencoded")
            .body(form)
            .send()
            .await
            .unwrap()
    }

    fn code(&self) -> String {
        self.hub
            .access(|access| access.create_code(now(), CodeFor::Device))
            .unwrap()
            .0
    }

    async fn token(&self) -> String {
        let paired = self
            .pair(&self.code(), "orchestration%3Aread+orchestration%3Aoperate")
            .await;
        let body: Value = paired.json().await.unwrap();
        body["access_token"].as_str().unwrap().to_owned()
    }

    /// The token of another computer with rcode.
    async fn computer(&self) -> String {
        let (code, _) = self
            .hub
            .access(|access| access.create_code(now(), CodeFor::Computer))
            .unwrap();
        let scope = "orchestration%3Aread+orchestration%3Aoperate+rcode%3Acomputer";
        let body: Value = self.pair(&code, scope).await.json().await.unwrap();
        body["access_token"].as_str().unwrap().to_owned()
    }

    async fn ticket(&self, token: &str) -> String {
        let answer: Value = reqwest::Client::new()
            .post(self.url("/api/auth/websocket-ticket/rpc"))
            .bearer_auth(token)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        answer["ticket"].as_str().unwrap().to_owned()
    }

    async fn until(&self, is_it: impl Fn(&Notice) -> bool) -> Notice {
        for _ in 0..500 {
            if let Some(found) = lock(&self.notices).iter().find(|notice| is_it(notice)) {
                return found.clone();
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("it never happened: {:?}", lock(&self.notices));
    }
}

#[tokio::test]
async fn says_who_it_is_before_pairing() {
    let fixture = serve().await;
    let answer = reqwest::get(fixture.url("/.well-known/t3/environment"))
        .await
        .unwrap();
    assert_eq!(answer.headers()["access-control-allow-origin"], "*");
    let body: Value = answer.json().await.unwrap();
    assert_eq!(body["label"], "Studio");
    assert_eq!(body["orchestrationProtocolVersion"], 2);
}

#[tokio::test]
async fn pairs_with_a_code_and_opens_a_session() {
    let fixture = serve().await;
    let code = fixture.code();
    let paired = fixture.pair(&code, "orchestration%3Aread").await;
    assert_eq!(paired.status(), StatusCode::OK);
    let body: Value = paired.json().await.unwrap();
    assert_eq!(body["scope"], "orchestration:read");
    let session: Value = reqwest::Client::new()
        .get(fixture.url("/api/auth/session"))
        .bearer_auth(body["access_token"].as_str().unwrap())
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(session["authenticated"], true);
    assert_eq!(session["scopes"], json!(["orchestration:read"]));

    let again = fixture.pair(&code, "orchestration%3Aread").await;
    assert_eq!(again.status(), StatusCode::UNAUTHORIZED);
    let error: Value = again.json().await.unwrap();
    assert_eq!(error["_tag"], "EnvironmentAuthInvalidError");
}

#[tokio::test]
async fn terminals_are_only_for_who_asked_and_may_operate() {
    let fixture = serve().await;
    let session = async |scope: &str| -> Value {
        let paired = fixture.pair(&fixture.code(), scope).await;
        let body: Value = paired.json().await.unwrap();
        reqwest::Client::new()
            .get(fixture.url("/api/auth/session"))
            .bearer_auth(body["access_token"].as_str().unwrap())
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap()
    };
    let full = session("orchestration%3Aread+orchestration%3Aoperate+terminal%3Aoperate").await;
    assert_eq!(
        full["scopes"],
        json!([
            "orchestration:read",
            "orchestration:operate",
            "terminal:operate"
        ])
    );
    let permissions = full["permissions"].as_array().unwrap();
    assert!(permissions.contains(&json!("filesystem:read")));
    assert!(permissions.contains(&json!("source-control:write")));
    assert!(permissions.contains(&json!("filesystem:write")));
    assert!(permissions.contains(&json!("terminal:read")));
    let reader = session("orchestration%3Aread+terminal%3Aoperate").await;
    assert_eq!(
        reader["permissions"],
        json!(["orchestration:read", "filesystem:read"])
    );
}

#[test]
fn a_device_from_before_terminals_has_none() {
    let device = json!({
        "id": "a", "label": "Phone", "deviceType": "mobile", "os": null,
        "tokenHash": "x", "canOperate": true, "createdAt": 1, "lastSeenAt": 1,
    });
    let device: auth::Device = serde_json::from_value(device).unwrap();
    assert!(device.can_operate && !device.can_use_terminals);
}

#[tokio::test]
async fn refuses_everyone_without_a_token() {
    let fixture = serve().await;
    let client = reqwest::Client::new();
    let ticket = client
        .post(fixture.url("/api/auth/websocket-ticket/rpc"))
        .bearer_auth("made-up")
        .send()
        .await
        .unwrap();
    assert_eq!(ticket.status(), StatusCode::UNAUTHORIZED);
    for address in ["/ws", "/ws?wsTicket=made-up"] {
        let address = format!("ws://{}{address}", fixture.host);
        assert!(connect_async(address).await.is_err());
    }
}

#[tokio::test]
async fn carries_messages_both_ways_until_the_device_is_removed() {
    let fixture = serve().await;
    let token = fixture.token().await;
    let ticket = fixture.ticket(&token).await;
    let address = format!("ws://{}/ws?wsTicket={ticket}", fixture.host);
    let (mut socket, _) = connect_async(&address).await.unwrap();
    // The ticket is used up.
    assert!(connect_async(&address).await.is_err());

    let Notice::Opened {
        id,
        can_operate,
        can_use_terminals,
    } = fixture
        .until(|notice| matches!(notice, Notice::Opened { .. }))
        .await
    else {
        unreachable!()
    };
    // It never asked for terminals.
    assert!(can_operate && !can_use_terminals);

    socket
        .send(Message::text(r#"{"_tag":"Ping"}"#))
        .await
        .unwrap();
    let pong = socket.next().await.unwrap().unwrap();
    assert_eq!(pong.to_text().unwrap(), r#"{"_tag":"Pong"}"#);

    socket.send(Message::text("hello")).await.unwrap();
    let hello = Notice::Message {
        id,
        text: "hello".into(),
    };
    fixture.until(|notice| *notice == hello).await;
    fixture.hub.send(id, vec!["one".into(), "two".into()]).await;
    for expected in ["one", "two"] {
        let message = socket.next().await.unwrap().unwrap();
        assert_eq!(message.to_text().unwrap(), expected);
    }

    let device = fixture.hub.connected_devices().remove(0);
    fixture.hub.access(|access| access.revoke(&device));
    fixture.hub.disconnect_all(|other| other == device);
    fixture
        .until(|notice| *notice == Notice::Closed { id })
        .await;
    assert!(matches!(
        socket.next().await,
        None | Some(Err(_) | Ok(Message::Close(_)))
    ));
    assert!(fixture.hub.device(&token).is_none());
}

#[tokio::test]
async fn a_device_that_cannot_be_saved_is_not_paired() {
    let folder = tempfile::tempdir().unwrap();
    let blocked = folder.path().join("file");
    std::fs::write(&blocked, "").unwrap();
    let saved = Saved::read(&folder.path().join("none.json")).unwrap();
    let hub = Hub::new(
        Access::new(saved),
        blocked.join("remote.json"),
        "Studio".into(),
        |_| true,
    );
    let (code, _) = hub
        .access(|access| access.create_code(now(), CodeFor::Device))
        .unwrap();
    assert!(hub.pair(&code, Introduction::default()).is_err());
    assert!(hub.access(|access| access.saved.devices.is_empty()));
}

#[test]
fn draws_the_pairing_link() {
    let found = Address {
        address: Ipv4Addr::new(192, 168, 1, 8),
        kind: AddressKind::Local,
    };
    let link = pairing_link(&found, 3783, "ABCDEFGHJKLM", CodeFor::Device).unwrap();
    assert_eq!(link.url, "http://192.168.1.8:3783/pair#token=ABCDEFGHJKLM");
    assert!(link.qr_size >= 21 && link.qr_path.starts_with("M0 0h1v1h-1z"));
    // A browser opens it itself, without an app.
    let link = pairing_link(&found, 3783, "ABCDEFGHJKLM", CodeFor::Browser).unwrap();
    assert_eq!(link.url, "http://192.168.1.8:3783/#token=ABCDEFGHJKLM");
}

/// Remote access of a server, with another computer's window let in.
struct Computers {
    fixture: Fixture,
    app: AppHandle,
}

impl Computers {
    async fn serve() -> Self {
        let folder = tempfile::tempdir().unwrap();
        let app = crate::app::builder(crate::app::Paths {
            data: folder.path().to_owned(),
            home: folder.path().to_owned(),
            resources: folder.path().to_owned(),
        })
        .manage(Server::new(Arc::default(), "its-own".into()))
        .build(|_, _| Ok(()));
        let hub = hub(&app, &app.state()).await.unwrap();
        hub.access(|access| access.saved.is_enabled = true);
        hub.set_ready();
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let host = listener.local_addr().unwrap().to_string();
        let router = routes(&app, &hub).into_make_service_with_connect_info::<SocketAddr>();
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let fixture = Fixture {
            hub,
            host,
            notices: Arc::default(),
            _folder: folder,
        };
        Self { fixture, app }
    }

    async fn open(&self, token: &str) -> Page {
        let ticket = self.fixture.ticket(token).await;
        let host = &self.fixture.host;
        connect_async(format!("ws://{host}/rcode/host?wsTicket={ticket}"))
            .await
            .map(|(page, _)| page)
    }
}

type Page = Result<
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>,
    tokio_tungstenite::tungstenite::Error,
>;

fn is_unauthorized(page: Page) -> bool {
    use tokio_tungstenite::tungstenite::Error;
    matches!(page, Err(Error::Http(answer)) if answer.status() == 401)
}

#[tokio::test]
async fn only_a_paired_computer_can_ask() {
    let fixture = serve().await;
    let ask = |token: Option<String>| {
        let request = reqwest::Client::new()
            .post(fixture.url("/rcode/ask"))
            .json(&json!({"method": "about", "payload": {"a": 1}}));
        match token {
            Some(token) => request.bearer_auth(token),
            None => request,
        }
        .send()
    };
    let phone = fixture.token().await;
    let computer = fixture.computer().await;
    assert_eq!(ask(None).await.unwrap().status(), 401);
    assert_eq!(ask(Some("made-up".into())).await.unwrap().status(), 401);
    assert_eq!(ask(Some(phone)).await.unwrap().status(), 403);
    assert!(
        !lock(&fixture.notices)
            .iter()
            .any(|notice| matches!(notice, Notice::Asked { .. })),
        "the page was asked anyway"
    );

    let answer = async {
        let asked = fixture
            .until(|notice| matches!(notice, Notice::Asked { .. }))
            .await;
        let Notice::Asked { id, method, .. } = asked else {
            unreachable!()
        };
        assert_eq!(method, "about");
        fixture.hub.answer(id, Ok(json!("Studio")));
    };
    let (asked, ()) = tokio::join!(ask(Some(computer.clone())), answer);
    let body: Value = asked.unwrap().json().await.unwrap();
    assert_eq!(body, json!({"ok": "Studio"}));

    // One page is leaving and the next isn't there yet, so asking again helps.
    let unasked = reqwest::Client::new()
        .post(fixture.url("/rcode/ask"))
        .json(&json!({"method": "nobody"}))
        .bearer_auth(&computer);
    assert_eq!(unasked.send().await.unwrap().status(), 503);

    fixture.hub.pause();
    assert_eq!(ask(Some(computer)).await.unwrap().status(), 503);
}

#[tokio::test]
async fn a_phones_code_cannot_pair_a_computer() {
    let fixture = serve().await;
    let scope = "orchestration%3Aread+orchestration%3Aoperate+rcode%3Acomputer";
    let paired = fixture.pair(&fixture.code(), scope).await;
    let body: Value = paired.json().await.unwrap();
    let scope = body["scope"].as_str().unwrap_or_default();
    assert!(!scope.contains(COMPUTER_SCOPE), "{scope}");
}

#[tokio::test]
async fn only_a_paired_computer_opens_its_window_here() {
    let computers = Computers::serve().await;
    let phone = computers.fixture.token().await;
    let computer = computers.fixture.computer().await;
    let host = &computers.fixture.host;
    // The server's own token is only for this computer's own address.
    for query in ["", "?wsTicket=made-up", "?token=its-own"] {
        let page = connect_async(format!("ws://{host}/rcode/host{query}")).await;
        assert!(is_unauthorized(page.map(|(page, _)| page)), "{query}");
    }
    assert!(is_unauthorized(computers.open(&phone).await));

    let mut page = computers.open(&computer).await.unwrap();
    let hello = page.next().await.unwrap().unwrap().into_text().unwrap();
    assert!(hello.contains("ready"), "{hello}");
}

#[tokio::test]
async fn a_computer_removed_while_it_waits_never_gets_in() {
    let computers = Computers::serve().await;
    let first = computers.fixture.computer().await;
    let second = computers.fixture.computer().await;
    let id = computers.fixture.hub.device(&second).unwrap().id;
    let mut open = computers.open(&first).await.unwrap();
    open.next().await.unwrap().unwrap();
    let mut waiting = computers.open(&second).await.unwrap();
    // The first one is asked to leave, so the second one is waiting for it.
    open.next().await.unwrap().unwrap();

    revoke_remote_device(computers.app.clone(), computers.app.state(), id)
        .await
        .unwrap();
    drop(open);

    while let Some(Ok(message)) = waiting.next().await {
        assert!(message.is_close(), "it got {message}");
    }
}

// --- Webhooks of workflows ---

const HOOK: &str = "wf-w1.deploy";
const HOOK_TOKEN: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

impl Fixture {
    fn hooks(&self) {
        self.hub.set_hooks(vec![hooks::Hook {
            id: HOOK.into(),
            token: HOOK_TOKEN.into(),
        }]);
    }

    /// Answers every webhook the page is asked about with `said`.
    fn answer_hooks(&self, said: Value) {
        let hub = self.hub.clone();
        let notices = self.notices.clone();
        tokio::spawn(async move {
            let mut answered = std::collections::HashSet::new();
            loop {
                let asked: Vec<u64> = lock(&notices)
                    .iter()
                    .filter_map(|notice| match notice {
                        Notice::Asked {
                            id,
                            from: hub::Asker::Hook,
                            ..
                        } => Some(*id),
                        _ => None,
                    })
                    .collect();
                for id in asked {
                    if answered.insert(id) {
                        hub.answer(id, Ok(said.clone()));
                    }
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        });
    }

    fn hook_url(&self, hook: &str, token: &str) -> String {
        self.url(&format!("/api/hooks/{hook}/{token}"))
    }

    fn asked_hooks(&self) -> Vec<Value> {
        lock(&self.notices)
            .iter()
            .filter_map(|notice| match notice {
                Notice::Asked {
                    from: hub::Asker::Hook,
                    payload,
                    ..
                } => Some(payload.clone()),
                _ => None,
            })
            .collect()
    }
}

/// Sends a request by hand, for what reqwest won't send.
async fn send_raw(host: &str, head: &str, body: &[u8]) -> String {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let mut stream = tokio::net::TcpStream::connect(host).await.unwrap();
    stream.write_all(head.as_bytes()).await.unwrap();
    // The server can answer and close before all of it is sent.
    let _ = stream.write_all(body).await;
    let mut answer = Vec::new();
    let _ = tokio::time::timeout(Duration::from_secs(5), stream.read_to_end(&mut answer)).await;
    String::from_utf8_lossy(&answer).into_owned()
}

#[tokio::test]
async fn a_webhook_starts_a_run_through_the_page() {
    let fixture = serve().await;
    fixture.hooks();
    fixture.answer_hooks(json!({ "status": "accepted", "runId": "run-1" }));
    let answer = reqwest::Client::new()
        .post(format!("{}?ref=main", fixture.hook_url(HOOK, HOOK_TOKEN)))
        .header("X-GitHub-Event", "push")
        .header("Cookie", "session=abc")
        .body(r#"{"id":7}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(answer.status(), 202);
    assert_eq!(answer.headers()["x-t3-hook-outcome"], "accepted");
    let body: Value = answer.json().await.unwrap();
    assert_eq!(body, json!({ "runId": "run-1" }));
    let [payload] = fixture.asked_hooks().try_into().unwrap();
    assert_eq!(payload["hookId"], HOOK);
    let request = &payload["request"];
    assert_eq!(request["method"], "POST");
    assert_eq!(request["query"], "ref=main");
    assert_eq!(request["body"], r#"{"id":7}"#);
    assert_eq!(request["headers"]["x-github-event"], "push");
    assert!(request["headers"].get("cookie").is_none());
    // The page never gets the token.
    assert!(!payload.to_string().contains(HOOK_TOKEN));
    for method in [
        reqwest::Method::GET,
        reqwest::Method::PUT,
        reqwest::Method::PATCH,
    ] {
        let answer = reqwest::Client::new()
            .request(method, fixture.hook_url(HOOK, HOOK_TOKEN))
            .send()
            .await
            .unwrap();
        assert_eq!(answer.status(), 202);
    }
}

#[tokio::test]
async fn a_wrong_token_reads_as_no_hook_and_never_reaches_the_page() {
    let fixture = serve().await;
    fixture.hooks();
    let send = |hook: &'static str, token: &'static str| {
        reqwest::Client::new()
            .post(fixture.hook_url(hook, token))
            .body("{}")
            .send()
    };
    let wrong = send(HOOK, "wrong").await.unwrap();
    let unknown = send("wf-w1.other", HOOK_TOKEN).await.unwrap();
    assert_eq!(
        (wrong.status(), unknown.status()),
        (StatusCode::NOT_FOUND, StatusCode::NOT_FOUND)
    );
    let (wrong, unknown): (Value, Value) =
        (wrong.json().await.unwrap(), unknown.json().await.unwrap());
    assert_eq!(wrong, unknown);
    assert!(fixture.asked_hooks().is_empty());

    // Checked before the body is read: a body far too large is still a 404.
    let head = format!(
        "POST /api/hooks/{HOOK}/wrong HTTP/1.1\r\nHost: x\r\nContent-Length: 5000000\r\nConnection: close\r\n\r\n"
    );
    let answer = send_raw(&fixture.host, &head, b"{}").await;
    assert!(answer.starts_with("HTTP/1.1 404"), "{answer}");
}

#[tokio::test]
async fn a_webhook_refuses_head_and_bodies_over_a_mebibyte() {
    let fixture = serve().await;
    fixture.hooks();
    fixture.answer_hooks(json!({ "status": "accepted", "runId": "run-1" }));
    for method in [reqwest::Method::HEAD, reqwest::Method::DELETE] {
        let answer = reqwest::Client::new()
            .request(method, fixture.hook_url(HOOK, HOOK_TOKEN))
            .send()
            .await
            .unwrap();
        assert_eq!(answer.status(), 405);
        assert_eq!(answer.headers()["allow"], "GET, POST, PUT, PATCH");
    }
    let large = vec![b'x'; hooks::LARGEST_BODY + 1];
    // Refused by the length it says, before its body is read. Sending the body
    // too would race with the server closing the connection.
    let head = format!(
        "POST /api/hooks/{HOOK}/{HOOK_TOKEN} HTTP/1.1\r\nHost: x\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        large.len()
    );
    let answer = send_raw(&fixture.host, &head, b"").await;
    assert!(answer.starts_with("HTTP/1.1 413"), "{answer}");
    // A chunked body says no length, and is cut off all the same.
    let head = format!(
        "POST /api/hooks/{HOOK}/{HOOK_TOKEN} HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n"
    );
    let mut body = Vec::new();
    for chunk in large.chunks(64 * 1024) {
        body.extend(format!("{:x}\r\n", chunk.len()).as_bytes());
        body.extend(chunk);
        body.extend(b"\r\n");
    }
    body.extend(b"0\r\n\r\n");
    let answer = send_raw(&fixture.host, &head, &body).await;
    assert!(answer.starts_with("HTTP/1.1 413"), "{answer}");
    assert!(fixture.asked_hooks().is_empty());
    // One just under the limit goes through.
    let answer = reqwest::Client::new()
        .post(fixture.hook_url(HOOK, HOOK_TOKEN))
        .body(vec![b'x'; hooks::LARGEST_BODY])
        .send()
        .await
        .unwrap();
    assert_eq!(answer.status(), 202);
}

#[tokio::test]
async fn a_webhook_waits_until_the_page_has_said_its_hooks() {
    let fixture = serve().await;
    let send = || {
        reqwest::Client::new()
            .post(fixture.hook_url(HOOK, HOOK_TOKEN))
            .send()
    };
    // Not a 404, so T3's relay holds it and senders try again.
    let early = send().await.unwrap();
    assert_eq!(early.status(), 503);
    assert_eq!(early.headers()["retry-after"], "30");
    fixture.hooks();
    fixture.hub.pause();
    assert_eq!(send().await.unwrap().status(), 503);
    assert!(fixture.asked_hooks().is_empty());
}

#[tokio::test]
async fn a_webhook_says_what_the_page_said() {
    for (said, status, retry) in [
        (
            json!({ "status": "filtered", "reason": "Filter 1 (body.a) did not match." }),
            202,
            None,
        ),
        (json!({ "status": "notFound" }), 404, None),
        (json!({ "status": "paused" }), 409, None),
        (json!({ "status": "rateLimited" }), 429, Some("60")),
        (json!({ "status": "tooManyRuns" }), 429, Some("60")),
        (json!({ "status": "notReady" }), 503, Some("30")),
        (json!({ "status": "accepted" }), 500, None),
    ] {
        let fixture = serve().await;
        fixture.hooks();
        fixture.answer_hooks(said.clone());
        let answer = reqwest::Client::new()
            .post(fixture.hook_url(HOOK, HOOK_TOKEN))
            .send()
            .await
            .unwrap();
        assert_eq!(answer.status(), status, "{said}");
        assert_eq!(
            answer
                .headers()
                .get("retry-after")
                .map(|value| value.to_str().unwrap()),
            retry,
            "{said}"
        );
        if status == 202 {
            let body: Value = answer.json().await.unwrap();
            assert_eq!(body["filtered"], true);
        }
    }
}

#[tokio::test]
async fn a_computer_cannot_pass_for_a_webhook() {
    let fixture = serve().await;
    fixture.hooks();
    let computer = fixture.computer().await;
    let ask = reqwest::Client::new()
        .post(fixture.url("/rcode/ask"))
        .bearer_auth(&computer)
        .json(&json!({ "method": "deliver", "payload": { "hookId": HOOK } }))
        .send();
    let answer = async {
        let asked = fixture
            .until(|notice| matches!(notice, Notice::Asked { .. }))
            .await;
        let Notice::Asked { id, from, .. } = asked else {
            unreachable!()
        };
        // The page tells them apart by this, which only the route sets.
        assert_eq!(from, hub::Asker::Computer);
        fixture.hub.answer(id, Err("Not a method".into()));
    };
    let (asked, ()) = tokio::join!(ask, answer);
    assert_eq!(asked.unwrap().status(), 200);
    assert!(fixture.asked_hooks().is_empty());
}

/// A connection of a device, as the socket opens one.
fn open_connection(hub: &Hub) -> u64 {
    let powers = hub::Powers {
        can_operate: false,
        can_use_terminals: false,
    };
    hub.open("phone", powers, || true).unwrap().0
}

#[tokio::test]
async fn serves_an_image_only_while_its_connection_is_open() {
    let fixture = serve().await;
    let folder = tempfile::tempdir().unwrap();
    let image = folder.path().join("shot.png");
    std::fs::write(&image, b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR").unwrap();
    let page = folder.path().join("page.png");
    std::fs::write(&page, b"<svg onload=alert(1)>").unwrap();
    let connection = open_connection(&fixture.hub);
    let (token, _) = fixture.hub.assets.mint(connection, image, now()).unwrap();
    let address = fixture.url(&format!("/api/assets/{token}/shot.png"));

    let served = reqwest::get(&address).await.unwrap();
    assert_eq!(served.status(), StatusCode::OK);
    let headers = served.headers();
    assert_eq!(headers["content-type"], "image/png");
    assert_eq!(headers["x-content-type-options"], "nosniff");
    assert!(
        headers["cache-control"]
            .to_str()
            .unwrap()
            .contains("no-store")
    );
    assert!(
        headers["content-security-policy"]
            .to_str()
            .unwrap()
            .contains("sandbox")
    );
    assert!(served.bytes().await.unwrap().starts_with(b"\x89PNG"));

    // Nothing that only looks like an image, and no address made up.
    let (posing, _) = fixture.hub.assets.mint(connection, page, now()).unwrap();
    for path in [
        format!("/api/assets/{posing}/page.png"),
        "/api/assets/guessed/shot.png".to_owned(),
        format!("/api/assets/{}/shot.png", &token[..20]),
    ] {
        let refused = reqwest::get(fixture.url(&path)).await.unwrap();
        assert_eq!(refused.status(), StatusCode::NOT_FOUND, "{path}");
    }

    // Once the device is gone, its addresses are too.
    fixture.hub.disconnect(connection, Closed::ByDevice);
    let gone = reqwest::get(&address).await.unwrap();
    assert_eq!(gone.status(), StatusCode::NOT_FOUND);
}
