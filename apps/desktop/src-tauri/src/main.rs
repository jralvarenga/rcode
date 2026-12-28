// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(
    all(feature = "desktop", not(debug_assertions)),
    windows_subsystem = "windows"
)]

use std::process::ExitCode;

fn main() -> ExitCode {
    if let Some(code) = rcode_lib::run_command(std::env::args().skip(1)) {
        return code;
    }
    #[cfg(feature = "desktop")]
    rcode_lib::run();
    ExitCode::SUCCESS
}
