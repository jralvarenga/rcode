//! T3 Connect from the sign-in to a socket, against a sign-in, a relay and a
//! `cloudflared` of the tests' own.
use super::{
    activity::{ChatActivity, Phase as ActivityPhase, Timing},
    cloudflared::PINNED,
    dpop::tests::FakeApp,
    jose::{self, RelayKey, tests::FakeRelayKey},
    link::Phase,
    proofs::{HEALTH_REQUEST, MINT_REQUEST},
    *,
};
use crate::remote::{
    auth::{Access, CodeFor, Saved as SavedAccess},
    hub::{Hub, Notice, lock, now},
    server as normal,
};
use axum::{
    Json, Router,
    extract::{Request, State as Shared},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::{
    collections::VecDeque,
    net::{Ipv4Addr, SocketAddr},
    path::PathBuf,
    sync::Mutex,
};
use tokio::{net::TcpListener, time::Instant};
use tokio_tungstenite::{connect_async, tungstenite::Message};

/// What the fake T3 was asked: the route, who asked and the body.
#[derive(Clone, Debug)]
struct Asked {
    route: String,
    bearer: String,
    body: Value,
}

/// Clerk and the relay in one.
struct FakeT3 {
    url: String,
    key: FakeRelayKey,
    asked: Mutex<Vec<Asked>>,
    /// Answers that come before the usual ones, by route.
    next: Mutex<VecDeque<(&'static str, u16, Value)>>,
    links: Mutex<u32>,
}

impl FakeT3 {
    async fn start() -> Arc<Self> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let this = Arc::new(Self {
            url: format!("http://{}", listener.local_addr().unwrap()),
            key: FakeRelayKey::new(7),
            asked: Mutex::default(),
            next: Mutex::default(),
            links: Mutex::default(),
        });
        let router = Router::new().fallback(answer).with_state(this.clone());
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        this
    }

    fn then(&self, route: &'static str, status: u16, body: Value) {
        lock(&self.next).push_back((route, status, body));
    }

    fn count(&self, route: &str) -> usize {
        let asked = lock(&self.asked);
        asked
            .iter()
            .filter(|one| one.route.starts_with(route))
            .count()
    }

    fn last(&self, route: &str) -> Asked {
        let asked = lock(&self.asked);
        asked
            .iter()
            .rfind(|one| one.route.starts_with(route))
            .unwrap_or_else(|| panic!("{route} wasn't asked"))
            .clone()
    }

    fn runtime(name: &str) -> Value {
        json!({
            "providerKind": "cloudflare_tunnel",
            "connectorToken": format!("connector-{name}"),
            "tunnelId": name,
        })
    }
}

async fn answer(Shared(t3): Shared<Arc<FakeT3>>, request: Request) -> Response {
    let route = format!("{} {}", request.method(), request.uri().path());
    let bearer = request
        .headers()
        .get("authorization")
        .map(|value| value.to_str().unwrap().replace("Bearer ", ""))
        .unwrap_or_default();
    let bytes = axum::body::to_bytes(request.into_body(), 1 << 20)
        .await
        .unwrap();
    let body = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
    lock(&t3.asked).push(Asked {
        route: route.clone(),
        bearer,
        body,
    });
    let planned = {
        let mut next = lock(&t3.next);
        let at = next.iter().position(|(asked, ..)| route.starts_with(asked));
        at.and_then(|at| next.remove(at))
    };
    if let Some((_, status, body)) = planned {
        return (StatusCode::from_u16(status).unwrap(), Json(body)).into_response();
    }
    let body = match route.as_str() {
        "POST /oauth/token" => json!({
            "access_token": "user-token",
            "refresh_token": "refresh-1",
            "expires_in": 3600,
            "id_token": format!("x.{}.y", jose::encode(br#"{"email":"me@example.com"}"#)),
        }),
        "POST /oauth/device_authorization" => json!({
            "device_code": "device",
            "user_code": "ABCD-EFGH",
            "verification_uri": "https://example.com/device",
            "expires_in": 600,
            "interval": 1,
        }),
        "POST /v1/client/environment-link-challenges" => json!({
            "challenge": format!("x.{}.y", jose::encode(br#"{"iat":1800000000}"#)),
        }),
        "POST /v1/client/environment-links" => {
            let count = {
                let mut links = lock(&t3.links);
                *links += 1;
                *links
            };
            json!({
                "ok": true,
                "cloudUserId": "user_1",
                "environmentId": "environment",
                "endpoint": {},
                "endpointRuntime": FakeT3::runtime(&format!("tunnel-{count}")),
                "relayIssuer": t3.url,
                "environmentCredential": format!("credential-{count}"),
                "cloudMintPublicKey": t3.key.pem(),
            })
        }
        "POST /v1/environments/environment/tunnel/recovery" => json!({ "status": "ready" }),
        "POST /v1/environments/environment/tunnel" => json!({
            "endpoint": {},
            "endpointRuntime": FakeT3::runtime("recovered"),
        }),
        "GET /v1/cloud-mint-keys" => json!({ "manifests": [] }),
        _ => json!({ "ok": true }),
    };
    Json(body).into_response()
}

struct Fixture {
    t3: Arc<FakeT3>,
    connect: Arc<Connect>,
    notices: Arc<Mutex<Vec<Notice>>>,
    folder: tempfile::TempDir,
}

/// A `cloudflared` that connects and notes the tokens it was run with.
const WORKS: &str = "\
    echo \"$TUNNEL_TOKEN\" >> \"$LOG\"\n\
    trap 'exit 0' TERM\n\
    echo 'INF Registered tunnel connection connIndex=0' >&2\n\
    while :; do sleep 0.05; done";

impl Drop for Fixture {
    /// Its `cloudflared` would outlive the test.
    fn drop(&mut self) {
        let stopped = self.connect.release(false, Duration::from_secs(5));
        tokio::task::block_in_place(|| tokio::runtime::Handle::current().block_on(stopped));
    }
}

impl Fixture {
    async fn new() -> Self {
        Self::with(WORKS).await
    }

    async fn with(client: &str) -> Self {
        use std::os::unix::fs::PermissionsExt;
        let folder = tempfile::tempdir().unwrap();
        let program = folder.path().join("tools").join(PINNED).join("cloudflared");
        std::fs::create_dir_all(program.parent().unwrap()).unwrap();
        let script = format!(
            "#!/bin/sh\n[ \"$1\" = version ] && echo 'cloudflared version {PINNED} (now)' && exit\n\
             LOG='{}'\n{client}\n",
            folder.path().join("log").display()
        );
        std::fs::write(&program, script).unwrap();
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
        let t3 = FakeT3::start().await;
        let (connect, notices) = open(folder.path().into(), &t3);
        Self {
            t3,
            connect,
            notices,
            folder,
        }
    }

    /// As when rcode is opened again.
    async fn reopen(&mut self) {
        self.connect.release(false, Duration::from_secs(5)).await;
        let (connect, notices) = open(self.folder.path().into(), &self.t3);
        self.connect = connect;
        self.notices = notices;
    }

    async fn until(&self, is_it: impl Fn(&Phase) -> bool) -> Phase {
        let deadline = Instant::now() + Duration::from_secs(20);
        loop {
            let phase = self.connect.status().phase;
            if is_it(&phase) {
                return phase;
            }
            assert!(Instant::now() < deadline, "it's still {phase:?}");
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }

    async fn online(&self) {
        self.until(|phase| *phase == Phase::Online).await;
    }

    async fn sign_in(&self) {
        self.connect.turn_on(SignIn::Browser).await.unwrap();
        self.finish_in_browser().await;
    }

    /// Finishes the browser's part of a sign-in.
    async fn finish_in_browser(&self) {
        let Phase::SigningIn { url, code: None } = self.connect.status().phase else {
            panic!("it doesn't wait for a sign-in");
        };
        let state = url.split("state=").nth(1).unwrap();
        let state = state.split('&').next().unwrap();
        let port = self.connect.endpoints.callback_port;
        let back = format!("http://127.0.0.1:{port}/callback?code=code&state={state}");
        let answer = reqwest::get(back).await.unwrap();
        assert_eq!(answer.status(), 200);
    }

    async fn linked() -> Self {
        let fixture = Self::new().await;
        fixture.sign_in().await;
        fixture.online().await;
        fixture
    }

    fn port(&self) -> u16 {
        self.connect.saved().port.unwrap()
    }

    fn url(&self, path: &str) -> String {
        format!("http://127.0.0.1:{}{path}", self.port())
    }

    /// The connector tokens `cloudflared` ran with.
    fn tokens(&self) -> Vec<String> {
        let log = std::fs::read_to_string(self.folder.path().join("log")).unwrap_or_default();
        log.lines().map(str::to_owned).collect()
    }

    fn claims(&self, scope: &str, extra: Value) -> Value {
        let now = now_ms() / 1000;
        let mut claims = json!({
            "iss": self.t3.url,
            "aud": "t3-env:environment",
            "sub": "user_1",
            "environmentId": "environment",
            "jti": jose::uuid().unwrap(),
            "nonce": jose::uuid().unwrap(),
            "scope": [scope],
            "iat": now,
            "exp": now + 60,
        });
        for (name, value) in extra.as_object().unwrap() {
            claims[name] = value.clone();
        }
        claims
    }

    fn mint_request(&self, app: &FakeApp) -> String {
        let thumbprint = app.thumbprint();
        let claims = self.claims(
            "environment:connect",
            json!({ "clientProofKeyThumbprint": thumbprint, "cnf": { "jkt": thumbprint } }),
        );
        self.t3.key.sign(MINT_REQUEST, None, &claims)
    }

    async fn ask(&self, path: &str, proof: &str) -> (u16, Value) {
        let answer = reqwest::Client::new()
            .post(self.url(path))
            .json(&json!({ "proof": proof }))
            .send()
            .await
            .unwrap();
        (answer.status().as_u16(), answer.json().await.unwrap())
    }

    async fn mint(&self, app: &FakeApp) -> String {
        let (status, body) = self
            .ask("/api/t3-connect/mint-credential", &self.mint_request(app))
            .await;
        assert_eq!(status, 200, "{body}");
        body["credential"].as_str().unwrap().to_owned()
    }

    /// Asks as an app does through the tunnel.
    async fn send(
        &self,
        app: &FakeApp,
        method: &str,
        path: &str,
        token: Option<&str>,
        form: Option<String>,
    ) -> (u16, Value) {
        let proof = app.proof(method, &public(path), token, now_ms() / 1000);
        let mut request = reqwest::Client::new()
            .request(method.parse().unwrap(), self.url(path))
            .header("host", HOST)
            .header("x-forwarded-proto", "https")
            .header("dpop", proof);
        if let Some(token) = token {
            request = request.header("authorization", format!("DPoP {token}"));
        }
        if let Some(form) = form {
            request = request
                .header("content-type", "application/x-www-form-urlencoded")
                .body(form);
        }
        let answer = request.send().await.unwrap();
        (
            answer.status().as_u16(),
            answer.json().await.unwrap_or_default(),
        )
    }

    async fn session(&self, app: &FakeApp) -> String {
        let credential = self.mint(app).await;
        let (status, body) = self
            .send(app, "POST", "/oauth/token", None, Some(form(&credential)))
            .await;
        assert_eq!(status, 200, "{body}");
        assert_eq!(body["token_type"], "DPoP");
        body["access_token"].as_str().unwrap().to_owned()
    }

    async fn ticket(&self, app: &FakeApp, token: &str) -> String {
        let path = "/api/auth/websocket-ticket/rpc";
        let (status, body) = self.send(app, "POST", path, Some(token), None).await;
        assert_eq!(status, 200, "{body}");
        body["ticket"].as_str().unwrap().to_owned()
    }

    fn socket_url(&self, ticket: &str, proof: &str) -> String {
        // It comes as plain HTTP here, so the proof is for that address.
        format!(
            "ws://127.0.0.1:{}/ws?wsTicket={ticket}&dpop={proof}",
            self.port()
        )
    }
}

const HOST: &str = "one.example.com";

fn public(path: &str) -> String {
    format!("https://{HOST}{path}")
}

fn form(credential: &str) -> String {
    format!(
        "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Atoken-exchange\
         &subject_token={credential}\
         &subject_token_type=urn%3At3%3Aparams%3Aoauth%3Atoken-type%3Aenvironment-bootstrap\
         &client_label=Phone&client_device_type=mobile"
    )
}

fn open(folder: PathBuf, t3: &FakeT3) -> (Arc<Connect>, Arc<Mutex<Vec<Notice>>>) {
    let path = folder.join("remote.json");
    let mut saved = SavedAccess::read(&path).unwrap();
    saved.environment_id = "environment".into();
    let notices = Arc::new(Mutex::new(Vec::new()));
    let seen = notices.clone();
    let hub = Hub::new(Access::new(saved), path, "Studio".into(), move |notice| {
        lock(&seen).push(notice);
        true
    });
    hub.set_ready();
    let free = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let endpoints = Endpoints {
        clerk: t3.url.clone(),
        client_id: "client".into(),
        relay: t3.url.clone(),
        app: "https://app.example".into(),
        callback_port: free.local_addr().unwrap().port(),
    };
    let connect = Connect::new(
        Arc::new(hub),
        folder.join("t3-connect.json"),
        folder.join("tools"),
        endpoints,
    );
    (Arc::new(connect.unwrap()), notices)
}

#[tokio::test(flavor = "multi_thread")]
async fn an_app_of_the_account_connects_without_pairing() {
    let fixture = Fixture::linked().await;
    let status = fixture.connect.status();
    assert!(status.is_on);
    assert_eq!(status.account.as_deref(), Some("me@example.com"));
    assert_eq!(fixture.tokens(), ["connector-tunnel-1"]);

    // The relay can check that the link is this computer's.
    let asked = fixture.t3.last("POST /v1/client/environment-links");
    assert_eq!(asked.bearer, "user-token");
    let proof = asked.body["proof"].as_str().unwrap();
    let key = fixture.connect.saved().key().unwrap().public_pem().unwrap();
    let claims = jose::verify(proof, &RelayKey::from_pem(&key).unwrap())
        .unwrap()
        .claims;
    assert_eq!(claims["environmentPublicKey"], key);
    assert_eq!(claims["iat"], 1_800_000_000);
    assert_eq!(claims["origin"]["localHttpPort"], fixture.port());

    let claims = fixture.claims("environment:status", json!({}));
    let request = fixture.t3.key.sign(HEALTH_REQUEST, None, &claims);
    let (code, health) = fixture.ask("/api/t3-connect/health", &request).await;
    assert_eq!((code, &health["status"]), (200, &json!("online")));
    assert_eq!(health["descriptor"]["label"], "Studio");

    let app = FakeApp::new(1);
    let token = fixture.session(&app).await;
    let (_, session) = fixture
        .send(&app, "GET", "/api/auth/session", Some(&token), None)
        .await;
    assert_eq!(session["authenticated"], true);
    assert_eq!(session["sessionMethod"], "dpop-access-token");
    let ticket = fixture.ticket(&app, &token).await;
    let at = format!("http://127.0.0.1:{}/ws", fixture.port());
    let proof = app.proof("GET", &at, Some(&ticket), now_ms() / 1000);
    let (mut socket, _) = connect_async(fixture.socket_url(&ticket, &proof))
        .await
        .unwrap();
    socket.send(Message::Text("hello".into())).await.unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    let is_there =
        |notice: &Notice| matches!(notice, Notice::Message { text, .. } if text == "hello");
    while !lock(&fixture.notices).iter().any(is_there) {
        assert!(Instant::now() < deadline, "the message didn't get there");
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    let is_opened = |notice: &Notice| {
        matches!(
            notice,
            Notice::Opened {
                can_operate: true,
                can_use_terminals: true,
                ..
            }
        )
    };
    assert!(lock(&fixture.notices).iter().any(is_opened));
    let apps = fixture.connect.status().apps;
    assert_eq!(apps.len(), 1);
    assert!(apps[0].is_connected && apps[0].label == "Phone");

    // It renews its session and keeps its socket, until no session is left.
    let ends = now_ms() + super::sessions::SESSION_MS;
    fixture.session(&app).await;
    fixture.connect.close_ended(ends - 1000);
    assert!(fixture.connect.status().apps[0].is_connected);
    fixture.connect.close_ended(ends + 60_000);
    while let Some(Ok(message)) = socket.next().await {
        assert!(message.is_close(), "{message:?}");
    }
    assert!(fixture.connect.status().apps.is_empty());

    // Turning it off closes the socket and tells T3.
    let token = fixture.session(&app).await;
    let ticket = fixture.ticket(&app, &token).await;
    let proof = app.proof("GET", &at, Some(&ticket), now_ms() / 1000);
    let (mut socket, _) = connect_async(fixture.socket_url(&ticket, &proof))
        .await
        .unwrap();
    fixture.connect.turn_off().await.unwrap();
    while let Some(Ok(message)) = socket.next().await {
        assert!(message.is_close(), "{message:?}");
    }
    let status = fixture.connect.status();
    assert_eq!((status.is_on, status.phase), (false, Phase::Off));
    assert!(status.apps.is_empty() && status.account.is_some());
    assert_eq!(
        fixture
            .t3
            .count("DELETE /v1/client/environment-links/environment"),
        1
    );
    let saved = fixture.connect.saved();
    assert!(saved.link.is_none() && saved.key().is_some());
}

#[tokio::test(flavor = "multi_thread")]
async fn only_the_relay_and_the_apps_it_names_get_in() {
    let fixture = Fixture::linked().await;
    let app = FakeApp::new(1);
    let mint = "/api/t3-connect/mint-credential";

    let request = fixture.mint_request(&app);
    assert_eq!(fixture.ask(mint, &request).await.0, 200);
    let (status, body) = fixture.ask(mint, &request).await;
    assert_eq!(status, 409);
    assert_eq!(body["_tag"], "EnvironmentHttpConflictError");
    let claims = fixture.claims(
        "environment:connect",
        json!({ "clientProofKeyThumbprint": "a", "cnf": { "jkt": "a" } }),
    );
    let forged = FakeRelayKey::new(8).sign(MINT_REQUEST, None, &claims);
    assert_eq!(fixture.ask(mint, &forged).await.0, 401);
    // It can be a new key of the relay's, so it's asked, once.
    let unknown = fixture.t3.key.sign(MINT_REQUEST, Some("new"), &claims);
    assert_eq!(fixture.ask(mint, &unknown).await.0, 500);
    assert_eq!(fixture.ask(mint, &unknown).await.0, 500);
    assert_eq!(fixture.t3.count("GET /v1/cloud-mint-keys"), 1);

    // A credential is no use to another app.
    let thief = FakeApp::new(2);
    let credential = fixture.mint(&app).await;
    let (status, body) = fixture
        .send(
            &thief,
            "POST",
            "/oauth/token",
            None,
            Some(form(&credential)),
        )
        .await;
    assert_eq!(status, 401);
    assert_eq!(body["dpopFailureReason"], "key_mismatch");

    let token = fixture.session(&app).await;
    let session = "/api/auth/session";
    let (status, _) = fixture
        .send(&thief, "GET", session, Some(&token), None)
        .await;
    assert_eq!(status, 401);
    let bearer = reqwest::Client::new()
        .get(fixture.url(session))
        .bearer_auth(&token)
        .send()
        .await
        .unwrap();
    assert_eq!(bearer.status(), 401);
    assert_eq!(bearer.headers()["www-authenticate"], "DPoP");
    let ticket = fixture.ticket(&app, &token).await;
    let refused = connect_async(fixture.socket_url(&ticket, "")).await;
    assert!(refused.is_err());

    // Pairing codes and other computers have no way in here.
    let hub = &fixture.connect.hub;
    let (code, _) = hub
        .access(|access| access.create_code(now(), CodeFor::Device))
        .unwrap();
    let (status, _) = fixture
        .send(&app, "POST", "/oauth/token", None, Some(form(&code)))
        .await;
    assert_eq!(status, 401);
    for path in ["/pair", "/rcode/ask", "/rcode/host"] {
        let answer = reqwest::get(fixture.url(path)).await.unwrap();
        assert_eq!(answer.status(), 404, "{path}");
    }

    // Nor do these sessions on the port that paired devices use.
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let other = format!("http://{}{session}", listener.local_addr().unwrap());
    let router = normal::router(hub.clone()).into_make_service_with_connect_info::<SocketAddr>();
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    for scheme in ["Bearer", "DPoP"] {
        let answer = reqwest::Client::new()
            .get(&other)
            .header("authorization", format!("{scheme} {token}"))
            .send()
            .await
            .unwrap();
        assert_eq!(answer.status(), 401);
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn comes_back_after_a_restart() {
    let mut fixture = Fixture::linked().await;
    let port = fixture.port();
    // An update keeps the tunnel.
    let limit = Duration::from_secs(5);
    fixture.connect.release(false, limit).await;
    let release = "DELETE /v1/client/environment-links/environment/tunnel";
    assert_eq!(fixture.t3.count(release), 0);
    fixture.reopen().await;
    fixture.connect.resume().await.unwrap();
    fixture.online().await;
    assert_eq!(fixture.port(), port);
    assert_eq!(*lock(&fixture.t3.links), 1);

    // Quitting lets it go, so it links again.
    fixture.connect.release(true, limit).await;
    assert_eq!(fixture.t3.count(release), 1);
    assert!(fixture.connect.saved().link.unwrap().runtime.is_none());
    fixture.reopen().await;
    fixture.connect.resume().await.unwrap();
    fixture.online().await;
    assert_eq!(*lock(&fixture.t3.links), 2);
    assert_eq!(
        fixture.tokens(),
        [
            "connector-tunnel-1",
            "connector-tunnel-1",
            "connector-tunnel-2"
        ]
    );
    fixture.connect.release(false, limit).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn gets_another_tunnel_when_the_relay_says_so() {
    let mut fixture = Fixture::linked().await;
    fixture.connect.release(false, Duration::from_secs(5)).await;
    // Something else has the port, so the relay has to send it elsewhere.
    let _taken = std::net::TcpListener::bind(("127.0.0.1", fixture.port())).unwrap();
    let recovery = "POST /v1/environments/environment/tunnel/recovery";
    fixture.t3.then(recovery, 503, json!({}));
    fixture
        .t3
        .then(recovery, 200, json!({ "status": "recovery_required" }));
    fixture.reopen().await;
    fixture.connect.resume().await.unwrap();
    // It can't start before the relay knows the new port.
    fixture
        .until(|phase| matches!(phase, Phase::Retrying { .. }))
        .await;
    assert_eq!(fixture.tokens().len(), 1);
    fixture.online().await;
    assert_eq!(
        fixture.tokens(),
        ["connector-tunnel-1", "connector-recovered"]
    );
    let asked = fixture.t3.last("POST /v1/environments/environment/tunnel");
    assert_eq!(asked.bearer, "credential-1");
    assert_eq!(asked.body["origin"]["localHttpPort"], fixture.port());
    assert!(asked.body["action"].is_null());
    let proof = asked.body["proof"].as_str().unwrap();
    let claims = proof.split('.').nth(1).and_then(jose::decode).unwrap();
    let claims: Value = serde_json::from_slice(&claims).unwrap();
    assert_eq!(claims["action"], "recover");
    fixture.connect.release(false, Duration::from_secs(5)).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn stops_and_says_what_it_needs() {
    let mut fixture = Fixture::new().await;
    let links = "POST /v1/client/environment-links";
    let full = json!({ "_tag": "RelayEnvironmentLinkLimitExceededError", "maxTunnels": 3 });
    fixture.t3.then(links, 403, full);
    fixture.sign_in().await;
    let stopped = |phase: &Phase| matches!(phase, Phase::Stopped { .. });
    let phase = fixture.until(stopped).await;
    assert_eq!(
        phase,
        Phase::Stopped {
            reason: "Your T3 Code account already has 3 computers linked.".into(),
            needs_sign_in: false
        }
    );
    // Once there is room, trying again is enough.
    fixture.connect.turn_on(SignIn::Browser).await.unwrap();
    fixture.online().await;

    // Taken out of the account from elsewhere.
    fixture.connect.release(false, Duration::from_secs(5)).await;
    let recovery = "POST /v1/environments/environment/tunnel/recovery";
    fixture.t3.then(recovery, 401, json!({}));
    fixture.reopen().await;
    fixture.connect.resume().await.unwrap();
    let phase = fixture.until(stopped).await;
    assert!(matches!(phase, Phase::Stopped { reason, .. } if reason.contains("no longer")));
    assert!(fixture.connect.status().is_on);
    fixture.connect.turn_on(SignIn::Browser).await.unwrap();
    fixture.online().await;
    assert_eq!(*lock(&fixture.t3.links), 2);

    fixture.connect.sign_out().await.unwrap();
    assert!(fixture.connect.saved().tokens.is_none());
    assert_eq!(fixture.connect.status().account, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn renews_the_sign_in_and_keeps_the_new_one() {
    let mut fixture = Fixture::new().await;
    let token = "POST /oauth/token";
    let short = json!({ "access_token": "old", "refresh_token": "refresh-1", "expires_in": 60 });
    let next = json!({ "access_token": "new", "refresh_token": "refresh-2", "expires_in": 3600 });
    fixture.t3.then(token, 200, short.clone());
    fixture.t3.then(token, 200, next);
    fixture.sign_in().await;
    fixture.online().await;
    let asked = fixture.t3.last("POST /v1/client/environment-links");
    assert_eq!(asked.bearer, "new");
    fixture.reopen().await;
    assert_eq!(
        fixture.connect.saved().tokens.unwrap().refresh_token,
        "refresh-2"
    );

    // One that ended has to be made again.
    let fixture = Fixture::new().await;
    fixture.t3.then(token, 200, short);
    fixture
        .t3
        .then(token, 400, json!({ "error": "invalid_grant" }));
    fixture.sign_in().await;
    let phase = fixture
        .until(|phase| matches!(phase, Phase::Stopped { .. }))
        .await;
    assert!(matches!(
        phase,
        Phase::Stopped {
            needs_sign_in: true,
            ..
        }
    ));
    // Leaving that for later doesn't turn it off.
    fixture.connect.turn_on(SignIn::Browser).await.unwrap();
    fixture.connect.cancel_sign_in().await;
    let status = fixture.connect.status();
    assert!(status.is_on);
    assert!(matches!(
        status.phase,
        Phase::Stopped {
            needs_sign_in: true,
            ..
        }
    ));
    fixture.sign_in().await;
    fixture.online().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_sign_in_can_be_canceled_or_done_with_a_code() {
    let fixture = Fixture::new().await;
    fixture.connect.turn_on(SignIn::Browser).await.unwrap();
    fixture.connect.cancel_sign_in().await;
    assert_eq!(fixture.connect.status().phase, Phase::Off);
    // The port is free again for the next one.
    fixture.connect.turn_on(SignIn::Browser).await.unwrap();

    let pending = json!({ "error": "authorization_pending" });
    fixture.t3.then("POST /oauth/token", 400, pending);
    fixture.connect.turn_on(SignIn::Code).await.unwrap();
    let phase = fixture.connect.status().phase;
    assert_eq!(
        phase,
        Phase::SigningIn {
            url: "https://example.com/device".into(),
            code: Some("ABCD-EFGH".into())
        }
    );
    fixture.online().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn signing_in_alone_lets_nobody_in() {
    let fixture = Fixture::new().await;
    fixture.connect.sign_in(SignIn::Browser).await.unwrap();
    fixture.finish_in_browser().await;
    fixture.until(|phase| *phase == Phase::Off).await;
    let status = fixture.connect.status();
    assert!(status.account.is_some());
    assert!(!status.is_on);
    assert!(fixture.connect.saved().link.is_none());

    // It doesn't ask to sign in again when it's turned on.
    fixture.connect.turn_on(SignIn::Browser).await.unwrap();
    fixture.online().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn another_way_to_sign_in_keeps_what_was_asked() {
    let fixture = Fixture::new().await;
    fixture.connect.turn_on(SignIn::Browser).await.unwrap();
    fixture.connect.sign_in(SignIn::Code).await.unwrap();
    fixture.online().await;

    let fixture = Fixture::new().await;
    fixture.connect.sign_in(SignIn::Browser).await.unwrap();
    fixture.connect.sign_in(SignIn::Code).await.unwrap();
    fixture.until(|phase| *phase == Phase::Off).await;
    let status = fixture.connect.status();
    assert!(status.account.is_some() && !status.is_on);
}

#[tokio::test(flavor = "multi_thread")]
async fn says_when_t3_could_not_be_told() {
    let fixture = Fixture::linked().await;
    fixture.t3.then("DELETE", 503, json!({}));
    let told = fixture.connect.turn_off().await.unwrap_err();
    assert!(told.contains("may still list this computer"), "{told}");
    assert_eq!(fixture.connect.status().phase, Phase::Off);
    assert!(fixture.connect.saved().link.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn keeps_its_file_private_and_secrets_out_of_the_status() {
    use std::os::unix::fs::PermissionsExt;
    let fixture = Fixture::linked().await;
    let path = fixture.folder.path().join("t3-connect.json");
    let mode = std::fs::metadata(path).unwrap().permissions().mode();
    assert_eq!(mode & 0o077, 0);
    let status = serde_json::to_string(&fixture.connect.status()).unwrap();
    for secret in [
        "user-token",
        "refresh",
        "connector",
        "credential",
        "PUBLIC KEY",
    ] {
        assert!(!status.contains(secret), "{status}");
    }
    fixture.connect.release(false, Duration::from_secs(5)).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_code_that_does_not_come_leaves_a_way_on() {
    let fixture = Fixture::new().await;
    let codes = "POST /oauth/device_authorization";
    fixture.connect.turn_on(SignIn::Browser).await.unwrap();
    fixture.t3.then(codes, 503, json!({}));
    fixture.connect.sign_in(SignIn::Code).await.unwrap_err();
    let phase = fixture.connect.status().phase;
    assert!(
        matches!(
            phase,
            Phase::Stopped {
                needs_sign_in: true,
                ..
            }
        ),
        "{phase:?}"
    );
    // The next one still turns it on.
    fixture.connect.sign_in(SignIn::Code).await.unwrap();
    fixture.online().await;

    let fixture = Fixture::new().await;
    fixture.connect.sign_in(SignIn::Browser).await.unwrap();
    fixture.t3.then(codes, 503, json!({}));
    fixture.connect.sign_in(SignIn::Code).await.unwrap_err();
    assert_eq!(fixture.connect.status().phase, Phase::Off);
}

#[tokio::test(flavor = "multi_thread")]
async fn asking_again_changes_nothing_that_works() {
    let fixture = Fixture::new().await;
    let pending = json!({ "error": "authorization_pending" });
    fixture.t3.then("POST /oauth/token", 400, pending);
    let codes = "POST /oauth/device_authorization";
    fixture.connect.sign_in(SignIn::Code).await.unwrap();
    // The code on the screen still works, and now turns it on.
    fixture.connect.turn_on(SignIn::Code).await.unwrap();
    assert_eq!(fixture.t3.count(codes), 1);
    fixture.online().await;

    fixture.session(&FakeApp::new(1)).await;
    fixture.connect.turn_on(SignIn::Code).await.unwrap();
    let status = fixture.connect.status();
    assert_eq!((status.phase, status.apps.len()), (Phase::Online, 1));
    assert_eq!(fixture.tokens().len(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn turning_off_is_saved_once_it_can_be() {
    use std::os::unix::fs::PermissionsExt;
    let mut fixture = Fixture::linked().await;
    let allow = |mode| {
        let mode = std::fs::Permissions::from_mode(mode);
        std::fs::set_permissions(fixture.folder.path(), mode).unwrap();
    };
    allow(0o500);
    let told = fixture.connect.turn_off().await.unwrap_err();
    allow(0o700);
    assert!(told.contains("couldn’t be saved"), "{told}");
    assert_eq!(fixture.connect.status().phase, Phase::Off);
    let unlink = "DELETE /v1/client/environment-links/environment";
    assert_eq!(fixture.t3.count(unlink), 1);
    // Quitting saves what is left.
    fixture.reopen().await;
    let saved = fixture.connect.saved();
    assert!(!saved.is_wanted && saved.link.is_none());
}

// Agent activity on the phones of the account.

const ACTIVITY: &str = "POST /v1/environments/environment/threads/chat-1/agent-activity";

fn quick(fixture: &Fixture) {
    fixture.connect.activity.set_timing(Timing {
        hold_ms: 50,
        beat_ms: 60_000,
        first_retry_ms: 20,
        steady_retry_ms: 100,
        request: Duration::from_secs(2),
    });
}

fn working(phase: ActivityPhase) -> ChatActivity {
    ChatActivity {
        chat_id: "chat-1".into(),
        title: "Fix the login".into(),
        project: "rcode".into(),
        model: "gpt-5".into(),
        phase,
        wait_id: Some("request-1".into()),
        ended_at: Some(now_ms()),
    }
}

impl Fixture {
    async fn until_asked(&self, route: &str, count: usize) {
        let deadline = Instant::now() + Duration::from_secs(10);
        while self.t3.count(route) < count {
            assert!(
                Instant::now() < deadline,
                "{route} was asked {} times",
                self.t3.count(route)
            );
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }

    /// The key this computer linked with, as the relay keeps it.
    fn environment_key(&self) -> RelayKey {
        let link = self.t3.last("POST /v1/client/environment-links");
        let proof = link.body["proof"].as_str().unwrap();
        let claims = proof.split('.').nth(1).and_then(jose::decode).unwrap();
        let claims: Value = serde_json::from_slice(&claims).unwrap();
        RelayKey::from_pem(claims["environmentPublicKey"].as_str().unwrap()).unwrap()
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn tells_the_phones_what_agents_do_only_once_asked() {
    let fixture = Fixture::linked().await;
    quick(&fixture);
    fixture
        .connect
        .tell_activity(vec![working(ActivityPhase::Running)]);
    tokio::time::sleep(Duration::from_millis(200)).await;
    // It's off until the person turns it on.
    assert_eq!(fixture.t3.count(ACTIVITY), 0);
    assert!(!fixture.connect.status().phone_notifications);

    fixture.connect.set_phone_notifications(true).await.unwrap();
    assert!(fixture.connect.status().phone_notifications);
    fixture.until_asked(ACTIVITY, 1).await;
    let asked = fixture.t3.last(ACTIVITY);
    assert_eq!(asked.bearer, "credential-1");
    let state = &asked.body["state"];
    assert_eq!(state["phase"], "running");
    assert_eq!(state["threadTitle"], "Fix the login");
    assert_eq!(state["projectTitle"], "rcode");
    assert_eq!(state["deepLink"], "/threads/environment/chat-1");
    // Nothing but what the relay needs.
    let mut fields: Vec<&str> = state
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    fields.sort_unstable();
    assert_eq!(
        fields,
        [
            "deepLink",
            "environmentId",
            "headline",
            "modelTitle",
            "phase",
            "projectTitle",
            "threadId",
            "threadTitle",
            "updatedAt"
        ]
    );
    // Signed with this computer's key, over the same state.
    let proof = asked.body["proof"].as_str().unwrap();
    let verified = jose::verify(proof, &fixture.environment_key()).unwrap();
    assert_eq!(verified.header["typ"], "t3-env-activity+jwt");
    let claims = verified.claims;
    assert_eq!(claims["iss"], "t3-env:environment");
    assert_eq!(claims["aud"], fixture.t3.url);
    assert_eq!(claims["sub"], "environment");
    assert_eq!(claims["threadId"], "chat-1");
    assert_eq!(&claims["state"], state);
    assert!(claims["exp"].as_i64().unwrap() > claims["iat"].as_i64().unwrap());

    // The same state isn't sent again.
    fixture
        .connect
        .tell_activity(vec![working(ActivityPhase::Running)]);
    fixture
        .connect
        .tell_activity(vec![working(ActivityPhase::Completed)]);
    fixture.until_asked(ACTIVITY, 2).await;
    assert_eq!(
        fixture.t3.last(ACTIVITY).body["state"]["phase"],
        "completed"
    );
    assert!(fixture.connect.saved().phone_rows.contains("chat-1"));

    // Settled: the phone stops showing it.
    fixture.connect.tell_activity(Vec::new());
    fixture.until_asked(ACTIVITY, 3).await;
    assert!(fixture.t3.last(ACTIVITY).body["state"].is_null());
    let until = Instant::now() + Duration::from_secs(5);
    while fixture.connect.saved().phone_rows.contains("chat-1") {
        assert!(Instant::now() < until);
        tokio::time::sleep(Duration::from_millis(10)).await;
    }

    // Turning it off clears what the phones show, and sends nothing more.
    fixture
        .connect
        .tell_activity(vec![working(ActivityPhase::WaitingForApproval)]);
    fixture.until_asked(ACTIVITY, 4).await;
    fixture
        .connect
        .set_phone_notifications(false)
        .await
        .unwrap();
    assert_eq!(fixture.t3.count(ACTIVITY), 5);
    assert!(fixture.t3.last(ACTIVITY).body["state"].is_null());
    assert!(fixture.connect.saved().phone_rows.is_empty());
    fixture
        .connect
        .tell_activity(vec![working(ActivityPhase::Running)]);
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(fixture.t3.count(ACTIVITY), 5);
}

#[tokio::test(flavor = "multi_thread")]
async fn phones_need_t3_connect_and_stop_with_it() {
    let fixture = Fixture::new().await;
    let refused = fixture.connect.set_phone_notifications(true).await;
    assert!(refused.unwrap_err().contains("T3 Connect"));

    fixture.sign_in().await;
    fixture.online().await;
    quick(&fixture);
    fixture.connect.set_phone_notifications(true).await.unwrap();
    fixture
        .connect
        .tell_activity(vec![working(ActivityPhase::WaitingForInput)]);
    fixture.until_asked(ACTIVITY, 1).await;
    fixture.connect.turn_off().await.unwrap();
    // Cleared while the link still worked.
    assert_eq!(fixture.t3.count(ACTIVITY), 2);
    assert!(fixture.t3.last(ACTIVITY).body["state"].is_null());
    let saved = fixture.connect.saved();
    assert!(!saved.phone_notifications && saved.phone_rows.is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn waits_when_the_relay_says_so_and_never_hurries() {
    let fixture = Fixture::linked().await;
    quick(&fixture);
    fixture.connect.set_phone_notifications(true).await.unwrap();
    fixture.t3.then(
        "POST /v1/environments/environment/threads",
        429,
        json!({ "_tag": "RelayAgentActivityPublishRateLimitedError", "retryAfterSeconds": 1 }),
    );
    let started = Instant::now();
    fixture
        .connect
        .tell_activity(vec![working(ActivityPhase::Failed)]);
    fixture.until_asked(ACTIVITY, 2).await;
    assert!(started.elapsed() >= Duration::from_millis(900));
    assert_eq!(fixture.t3.last(ACTIVITY).body["state"]["phase"], "failed");

    // A relay that is down is asked again more slowly each time.
    for _ in 0..3 {
        fixture
            .t3
            .then("POST /v1/environments/environment/threads", 503, json!({}));
    }
    fixture
        .connect
        .tell_activity(vec![working(ActivityPhase::Running)]);
    fixture.until_asked(ACTIVITY, 6).await;
    assert_eq!(fixture.t3.last(ACTIVITY).body["state"]["phase"], "running");
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(fixture.t3.count(ACTIVITY), 6);

    // A link the relay no longer takes stops it until there is another.
    fixture.t3.then(
        "POST /v1/environments/environment/threads",
        401,
        json!({ "_tag": "RelayAuthInvalidError", "reason": "not_authorized" }),
    );
    fixture
        .connect
        .tell_activity(vec![working(ActivityPhase::WaitingForApproval)]);
    fixture.until_asked(ACTIVITY, 7).await;
    fixture
        .connect
        .tell_activity(vec![working(ActivityPhase::Running)]);
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(fixture.t3.count(ACTIVITY), 7);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_webhook_comes_in_through_the_tunnels_listener_too() {
    use crate::remote::hooks::Hook;
    let t3 = FakeT3::start().await;
    let folder = tempfile::tempdir().unwrap();
    let (connect, notices) = open(folder.path().to_path_buf(), &t3);
    let token = "f".repeat(64);
    connect.hub.set_hooks(vec![Hook {
        id: "wf-w1.deploy".into(),
        token: token.clone(),
    }]);
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let host = format!("http://{}", listener.local_addr().unwrap());
    let router =
        server::router(connect.clone()).into_make_service_with_connect_info::<SocketAddr>();
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });

    let wrong = reqwest::Client::new()
        .post(format!("{host}/api/hooks/wf-w1.deploy/wrong"))
        .send()
        .await
        .unwrap();
    assert_eq!(wrong.status(), 404);
    let hub = connect.hub.clone();
    let seen = notices.clone();
    let answer = tokio::spawn(async move {
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let asked = lock(&seen).iter().find_map(|notice| match notice {
                Notice::Asked { id, from, .. } => Some((*id, *from)),
                _ => None,
            });
            if let Some((id, from)) = asked {
                assert_eq!(from, crate::remote::hub::Asker::Hook);
                hub.answer(id, Ok(json!({ "status": "accepted", "runId": "run-9" })));
                return;
            }
            assert!(Instant::now() < deadline, "the page was never asked");
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    });
    let accepted = reqwest::Client::new()
        .post(format!("{host}/api/hooks/wf-w1.deploy/{token}"))
        .body("{}")
        .send()
        .await
        .unwrap();
    answer.await.unwrap();
    assert_eq!(accepted.status(), 202);
    let body: Value = accepted.json().await.unwrap();
    assert_eq!(body["runId"], "run-9");
}

#[test]
fn a_hooks_relay_address_needs_the_tunnels_endpoint_key() {
    assert_eq!(
        link::hook_base("https://relay.test/", "rcode-0123456789abcdef").as_deref(),
        Some("https://relay.test/v1/hooks/0123456789abcdef")
    );
    assert_eq!(link::hook_base("https://relay.test", "rcode-0123"), None);
    assert_eq!(
        link::hook_base("https://relay.test", "rcode-0123456789ABCDEF"),
        None
    );
    assert_eq!(link::hook_base("", "rcode-0123456789abcdef"), None);
}
