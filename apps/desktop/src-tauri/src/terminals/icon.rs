//! The icon of an app a terminal is open in.
use std::path::Path;

/// Reads a macOS app's icon as a data URL.
#[cfg(target_os = "macos")]
pub fn read(app: &Path) -> Option<String> {
    use super::processes;
    use base64::Engine as _;
    use std::process::Command;

    if !app.is_absolute() || app.extension()? != "app" {
        return None;
    }
    let mut info = Command::new("/usr/bin/plutil");
    info.args(["-extract", "CFBundleIconFile", "raw", "-o", "-"])
        .arg(app.join("Contents/Info.plist"));
    let name = processes::read(info)?;
    let name = name.trim();
    // It names a file right in the app's resources.
    if name.is_empty() || name.contains('/') {
        return None;
    }
    let mut icon = app.join("Contents/Resources").join(name);
    if !icon.is_file() {
        icon.as_mut_os_string().push(".icns");
    }
    let folder = tempfile::tempdir().ok()?;
    let image = folder.path().join("icon.png");
    let mut convert = Command::new("/usr/bin/sips");
    convert
        .args(["-s", "format", "png", "-Z", "128"])
        .arg(&icon)
        .arg("--out")
        .arg(&image);
    processes::read(convert)?;
    let bytes = std::fs::read(image).ok()?;
    let data = base64::engine::general_purpose::STANDARD.encode(bytes);
    Some(format!("data:image/png;base64,{data}"))
}

#[cfg(not(target_os = "macos"))]
pub fn read(_: &Path) -> Option<String> {
    None
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn only_apps_have_an_icon() {
        let terminal = Path::new("/System/Applications/Utilities/Terminal.app");
        assert!(
            read(terminal)
                .unwrap()
                .starts_with("data:image/png;base64,iVBOR")
        );
        for other in ["/etc", "Terminal.app", "/nowhere/None.app"] {
            assert_eq!(read(Path::new(other)), None);
        }
    }
}
