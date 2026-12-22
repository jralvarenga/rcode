use super::*;

fn time(raw: &str) -> i64 {
    DateTime::parse_from_rfc3339(raw)
        .unwrap()
        .timestamp_millis()
}

fn read(provider: Provider, input: &str) -> Vec<Record> {
    transcripts::read(provider, input.lines().map(str::to_owned))
}

#[test]
fn codex_counts_requests_and_ignores_repeated_snapshots() {
    let records = read(
        Provider::Openai,
        r#"
{"type":"session_meta","timestamp":"2026-12-01T00:00:00Z","payload":{"id":"one","source":"cli"}}
{"type":"turn_context","timestamp":"2026-12-01T00:00:01Z","payload":{"model":"gpt-test"}}
{"type":"event_msg","timestamp":"2026-12-01T00:00:02Z","payload":{"type":"thread_settings_applied","thread_settings":{"service_tier":"priority"}}}
{"type":"event_msg","timestamp":"2026-12-01T00:00:03Z","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":20,"cached_input_tokens":7,"cache_write_input_tokens":2,"output_tokens":4,"reasoning_output_tokens":2},"total_token_usage":{"input_tokens":20,"cached_input_tokens":7,"cache_write_input_tokens":2,"output_tokens":4,"reasoning_output_tokens":2}}}}
{"type":"event_msg","timestamp":"2026-12-01T00:00:04Z","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":20,"cached_input_tokens":7,"cache_write_input_tokens":2,"output_tokens":4,"reasoning_output_tokens":2},"total_token_usage":{"input_tokens":20,"cached_input_tokens":7,"cache_write_input_tokens":2,"output_tokens":4,"reasoning_output_tokens":2}}}}
"#,
    );
    assert_eq!(records.len(), 1);
    assert_eq!(records[0].session.as_deref(), Some("one"));
    assert_eq!(records[0].model, "gpt-test");
    assert!(matches!(records[0].speed, Speed::Fast));
    assert_eq!(
        records[0].tokens,
        Tokens {
            input: 11,
            cached: 7,
            created: 2,
            output: 4,
            reasoning: 2
        }
    );
}

#[test]
fn claude_deduplicates_content_blocks_using_each_channels_maximum() {
    let records = read(
        Provider::Claude,
        r#"
{"type":"assistant","sessionId":"one","requestId":"req","timestamp":"2026-12-01T01:00:00Z","message":{"id":"msg","model":"claude-test","content":[{"type":"text","text":"ignored"}],"usage":{"input_tokens":5,"cache_read_input_tokens":7,"cache_creation_input_tokens":20,"cache_creation":{"ephemeral_1h_input_tokens":11},"output_tokens":1}}}
{"type":"assistant","sessionId":"one","requestId":"req","timestamp":"2026-12-01T01:00:01Z","message":{"id":"msg","model":"claude-test","usage":{"input_tokens":2,"output_tokens":13,"output_tokens_details":{"thinking_tokens":3}}}}
{"type":"assistant","sessionId":"one","requestId":"other","timestamp":"2026-12-01T01:00:01Z","message":{"id":"msg","model":"claude-test","usage":{"output_tokens":4}}}
{"type":"assistant","timestamp":"2026-12-01T01:00:01Z","message":{"model":"<synthetic>","usage":{"output_tokens":80}}}
"#,
    );
    assert_eq!(records.len(), 3);
    assert_eq!(records[0].dedupe, records[1].dedupe);
    assert_ne!(records[0].dedupe, records[2].dedupe);
    let mut merged = records[0].clone();
    merge_duplicate(&mut merged, &records[1]);
    assert_eq!(merged.one_hour, 11);
    assert_eq!(
        merged.tokens,
        Tokens {
            input: 5,
            cached: 7,
            created: 20,
            output: 13,
            reasoning: 3
        }
    );
}

#[test]
fn grok_allocates_reported_turn_cost_between_models() {
    let mut records = read(
        Provider::Grok,
        r#"
{"timestamp":1796083200,"params":{"sessionId":"one","_meta":{"agentTimestampMs":1796083200000},"update":{"sessionUpdate":"turn_completed","prompt_id":"one","usage":{"costUsdTicks":10000000000,"modelUsage":{"grok-one":{"inputTokens":10,"cachedReadTokens":6,"outputTokens":5,"reasoningTokens":2,"costUsdTicks":2500000000},"grok-two":{"inputTokens":5,"outputTokens":1}}}}}}
"#,
    );
    records.sort_by(|a, b| a.model.cmp(&b.model));
    assert_eq!(records.len(), 2);
    assert_eq!(records[0].time, 1796083200000);
    assert_eq!(
        records[0].tokens,
        Tokens {
            input: 4,
            cached: 6,
            output: 5,
            reasoning: 2,
            ..Tokens::default()
        }
    );
    assert_eq!(records[0].reported, Some(0.25));
    assert_eq!(records[1].reported, Some(0.75));
}

#[test]
fn prices_tiers_fast_rates_and_one_hour_cache_writes() {
    let table = pricing::PriceTable::parse(
        br#"{
        "anthropic/test": {
            "input_cost_per_token": 0.01,
            "output_cost_per_token": 0.03,
            "cache_read_input_token_cost": 0.001,
            "cache_creation_input_token_cost": 0.02,
            "cache_creation_input_token_cost_above_1hr": 0.04,
            "input_cost_per_token_above_1k_tokens": 0.02,
            "provider_specific_entry": {"fast": 2}
        }
    }"#,
    )
    .unwrap();
    let record = Record {
        model: "test".into(),
        tokens: Tokens {
            input: 1000,
            cached: 10,
            created: 5,
            output: 20,
            reasoning: 9,
        },
        one_hour: 2,
        speed: Speed::Fast,
        ..Record::default()
    };
    let price = table.price(Provider::Claude, &record);
    // The tier scales missing cache rates with input. Fast doubles every rate.
    assert!((price.usd.unwrap() - 41.8).abs() < 1e-8);
    assert!((price.savings.unwrap() - 0.36).abs() < 1e-8);
    let unpriced = table.price(
        Provider::Claude,
        &Record {
            model: "unknown".into(),
            ..record
        },
    );
    assert!(unpriced.usd.is_none());
}

#[test]
fn buckets_by_local_day_and_keeps_repeated_hours_distinct() {
    let mut window = UsageWindow {
        since: time("2026-11-01T04:30:00Z"),
        until: time("2026-11-01T07:30:00Z"),
        resolution: Resolution::Hour,
        time_zone: chrono_tz::America::New_York,
    };
    assert_eq!(
        window.buckets(),
        [
            "2026-11-01T00:00-04:00",
            "2026-11-01T01:00-04:00",
            "2026-11-01T01:00-05:00",
            "2026-11-01T02:00-05:00",
        ]
    );
    window.resolution = Resolution::Day;
    assert_eq!(window.bucket(time("2026-11-02T01:00:00Z")), "2026-11-01");
}

#[test]
#[ignore = "reads local CLI usage and public pricing"]
fn live_token_usage_week() {
    let until = DateTime::<Utc>::from(SystemTime::now()).timestamp_millis();
    let window = UsageWindow {
        since: until - 7 * 86_400_000,
        until,
        resolution: Resolution::Day,
        time_zone: chrono_tz::America::El_Salvador,
    };
    let directory =
        std::env::temp_dir().join(format!("rcode-usage-live-{}-{until}", std::process::id()));
    fs::create_dir(&directory).unwrap();
    let started = std::time::Instant::now();
    let mut scanner = Scanner::default();
    let report = scanner.scan(&window, &directory);
    println!("Seven-day scan took {:?}", started.elapsed());
    let mut providers = BTreeMap::<Provider, Totals>::new();
    for row in report.rows {
        let total = providers.entry(row.provider).or_default();
        total.tokens.combine(row.totals.tokens, u64::saturating_add);
        total.sessions.extend(row.totals.sessions);
        if let Some(cost) = row.totals.cost_usd {
            *total.cost_usd.get_or_insert(0.0) += cost;
        }
        total.unpriced |= row.totals.unpriced;
    }
    for (provider, totals) in providers {
        println!(
            "{provider:?}: {} tokens, {} sessions, API estimate {:?}, some unpriced: {}",
            totals.tokens.total(),
            totals.sessions.len(),
            totals.cost_usd,
            totals.unpriced
        );
    }

    let wide = UsageWindow {
        since: until - 90 * 86_400_000,
        ..window
    };
    let started = std::time::Instant::now();
    scanner.scan(&wide, &directory);
    println!(
        "90-day scan took {:?} for {} transcript files",
        started.elapsed(),
        scanner.files.len()
    );
    let started = std::time::Instant::now();
    scanner.scan(&wide, &directory);
    println!("90-day cached scan took {:?}", started.elapsed());
    let _ = fs::remove_dir_all(directory);
}

#[test]
fn codex_reconciles_anonymous_ledger_and_does_not_rebill_snapshots() {
    let records = read(
        Provider::Openai,
        r#"
{"type":"turn_context","timestamp":"2026-12-01T00:00:00Z","payload":{"model":"gpt-test"}}
{"type":"event_msg","timestamp":"2026-12-01T00:00:01Z","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":10},"total_token_usage":{"input_tokens":10}}}}
{"type":"token_usage_record","timestamp":"2026-12-01T00:00:02Z","payload":{"usage":{"input_tokens":15}}}
{"type":"token_usage_record","timestamp":"2026-12-01T00:00:03Z","payload":{"usage":{"input_tokens":20}}}
{"type":"event_msg","timestamp":"2026-12-01T00:00:03Z","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":20},"total_token_usage":{"input_tokens":45}}}}
{"type":"token_usage_record","timestamp":"2026-12-01T00:00:04Z","payload":{"response_id":"one","usage":{"input_tokens":30}}}
{"type":"event_msg","timestamp":"2026-12-01T00:00:04Z","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":30},"total_token_usage":{"input_tokens":75}}}}
"#,
    );
    assert_eq!(
        records
            .iter()
            .map(|record| record.tokens.input)
            .collect::<Vec<_>>(),
        [10, 15, 20, 30]
    );
}
