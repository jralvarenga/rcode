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
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::SystemTime,
};

use crate::cli::environment;
use pricing::{Cost, PriceCache};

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

#[derive(Clone, Copy, Default)]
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

#[derive(Clone, Default)]
pub struct Record {
    pub time: i64,
    pub model: String,
    pub session: Option<String>,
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
}

struct CachedFile {
    modified: SystemTime,
    size: u64,
    records: Vec<Record>,
}

impl Scanner {
    fn scan(&mut self, window: &UsageWindow, directory: &Path) -> UsageReport {
        let env = environment::get(false);
        let roots = [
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
        ];
        let cutoff = DateTime::<Utc>::from_timestamp_millis(window.since)
            .and_then(|time| time.checked_sub_signed(TimeDelta::days(1)))
            .map(SystemTime::from)
            .unwrap_or(SystemTime::UNIX_EPOCH);
        let mut deduped = HashMap::new();
        let mut records = Vec::new();
        for (provider, root) in roots {
            visit(&root, provider, cutoff, &mut |path, modified, size| {
                let key = (provider, path);
                let file = self
                    .files
                    .entry(key.clone())
                    .or_insert_with(|| parse_file(provider, &key.1, modified, size));
                if file.modified != modified || file.size != size {
                    *file = parse_file(provider, &key.1, modified, size);
                }
                for record in &file.records {
                    if let Some(id) = &record.dedupe {
                        let saved = deduped
                            .entry((provider, id.clone()))
                            .or_insert_with(|| record.clone());
                        merge_duplicate(saved, record);
                    } else if (window.since..window.until).contains(&record.time) {
                        records.push((provider, record.clone()));
                    }
                }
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
        let buckets = window.buckets();
        if records.is_empty() {
            return UsageReport {
                buckets,
                rows: Vec::new(),
            };
        }

        let prices = self.prices.get(directory);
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
                model,
                totals,
            })
            .collect();
        UsageReport { buckets, rows }
    }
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

fn parse_file(provider: Provider, path: &Path, modified: SystemTime, size: u64) -> CachedFile {
    let records = File::open(path)
        .ok()
        .map(|file| {
            // A line that isn't UTF-8 is read lossily, so it can't end the file early.
            let lines = BufReader::new(file)
                .split(b'\n')
                .map_while(Result::ok)
                .map(|line| String::from_utf8_lossy(&line).into_owned());
            let mut records = transcripts::read(provider, lines);
            for record in &mut records {
                if record.session.as_deref().is_none_or(str::is_empty) {
                    record.session = Some(path.to_string_lossy().into_owned());
                }
            }
            records
        })
        .unwrap_or_default();
    CachedFile {
        modified,
        size,
        records,
    }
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
