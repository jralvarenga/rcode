fn main() {
    #[cfg(feature = "desktop")]
    {
        // Window capture uses ScreenCaptureKit, which macOS only has since
        // 12.3. A weak link lets rcode open on older systems without it.
        if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
            println!("cargo:rustc-link-arg=-Wl,-weak_framework,ScreenCaptureKit");
        }
        tauri_build::build();
    }
}
