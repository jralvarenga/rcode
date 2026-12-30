//! The resources and recent availability a computer contributes to routing.
use crate::{
    app::{AppHandle, async_runtime},
    private_file, remote,
};
use serde::{Deserialize, Serialize};
use std::{path::Path, time::Duration};
use sysinfo::System;

const SLOT: i64 = 5 * 60 * 1000;
const DAY: i64 = 24 * 60 / 5;
const DAYS: i64 = 3;
const ONLINE: usize = 22 * 60 / 5;
const FILE: &str = "computer-uptime.json";

#[derive(Deserialize, Serialize)]
struct History {
    since: i64,
    online: Vec<i64>,
}

impl History {
    fn mark(&mut self, slot: i64) -> bool {
        if self.online.last() == Some(&slot) {
            return false;
        }
        self.since = self.since.min(slot);
        self.online
            .retain(|past| (slot - DAYS * DAY..slot).contains(past));
        self.online.push(slot);
        true
    }

    fn always_on(&self, slot: i64) -> Option<bool> {
        let mut days = [0; DAYS as usize];
        for &past in &self.online {
            let distance = slot - past;
            if (1..=DAYS * DAY).contains(&distance) {
                days[((distance - 1) / DAY) as usize] += 1;
            }
        }
        let measured = ((slot - self.since).max(0) / DAY).min(DAYS) as usize;
        let up = days[..measured]
            .iter()
            .filter(|&&slots| slots >= ONLINE)
            .count();
        match (up, measured - up) {
            (2.., _) => Some(true),
            (_, 2..) => Some(false),
            _ => None,
        }
    }
}

fn note(dir: &Path) {
    let file = dir.join(FILE);
    let slot = remote::now() / SLOT;
    let mut history = private_file::read(&file).ok().flatten().unwrap_or(History {
        since: slot,
        online: Vec::new(),
    });
    if history.mark(slot) {
        let _ = private_file::write(&file, &history);
    }
}

/// Learns reachability from this machine itself, even without a connected window.
pub fn track(app: &AppHandle) {
    let dir = app.path().data.clone();
    async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(60));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            interval.tick().await;
            note(&dir);
        }
    });
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Capacity {
    cpu_count: usize,
    cpu_utilization: f32,
    total_memory_bytes: u64,
    available_memory_bytes: u64,
    always_on: Option<bool>,
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn computer_capacity(app: AppHandle) -> Result<Capacity, String> {
    let dir = app.path().data.clone();
    async_runtime::spawn_blocking(move || {
        let mut system = System::new();
        system.refresh_cpu_usage();
        std::thread::sleep(sysinfo::MINIMUM_CPU_UPDATE_INTERVAL);
        system.refresh_cpu_usage();
        system.refresh_memory();
        let history: Option<History> = private_file::read(&dir.join(FILE)).ok().flatten();
        Capacity {
            cpu_count: system.cpus().len(),
            cpu_utilization: system.global_cpu_usage() / 100.0,
            total_memory_bytes: system.total_memory(),
            available_memory_bytes: system.available_memory(),
            always_on: history.and_then(|past| past.always_on(remote::now() / SLOT)),
        }
    })
    .await
    .map_err(|_| "Couldn’t read the computer’s resources.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn needs_two_full_days_and_tolerates_one_offline_day() {
        let now = 3 * DAY;
        let mut history = History {
            since: 0,
            online: (DAY..now).collect(),
        };
        assert_eq!(history.always_on(now), Some(true));
        history.online.retain(|&slot| slot >= 2 * DAY);
        assert_eq!(history.always_on(now), Some(false));
        history.since = 2 * DAY;
        assert_eq!(history.always_on(now), None);
    }
}
