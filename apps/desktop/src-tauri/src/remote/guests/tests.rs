//! Guest links as a guest's browser and anyone else on the network reach them.
use super::book::{LIFETIME_MS, MOST_MESSAGE_BYTES};
use crate::remote::{
    auth::{Access, Saved},
    hub::{Hub, Notice, lock},
    server,
};
use reqwest::{Client, RequestBuilder, Response, StatusCode, header};
use serde_json::{Value, json};
use std::{
    net::{Ipv4Addr, SocketAddr},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::net::TcpListener;

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n0000";

struct Fixture {
    hub: Arc<Hub>,
    host: String,
    notices: Arc<Mutex<Vec<Notice>>>,
    folder: tempfile::TempDir,
}

/// Remote access's listener with the guest routes, as rcode runs it.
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
            lock(&seen).push(notice);
            true
        },
    ));
    hub.set_ready();
    let page = folder.path().join("web/guest");
    std::fs::create_dir_all(page.join("assets")).unwrap();
    std::fs::write(page.join("index.html"), "<html>guest</html>").unwrap();
    std::fs::write(page.join("assets/guest-1.js"), "run()").unwrap();
    std::fs::write(folder.path().join("web/secret.js"), "secret").unwrap();
    hub.guests.set_page(page);
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let host = format!("127.0.0.1:{}", listener.local_addr().unwrap().port());
    let app = server::router(hub.clone())
        .merge(super::router(hub.clone()))
        .into_make_service_with_connect_info::<SocketAddr>();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    Fixture {
        hub,
        host,
        notices,
        folder,
    }
}

/// A guest who joined a share.
struct Guest {
    share: String,
    cookie: String,
}

impl Fixture {
    fn url(&self, path: &str) -> String {
        format!("http://{}{path}", self.host)
    }

    /// A request from the guest page here.
    fn as_page(&self, builder: RequestBuilder) -> RequestBuilder {
        builder.header(header::ORIGIN, format!("http://{}", self.host))
    }

    /// Makes a link for a chat, as `create_guest_share` does, and returns its token.
    fn share(&self, chat: &str, at: i64) -> String {
        self.hub
            .guests
            .change(|book, _| {
                let (made, gone) = book.create(chat, "Fix login", at).unwrap();
                (made.token, gone)
            })
            .unwrap()
    }

    async fn redeem(&self, token: &str, name: &str) -> Response {
        self.as_page(Client::new().post(self.url("/api/guest/redeem")))
            .json(&json!({ "credential": token, "name": name }))
            .send()
            .await
            .unwrap()
    }

    async fn join(&self, chat: &str) -> Guest {
        let token = self.share(chat, crate::remote::now());
        let answer = self.redeem(&token, "Ana").await;
        assert_eq!(answer.status(), StatusCode::OK);
        let cookie = answer.headers()[header::SET_COOKIE]
            .to_str()
            .unwrap()
            .to_owned();
        let body: Value = answer.json().await.unwrap();
        Guest {
            share: body["shareId"].as_str().unwrap().to_owned(),
            cookie: cookie.split(';').next().unwrap().to_owned(),
        }
    }

    fn as_guest(&self, builder: RequestBuilder, guest: &Guest) -> RequestBuilder {
        self.as_page(builder).header(header::COOKIE, &guest.cookie)
    }

    async fn upload(&self, guest: &Guest, name: &str, mime: &str, bytes: Vec<u8>) -> Response {
        let url = self.url(&format!("/api/guest/uploads?share={}", guest.share));
        self.as_guest(Client::new().post(url), guest)
            .header("x-file-name", name)
            .header(header::CONTENT_TYPE, mime)
            .body(bytes)
            .send()
            .await
            .unwrap()
    }

    async fn submit(&self, guest: &Guest, text: &str, files: &[String]) -> Response {
        let url = self.url(&format!("/api/guest/messages?share={}", guest.share));
        self.as_guest(Client::new().post(url), guest)
            .json(&json!({ "text": text, "files": files }))
            .send()
            .await
            .unwrap()
    }

    async fn get(&self, path: &str, guest: &Guest) -> Response {
        self.as_guest(Client::new().get(self.url(path)), guest)
            .send()
            .await
            .unwrap()
    }
}

async fn reason(answer: Response) -> (StatusCode, String) {
    let status = answer.status();
    let body: Value = answer.json().await.unwrap_or_default();
    (
        status,
        body["reason"].as_str().unwrap_or_default().to_owned(),
    )
}

#[tokio::test]
async fn a_link_opens_in_one_browser_with_an_http_only_cookie() {
    let fixture = serve().await;
    let token = fixture.share("chat-1", crate::remote::now());
    assert_eq!(
        reason(fixture.redeem("wrong", "Ana").await).await,
        (StatusCode::FORBIDDEN, "invalid".into())
    );
    let answer = fixture.redeem(&token, "Ana").await;
    assert_eq!(answer.status(), StatusCode::OK);
    let cookie = answer.headers()[header::SET_COOKIE].to_str().unwrap();
    for part in [
        "HttpOnly",
        "SameSite=Strict",
        "Path=/api/guest",
        "Max-Age=86",
    ] {
        assert!(cookie.contains(part), "{cookie}");
    }
    // The local network has no HTTPS, so a Secure cookie would never come back.
    assert!(!cookie.contains("Secure"));
    // Another browser with the same link.
    assert_eq!(
        reason(fixture.redeem(&token, "Bo").await).await,
        (StatusCode::CONFLICT, "used".into())
    );
    // Only hashes are on disk.
    let saved = std::fs::read_to_string(fixture.folder.path().join("guests.json")).unwrap();
    assert!(!saved.contains(&token));
    assert!(!saved.contains(cookie.split(';').next().unwrap().split('=').nth(1).unwrap()));
}

#[tokio::test]
async fn behind_t3_connect_the_cookie_is_secure() {
    let fixture = serve().await;
    let token = fixture.share("chat-1", crate::remote::now());
    let answer = fixture
        .as_page(Client::new().post(fixture.url("/api/guest/redeem")))
        .header("x-forwarded-proto", "https")
        .json(&json!({ "credential": token, "name": "Ana" }))
        .send()
        .await
        .unwrap();
    assert!(
        answer.headers()[header::SET_COOKIE]
            .to_str()
            .unwrap()
            .contains("; Secure")
    );
}

#[tokio::test]
async fn another_site_cant_join_or_post() {
    let fixture = serve().await;
    let token = fixture.share("chat-1", crate::remote::now());
    let answer = Client::new()
        .post(fixture.url("/api/guest/redeem"))
        .header(header::ORIGIN, "https://evil.example")
        .json(&json!({ "credential": token, "name": "Ana" }))
        .send()
        .await
        .unwrap();
    assert_eq!(answer.status(), StatusCode::FORBIDDEN);
    // The link still works for the guest.
    assert_eq!(fixture.redeem(&token, "Ana").await.status(), StatusCode::OK);
}

#[tokio::test]
async fn an_expired_link_lets_nobody_in() {
    let fixture = serve().await;
    let token = fixture.share("chat-1", crate::remote::now() - LIFETIME_MS);
    assert_eq!(
        fixture.redeem(&token, "Ana").await.status(),
        StatusCode::FORBIDDEN
    );
}

#[tokio::test]
async fn a_session_opens_only_its_own_share() {
    let fixture = serve().await;
    let guest = fixture.join("chat-1").await;
    let other = fixture.join("chat-2").await;
    let path = |share: &str| format!("/api/guest/session?share={share}");
    assert_eq!(
        fixture.get(&path(&guest.share), &guest).await.status(),
        StatusCode::NO_CONTENT
    );
    // The cookie of one share, sent for another.
    assert_eq!(
        fixture.get(&path(&other.share), &guest).await.status(),
        StatusCode::FORBIDDEN
    );
    let swapped = Guest {
        share: other.share.clone(),
        cookie: guest.cookie.replace(&guest.share, &other.share),
    };
    assert_eq!(
        fixture.get(&path(&other.share), &swapped).await.status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        fixture
            .get("/api/guest/session?share=../../x", &guest)
            .await
            .status(),
        StatusCode::FORBIDDEN
    );
}

#[tokio::test]
async fn a_guest_cookie_opens_nothing_else() {
    let fixture = serve().await;
    let guest = fixture.join("chat-1").await;
    let token = guest.cookie.split('=').nth(1).unwrap().to_owned();
    let session: Value = fixture
        .get("/api/auth/session", &guest)
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(session["authenticated"], false);
    let as_bearer = |builder: RequestBuilder| {
        builder
            .bearer_auth(&token)
            .header(header::COOKIE, &guest.cookie)
    };
    let ticket = as_bearer(Client::new().post(fixture.url("/api/auth/websocket-ticket")))
        .send()
        .await
        .unwrap();
    assert_eq!(ticket.status(), StatusCode::UNAUTHORIZED);
    let asked = as_bearer(Client::new().post(fixture.url("/rcode/ask")))
        .body("{}")
        .send()
        .await
        .unwrap();
    assert_eq!(asked.status(), StatusCode::UNAUTHORIZED);
    let socket = fixture.get("/ws", &guest).await;
    assert!(socket.status().is_client_error());
}

#[tokio::test]
async fn a_message_waits_and_reaches_nobody() {
    let fixture = serve().await;
    let guest = fixture.join("chat-1").await;
    assert_eq!(
        fixture
            .submit(&guest, "  Could you add tests?\r\nThanks ", &[])
            .await
            .status(),
        StatusCode::NO_CONTENT
    );
    let waiting = fixture
        .hub
        .guests
        .read(|book, _| book.find(&guest.share).unwrap().messages.clone());
    assert_eq!(waiting.len(), 1);
    assert_eq!(waiting[0].text, "Could you add tests?\nThanks");
    let notices = lock(&fixture.notices);
    assert!(notices.contains(&Notice::Guests));
    // Nothing is asked of the page, so nothing reaches an agent.
    assert!(
        !notices
            .iter()
            .any(|notice| matches!(notice, Notice::Asked { .. } | Notice::Message { .. }))
    );
}

#[tokio::test]
async fn files_over_their_limits_are_refused() {
    let fixture = serve().await;
    let guest = fixture.join("chat-1").await;
    let too_big = vec![0_u8; usize::try_from(MOST_MESSAGE_BYTES).unwrap() + 1];
    let url = fixture.url(&format!("/api/guest/uploads?share={}", guest.share));
    let refused = fixture
        .as_guest(Client::new().post(url), &guest)
        .body(too_big)
        .send()
        .await;
    // rcode answers before the whole body arrived, which can reset the connection.
    assert!(refused.is_err() || refused.unwrap().status() == StatusCode::PAYLOAD_TOO_LARGE);
    assert!(
        !fixture
            .folder
            .path()
            .join("guests")
            .join(&guest.share)
            .exists()
    );
    assert_eq!(
        reason(
            fixture
                .upload(&guest, "a.png", "image/png", b"<svg/>".to_vec())
                .await
        )
        .await,
        (StatusCode::BAD_REQUEST, "unsupported".into())
    );
    let mut ids = Vec::new();
    for _ in 0..5 {
        let answer: Value = fixture
            .upload(&guest, "a.png", "image/png", PNG.to_vec())
            .await
            .json()
            .await
            .unwrap();
        ids.push(answer["id"].as_str().unwrap().to_owned());
    }
    assert_eq!(
        reason(fixture.submit(&guest, "", &ids).await).await,
        (StatusCode::BAD_REQUEST, "tooManyFiles".into())
    );
    let full = vec![0_u8; usize::try_from(MOST_MESSAGE_BYTES).unwrap()];
    assert_eq!(
        fixture
            .upload(&guest, "a.bin", "application/zip", full.clone())
            .await
            .status(),
        StatusCode::OK
    );
    // 20 MB may wait in a share, uploads included.
    assert_eq!(
        reason(
            fixture
                .upload(&guest, "b.bin", "application/zip", full)
                .await
        )
        .await,
        (StatusCode::CONFLICT, "busy".into())
    );
    // A message about another share's file.
    let other = fixture.join("chat-2").await;
    assert_eq!(
        reason(fixture.submit(&other, "", &ids[..1]).await).await.0,
        StatusCode::FORBIDDEN
    );
}

#[tokio::test]
async fn files_need_the_guest_before_their_bytes_are_read() {
    let fixture = serve().await;
    let guest = fixture.join("chat-1").await;
    let stranger = Guest {
        share: guest.share.clone(),
        cookie: format!("rcode_guest_{}=nope", guest.share),
    };
    assert_eq!(
        fixture
            .upload(&stranger, "a.png", "image/png", PNG.to_vec())
            .await
            .status(),
        StatusCode::FORBIDDEN
    );
    assert!(
        !fixture
            .folder
            .path()
            .join("guests")
            .join(&guest.share)
            .exists()
    );
}

#[tokio::test]
async fn only_the_files_the_view_lists_are_served_and_never_as_pages() {
    let fixture = serve().await;
    let guest = fixture.join("chat-1").await;
    let folder = fixture.folder.path().join("attachments/chat-1");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(folder.join("shot.png"), PNG).unwrap();
    std::fs::write(folder.join("page.html"), "<script>steal()</script>").unwrap();
    std::fs::write(folder.join("hidden.txt"), "secret").unwrap();
    let files = vec![
        super::SharedFile {
            id: "f1".into(),
            saved: "shot.png".into(),
            name: "shot.png".into(),
        },
        super::SharedFile {
            id: "f2".into(),
            saved: "page.html".into(),
            name: "page.html".into(),
        },
        super::SharedFile {
            id: "f3".into(),
            saved: "../../guests.json".into(),
            name: "x".into(),
        },
    ];
    fixture
        .hub
        .guests
        .set_view(&guest.share, &json!({ "title": "Fix login" }), files)
        .unwrap();
    let path = |id: &str| format!("/api/guest/files/{id}?share={}", guest.share);
    let image = fixture.get(&path("f1"), &guest).await;
    assert_eq!(image.headers()[header::CONTENT_TYPE], "image/png");
    assert_eq!(
        image.headers()[header::CONTENT_SECURITY_POLICY],
        "default-src 'none'; sandbox"
    );
    let page = fixture.get(&path("f2"), &guest).await;
    assert_eq!(
        page.headers()[header::CONTENT_TYPE],
        "application/octet-stream"
    );
    assert!(
        page.headers()[header::CONTENT_DISPOSITION]
            .to_str()
            .unwrap()
            .starts_with("attachment")
    );
    assert_eq!(
        fixture.get(&path("f3"), &guest).await.status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        fixture.get(&path("hidden"), &guest).await.status(),
        StatusCode::NOT_FOUND
    );
    // Another chat's guest gets none of them.
    let other = fixture.join("chat-2").await;
    let theirs = format!("/api/guest/files/f1?share={}", other.share);
    assert_eq!(
        fixture.get(&theirs, &other).await.status(),
        StatusCode::NOT_FOUND
    );
}

/// Reads server-sent events until one named `name`, and returns its data.
async fn next_event(answer: &mut Response, name: &str) -> Value {
    let mut text = String::new();
    loop {
        let chunk = tokio::time::timeout(Duration::from_secs(5), answer.chunk())
            .await
            .unwrap()
            .unwrap();
        let Some(chunk) = chunk else {
            panic!("the stream ended: {text}")
        };
        text.push_str(&String::from_utf8_lossy(&chunk));
        while let Some((event, rest)) = text.split_once("\n\n") {
            let event = event.to_owned();
            text = rest.to_owned();
            if event.lines().any(|line| line == format!("event: {name}")) {
                let data = event
                    .lines()
                    .find_map(|line| line.strip_prefix("data: "))
                    .unwrap();
                return serde_json::from_str(data).unwrap();
            }
        }
    }
}

#[tokio::test]
async fn stopping_a_share_ends_a_live_page_at_once() {
    let fixture = serve().await;
    let guest = fixture.join("chat-1").await;
    let mut stream = fixture
        .get(&format!("/api/guest/stream?share={}", guest.share), &guest)
        .await;
    assert_eq!(stream.status(), StatusCode::OK);
    let first = next_event(&mut stream, "view").await;
    assert_eq!(first["share"]["guestName"], "Ana");
    assert_eq!(first["chat"], Value::Null);
    fixture
        .hub
        .guests
        .set_view(
            &guest.share,
            &json!({ "title": "Fix login", "turns": [] }),
            Vec::new(),
        )
        .unwrap();
    assert_eq!(
        next_event(&mut stream, "view").await["chat"]["title"],
        "Fix login"
    );
    fixture.hub.guests.stop("chat-1").unwrap();
    next_event(&mut stream, "ended").await;
    assert!(
        tokio::time::timeout(Duration::from_secs(5), stream.chunk())
            .await
            .unwrap()
            .unwrap()
            .is_none()
    );
    // And it can't come back.
    let again = fixture
        .get(&format!("/api/guest/stream?share={}", guest.share), &guest)
        .await;
    assert_eq!(again.status(), StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn the_page_has_a_strict_policy_and_only_its_own_files() {
    let fixture = serve().await;
    let page = Client::new()
        .get(fixture.url("/guest"))
        .send()
        .await
        .unwrap();
    let policy = page.headers()[header::CONTENT_SECURITY_POLICY]
        .to_str()
        .unwrap()
        .to_owned();
    assert!(
        policy.starts_with("default-src 'none'; script-src 'self'"),
        "{policy}"
    );
    assert!(policy.contains("frame-ancestors 'none'"));
    assert_eq!(page.headers()[header::CACHE_CONTROL], "no-store");
    assert_eq!(page.text().await.unwrap(), "<html>guest</html>");
    let asset = Client::new()
        .get(fixture.url("/guest/assets/guest-1.js"))
        .send()
        .await
        .unwrap();
    assert_eq!(
        asset.headers()[header::CONTENT_TYPE],
        "text/javascript; charset=utf-8"
    );
    for path in [
        "/guest/assets/..%2Fsecret.js",
        "/guest/assets/.env",
        "/guest/assets/guest-1.html",
    ] {
        let refused = Client::new().get(fixture.url(path)).send().await.unwrap();
        assert_eq!(refused.status(), StatusCode::NOT_FOUND, "{path}");
    }
}

#[tokio::test]
async fn wrong_links_never_hold_up_a_guest() {
    let fixture = serve().await;
    let token = fixture.share("chat", crate::remote::now());
    for _ in 0..40 {
        assert_eq!(
            reason(fixture.redeem("wrong", "Ana").await).await,
            (StatusCode::FORBIDDEN, "invalid".into())
        );
    }
    assert_eq!(fixture.redeem(&token, "Ana").await.status(), StatusCode::OK);
    // The link itself is still limited.
    let mut last = StatusCode::OK;
    for _ in 0..30 {
        last = fixture.redeem(&token, "Bo").await.status();
    }
    assert_eq!(last, StatusCode::TOO_MANY_REQUESTS);
}
