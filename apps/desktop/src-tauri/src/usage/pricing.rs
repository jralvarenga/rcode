// Pricing rules adapted from T3 Code, Copyright (c) 2026 T3 Tools Inc.
// SPDX-License-Identifier: MIT. See THIRD_PARTY_NOTICES.

use super::{Provider, Record, Speed};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Serialize;
use serde_json::Value;
use std::{collections::HashMap, fs, path::Path, time::Duration};

const RAW_URL: &str =
    "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";
const API_URL: &str = "https://api.github.com/repos/BerriAI/litellm/contents/model_prices_and_context_window.json?ref=main";
const DAY: Duration = Duration::from_secs(86_400);
/// How soon a failed download is tried again while no rates are known.
const RETRY: Duration = Duration::from_secs(300);

#[derive(Clone, Copy)]
struct Rates {
    input: f64,
    cached: Option<f64>,
    created: f64,
    one_hour: f64,
    output: f64,
}

impl Rates {
    fn read(entry: &Value, suffix: &str, base: Option<Self>, output: Option<f64>) -> Option<Self> {
        let rate = |name: &str| number(&entry[format!("{name}{suffix}")]);
        let input = rate("input_cost_per_token")?;
        let output = rate("output_cost_per_token").or(output)?;
        let adjust = |value: f64| {
            base.filter(|base| base.input > 0.0)
                .map(|base| value / base.input * input)
        };
        let cached = rate("cache_read_input_token_cost").or_else(|| adjust(base?.cached?));
        let created = rate("cache_creation_input_token_cost")
            .or_else(|| adjust(base?.created))
            .unwrap_or(input);
        let one_hour = rate("cache_creation_input_token_cost_above_1hr")
            .or_else(|| adjust(base?.one_hour))
            .unwrap_or(created);
        Some(Self {
            input,
            cached,
            created,
            one_hour,
            output,
        })
    }

    fn scale(self, factor: f64) -> Self {
        Self {
            input: self.input * factor,
            cached: self.cached.map(|rate| rate * factor),
            created: self.created * factor,
            one_hour: self.one_hour * factor,
            output: self.output * factor,
        }
    }
}

#[derive(Clone, Copy)]
struct SpeedRates {
    standard: Rates,
    fast: Option<Rates>,
    ultrafast: Option<Rates>,
}

impl SpeedRates {
    fn read(entry: &Value, suffix: &str, standard: Rates) -> Self {
        let fast = number(&entry["provider_specific_entry"]["fast"])
            .filter(|factor| *factor > 0.0)
            .map(|factor| standard.scale(factor))
            .or_else(|| Rates::read(entry, &format!("{suffix}_priority"), Some(standard), None));
        let ultrafast = Rates::read(entry, &format!("{suffix}_ultrafast"), Some(standard), None);
        Self {
            standard,
            fast,
            ultrafast,
        }
    }

    fn get(self, speed: Speed) -> Option<Rates> {
        match speed {
            Speed::Standard => Some(self.standard),
            Speed::Fast => self.fast,
            Speed::Ultrafast => self.ultrafast,
        }
    }
}

struct ModelRate {
    base: SpeedRates,
    tiers: Vec<(u64, SpeedRates)>,
}

impl ModelRate {
    fn read(entry: &Value) -> Option<Self> {
        let standard = Rates::read(entry, "", None, None)?;
        let base = SpeedRates::read(entry, "", standard);
        let mut tiers = entry
            .as_object()?
            .keys()
            .filter_map(|key| {
                let (threshold, _) = key
                    .strip_prefix("input_cost_per_token_above_")?
                    .split_once("k_tokens")?;
                let tokens = threshold.parse::<u64>().ok()?.checked_mul(1000)?;
                let suffix = format!("_above_{threshold}k_tokens");
                let tier = Rates::read(entry, &suffix, Some(standard), Some(standard.output))
                    .unwrap_or(standard);
                Some((tokens, SpeedRates::read(entry, &suffix, tier)))
            })
            .collect::<Vec<_>>();
        tiers.sort_unstable_by_key(|(threshold, _)| std::cmp::Reverse(*threshold));
        tiers.dedup_by_key(|(threshold, _)| *threshold);
        Some(Self { base, tiers })
    }

    fn select(&self, record: &Record) -> Rates {
        let prompt = record.tokens.total().saturating_sub(record.tokens.output) as f64
            / record.calls.max(1) as f64;
        let tier = self
            .tiers
            .iter()
            .find(|(threshold, _)| prompt > *threshold as f64)
            .map(|(_, tier)| *tier)
            .unwrap_or(self.base);
        tier.get(record.speed)
            .or_else(|| self.base.get(record.speed))
            .unwrap_or(tier.standard)
    }
}

fn number(value: &Value) -> Option<f64> {
    value
        .as_f64()
        .filter(|rate| rate.is_finite() && *rate >= 0.0)
}

#[derive(Default)]
pub struct PriceTable {
    rates: HashMap<String, ModelRate>,
    aliases: HashMap<String, String>,
    bare: HashMap<String, Vec<String>>,
}

impl PriceTable {
    pub(super) fn parse(bytes: &[u8]) -> Option<Self> {
        let document: HashMap<String, Value> = serde_json::from_slice(bytes).ok()?;
        let mut table = Self::default();
        for (model, entry) in document {
            let model = model.trim().to_ascii_lowercase();
            if let Some(rate) = ModelRate::read(&entry) {
                if let Some((_, bare)) = model.split_once('/') {
                    table
                        .bare
                        .entry(bare.into())
                        .or_default()
                        .push(model.clone());
                }
                table.rates.insert(model, rate);
            } else if let Some(target) = entry["alias_of"].as_str() {
                table
                    .aliases
                    .insert(model, target.trim().to_ascii_lowercase());
            }
        }
        (!table.rates.is_empty()).then_some(table)
    }

    fn exact(&self, model: &str) -> Option<&ModelRate> {
        let mut model = model;
        for _ in 0..16 {
            if let Some(rate) = self.rates.get(model) {
                return Some(rate);
            }
            model = self.aliases.get(model)?;
        }
        None
    }

    fn rate(&self, provider: Provider, model: &str) -> Option<&ModelRate> {
        let name = model.split('[').next()?.trim().to_ascii_lowercase();
        let maker = match provider {
            Provider::Openai => "openai",
            Provider::Claude => "anthropic",
            Provider::Grok => "xai",
        };
        if let Some(rate) = self
            .exact(&name)
            .or_else(|| self.exact(&format!("{maker}/{name}")))
        {
            return Some(rate);
        }
        let candidates = self.bare.get(&name)?;
        let mut first_party = candidates.iter().filter(|key| {
            key.split_once('/').is_some_and(|(prefix, _)| {
                [
                    "anthropic",
                    "deepseek",
                    "gemini",
                    "meta",
                    "minimax",
                    "mistral",
                    "moonshot",
                    "openai",
                    "xai",
                    "zai",
                ]
                .contains(&prefix)
            })
        });
        match (
            first_party.next(),
            first_party.next(),
            candidates.as_slice(),
        ) {
            (Some(key), None, _) | (None, None, [key]) => self.rates.get(key),
            _ => None,
        }
    }

    pub fn price(&self, provider: Provider, record: &Record) -> Price {
        let reported = record
            .reported
            .filter(|value| value.is_finite() && *value >= 0.0);
        let Some(rate) = self.rate(provider, &record.model) else {
            return Price {
                usd: reported,
                categories: Cost {
                    unsplit: reported.unwrap_or_default(),
                    ..Cost::default()
                },
                savings: None,
            };
        };
        let rates = rate.select(record);
        let tokens = record.tokens;
        let one_hour = record.one_hour.min(tokens.created);
        let categories = Cost {
            input: tokens.input as f64 * rates.input,
            cached: tokens.cached as f64 * rates.cached.unwrap_or(rates.input),
            created: (tokens.created - one_hour) as f64 * rates.created
                + one_hour as f64 * rates.one_hour,
            output: tokens.output as f64 * rates.output,
            unsplit: 0.0,
        };
        let list = categories.input + categories.cached + categories.created + categories.output;
        let savings = rates
            .cached
            .map(|cached| tokens.cached as f64 * (rates.input - cached));
        let categories = match reported {
            Some(cost) if list > 0.0 => {
                let factor = cost / list;
                Cost {
                    input: categories.input * factor,
                    cached: categories.cached * factor,
                    created: categories.created * factor,
                    output: categories.output * factor,
                    unsplit: 0.0,
                }
            }
            Some(cost) => Cost {
                unsplit: cost,
                ..Cost::default()
            },
            None => categories,
        };
        Price {
            usd: Some(reported.unwrap_or(list)),
            categories,
            savings,
        }
    }
}

pub struct Price {
    pub usd: Option<f64>,
    pub categories: Cost,
    pub savings: Option<f64>,
}

#[derive(Default, Serialize)]
pub struct Cost {
    pub input: f64,
    pub cached: f64,
    pub created: f64,
    pub output: f64,
    pub unsplit: f64,
}

impl Cost {
    pub fn add(&mut self, other: Self) {
        self.input += other.input;
        self.cached += other.cached;
        self.created += other.created;
        self.output += other.output;
        self.unsplit += other.unsplit;
    }
}

#[derive(Default)]
pub struct PriceCache {
    table: PriceTable,
    checked_at: Option<std::time::Instant>,
}

impl PriceCache {
    /// Reuses disk rates across launches, including after a failed refresh.
    /// Without any rates, a failed download is retried after a few minutes
    /// rather than a day, so one offline launch doesn't leave costs unpriced.
    pub fn get(&mut self, directory: &Path) -> &PriceTable {
        if self
            .checked_at
            .is_some_and(|time| time.elapsed() < self.wait())
        {
            return &self.table;
        }
        self.checked_at = Some(std::time::Instant::now());
        let cache = directory.join("litellm-prices.json");
        let attempt = directory.join("litellm-prices-attempt");
        if self.table.rates.is_empty() {
            self.table = fs::read(&cache)
                .ok()
                .and_then(|bytes| PriceTable::parse(&bytes))
                .unwrap_or_default();
        }
        let younger = |file: &Path, wait: Duration| {
            fs::metadata(file)
                .and_then(|meta| meta.modified())
                .ok()
                .is_some_and(|modified| modified.elapsed().is_ok_and(|age| age < wait))
        };
        let recent = younger(&attempt, self.wait())
            || (!self.table.rates.is_empty() && younger(&cache, DAY));
        if !recent {
            let _ = fs::create_dir_all(directory);
            let _ = fs::write(attempt, []);
            if let Some((bytes, table)) = download() {
                let temporary = cache.with_extension("tmp");
                if fs::write(&temporary, bytes).is_ok() {
                    let _ = fs::rename(&temporary, &cache);
                }
                self.table = table;
            }
        }
        &self.table
    }

    fn wait(&self) -> Duration {
        if self.table.rates.is_empty() {
            RETRY
        } else {
            DAY
        }
    }
}

fn download() -> Option<(Vec<u8>, PriceTable)> {
    let client = reqwest::blocking::Client::builder()
        .user_agent("rcode")
        .timeout(Duration::from_secs(6))
        .build()
        .ok()?;
    for url in [RAW_URL, API_URL] {
        let fetched = (|| {
            let response = client
                .get(url)
                .header("Accept", "application/vnd.github.raw+json")
                .send()
                .ok()?
                .error_for_status()
                .ok()?;
            let bytes = response.bytes().ok()?.to_vec();
            if let Some(table) = PriceTable::parse(&bytes) {
                return Some((bytes, table));
            }
            // GitHub can also return the document wrapped in base64.
            let body: Value = serde_json::from_slice(&bytes).ok()?;
            let encoded = body["content"].as_str()?.replace(['\r', '\n'], "");
            let decoded = STANDARD.decode(encoded).ok()?;
            let table = PriceTable::parse(&decoded)?;
            Some((decoded, table))
        })();
        if fetched.is_some() {
            return fetched;
        }
    }
    None
}
