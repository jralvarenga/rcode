//! Calls to the trackers that have no CLI. Each client only talks to one
//! address and follows no redirect, so a key can't end up anywhere else.
use super::NewFile;
use crate::{pictures::read_whole, pull_request_view::SENSITIVE_TEXT};
use reqwest::{
    Method,
    blocking::{
        Client, RequestBuilder,
        multipart::{Form, Part},
    },
    redirect::Policy,
};
use serde_json::Value;
use std::{io::Read, time::Duration};

const TIMEOUT: Duration = Duration::from_secs(30);
/// Sending a file takes as long as the connection needs.
const UPLOAD_TIMEOUT: Duration = Duration::from_secs(300);
const MAX_ANSWER_BYTES: u64 = 16 * 1024 * 1024;

pub(super) enum Auth {
    /// The key as it is, without `Bearer`.
    Key(String),
    Basic {
        user: String,
        password: String,
    },
}

pub(super) struct Http {
    name: &'static str,
    base: String,
    auth: Auth,
    client: Client,
}

impl Http {
    pub(super) fn new(name: &'static str, base: String, auth: Auth) -> Result<Self, String> {
        let client = Client::builder()
            .user_agent("rcode")
            .timeout(TIMEOUT)
            .redirect(Policy::none())
            .https_only(true)
            .build()
            .map_err(|_| format!("{name} couldn't be reached."))?;
        Ok(Self {
            name,
            base,
            auth,
            client,
        })
    }

    pub(super) fn get(&self, path: &str) -> Result<Value, String> {
        self.send(Method::GET, path, None)
    }

    pub(super) fn send(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
    ) -> Result<Value, String> {
        let is_read = method == Method::GET;
        let mut request = self
            .authorized(self.client.request(method, format!("{}{path}", self.base)))
            .header("Accept", "application/json");
        if let Some(body) = body {
            request = request.json(body);
        } else if !is_read {
            // ClickUp wants it even on a change without a body.
            request = request.header("Content-Type", "application/json");
        }
        self.finish(request, is_read)
    }

    /// Sends one file as the form a tracker takes it in, under `field`.
    pub(super) fn upload(&self, path: &str, field: &str, file: &NewFile) -> Result<Value, String> {
        let part = Part::bytes(file.read()?)
            .file_name(file.name.clone())
            .mime_str(&file.mime)
            .map_err(|_| format!("{} couldn't be read.", file.name))?;
        let request = self
            .authorized(self.client.post(format!("{}{path}", self.base)))
            .header("Accept", "application/json")
            // Jira refuses files without it, as it can't tell rcode from a page.
            .header("X-Atlassian-Token", "no-check")
            .timeout(UPLOAD_TIMEOUT)
            .multipart(Form::new().part(field.to_owned(), part));
        self.finish(request, false)
    }

    fn finish(&self, request: RequestBuilder, is_read: bool) -> Result<Value, String> {
        let name = self.name;
        // reqwest's own errors hold the whole address, so they're never shown.
        let response = request.send().map_err(|error| match error.is_timeout() {
            true if is_read => format!("{name} took too long to answer."),
            true => format!("{name} took too long to answer. The change may have been made."),
            false => format!("{name} couldn't be reached. Check your connection."),
        })?;
        let status = response.status().as_u16();
        let mut bytes = Vec::new();
        response
            .take(MAX_ANSWER_BYTES)
            .read_to_end(&mut bytes)
            .map_err(|_| format!("{name} couldn't be read."))?;
        let answer = serde_json::from_slice::<Value>(&bytes).ok();
        if (200..300).contains(&status) {
            // Some changes answer with nothing.
            return match answer {
                Some(answer) => Ok(answer),
                None if bytes.iter().all(u8::is_ascii_whitespace) || !is_read => Ok(Value::Null),
                None => Err(format!("{name} couldn't be read.")),
            };
        }
        Err(refusal(name, status, answer.as_ref()))
    }

    /// Reads a file, such as a picture.
    pub(super) fn read_bytes(&self, path: &str) -> Result<Vec<u8>, String> {
        let name = self.name;
        let response = self
            .authorized(self.client.get(format!("{}{path}", self.base)))
            .send()
            .map_err(|_| format!("{name} couldn't be reached. Check your connection."))?;
        let status = response.status();
        if !status.is_success() {
            return Err(refusal(name, status.as_u16(), None));
        }
        read_whole(response)
    }

    fn authorized(&self, request: RequestBuilder) -> RequestBuilder {
        match &self.auth {
            Auth::Key(key) => request.header("Authorization", key),
            Auth::Basic { user, password } => request.basic_auth(user, Some(password)),
        }
    }
}

/// Says why a call was refused, in the tracker's words when it gives them.
pub(super) fn refusal(name: &str, status: u16, answer: Option<&Value>) -> String {
    match status {
        401 => format!("{name} didn't accept the key. Connect it again in Settings → Accounts."),
        404 => format!("{name} doesn't know that, or this account can't see it."),
        413 => format!("That's larger than {name} takes."),
        429 => format!("{name} asked rcode to slow down. Try again in a minute."),
        _ => match answer.and_then(reason).as_deref().and_then(presentable) {
            Some(reason) => format!("{name} didn't accept that: {reason}."),
            None if status == 403 => format!("This account may not do that on {name}."),
            None => format!("{name} isn't answering right now. Try again in a moment."),
        },
    }
}

/// The message in a tracker's error, wherever it puts it.
fn reason(answer: &Value) -> Option<String> {
    // Linear's GraphQL errors.
    let first = &answer["errors"][0];
    let graphql = first["extensions"]["userPresentableMessage"]
        .as_str()
        .or_else(|| first["message"].as_str());
    // Jira names the fields: `{"errors": {"summary": "is required"}}`.
    let fields = || {
        let fields = answer["errors"].as_object()?;
        let said: Vec<_> = fields.values().filter_map(Value::as_str).collect();
        (!said.is_empty()).then(|| said.join(" "))
    };
    graphql
        .or_else(|| answer["errorMessages"][0].as_str())
        // ClickUp's.
        .or_else(|| answer["err"].as_str())
        .or_else(|| answer["message"].as_str())
        .map(str::to_owned)
        .or_else(fields)
}

/// A tracker's words, short, and only when they don't look like a secret.
fn presentable(reason: &str) -> Option<String> {
    let words = reason.split_whitespace().collect::<Vec<_>>().join(" ");
    let words = words.trim_end_matches('.');
    if words.is_empty() || SENSITIVE_TEXT.is_match(words) {
        return None;
    }
    Some(match words.char_indices().nth(200) {
        Some((end, _)) => format!("{}…", &words[..end]),
        None => words.to_owned(),
    })
}

/// The reason in a GraphQL answer that came with errors, even as a 200.
pub(super) fn graphql_error(name: &str, answer: &Value) -> Option<String> {
    let first = answer["errors"].as_array()?.first()?;
    Some(match first["extensions"]["code"].as_str() {
        Some("AUTHENTICATION_ERROR") => refusal(name, 401, None),
        Some("RATELIMITED") => refusal(name, 429, None),
        _ if first["message"]
            .as_str()
            .is_some_and(|message| message.to_lowercase().contains("not found")) =>
        {
            refusal(name, 404, None)
        }
        _ => refusal(name, 400, Some(answer)),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn says_why_in_each_trackers_words() {
        let said = |answer: Value| refusal("X", 400, Some(&answer));
        assert_eq!(
            said(json!({"err": "Status not found", "ECODE": "ITEM_1"})),
            "X didn't accept that: Status not found."
        );
        assert_eq!(
            said(json!({"errorMessages": [], "errors": {"summary": "Summary is required."}})),
            "X didn't accept that: Summary is required."
        );
        assert_eq!(
            said(
                json!({"errors": [{"message": "m", "extensions": {"userPresentableMessage": "No access."}}]})
            ),
            "X didn't accept that: No access."
        );
    }

    #[test]
    fn never_repeats_what_looks_like_a_secret() {
        let answer = json!({"err": "token: pk_123_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345"});
        assert!(!refusal("X", 400, Some(&answer)).contains("pk_"));
    }

    #[test]
    fn a_rejected_key_leads_to_settings() {
        assert!(refusal("Linear", 401, None).contains("Settings → Accounts"));
        let answer =
            json!({"errors": [{"message": "x", "extensions": {"code": "AUTHENTICATION_ERROR"}}]});
        assert!(
            graphql_error("Linear", &answer)
                .unwrap()
                .contains("Settings → Accounts")
        );
        assert_eq!(graphql_error("Linear", &json!({"data": {}})), None);
    }
}
