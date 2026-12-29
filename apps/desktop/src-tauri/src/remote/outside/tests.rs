//! The whole way in, over HTTP, as an outside agent goes it.
use super::{
    Store,
    oauth::{Level, Outside, Saved, with_params},
    routes::{Place, Shared, router},
};
use crate::remote::{
    auth::{self, Access},
    hub::{Asker, Hub, Notice},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use reqwest::{StatusCode, header};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    net::{Ipv4Addr, SocketAddr},
    sync::{Arc, Mutex, OnceLock},
};
use tokio::net::TcpListener;

const VERIFIER: &str = "a-long-enough-verifier-that-is-at-least-43-chars";
const REDIRECT: &str = "http://127.0.0.1:53999/callback";

struct Fixture {
    store: Arc<Store>,
    base: String,
    /// What the page was asked, by method.
    asked: Arc<Mutex<Vec<(String, Value)>>>,
    _folder: tempfile::TempDir,
}

async fn serve() -> Fixture {
    let folder = tempfile::tempdir().unwrap();
    let remote = folder.path().join("remote.json");
    let asked = Arc::new(Mutex::new(Vec::new()));
    let hub_cell: Arc<OnceLock<Arc<Hub>>> = Arc::new(OnceLock::new());
    let (seen, cell) = (asked.clone(), hub_cell.clone());
    // A page that lists two tools and says back what it was asked.
    let hub = Arc::new(Hub::new(
        Access::new(auth::Saved::read(&remote).unwrap()),
        remote,
        "Studio".into(),
        move |notice| {
            if let Notice::Asked { id, from, method, payload } = notice {
                assert_eq!(from, Asker::Outside);
                seen.lock().unwrap().push((method.clone(), payload.clone()));
                let answer = if method == "tools" {
                    json!({ "tools": [
                        { "name": "list_chats", "inputSchema": { "type": "object" } },
                        { "name": "start_chat", "inputSchema": { "type": "object" } },
                    ] })
                } else {
                    json!({ "text": payload["tool"], "isError": false })
                };
                cell.get().unwrap().answer(id, Ok(answer));
            }
            true
        },
    ));
    hub_cell.set(hub.clone()).ok();
    hub.set_ready();
    let path = folder.path().join("outside-agents.json");
    let mut saved = Saved::read(&path).unwrap();
    saved.is_enabled = true;
    let store = Arc::new(Store::new(Outside::new(saved, path), || {}));
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let shared = Shared {
        store: store.clone(),
        hub,
        place: Place::Loopback(port),
    };
    let app = router(shared).into_make_service_with_connect_info::<SocketAddr>();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    Fixture {
        store,
        base: format!("http://127.0.0.1:{port}"),
        asked,
        _folder: folder,
    }
}

fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .build()
        .unwrap()
}

fn param(url: &str, name: &str) -> Option<String> {
    let query = url.split_once('?')?.1;
    query.split('&').find_map(|pair| {
        let (key, value) = pair.split_once('=')?;
        (key == name).then(|| value.to_owned())
    })
}

impl Fixture {
    async fn register(&self) -> String {
        let answer = client()
            .post(format!("{}/oauth/mcp/register", self.base))
            .json(&json!({ "client_name": "Claude Code", "redirect_uris": [REDIRECT] }))
            .send()
            .await
            .unwrap();
        assert_eq!(answer.status(), StatusCode::CREATED);
        let body: Value = answer.json().await.unwrap();
        body["client_id"].as_str().unwrap().to_owned()
    }

    /// Starts a sign-in and returns the consent page's path.
    async fn authorize(&self, client_id: &str, scope: &str) -> String {
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(VERIFIER.as_bytes()));
        let resource = format!("{}/mcp", self.base);
        let url = with_params(
            &format!("{}/oauth/mcp/authorize", self.base),
            &[
                ("response_type", Some("code")),
                ("client_id", Some(client_id)),
                ("redirect_uri", Some(REDIRECT)),
                ("code_challenge", Some(&challenge)),
                ("code_challenge_method", Some("S256")),
                ("state", Some("s1")),
                ("scope", Some(scope)),
                ("resource", Some(&resource)),
            ],
        );
        let answer = client().get(url).send().await.unwrap();
        assert_eq!(answer.status(), StatusCode::SEE_OTHER);
        answer.headers()[header::LOCATION].to_str().unwrap().to_owned()
    }

    /// Where the consent page sends the browser on.
    async fn follow(&self, consent: &str) -> String {
        let answer = client().get(format!("{}{consent}", self.base)).send().await.unwrap();
        assert_eq!(answer.status(), StatusCode::SEE_OTHER);
        answer.headers()[header::LOCATION].to_str().unwrap().to_owned()
    }

    async fn exchange(&self, client_id: &str, code: &str) -> Value {
        client()
            .post(format!("{}/oauth/mcp/token", self.base))
            .form(&[
                ("grant_type", "authorization_code"),
                ("code", code),
                ("redirect_uri", REDIRECT),
                ("client_id", client_id),
                ("code_verifier", VERIFIER),
            ])
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap()
    }

    /// Signs in at `level`, approved in rcode, and returns the tokens.
    async fn sign_in(&self, level: Level) -> Value {
        let client_id = self.register().await;
        let consent = self.authorize(&client_id, "rcode:read rcode:operate").await;
        let id = consent.rsplit('/').next().unwrap();
        self.store.with(|outside| outside.approve(id, level, crate::remote::now())).unwrap();
        let back = self.follow(&consent).await;
        assert!(back.starts_with(REDIRECT));
        assert_eq!(param(&back, "state").as_deref(), Some("s1"));
        self.exchange(&client_id, &param(&back, "code").unwrap()).await
    }

    async fn rpc(&self, token: &str, message: Value) -> reqwest::Response {
        client()
            .post(format!("{}/mcp", self.base))
            .bearer_auth(token)
            .json(&message)
            .send()
            .await
            .unwrap()
    }
}

#[tokio::test]
async fn an_agent_finds_how_to_sign_in() {
    let fixture = serve().await;
    let answer = client().post(format!("{}/mcp", fixture.base)).send().await.unwrap();
    assert_eq!(answer.status(), StatusCode::UNAUTHORIZED);
    let challenge = answer.headers()[header::WWW_AUTHENTICATE].to_str().unwrap();
    assert!(challenge.contains("/.well-known/oauth-protected-resource/mcp"));
    let resource: Value = client()
        .get(format!("{}/.well-known/oauth-protected-resource/mcp", fixture.base))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(resource["resource"], format!("{}/mcp", fixture.base));
    let server: Value = client()
        .get(format!("{}/.well-known/oauth-authorization-server", fixture.base))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(server["code_challenge_methods_supported"], json!(["S256"]));
    assert_eq!(server["registration_endpoint"], format!("{}/oauth/mcp/register", fixture.base));
}

#[tokio::test]
async fn a_signed_in_agent_calls_tools_as_itself() {
    let fixture = serve().await;
    let tokens = fixture.sign_in(Level::Edits).await;
    let token = tokens["access_token"].as_str().unwrap();
    let start = json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": { "protocolVersion": "2025-06-18" } });
    let answer: Value = fixture.rpc(token, start).await.json().await.unwrap();
    assert_eq!(answer["result"]["protocolVersion"], "2025-06-18");
    let started = json!({ "jsonrpc": "2.0", "method": "notifications/initialized" });
    assert_eq!(fixture.rpc(token, started).await.status(), StatusCode::ACCEPTED);
    let list = json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" });
    let answer: Value = fixture.rpc(token, list).await.json().await.unwrap();
    assert_eq!(answer["result"]["tools"].as_array().unwrap().len(), 2);
    let call = json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call",
        "params": { "name": "start_chat", "arguments": { "prompt": "Hi" } } });
    let answer: Value = fixture.rpc(token, call).await.json().await.unwrap();
    assert_eq!(answer["result"]["isError"], false);
    let asked = fixture.asked.lock().unwrap().clone();
    let (method, payload) = asked.last().unwrap();
    assert_eq!(method, "call");
    // Rust says who calls, never the agent.
    assert_eq!(payload["caller"]["name"], "Claude Code");
    assert_eq!(payload["caller"]["level"], "edits");
}

#[tokio::test]
async fn an_agent_that_may_only_read_can_t_write() {
    let fixture = serve().await;
    let tokens = fixture.sign_in(Level::Read).await;
    assert_eq!(tokens["scope"], "rcode:read");
    let token = tokens["access_token"].as_str().unwrap();
    let list = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" });
    let answer: Value = fixture.rpc(token, list).await.json().await.unwrap();
    let names: Vec<&str> = answer["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|tool| tool["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["list_chats"]);
    let call = json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/call",
        "params": { "name": "start_chat", "arguments": {} } });
    let answer: Value = fixture.rpc(token, call).await.json().await.unwrap();
    assert_eq!(answer["result"]["isError"], true);
    let asked = fixture.asked.lock().unwrap().clone();
    assert!(asked.iter().all(|(method, _)| method != "call"), "the page was asked");
}

#[tokio::test]
async fn a_revoked_agent_is_out_at_once() {
    let fixture = serve().await;
    let tokens = fixture.sign_in(Level::Ask).await;
    let token = tokens["access_token"].as_str().unwrap();
    let id = fixture.store.with(|outside| outside.saved.grants[0].id.clone());
    fixture.store.with(|outside| outside.revoke(&id));
    let ping = json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" });
    let answer = fixture.rpc(token, ping).await;
    assert_eq!(answer.status(), StatusCode::UNAUTHORIZED);
    let challenge = answer.headers()[header::WWW_AUTHENTICATE].to_str().unwrap();
    assert!(challenge.contains("invalid_token"));
}

#[tokio::test]
async fn another_host_or_origin_gets_nothing() {
    let fixture = serve().await;
    let rebound = client()
        .get(format!("{}/.well-known/oauth-authorization-server", fixture.base))
        .header(header::HOST, "evil.example")
        .send()
        .await
        .unwrap();
    assert_eq!(rebound.status(), StatusCode::NOT_FOUND);
    let cross = client()
        .post(format!("{}/oauth/mcp/register", fixture.base))
        .header(header::ORIGIN, "https://evil.example")
        .json(&json!({ "redirect_uris": [REDIRECT] }))
        .send()
        .await
        .unwrap();
    assert_eq!(cross.status(), StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn nothing_answers_while_it_s_off() {
    let fixture = serve().await;
    fixture.store.with(|outside| outside.saved.is_enabled = false);
    let answer = client()
        .get(format!("{}/.well-known/oauth-protected-resource", fixture.base))
        .send()
        .await
        .unwrap();
    assert_eq!(answer.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn the_consent_page_can_t_be_framed_or_forged() {
    let fixture = serve().await;
    let client_id = fixture.register().await;
    let consent = fixture.authorize(&client_id, "rcode:read").await;
    let page = client().get(format!("{}{consent}", fixture.base)).send().await.unwrap();
    assert_eq!(page.status(), StatusCode::OK);
    assert_eq!(page.headers()[header::X_FRAME_OPTIONS], "DENY");
    assert!(page.headers()[header::CONTENT_SECURITY_POLICY].to_str().unwrap().contains("frame-ancestors 'none'"));
    // `no-referrer` would make browsers send `Origin: null`, and its own form
    // would be refused.
    assert_eq!(page.headers()[header::REFERRER_POLICY], "same-origin");
    let html = page.text().await.unwrap();
    assert!(html.contains("Claude Code wants to use rcode"));
    assert!(!html.contains("no-referrer"));
    let form_token = html.split("name=\"form_token\" value=\"").nth(1).unwrap().split('"').next().unwrap();
    let (code, _) = fixture.store.with(|outside| outside.create_approval_code(Level::Full, crate::remote::now())).unwrap();
    let post = |origin: Option<&str>, token: &str| {
        let mut request = client()
            .post(format!("{}{consent}", fixture.base))
            .form(&[("form_token", token), ("code", code.as_str()), ("action", "code")]);
        if let Some(origin) = origin {
            request = request.header(header::ORIGIN, origin);
        }
        request.send()
    };
    // Without saying where it's from, or with another page's token.
    assert_eq!(post(None, form_token).await.unwrap().status(), StatusCode::FORBIDDEN);
    assert_eq!(post(Some(&fixture.base), "forged").await.unwrap().status(), StatusCode::FORBIDDEN);
    let approved = post(Some(&fixture.base), form_token).await.unwrap();
    assert_eq!(approved.status(), StatusCode::SEE_OTHER);
    let back = fixture.follow(&consent).await;
    let tokens = fixture.exchange(&client_id, &param(&back, "code").unwrap()).await;
    // It asked only to read, so a code for more gives no more.
    assert_eq!(tokens["scope"], "rcode:read");
}

#[tokio::test]
async fn the_sign_in_page_waits_without_loading_again() {
    let fixture = serve().await;
    let client_id = fixture.register().await;
    let consent = fixture.authorize(&client_id, "rcode:read").await;
    let id = consent.rsplit('/').next().unwrap();
    let answer = client().get(format!("{}{consent}", fixture.base)).send().await.unwrap();
    let policy = answer.headers()[header::CONTENT_SECURITY_POLICY].to_str().unwrap().to_owned();
    let page = answer.text().await.unwrap();

    // A page that loads again drops the code being typed.
    assert!(!page.contains("http-equiv=\"refresh\""));
    let script = page.split_once("<script>").unwrap().1.split_once("</script>").unwrap().0;
    let hash = base64::engine::general_purpose::STANDARD.encode(Sha256::digest(script.as_bytes()));
    assert!(policy.contains(&format!("script-src 'sha256-{hash}'")), "{hash}");

    // The person tells it from another app with the same name by these.
    let check = fixture.store.with(|outside| outside.request(id, crate::remote::hub::now())).unwrap().check;
    assert!(page.contains(&super::routes::letters(&check)));

    let waits = || async {
        let asked = client().get(format!("{}{consent}/waiting", fixture.base)).send().await.unwrap();
        asked.json::<bool>().await.unwrap()
    };
    assert!(waits().await);
    fixture
        .store
        .with(|outside| outside.approve(id, Level::Read, crate::remote::hub::now()))
        .unwrap();
    assert!(!waits().await);
}

#[tokio::test]
async fn only_the_person_s_answer_sends_the_browser_on() {
    let fixture = serve().await;
    let client_id = fixture.register().await;
    // Anyone can register an address, so a wrong sign-in never goes to it.
    let wrong = with_params(
        &format!("{}/oauth/mcp/authorize", fixture.base),
        &[("client_id", Some(&client_id)), ("redirect_uri", Some(REDIRECT)), ("response_type", Some("x"))],
    );
    let answer = client().get(wrong).send().await.unwrap();
    assert_eq!(answer.status(), StatusCode::BAD_REQUEST);
    assert!(answer.headers().get(header::LOCATION).is_none());

    // Whoever starts one can deny it, and its link leads nowhere after that.
    let consent = fixture.authorize(&client_id, "rcode:read").await;
    let id = consent.rsplit('/').next().unwrap();
    let form_token = fixture.store.with(|outside| outside.form_token(id)).unwrap();
    let denied = client()
        .post(format!("{}{consent}", fixture.base))
        .header(header::ORIGIN, &fixture.base)
        .form(&[("form_token", form_token.as_str()), ("action", "deny")])
        .send()
        .await
        .unwrap();
    let back = denied.headers()[header::LOCATION].to_str().unwrap();
    assert!(back.starts_with(REDIRECT) && back.contains("error=access_denied"));
    let again = client().get(format!("{}{consent}", fixture.base)).send().await.unwrap();
    assert_eq!(again.status(), StatusCode::NOT_FOUND);
}

#[test]
fn a_caller_is_its_address_or_its_ipv6_network() {
    let who = |address: &str| {
        let mut headers = header::HeaderMap::new();
        headers.insert("cf-connecting-ip", address.parse().unwrap());
        super::routes::caller_address(&headers)
    };
    assert_eq!(who("203.0.113.7"), "203.0.113.7");
    assert_eq!(who("::ffff:203.0.113.7"), "203.0.113.7");
    assert_eq!(who("2001:db8:1:2:3::4"), who("2001:db8:1:2:ffff::1"));
    assert_ne!(who("2001:db8:1:2::1"), who("2001:db8:1:3::1"));
    assert_eq!(who("x"), "unknown");
}
