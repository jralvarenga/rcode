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
        move |notice| lock(&seen).push(notice),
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
            .access(|access| access.create_code(now()))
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
        |_| {},
    );
    let (code, _) = hub.access(|access| access.create_code(now())).unwrap();
    assert!(hub.pair(&code, Introduction::default()).is_err());
    assert!(hub.access(|access| access.saved.devices.is_empty()));
}

#[test]
fn draws_the_pairing_link() {
    let found = Address {
        address: Ipv4Addr::new(192, 168, 1, 8),
        kind: AddressKind::Local,
    };
    let link = pairing_link(&found, 3783, "ABCDEFGHJKLM").unwrap();
    assert_eq!(link.url, "http://192.168.1.8:3783/pair#token=ABCDEFGHJKLM");
    assert!(link.qr_size >= 21 && link.qr_path.starts_with("M0 0h1v1h-1z"));
}
