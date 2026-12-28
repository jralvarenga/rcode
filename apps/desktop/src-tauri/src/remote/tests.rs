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
