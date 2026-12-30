//! rcode in a browser (FR-RM-4): the window's own page, which a paired browser
//! opens on the server it talks to. It works like T3 Code's: a one-time code
//! becomes a session that only a cookie holds, so the page never sees it.
//!
//! The page itself is no secret. Everything it shows comes through the socket
//! of `/rcode/host`, whose ticket is only given to a browser that signed in.
use crate::{
    app::AppHandle,
    remote::{Hub, IDLE_MS, Introduction, PairError},
};
use axum::{
    Json, Router,
    body::Body,
    extract::{DefaultBodyLimit, Request, State},
    http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode, header},
    response::{IntoResponse, Response},
    routing::post,
};
use serde::Deserialize;
use serde_json::json;
use std::{path::PathBuf, sync::Arc};
use tower_http::services::ServeDir;

const LARGEST_SIGN_IN: usize = 4 * 1024;
/// Says to the page that it's in a browser. See `lib/host/web.ts`.
const MARK: &str = "<head>\n    <meta name=\"rcode-web\" content=\"true\" />";
/// What the rest of the server answers. A page there would look like an answer.
const RESERVED: [&str; 4] = ["/api/", "/rcode/", "/oauth/", "/.well-known/"];

#[derive(Clone)]
struct Web {
    hub: Arc<Hub>,
    /// The page's files, which come with rcode.
    folder: PathBuf,
}

pub fn router(app: &AppHandle, hub: &Arc<Hub>) -> Router {
    Router::new()
        .route("/rcode/web/sign-in", post(sign_in))
        .route("/rcode/web/ticket", post(ticket))
        .layer(DefaultBodyLimit::max(LARGEST_SIGN_IN))
        .fallback(page)
        .with_state(Web {
            hub: hub.clone(),
            folder: app.path().resources.join("web"),
        })
}

fn text<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name)?.to_str().ok()
}

/// Whether the page that asks came from this server. Cookies go along with
/// requests of every port of a computer, so they aren't enough. A proxy can
/// change the host, and then says which one it was: another site's page can't
/// send that header here.
fn is_own_origin(headers: &HeaderMap) -> bool {
    let Some((_, origin)) = text(headers, "origin").and_then(|origin| origin.split_once("://"))
    else {
        return false;
    };
    ["host", "x-forwarded-host"]
        .iter()
        .filter_map(|name| text(headers, name))
        .any(|host| host.eq_ignore_ascii_case(origin))
}

impl Web {
    /// Its own for each rcode, since those of one computer share its cookies.
    fn cookie_name(&self) -> String {
        let id = self
            .hub
            .access(|access| access.saved.environment_id.clone());
        format!("rcode_session_{id}")
    }

    fn token<'a>(&self, headers: &'a HeaderMap) -> Option<&'a str> {
        let name = self.cookie_name();
        headers
            .get_all(header::COOKIE)
            .iter()
            .filter_map(|value| value.to_str().ok())
            .flat_map(|cookies| cookies.split(';'))
            .filter_map(|cookie| cookie.trim().split_once('='))
            .find_map(|(key, value)| (key == name).then_some(value))
    }

    /// The local network has no HTTPS, so only a proxy that has it says so.
    fn cookie(&self, headers: &HeaderMap, token: &str) -> String {
        let is_https = text(headers, "x-forwarded-proto") == Some("https");
        format!(
            "{}={token}; Path=/rcode/web; Max-Age={}; HttpOnly; SameSite=Strict{}",
            self.cookie_name(),
            IDLE_MS / 1000,
            if is_https { "; Secure" } else { "" }
        )
    }

    /// The paired browser that asks.
    fn browser(&self, headers: &HeaderMap) -> Option<(String, String)> {
        let token = self.token(headers)?;
        let device = self.hub.device(token).filter(|device| device.is_browser)?;
        Some((device.id, token.to_owned()))
    }
}

fn no_store(mut response: Response) -> Response {
    let headers = response.headers_mut();
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

fn refuse(status: StatusCode, message: &str) -> Response {
    no_store((status, Json(json!({ "error": message }))).into_response())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SignIn {
    code: String,
    /// What the browser is called in Settings.
    label: Option<String>,
    device_type: Option<String>,
}

/// Trades a pairing code for a session.
async fn sign_in(
    State(web): State<Web>,
    headers: HeaderMap,
    Json(asked): Json<SignIn>,
) -> Response {
    if !is_own_origin(&headers) {
        return refuse(StatusCode::FORBIDDEN, "That page isn’t rcode’s.");
    }
    let before = web.browser(&headers);
    let browser = Introduction {
        label: asked.label.or_else(|| Some("Browser".into())),
        device_type: asked.device_type,
        os: None,
        can_operate: true,
        can_use_terminals: true,
        is_computer: false,
        is_browser: true,
    };
    let token = match web.hub.pair(&asked.code, browser) {
        Ok((token, _)) => token,
        Err(PairError::Invalid) => {
            return refuse(
                StatusCode::UNAUTHORIZED,
                "That code doesn’t work. Codes work once, for five minutes.",
            );
        }
        Err(PairError::TooManyTries) => {
            return refuse(
                StatusCode::TOO_MANY_REQUESTS,
                "Too many wrong codes. Try again in a minute.",
            );
        }
        Err(PairError::Failed(message)) => {
            eprintln!("rcode couldn't let a browser in: {message}");
            return refuse(
                StatusCode::INTERNAL_SERVER_ERROR,
                "rcode couldn’t save this browser.",
            );
        }
    };
    // This browser's cookie is replaced, so nobody can use the old session.
    if let Some((id, _)) = before {
        let forgotten = web.hub.change::<_, String>(|access| {
            access.revoke(&id);
            Ok(())
        });
        if let Err(message) = forgotten {
            eprintln!("rcode couldn't forget a browser's old session: {message}");
        }
    }
    let cookie = web.cookie(&headers, &token);
    no_store((StatusCode::NO_CONTENT, [(header::SET_COOKIE, cookie)]).into_response())
}

/// A pass for one socket, for a browser that signed in.
async fn ticket(State(web): State<Web>, headers: HeaderMap) -> Response {
    if !is_own_origin(&headers) {
        return refuse(StatusCode::FORBIDDEN, "That page isn’t rcode’s.");
    }
    let Some((id, token)) = web.browser(&headers) else {
        return refuse(StatusCode::UNAUTHORIZED, "This browser has to sign in.");
    };
    match web.hub.create_ticket(&id) {
        Ok((ticket, _)) => {
            // Each visit starts the wait again, as it does for the session.
            let cookie = web.cookie(&headers, &token);
            let answer = Json(json!({ "ticket": ticket, "name": web.hub.label() }));
            no_store(([(header::SET_COOKIE, cookie)], answer).into_response())
        }
        Err(message) => {
            eprintln!("rcode couldn't let a browser connect: {message}");
            refuse(
                StatusCode::INTERNAL_SERVER_ERROR,
                "rcode couldn’t let this browser connect.",
            )
        }
    }
}

/// The page's files, and the page itself for every address it has.
async fn page(State(web): State<Web>, request: Request) -> Response {
    if !matches!(*request.method(), Method::GET | Method::HEAD) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let path = request.uri().path().to_owned();
    if RESERVED.iter().any(|reserved| path.starts_with(reserved)) {
        return StatusCode::NOT_FOUND.into_response();
    }
    if path == "/" || path == "/index.html" {
        return index(&web).await;
    }
    let is_visit =
        text(request.headers(), "accept").is_some_and(|accept| accept.contains("text/html"));
    let mut files = ServeDir::new(&web.folder)
        .append_index_html_on_directories(false)
        .precompressed_gzip();
    let Ok(found) = files.try_call(request).await else {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    };
    if found.status() == StatusCode::NOT_FOUND && is_visit {
        return index(&web).await;
    }
    // Vite puts a hash of the content in these names.
    let is_final = found.status().is_success() && path.starts_with("/assets/");
    let mut response = found.map(Body::new);
    set(
        &mut response,
        header::CACHE_CONTROL,
        if is_final {
            "public, max-age=31536000, immutable"
        } else {
            "no-cache"
        },
    );
    set(&mut response, header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    response
}

fn set(response: &mut Response, name: HeaderName, value: &'static str) {
    response
        .headers_mut()
        .insert(name, HeaderValue::from_static(value));
}

async fn index(web: &Web) -> Response {
    let Ok(html) = tokio::fs::read_to_string(web.folder.join("index.html")).await else {
        return (
            StatusCode::NOT_FOUND,
            "This rcode came without its page for browsers. `bun run build:web` makes it.",
        )
            .into_response();
    };
    let html = html.replacen("<head>", MARK, 1);
    let mut response = axum::response::Html(html).into_response();
    for (name, value) in [
        (header::CACHE_CONTROL, "no-cache"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (header::REFERRER_POLICY, "no-referrer"),
        // A click here can run anything, so no other site may show it in itself.
        (header::CONTENT_SECURITY_POLICY, "frame-ancestors 'none'"),
        (header::X_FRAME_OPTIONS, "DENY"),
    ] {
        set(&mut response, name, value);
    }
    response
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        app::{self, Paths},
        remote::{self, CodeFor},
        server::{Seat, Server},
    };
    use futures_util::{SinkExt, StreamExt};
    use reqwest::{Client, RequestBuilder};
    use serde_json::Value;
    use tokio_tungstenite::{connect_async, tungstenite::Message};

    struct Fixture {
        app: AppHandle,
        host: String,
        _folder: tempfile::TempDir,
    }

    /// Remote access of a server, as `rcode serve --remote` has it.
    async fn serve() -> Fixture {
        let folder = tempfile::tempdir().unwrap();
        let web = folder.path().join("resources/web");
        std::fs::create_dir_all(web.join("assets")).unwrap();
        std::fs::write(web.join("index.html"), "<html><head></head>rcode</html>").unwrap();
        std::fs::write(web.join("assets/a-1.js"), "run()").unwrap();
        std::fs::write(folder.path().join("resources/secret"), "secret").unwrap();
        let data = folder.path().join("data");
        std::fs::create_dir_all(&data).unwrap();
        // Any free port, since other tests listen at the same time.
        let saved = json!({
            "environmentId": "rcode-test", "isEnabled": true, "port": 0, "devices": [],
        });
        std::fs::write(data.join("remote.json"), saved.to_string()).unwrap();
        let paths = Paths {
            data,
            home: folder.path().to_owned(),
            resources: folder.path().join("resources"),
        };
        let app = app::builder(paths)
            .manage(Server::new(Arc::new(Seat::default()), "token".into()))
            .build(|_, _| Ok(()));
        remote::set_remote_enabled(app.clone(), app.state(), true)
            .await
            .unwrap();
        let mut fixture = Fixture {
            app,
            host: String::new(),
            _folder: folder,
        };
        let port = fixture.pairing(CodeFor::Browser).await["port"].clone();
        fixture.host = format!("127.0.0.1:{port}");
        fixture
    }

    impl Fixture {
        async fn pairing(&self, kind: CodeFor) -> Value {
            let app = self.app.clone();
            let made = remote::create_remote_pairing(app.clone(), app.state(), Some(kind)).await;
            serde_json::to_value(made.unwrap()).unwrap()
        }

        async fn code(&self, kind: CodeFor) -> String {
            self.pairing(kind).await["code"].as_str().unwrap().into()
        }

        fn get(&self, path: &str) -> RequestBuilder {
            Client::new().get(format!("http://{}{path}", self.host))
        }

        fn post(&self, path: &str) -> RequestBuilder {
            Client::new()
                .post(format!("http://{}{path}", self.host))
                .header("origin", format!("http://{}", self.host))
        }

        async fn sign_in(&self, code: &str) -> reqwest::Response {
            let body = json!({ "code": code, "label": "Safari" }).to_string();
            self.post("/rcode/web/sign-in")
                .header("content-type", "application/json")
                .body(body)
                .send()
                .await
                .unwrap()
        }

        /// The session of a browser that signed in, as it sends it back.
        async fn session(&self) -> String {
            let code = self.code(CodeFor::Browser).await;
            let answer = self.sign_in(&code).await;
            assert_eq!(answer.status(), 204);
            let cookie = answer.headers()["set-cookie"].to_str().unwrap().to_owned();
            assert!(cookie.contains("HttpOnly; SameSite=Strict"), "{cookie}");
            assert!(!cookie.contains("Secure"), "{cookie}");
            cookie.split(';').next().unwrap().to_owned()
        }
    }

    #[tokio::test]
    async fn a_browser_signs_in_once_and_gets_the_window() {
        let fixture = serve().await;
        let session = fixture.session().await;
        let answer = fixture
            .post("/rcode/web/ticket")
            .header("cookie", format!("other=1; {session}"))
            .send()
            .await
            .unwrap();
        assert!(answer.headers().contains_key("set-cookie"));
        assert!(!answer.headers().contains_key("access-control-allow-origin"));
        let answer: Value = answer.json().await.unwrap();
        let ticket = answer["ticket"].as_str().unwrap();
        let address = format!("ws://{}/rcode/host?wsTicket={ticket}", fixture.host);
        let (mut page, _) = connect_async(&address).await.unwrap();
        let hello = page.next().await.unwrap().unwrap().into_text().unwrap();
        assert!(hello.contains("ready"), "{hello}");
        page.send(Message::Text(
            json!({
                "id": 1, "command": "watch_browser",
                "arguments": { "session": "absent", "viewer": "test", "frames": { "channel": 1 } }
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
        let reply = page.next().await.unwrap().unwrap().into_text().unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&reply).unwrap()["error"],
            "The browser isn't running."
        );
        // The ticket was used, and its page has the window.
        assert!(connect_async(&address).await.is_err());
        let status = remote::remote_status(fixture.app.clone(), fixture.app.state()).await;
        let status = serde_json::to_value(status.unwrap()).unwrap();
        assert_eq!(status["devices"][0]["isBrowser"], true);
        assert_eq!(status["devices"][0]["isConnected"], true);

        // Removing it closes the window and ends the session.
        let id = status["devices"][0]["id"].as_str().unwrap().to_owned();
        remote::revoke_remote_device(fixture.app.clone(), fixture.app.state(), id)
            .await
            .unwrap();
        assert!(fixture.app.state::<Server>().seat.device().is_none());
        let refused = fixture
            .post("/rcode/web/ticket")
            .header("cookie", session)
            .send()
            .await
            .unwrap();
        assert_eq!(refused.status(), 401);
    }

    #[tokio::test]
    async fn only_a_code_for_browsers_signs_one_in() {
        let fixture = serve().await;
        for kind in [CodeFor::Device, CodeFor::Computer] {
            let code = fixture.code(kind).await;
            assert_eq!(fixture.sign_in(&code).await.status(), 401);
        }
        assert_eq!(fixture.sign_in("WRONG").await.status(), 401);
        let code = fixture.code(CodeFor::Browser).await;
        assert_eq!(fixture.sign_in(&code).await.status(), 204);
        assert_eq!(fixture.sign_in(&code).await.status(), 401);
    }

    #[tokio::test]
    async fn signing_in_again_ends_the_old_session() {
        let fixture = serve().await;
        let session = fixture.session().await;
        let code = fixture.code(CodeFor::Browser).await;
        let answer = fixture
            .post("/rcode/web/sign-in")
            .header("cookie", session)
            .json(&json!({ "code": code }))
            .send()
            .await
            .unwrap();
        assert_eq!(answer.status(), 204);
        let status = remote::remote_status(fixture.app.clone(), fixture.app.state()).await;
        let status = serde_json::to_value(status.unwrap()).unwrap();
        assert_eq!(status["devices"].as_array().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn other_sites_cannot_use_the_session() {
        let fixture = serve().await;
        let session = fixture.session().await;
        let ask = |origin: Option<&str>| {
            let request = Client::new()
                .post(format!("http://{}/rcode/web/ticket", fixture.host))
                .header("cookie", &session);
            match origin {
                Some(origin) => request.header("origin", origin),
                None => request,
            }
        };
        // Another port of the same computer gets the same cookies.
        for origin in [
            None,
            Some("null"),
            Some("http://127.0.0.1:1"),
            Some("https://a.b"),
        ] {
            let answer = ask(origin).send().await.unwrap();
            assert_eq!(answer.status(), 403, "{origin:?}");
        }
        // Behind a proxy with HTTPS, which says what the browser asked for.
        let answer = ask(Some("https://code.example.com"))
            .header("x-forwarded-host", "code.example.com")
            .header("x-forwarded-proto", "https")
            .send()
            .await
            .unwrap();
        assert_eq!(answer.status(), 200);
        let cookie = answer.headers()["set-cookie"].to_str().unwrap();
        assert!(cookie.ends_with("; Secure"), "{cookie}");
    }

    #[tokio::test]
    async fn a_device_without_a_window_gets_no_ticket_for_one() {
        let fixture = serve().await;
        let code = fixture.code(CodeFor::Device).await;
        let form = format!(
            "grant_type={}&subject_token={code}&subject_token_type={}",
            remote::TOKEN_EXCHANGE,
            remote::PAIRING_CODE
        );
        let answer = fixture
            .post("/oauth/token")
            .header("content-type", "application/x-www-form-urlencoded")
            .body(form)
            .send()
            .await
            .unwrap();
        let answer: Value = answer.json().await.unwrap();
        let token = answer["access_token"].as_str().unwrap();
        let refused = fixture
            .post("/rcode/web/ticket")
            .header("cookie", format!("rcode_session_rcode-test={token}"))
            .send()
            .await
            .unwrap();
        assert_eq!(refused.status(), 401);
    }

    #[tokio::test]
    async fn a_read_only_device_cannot_open_browser_streams() {
        let fixture = serve().await;
        let code = fixture.code(CodeFor::Computer).await;
        let form = format!(
            "grant_type={}&subject_token={code}&subject_token_type={}&scope=orchestration%3Aread+rcode%3Acomputer",
            remote::TOKEN_EXCHANGE,
            remote::PAIRING_CODE
        );
        let paired: Value = fixture
            .post("/oauth/token")
            .header("content-type", "application/x-www-form-urlencoded")
            .body(form)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        let token = paired["access_token"].as_str().unwrap();
        for suffix in ["", "&preview=true"] {
            let ticket: Value = fixture
                .post("/api/auth/websocket-ticket/rpc")
                .bearer_auth(token)
                .send()
                .await
                .unwrap()
                .json()
                .await
                .unwrap();
            let ticket = ticket["ticket"].as_str().unwrap();
            let refused = connect_async(format!(
                "ws://{}/rcode/host?wsTicket={ticket}{suffix}",
                fixture.host
            ))
            .await;
            assert!(
                matches!(refused, Err(tokio_tungstenite::tungstenite::Error::Http(response)) if response.status() == 401)
            );
        }
    }

    #[tokio::test]
    async fn serves_the_page_at_every_address_it_has_and_nothing_else() {
        let fixture = serve().await;
        for path in ["/", "/chats/1", "/pull-requests/a/b/1"] {
            let answer = fixture
                .get(path)
                .header("accept", "text/html,*/*")
                .send()
                .await
                .unwrap();
            assert_eq!(answer.status(), 200, "{path}");
            assert_eq!(answer.headers()["x-frame-options"], "DENY");
            assert!(answer.text().await.unwrap().contains("rcode-web"));
        }
        let script = fixture.get("/assets/a-1.js").send().await.unwrap();
        assert!(
            script.headers()["cache-control"]
                .to_str()
                .unwrap()
                .contains("immutable")
        );
        assert_eq!(script.text().await.unwrap(), "run()");
        for path in [
            "/assets/gone.js",
            "/api/other",
            "/%2e%2e/secret",
            "/..%2fsecret",
        ] {
            let answer = fixture.get(path).send().await.unwrap();
            assert_eq!(answer.status(), 404, "{path}");
        }
        // What T3 Code's apps ask for is still theirs.
        let environment = fixture.get("/.well-known/t3/environment").send().await;
        assert_eq!(environment.unwrap().status(), 200);
    }
}
