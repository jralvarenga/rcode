//! Local, usage-only transcript scanning and pricing.
mod pricing;
mod transcripts;

#[cfg(test)]
mod tests;

use chrono::{DateTime, TimeDelta, Utc};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    fs::{self, File},
    io::{BufRead, BufReader, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::SystemTime,
};

use crate::cli::environment;
use pricing::{Cost, PriceCache};
use transcripts::{Reader, Strings};

#[derive(Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Openai,
    Claude,
    Grok,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
pub struct Tokens {
    /// Input that was neither read from nor written to the cache.
    pub input: u64,
    pub cached: u64,
    pub created: u64,
    pub output: u64,
    /// A subset of output.
    pub reasoning: u64,
}

impl Tokens {
    fn total(self) -> u64 {
        self.input
            .saturating_add(self.cached)
            .saturating_add(self.created)
            .saturating_add(self.output)
    }

    fn combine(&mut self, other: Self, combine: fn(u64, u64) -> u64) {
        self.input = combine(self.input, other.input);
        self.cached = combine(self.cached, other.cached);
        self.created = combine(self.created, other.created);
        self.output = combine(self.output, other.output);
        self.reasoning = combine(self.reasoning, other.reasoning);
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum Speed {
    #[default]
    Standard,
    Fast,
    Ultrafast,
}

impl Speed {
    fn from_tier(tier: &str) -> Self {
        match tier {
            "fast" | "priority" => Self::Fast,
            "ultrafast" => Self::Ultrafast,
            _ => Self::Standard,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Record {
    pub time: i64,
    /// Shared with every other record of the model.
    pub model: Arc<str>,
    /// Shared with every other record of the session.
    pub session: Option<Arc<str>>,
    pub tokens: Tokens,
    pub one_hour: u64,
    pub reported: Option<f64>,
    pub calls: u64,
    pub speed: Speed,
    pub dedupe: Option<String>,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Resolution {
    Hour,
    Day,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageWindow {
    since: i64,
    until: i64,
    resolution: Resolution,
    time_zone: Tz,
}

impl UsageWindow {
    fn validate(&self) -> Result<(), String> {
        let span = self.until.saturating_sub(self.since);
        if !(1..=91 * 86_400_000).contains(&span)
            || self.since < 0
            || self.until > 253_402_300_799_999
            || matches!(self.resolution, Resolution::Hour) && span > 2 * 86_400_000
        {
            return Err("Invalid usage window.".into());
        }
        Ok(())
    }

    fn bucket(&self, time: i64) -> String {
        let local = DateTime::from_timestamp_millis(time)
            .expect("validated usage instant")
            .with_timezone(&self.time_zone);
        let pattern = match self.resolution {
            Resolution::Day => "%Y-%m-%d",
            Resolution::Hour => "%Y-%m-%dT%H:00%:z",
        };
        local.format(pattern).to_string()
    }

    fn buckets(&self) -> Vec<String> {
        // Sampling a minute at a time preserves repeated local hours and short DST buckets.
        let step = match self.resolution {
            Resolution::Hour => 60_000,
            Resolution::Day => 3_600_000,
        };
        let mut keys = Vec::new();
        for time in (self.since..self.until)
            .step_by(step)
            .chain([self.until - 1])
        {
            let key = self.bucket(time);
            if keys.last() != Some(&key) {
                keys.push(key);
            }
        }
        keys
    }
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Totals {
    tokens: Tokens,
    cost_usd: Option<f64>,
    cost: Cost,
    cache_savings_usd: Option<f64>,
    unpriced: bool,
    /// IDs are scoped to this response and carry no transcript identifiers.
    sessions: BTreeSet<usize>,
}

#[derive(Serialize)]
struct UsageRow {
    bucket: String,
    provider: Provider,
    model: String,
    #[serde(flatten)]
    totals: Totals,
}

#[derive(Serialize)]
pub struct UsageReport {
    buckets: Vec<String>,
    rows: Vec<UsageRow>,
}

#[derive(Default)]
pub struct UsageState(Arc<Mutex<Scanner>>);

#[derive(Default)]
struct Scanner {
    files: HashMap<(Provider, PathBuf), CachedFile>,
    prices: PriceCache,
    strings: Strings,
}

/// How much of the start and of the end of what was read is compared again,
/// to tell a file that only grew from one that was written anew. CLIs only
/// append to their transcripts, so a change in the middle alone isn't looked
/// for. The start holds the session's id and settings.
const HEAD: usize = 1024;
const TAIL: usize = 64;

/// What was read of one transcript, so that when it grows only what was added
/// is read.
struct CachedFile {
    modified: SystemTime,
    size: u64,
    identity: Option<(u64, u64)>,
    /// Where the last whole line ends.
    offset: u64,
    /// The first bytes of the file, up to `offset`.
    head: Vec<u8>,
    /// The bytes right before `offset`.
    tail: Vec<u8>,
    /// The reader as it was after the last whole line.
    reader: Reader,
    /// Records of the whole lines.
    records: Vec<Record>,
    /// Records of a last line still being written, read again when it grows.
    unfinished: Vec<Record>,
}

impl CachedFile {
    fn records(&self) -> impl Iterator<Item = &Record> {
        self.records.iter().chain(&self.unfinished)
    }
}

/// Where each provider keeps its transcripts.
type Roots = [(Provider, PathBuf); 3];

fn roots() -> Roots {
    let env = environment::get(false);
    [
        (
            Provider::Openai,
            env.data_home("CODEX_HOME", ".codex").join("sessions"),
        ),
        (
            Provider::Claude,
            env.data_home("CLAUDE_CONFIG_DIR", ".claude")
                .join("projects"),
        ),
        (
            Provider::Grok,
            env.data_home("GROK_HOME", ".grok").join("sessions"),
        ),
    ]
}

impl Scanner {
    fn scan(&mut self, window: &UsageWindow, directory: &Path) -> UsageReport {
        let records = self.gather(window, &roots());
        report(window, &mut self.prices, directory, records)
    }

    /// The records of every transcript under `roots` inside the window,
    /// reading only what was added to a transcript since the last scan.
    fn gather(&mut self, window: &UsageWindow, roots: &Roots) -> Vec<(Provider, Record)> {
        let cutoff = DateTime::<Utc>::from_timestamp_millis(window.since)
            .and_then(|time| time.checked_sub_signed(TimeDelta::days(1)))
            .map(SystemTime::from)
            .unwrap_or(SystemTime::UNIX_EPOCH);
        let mut deduped = HashMap::new();
        let mut records = Vec::new();
        for (provider, root) in roots {
            let provider = *provider;
            visit(root, provider, cutoff, &mut |path, modified, size| {
                let key = (provider, path);
                let earlier = self.files.remove(&key);
                let file = read_file(provider, &key.1, modified, size, earlier, &mut self.strings);
                for record in file.records() {
                    if let Some(id) = &record.dedupe {
                        let saved = deduped
                            .entry((provider, id.clone()))
                            .or_insert_with(|| record.clone());
                        merge_duplicate(saved, record);
                    } else if (window.since..window.until).contains(&record.time) {
                        records.push((provider, record.clone()));
                    }
                }
                self.files.insert(key, file);
            });
        }
        records.extend(
            deduped
                .into_iter()
                .map(|((provider, _), record)| (provider, record)),
        );
        records.retain(|(_, record)| {
            (window.since..window.until).contains(&record.time) && record.tokens.total() > 0
        });
        // Keep enough metadata for any supported window without retaining deleted files.
        let oldest = SystemTime::now() - std::time::Duration::from_secs(92 * 86_400);
        self.files
            .retain(|(_, path), file| file.modified >= oldest && path.is_file());
        self.strings.forget_unused();
        records
    }
}

/// Adds the records up by bucket, provider and model, and prices them.
fn report(
    window: &UsageWindow,
    prices: &mut PriceCache,
    directory: &Path,
    records: Vec<(Provider, Record)>,
) -> UsageReport {
    let buckets = window.buckets();
    if records.is_empty() {
        return UsageReport {
            buckets,
            rows: Vec::new(),
        };
    }

    let prices = prices.get(directory);
    let mut rows = BTreeMap::<_, Totals>::new();
    let mut sessions = HashMap::new();
    for (provider, record) in records {
        let bucket = window.bucket(record.time);
        let price = prices.price(provider, &record);
        let total = rows.entry((bucket, provider, record.model)).or_default();
        let next = sessions.len();
        if let Some(session) = record.session {
            total
                .sessions
                .insert(*sessions.entry((provider, session)).or_insert(next));
        }
        total.tokens.combine(record.tokens, u64::saturating_add);
        if let Some(cost) = price.usd {
            *total.cost_usd.get_or_insert(0.0) += cost;
        } else {
            total.unpriced = true;
        }
        total.cost.add(price.categories);
        if let Some(savings) = price.savings {
            *total.cache_savings_usd.get_or_insert(0.0) += savings;
        }
    }
    let rows = rows
        .into_iter()
        .map(|((bucket, provider, model), totals)| UsageRow {
            bucket,
            provider,
            model: model.to_string(),
            totals,
        })
        .collect();
    UsageReport { buckets, rows }
}

fn merge_duplicate(saved: &mut Record, record: &Record) {
    saved.tokens.combine(record.tokens, u64::max);
    saved.calls = saved.calls.max(record.calls);
    saved.time = saved.time.min(record.time);
    saved.one_hour = saved.one_hour.max(record.one_hour);
    saved.reported = match (saved.reported, record.reported) {
        (Some(a), Some(b)) => Some(a.max(b)),
        (a, b) => a.or(b),
    };
}

fn visit(
    root: &Path,
    provider: Provider,
    cutoff: SystemTime,
    file: &mut impl FnMut(PathBuf, SystemTime, u64),
) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        let path = entry.path();
        if kind.is_dir() {
            visit(&path, provider, cutoff, file);
            continue;
        }
        let matches = match provider {
            Provider::Grok => entry.file_name() == "updates.jsonl",
            _ => path
                .extension()
                .is_some_and(|extension| extension == "jsonl"),
        };
        if kind.is_file()
            && matches
            && let Ok(metadata) = entry.metadata()
            && let Ok(modified) = metadata.modified()
            && modified >= cutoff
        {
            file(path, modified, metadata.len());
        }
    }
}

/// The file's device and inode, which a file written anew under the same name
/// doesn't keep.
#[cfg(unix)]
fn identity(metadata: &fs::Metadata) -> Option<(u64, u64)> {
    use std::os::unix::fs::MetadataExt;
    Some((metadata.dev(), metadata.ino()))
}

#[cfg(not(unix))]
fn identity(_: &fs::Metadata) -> Option<(u64, u64)> {
    None
}

/// Reads a transcript's records, going on from where `earlier` stopped when
/// the file only grew since, and from the start when it shrank, was written
/// anew or changed without growing.
fn read_file(
    provider: Provider,
    path: &Path,
    modified: SystemTime,
    size: u64,
    earlier: Option<CachedFile>,
    strings: &mut Strings,
) -> CachedFile {
    if let Some(file) = &earlier
        && file.modified == modified
        && file.size == size
    {
        return earlier.expect("checked above");
    }
    let Ok(mut opened) = File::open(path) else {
        return CachedFile {
            modified,
            size,
            identity: None,
            offset: 0,
            head: Vec::new(),
            tail: Vec::new(),
            reader: Reader::new(provider),
            records: Vec::new(),
            unfinished: Vec::new(),
        };
    };
    let identity = opened.metadata().ok().as_ref().and_then(identity);
    let mut file = earlier
        .filter(|file| {
            file.identity == identity
                && size > file.size
                && has_at(&mut opened, 0, &file.head)
                && has_at(
                    &mut opened,
                    file.offset - file.tail.len() as u64,
                    &file.tail,
                )
        })
        .unwrap_or_else(|| CachedFile {
            modified,
            size,
            identity,
            offset: 0,
            head: Vec::new(),
            tail: Vec::new(),
            reader: Reader::new(provider),
            records: Vec::new(),
            unfinished: Vec::new(),
        });
    file.modified = modified;
    file.size = size;
    file.identity = identity;
    file.unfinished.clear();
    if opened.seek(SeekFrom::Start(file.offset)).is_err() {
        return file;
    }
    let mut lines = BufReader::new(opened);
    let mut line = Vec::new();
    let mut tail = std::mem::take(&mut file.tail);
    let mut session = None;
    loop {
        line.clear();
        match lines.read_until(b'\n', &mut line) {
            Ok(0) | Err(_) => break,
            Ok(read) => {
                let whole = line.last() == Some(&b'\n');
                // A line that isn't UTF-8 is read lossily, so it can't end the file early.
                let text = String::from_utf8_lossy(if whole { &line[..read - 1] } else { &line });
                if whole {
                    let from = file.records.len();
                    file.reader.line(&text, strings, &mut file.records);
                    fill_sessions(&mut file.records[from..], &mut session, strings, path);
                    file.offset += read as u64;
                    keep_tail(&mut tail, &line);
                    let room = HEAD.saturating_sub(file.head.len()).min(line.len());
                    file.head.extend_from_slice(&line[..room]);
                } else {
                    let mut reader = file.reader.clone();
                    reader.line(&text, strings, &mut file.unfinished);
                    fill_sessions(&mut file.unfinished, &mut session, strings, path);
                }
            }
        }
    }
    file.tail = tail;
    file
}

/// Gives records whose transcript names no session the file's path instead.
fn fill_sessions(
    records: &mut [Record],
    session: &mut Option<Arc<str>>,
    strings: &mut Strings,
    path: &Path,
) {
    for record in records {
        if record.session.as_deref().is_none_or(str::is_empty) {
            record.session = Some(
                session
                    .get_or_insert_with(|| strings.get(&path.to_string_lossy()))
                    .clone(),
            );
        }
    }
}

/// Keeps the last `TAIL` bytes of what was read.
fn keep_tail(tail: &mut Vec<u8>, line: &[u8]) {
    tail.extend_from_slice(&line[line.len().saturating_sub(TAIL)..]);
    let extra = tail.len().saturating_sub(TAIL);
    tail.drain(..extra);
}

/// Whether the file still has `bytes` at `start`.
fn has_at(file: &mut File, start: u64, bytes: &[u8]) -> bool {
    let mut found = vec![0; bytes.len()];
    file.seek(SeekFrom::Start(start)).is_ok()
        && file.read_exact(&mut found).is_ok()
        && found == bytes
}

/// Reads locally recorded CLI usage without starting agents.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn token_usage(
    app: crate::app::AppHandle,
    state: crate::app::State<'_, UsageState>,
    window: UsageWindow,
) -> Result<UsageReport, String> {
    window.validate()?;
    let state = Arc::clone(&state.0);
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("usage");
    crate::app::async_runtime::spawn_blocking(move || {
        let mut scanner = state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        Ok(scanner.scan(&window, &directory))
    })
    .await
    .map_err(|_| "Usage scan failed.")?
}
