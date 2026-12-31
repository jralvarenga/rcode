// Usage readers adapted from T3 Code, Copyright (c) 2026 T3 Tools Inc.
// SPDX-License-Identifier: MIT. See THIRD_PARTY_NOTICES.

use super::{Provider, Record, Speed, Tokens};
use chrono::DateTime;
use serde::Deserialize;
use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
};

/// One copy of each model name and session id, shared by every record that
/// has it, instead of a copy per record.
#[derive(Default)]
pub struct Strings(HashSet<Arc<str>>);

impl Strings {
    pub fn get(&mut self, text: &str) -> Arc<str> {
        if let Some(known) = self.0.get(text) {
            return Arc::clone(known);
        }
        let shared: Arc<str> = text.into();
        self.0.insert(Arc::clone(&shared));
        shared
    }

    /// Forgets what no record has anymore.
    pub fn forget_unused(&mut self) {
        self.0.retain(|text| Arc::strong_count(text) > 1);
    }

    #[cfg(test)]
    pub fn len(&self) -> usize {
        self.0.len()
    }
}

fn timestamp(value: &str) -> Option<i64> {
    DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|time| time.timestamp_millis())
}

/// Reads a whole transcript at once.
#[cfg(test)]
pub fn read(provider: Provider, lines: impl Iterator<Item = String>) -> Vec<Record> {
    let mut reader = Reader::new(provider);
    let mut strings = Strings::default();
    let mut records = Vec::new();
    for line in lines {
        reader.line(&line, &mut strings, &mut records);
    }
    records
}

/// Turns a transcript's lines into records one at a time, keeping what it
/// learned from earlier lines, so a file that grows is read from where it was
/// left instead of from the start.
#[derive(Clone)]
pub struct Reader {
    provider: Provider,
    codex: CodexState,
}

impl Reader {
    pub fn new(provider: Provider) -> Self {
        Self {
            provider,
            codex: CodexState::default(),
        }
    }

    /// Serde skips every field outside these usage projections, including
    /// message bodies.
    pub fn line(&mut self, line: &str, strings: &mut Strings, records: &mut Vec<Record>) {
        let codex = &mut self.codex;
        match self.provider {
            Provider::Openai
                if [
                    "\"token_count\"",
                    "\"turn_context\"",
                    "\"session_meta\"",
                    "\"thread_settings_applied\"",
                    "\"token_usage_record\"",
                ]
                .iter()
                .any(|marker| line.contains(marker)) =>
            {
                if let Ok(event) = serde_json::from_str(line) {
                    codex.read(event, strings, records);
                }
            }
            Provider::Claude if line.contains("\"usage\"") => {
                if let Ok(event) = serde_json::from_str::<ClaudeEvent>(line) {
                    records.extend(event.records(strings));
                }
            }
            Provider::Grok if line.contains("\"turn_completed\"") => {
                if let Ok(event) = serde_json::from_str::<GrokEvent>(line) {
                    records.extend(event.records(strings));
                }
            }
            _ => {}
        }
    }
}

#[derive(Default, Clone, Copy, Deserialize, PartialEq)]
#[serde(default)]
struct CodexTokens {
    input_tokens: u64,
    cached_input_tokens: u64,
    cache_write_input_tokens: u64,
    output_tokens: u64,
    reasoning_output_tokens: u64,
    total_tokens: Option<u64>,
}

impl CodexTokens {
    fn tokens(self, request: bool) -> Option<Tokens> {
        let input = self
            .input_tokens
            .checked_sub(self.cached_input_tokens)?
            .checked_sub(self.cache_write_input_tokens)?;
        let total = self.input_tokens.checked_add(self.output_tokens)?;
        if self
            .total_tokens
            .is_some_and(|reported| reported < total || request && reported != total)
            || self.reasoning_output_tokens > self.output_tokens
        {
            return None;
        }
        Some(Tokens {
            input,
            cached: self.cached_input_tokens,
            created: self.cache_write_input_tokens,
            output: self.output_tokens,
            reasoning: self.reasoning_output_tokens,
        })
    }
}

fn checked_delta(current: Tokens, previous: Tokens) -> Option<Tokens> {
    let delta = Tokens {
        input: current.input.checked_sub(previous.input)?,
        cached: current.cached.checked_sub(previous.cached)?,
        created: current.created.checked_sub(previous.created)?,
        output: current.output.checked_sub(previous.output)?,
        reasoning: current.reasoning.checked_sub(previous.reasoning)?,
    };
    (delta.reasoning <= delta.output).then_some(delta)
}

#[derive(Deserialize)]
struct CodexEvent {
    #[serde(rename = "type")]
    kind: String,
    timestamp: String,
    payload: CodexPayload,
}

#[derive(Deserialize)]
struct CodexPayload {
    #[serde(rename = "type")]
    kind: Option<String>,
    id: Option<String>,
    session_id: Option<String>,
    model: Option<String>,
    info: Option<CodexInfo>,
    thread_settings: Option<CodexSettings>,
    service_tier: Option<String>,
    forked_from_id: Option<String>,
    source: Option<CodexSource>,
    usage: Option<CodexTokens>,
    response_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum CodexSource {
    Object { subagent: Option<CodexSubagent> },
    Other(serde::de::IgnoredAny),
}

#[derive(Deserialize)]
struct CodexSubagent {
    thread_spawn: Option<CodexSpawn>,
}

#[derive(Deserialize)]
struct CodexSpawn {
    parent_thread_id: Option<String>,
}

#[derive(Deserialize)]
struct CodexSettings {
    service_tier: Option<String>,
}

#[derive(Deserialize)]
struct CodexInfo {
    last_token_usage: Option<CodexTokens>,
    total_token_usage: Option<CodexTokens>,
}

#[derive(Clone, Default)]
struct CodexState {
    session: Option<Arc<str>>,
    saw_meta: bool,
    model: Arc<str>,
    speed: Speed,
    snapshot: Option<(i64, Tokens)>,
    last: Option<Tokens>,
    sequence_start: Option<(i64, Tokens)>,
    pending: Vec<Record>,
    fork_anchor: Option<i64>,
    has_request_ledger: bool,
}

impl CodexState {
    fn read(&mut self, event: CodexEvent, strings: &mut Strings, records: &mut Vec<Record>) {
        let Some(time) = timestamp(&event.timestamp) else {
            return;
        };
        let payload = event.payload;
        match event.kind.as_str() {
            "session_meta" => {
                if !self.saw_meta {
                    self.saw_meta = true;
                    self.session = payload
                        .id
                        .or(payload.session_id)
                        .map(|session| strings.get(&session));
                    let spawned = matches!(
                        payload.source,
                        Some(CodexSource::Object {
                            subagent: Some(CodexSubagent {
                                thread_spawn: Some(CodexSpawn {
                                    parent_thread_id: Some(_)
                                })
                            })
                        })
                    );
                    if payload.forked_from_id.is_some() || spawned {
                        self.fork_anchor = Some(time);
                    }
                }
                return;
            }
            "turn_context" => {
                self.has_request_ledger = false;
                if let Some(model) = payload.model {
                    self.model = strings.get(&model);
                }
                if let Some(tier) = payload.service_tier.as_deref() {
                    self.speed = Speed::from_tier(tier);
                }
                return;
            }
            _ => {}
        }
        if payload.kind.as_deref() == Some("thread_settings_applied") {
            if let Some(settings) = payload.thread_settings {
                self.speed = Speed::from_tier(settings.service_tier.as_deref().unwrap_or_default());
            }
            return;
        }

        let snapshot = payload
            .info
            .as_ref()
            .and_then(|info| info.total_token_usage)
            .and_then(|tokens| tokens.tokens(false));
        if let Some(anchor) = self.fork_anchor {
            if time - anchor < 1000 {
                self.fork_anchor = Some(time);
                self.snapshot = snapshot.map(|value| (time, value)).or(self.snapshot);
                return;
            }
            self.fork_anchor = None;
            self.last = None;
        }
        if self.model.is_empty() {
            return;
        }
        if event.kind == "token_usage_record" {
            if let Some(tokens) = payload.usage.and_then(|usage| usage.tokens(true)) {
                self.read_ledger(time, payload.response_id, tokens, records);
            }
        } else if payload.kind.as_deref() == Some("token_count")
            && let Some(info) = payload.info
        {
            if info.total_token_usage.is_some() && snapshot.is_none() {
                return;
            }
            self.read_snapshot(
                time,
                info.last_token_usage.and_then(|usage| usage.tokens(true)),
                snapshot,
                records,
            );
        }
    }

    fn record(&self, time: i64, tokens: Tokens) -> Record {
        Record {
            time,
            model: self.model.clone(),
            session: self.session.clone(),
            tokens,
            speed: self.speed,
            ..Record::default()
        }
    }

    fn read_ledger(
        &mut self,
        time: i64,
        response: Option<String>,
        tokens: Tokens,
        records: &mut Vec<Record>,
    ) {
        let mut record = self.record(time, tokens);
        let Some(response) = response.filter(|id| !id.is_empty()) else {
            self.has_request_ledger = false;
            self.pending.push(record);
            return;
        };
        record.dedupe = Some(format!(
            "{}:{response}",
            self.session.as_deref().unwrap_or_default()
        ));
        self.has_request_ledger = true;
        let mut baseline = self.snapshot.map(|(_, counts)| counts).unwrap_or_default();
        for request in self.pending.drain(..) {
            baseline.combine(request.tokens, u64::saturating_add);
            records.push(request);
        }
        baseline.combine(record.tokens, u64::saturating_add);
        self.snapshot = Some((time, baseline));
        records.push(record);
    }

    fn read_snapshot(
        &mut self,
        time: i64,
        last: Option<Tokens>,
        snapshot: Option<Tokens>,
        records: &mut Vec<Record>,
    ) {
        let previous = self.snapshot;
        if let Some(value) = snapshot {
            if previous.is_some_and(|(at, counts)| time < at || value == counts) {
                self.pending.clear();
                return;
            }
            if value.total() == 0 {
                self.sequence_start = None;
            }
            self.snapshot = Some((time, value));
        }
        if self.has_request_ledger {
            self.pending.clear();
            return;
        }
        let Some(last) = last.filter(|tokens| tokens.total() > 0) else {
            self.last = None;
            self.pending.clear();
            return;
        };
        let pending = std::mem::take(&mut self.pending);
        if let Some(value) = snapshot {
            if value == last {
                // A resume can start fresh. Only suppress an exact replay of the sequence start.
                if self.sequence_start == Some((time, last)) {
                    self.snapshot = previous;
                    return;
                }
                self.sequence_start = Some((time, last));
            } else if let Some((at, counts)) = previous {
                match checked_delta(value, counts) {
                    Some(delta) if delta == last => {}
                    Some(delta) => {
                        // Anonymous ledger entries count only when they explain the whole gap.
                        let mut explained = Tokens::default();
                        for request in &pending {
                            explained.combine(request.tokens, u64::saturating_add);
                        }
                        let Some((final_request, earlier)) = pending.split_last() else {
                            return;
                        };
                        let Some(remainder) = checked_delta(final_request.tokens, last) else {
                            return;
                        };
                        if delta != explained {
                            return;
                        }
                        records.extend_from_slice(earlier);
                        if remainder.total() > 0 {
                            records.push(Record {
                                tokens: remainder,
                                ..final_request.clone()
                            });
                        }
                    }
                    None if time > at && checked_delta(value, last).is_some() => {}
                    None => {
                        self.snapshot = previous;
                        return;
                    }
                }
            } else if checked_delta(value, last).is_none() {
                return;
            }
        } else {
            if self.last == Some(last) {
                return;
            }
            let mut baseline = previous.map(|(_, counts)| counts).unwrap_or_default();
            baseline.combine(last, u64::saturating_add);
            self.snapshot = Some((time, baseline));
        }
        self.last = Some(last);
        records.push(self.record(time, last));
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClaudeEvent {
    #[serde(rename = "type")]
    kind: String,
    timestamp: String,
    request_id: Option<String>,
    session_id: Option<String>,
    #[serde(rename = "costUSD")]
    cost: Option<f64>,
    message: ClaudeMessage,
}

#[derive(Deserialize)]
struct ClaudeMessage {
    id: Option<String>,
    model: String,
    usage: ClaudeUsage,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct ClaudeUsage {
    input_tokens: u64,
    cache_read_input_tokens: u64,
    cache_creation_input_tokens: u64,
    output_tokens: u64,
    output_tokens_details: Option<ClaudeOutput>,
    cache_creation: Option<ClaudeCache>,
    speed: Option<String>,
    iterations: Vec<ClaudeIteration>,
}

#[derive(Deserialize)]
struct ClaudeOutput {
    thinking_tokens: Option<u64>,
}

#[derive(Deserialize)]
struct ClaudeCache {
    ephemeral_1h_input_tokens: Option<u64>,
}

#[derive(Deserialize)]
struct ClaudeIteration {
    #[serde(rename = "type")]
    kind: String,
    model: Option<String>,
    #[serde(flatten)]
    usage: ClaudeUsage,
}

impl ClaudeUsage {
    fn apply(self, record: &mut Record) {
        record.tokens = Tokens {
            input: self.input_tokens,
            cached: self.cache_read_input_tokens,
            created: self.cache_creation_input_tokens,
            output: self.output_tokens,
            reasoning: self
                .output_tokens_details
                .and_then(|output| output.thinking_tokens)
                .unwrap_or_default()
                .min(self.output_tokens),
        };
        record.one_hour = self
            .cache_creation
            .and_then(|cache| cache.ephemeral_1h_input_tokens)
            .unwrap_or_default()
            .min(self.cache_creation_input_tokens);
    }
}

impl ClaudeEvent {
    fn records(self, strings: &mut Strings) -> Vec<Record> {
        let Some(time) = timestamp(&self.timestamp) else {
            return Vec::new();
        };
        if self.kind != "assistant" || !claude_model(&self.message.model) {
            return Vec::new();
        }
        let dedupe = (self.message.id.is_some() || self.request_id.is_some()).then(|| {
            format!(
                "{}:{}",
                self.message.id.unwrap_or_default(),
                self.request_id.unwrap_or_default()
            )
        });
        let mut usage = self.message.usage;
        let iterations = std::mem::take(&mut usage.iterations);
        let speed = Speed::from_tier(usage.speed.as_deref().unwrap_or_default());
        let mut executor = Record {
            time,
            model: strings.get(&self.message.model),
            session: self.session_id.map(|session| strings.get(&session)),
            dedupe,
            speed,
            reported: self.cost,
            ..Record::default()
        };
        usage.apply(&mut executor);
        let mut records = Vec::new();
        for (index, iteration) in iterations.into_iter().enumerate() {
            if iteration.kind != "advisor_message" {
                continue;
            }
            if let Some(model) = iteration.model.filter(|model| claude_model(model)) {
                let mut advisor = Record {
                    model: strings.get(&model),
                    dedupe: executor
                        .dedupe
                        .as_ref()
                        .map(|key| format!("{key}:advisor:{index}")),
                    reported: None,
                    ..executor.clone()
                };
                iteration.usage.apply(&mut advisor);
                records.push(advisor);
            }
        }
        records.push(executor);
        records
    }
}

fn claude_model(model: &str) -> bool {
    !model.is_empty() && model != "<synthetic>"
}

#[derive(Deserialize)]
struct GrokEvent {
    timestamp: Option<f64>,
    params: GrokParams,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GrokParams {
    session_id: Option<String>,
    #[serde(rename = "_meta")]
    meta: Option<GrokMeta>,
    update: GrokUpdate,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GrokMeta {
    agent_timestamp_ms: Option<i64>,
}

#[derive(Deserialize)]
struct GrokUpdate {
    #[serde(rename = "sessionUpdate")]
    kind: String,
    prompt_id: Option<String>,
    usage: GrokUsage,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GrokUsage {
    #[serde(flatten)]
    total: GrokTotals,
    #[serde(default)]
    model_usage: HashMap<String, GrokTotals>,
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct GrokTotals {
    input_tokens: u64,
    output_tokens: u64,
    cached_read_tokens: u64,
    cache_creation_tokens: u64,
    reasoning_tokens: u64,
    model_calls: u64,
    cost_usd_ticks: Option<f64>,
}

impl GrokTotals {
    fn tokens(&self) -> Tokens {
        Tokens {
            input: self
                .input_tokens
                .saturating_sub(self.cached_read_tokens)
                .saturating_sub(self.cache_creation_tokens),
            cached: self.cached_read_tokens,
            created: self.cache_creation_tokens,
            output: self.output_tokens,
            reasoning: self.reasoning_tokens.min(self.output_tokens),
        }
    }

    fn cost(&self) -> Option<f64> {
        self.cost_usd_ticks
            .filter(|ticks| ticks.is_finite() && *ticks >= 0.0)
            .map(|ticks| ticks / 10_000_000_000.0)
    }
}

impl GrokEvent {
    fn records(self, strings: &mut Strings) -> Vec<Record> {
        let update = self.params.update;
        if update.kind != "turn_completed" {
            return Vec::new();
        }
        let time = self
            .params
            .meta
            .and_then(|meta| meta.agent_timestamp_ms)
            .or_else(|| {
                self.timestamp.map(|time| {
                    if time > 1e12 {
                        time as i64
                    } else {
                        (time * 1000.0) as i64
                    }
                })
            });
        let Some(time) = time else { return Vec::new() };
        let usage = update.usage;
        let mut models = usage.model_usage;
        models.retain(|model, totals| !model.is_empty() && totals.tokens().total() > 0);
        let spent: f64 = models.values().filter_map(GrokTotals::cost).sum();
        let unticked: f64 = models
            .values()
            .filter(|totals| totals.cost().is_none())
            .map(|totals| totals.tokens().total() as f64)
            .sum();
        let remaining = usage.total.cost().map(|cost| (cost - spent).max(0.0));
        let calls = usage.total.model_calls;
        if models.is_empty() {
            models.insert("grok".into(), usage.total);
        }
        let single_model = models.len() == 1;
        let session = self
            .params
            .session_id
            .as_deref()
            .map(|session| strings.get(session));
        models
            .into_iter()
            .map(|(model, totals)| {
                let tokens = totals.tokens();
                let reported = totals.cost().or_else(|| {
                    remaining
                        .filter(|_| unticked > 0.0)
                        .map(|amount| amount * tokens.total() as f64 / unticked)
                });
                let dedupe = update.prompt_id.as_ref().map(|prompt| {
                    format!(
                        "{}:{prompt}:{time}:{model}",
                        self.params.session_id.as_deref().unwrap_or_default()
                    )
                });
                Record {
                    time,
                    model: strings.get(&model),
                    session: session.clone(),
                    tokens,
                    reported,
                    calls: if totals.model_calls == 0 && single_model {
                        calls
                    } else {
                        totals.model_calls
                    },
                    dedupe,
                    ..Record::default()
                }
            })
            .collect()
    }
}
