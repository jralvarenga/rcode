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
    assert_eq!(&*records[0].model, "gpt-test");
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

/// Made-up transcripts of each provider, one line at a time.
fn transcript(provider: Provider, session: usize, lines: usize) -> Vec<String> {
    let at = |line: usize| {
        format!(
            "2026-12-{:02}T{:02}:{:02}:00Z",
            1 + line % 20,
            line % 24,
            line % 60
        )
    };
    match provider {
        Provider::Openai => {
            let mut out = vec![
                format!(r#"{{"type":"session_meta","timestamp":"{}","payload":{{"id":"codex-{session}","source":"cli"}}}}"#, at(0)),
            ];
            let mut total = [0u64; 4];
            for line in 1..lines {
                if line % 7 == 1 {
                    out.push(format!(r#"{{"type":"turn_context","timestamp":"{}","payload":{{"model":"gpt-{}"}}}}"#, at(line), line % 3));
                    continue;
                }
                let last = [10 + line as u64, line as u64 % 5, line as u64 % 3, 4 + line as u64 % 9];
                for (sum, add) in total.iter_mut().zip(last) {
                    *sum += add;
                }
                let usage = |[input, cached, created, output]: [u64; 4]| {
                    format!(r#"{{"input_tokens":{},"cached_input_tokens":{cached},"cache_write_input_tokens":{created},"output_tokens":{output},"reasoning_output_tokens":{}}}"#, input + cached + created, output / 2)
                };
                out.push(format!(
                    r#"{{"type":"event_msg","timestamp":"{}","payload":{{"type":"token_count","info":{{"last_token_usage":{},"total_token_usage":{}}}}}}}"#,
                    at(line),
                    usage(last),
                    usage(total)
                ));
            }
            out
        }
        Provider::Claude => (0..lines)
            .map(|line| {
                // Every third message is also in the next session's file.
                let message = if line % 3 == 0 { format!("shared-{line}") } else { format!("{session}-{line}") };
                let named = if line % 5 == 0 { String::new() } else { format!(r#""sessionId":"claude-{session}","#) };
                format!(
                    r#"{{"type":"assistant",{named}"requestId":"r-{message}","timestamp":"{}","message":{{"id":"{message}","model":"claude-{}","usage":{{"input_tokens":{},"cache_read_input_tokens":{},"output_tokens":{}}}}}}}"#,
                    at(line),
                    line % 2,
                    3 + line % 4 + session,
                    line % 11,
                    1 + line % 6
                )
            })
            .collect(),
        Provider::Grok => (0..lines)
            .map(|line| {
                format!(
                    r#"{{"timestamp":1796083200,"params":{{"sessionId":"grok-{session}","_meta":{{"agentTimestampMs":{}}},"update":{{"sessionUpdate":"turn_completed","prompt_id":"{line}","usage":{{"costUsdTicks":{},"modelUsage":{{"grok-one":{{"inputTokens":{},"outputTokens":2}},"grok-two":{{"inputTokens":1,"outputTokens":{}}}}}}}}}}}}}"#,
                    1_796_083_200_000 + line as u64 * 60_000,
                    line * 1000,
                    5 + line,
                    1 + line % 3
                )
            })
            .collect(),
    }
}

fn wide_window() -> UsageWindow {
    UsageWindow {
        since: time("2026-11-01T00:00:00Z"),
        until: time("2027-01-01T00:00:00Z"),
        resolution: Resolution::Day,
        time_zone: chrono_tz::UTC,
    }
}

fn folders(root: &Path) -> Roots {
    let roots = [
        (Provider::Openai, root.join("codex")),
        (Provider::Claude, root.join("claude")),
        (Provider::Grok, root.join("grok")),
    ];
    for (_, folder) in &roots {
        fs::create_dir_all(folder).unwrap();
    }
    roots
}

fn file_of(roots: &Roots, provider: Provider, session: usize) -> PathBuf {
    let (_, folder) = roots.iter().find(|(each, _)| *each == provider).unwrap();
    match provider {
        Provider::Grok => {
            let folder = folder.join(session.to_string());
            fs::create_dir_all(&folder).unwrap();
            folder.join("updates.jsonl")
        }
        _ => folder.join(format!("{session}.jsonl")),
    }
}

/// What a scanner that never read these files finds, in an order that doesn't
/// depend on the order files were listed.
fn sorted(records: Vec<(Provider, Record)>) -> Vec<String> {
    let mut records: Vec<_> = records.iter().map(|record| format!("{record:?}")).collect();
    records.sort();
    records
}

fn full_scan(roots: &Roots) -> Vec<String> {
    sorted(Scanner::default().gather(&wide_window(), roots))
}

fn append(path: &Path, bytes: &[u8]) {
    use std::io::Write;
    fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .unwrap()
        .write_all(bytes)
        .unwrap();
}

#[test]
fn growing_transcripts_add_up_as_a_full_scan_would() {
    let folder = tempfile::tempdir().unwrap();
    let roots = folders(folder.path());
    let mut scanner = Scanner::default();
    let mut texts = Vec::new();
    for provider in [Provider::Openai, Provider::Claude, Provider::Grok] {
        for session in 0..2 {
            let text = transcript(provider, session, 60).join("\n") + "\n";
            texts.push((file_of(&roots, provider, session), text.into_bytes(), 0));
        }
    }
    // Pieces of every size, most of them ending in the middle of a line.
    let mut seed = 7u64;
    let mut scans = 0;
    while texts.iter().any(|(_, text, written)| written < &text.len()) {
        for (path, text, written) in &mut texts {
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
            let piece = (seed >> 33) as usize % 900 + 1;
            let end = (*written + piece).min(text.len());
            append(path, &text[*written..end]);
            *written = end;
        }
        let records = sorted(scanner.gather(&wide_window(), &roots));
        assert_eq!(records, full_scan(&roots));
        scans += 1;
    }
    assert!(scans > 5);
    assert!(!full_scan(&roots).is_empty());
    // Read from where it stopped, not from the start.
    let read: u64 = scanner.files.values().map(|file| file.offset).sum();
    let total: usize = texts.iter().map(|(_, text, _)| text.len()).sum();
    assert_eq!(read, total as u64);
}

#[test]
fn a_transcript_that_shrank_or_was_replaced_is_read_again() {
    let folder = tempfile::tempdir().unwrap();
    let roots = folders(folder.path());
    let mut scanner = Scanner::default();
    let path = file_of(&roots, Provider::Openai, 0);
    let lines = transcript(Provider::Openai, 0, 40);
    fs::write(&path, lines.join("\n") + "\n").unwrap();
    scanner.gather(&wide_window(), &roots);

    // Cut in the middle of a line.
    let cut = lines[..20].join("\n") + "\n" + &lines[20][..30];
    fs::write(&path, &cut).unwrap();
    assert_eq!(
        sorted(scanner.gather(&wide_window(), &roots)),
        full_scan(&roots)
    );

    // Written anew, longer, by another session.
    let other = transcript(Provider::Openai, 9, 50).join("\n") + "\n";
    let replacement = folder.path().join("replacement");
    fs::write(&replacement, &other).unwrap();
    fs::rename(&replacement, &path).unwrap();
    let records = sorted(scanner.gather(&wide_window(), &roots));
    assert_eq!(records, full_scan(&roots));
    assert!(records.iter().all(|record| record.contains("codex-9")));

    // Changed in place at its start, and then grew.
    let mut changed = other.replace("codex-9", "codex-8");
    changed.push_str(&lines[5]);
    changed.push('\n');
    fs::write(&path, &changed).unwrap();
    let records = sorted(scanner.gather(&wide_window(), &roots));
    assert_eq!(records, full_scan(&roots));
    assert!(records.iter().all(|record| !record.contains("codex-9")));
}

#[test]
fn transcripts_that_are_gone_are_forgotten_with_their_names() {
    let folder = tempfile::tempdir().unwrap();
    let roots = folders(folder.path());
    let mut scanner = Scanner::default();
    let path = file_of(&roots, Provider::Claude, 0);
    fs::write(&path, transcript(Provider::Claude, 0, 30).join("\n")).unwrap();
    let records = scanner.gather(&wide_window(), &roots);
    assert!(!records.is_empty());
    let first = &records[0].1;
    let same_model = records
        .iter()
        .find(|(_, record)| record.model == first.model && !std::ptr::eq(record, first));
    assert!(Arc::ptr_eq(&first.model, &same_model.unwrap().1.model));
    drop(records);
    assert!(scanner.strings.len() > 0);

    fs::remove_file(&path).unwrap();
    assert!(scanner.gather(&wide_window(), &roots).is_empty());
    assert!(scanner.files.is_empty());
    assert_eq!(scanner.strings.len(), 0);
}

/// `cargo test --lib bench_usage_growth -- --ignored --nocapture`: how long a
/// scan takes after made-up transcripts grow, against reading them whole.
#[test]
#[ignore]
fn bench_usage_growth() {
    let folder = tempfile::tempdir().unwrap();
    let roots = folders(folder.path());
    let mut paths = Vec::new();
    for provider in [Provider::Openai, Provider::Claude, Provider::Grok] {
        for session in 0..4 {
            let path = file_of(&roots, provider, session);
            fs::write(
                &path,
                transcript(provider, session, 20_000).join("\n") + "\n",
            )
            .unwrap();
            paths.push((path, transcript(provider, session + 10, 50)));
        }
    }
    let bytes: u64 = paths
        .iter()
        .map(|(path, _)| fs::metadata(path).unwrap().len())
        .sum();
    let mut scanner = Scanner::default();
    let started = std::time::Instant::now();
    let records = scanner.gather(&wide_window(), &roots);
    println!(
        "first scan of {} MB: {:?}, {} records",
        bytes / 1_000_000,
        started.elapsed(),
        records.len()
    );
    let owned: usize = scanner
        .files
        .values()
        .flat_map(|file| file.records())
        .map(|record| record.model.len() + record.session.as_deref().map_or(0, str::len) + 2 * 16)
        .sum();
    println!(
        "names as one string per record: {} KB, shared: {} names",
        owned / 1000,
        scanner.strings.len()
    );
    for (path, more) in &paths {
        append(path, (more.join("\n") + "\n").as_bytes());
    }
    let started = std::time::Instant::now();
    let grown = scanner.gather(&wide_window(), &roots);
    println!("scan after growing: {:?}", started.elapsed());
    let started = std::time::Instant::now();
    let whole = Scanner::default().gather(&wide_window(), &roots);
    println!("reading them whole, as before: {:?}", started.elapsed());
    assert_eq!(sorted(grown), sorted(whole));
}
