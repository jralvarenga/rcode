use objc2_app_kit::NSWorkspace;
use objc2_core_foundation::{
    CFArray, CFDictionary, CFNumber, CFRetained, CFString, CFType, CGRect,
};
use objc2_core_graphics::{
    CGRectMakeWithDictionaryRepresentation, CGWindowListCopyWindowInfo, CGWindowListOption,
};
use serde::Serialize;

#[derive(Clone, Serialize)]
pub(crate) struct Window {
    pub(super) id: u32,
    pub(super) pid: i32,
    pub(super) app: String,
    pub(super) title: String,
    #[serde(skip)]
    pub(super) bounds: CGRect,
    #[serde(skip)]
    shareable: bool,
}

type Info = CFDictionary<CFString, CFType>;

fn read(dictionary: &Info) -> Option<Window> {
    let get = |key| dictionary.get(&CFString::from_str(key));
    let number = |key| get(key)?.downcast::<CFNumber>().ok()?.as_cgfloat();
    let text = |key| {
        get(key)
            .and_then(|value| value.downcast::<CFString>().ok())
            .map(|value| value.to_string())
            .unwrap_or_default()
    };
    if number("kCGWindowLayer")? != 0.0 || number("kCGWindowAlpha")? <= 0.0 {
        return None;
    }
    let bounds = get("kCGWindowBounds")?.downcast::<CFDictionary>().ok()?;
    let mut rect = CGRect::ZERO;
    // Core Graphics supplies a dictionary of numeric bounds.
    if !unsafe { CGRectMakeWithDictionaryRepresentation(Some(&bounds), &mut rect) }
        || rect.size.width < 1.0
        || rect.size.height < 1.0
    {
        return None;
    }
    let title = text("kCGWindowName");
    // Ignore the small system sharing indicator and thin, untitled helper
    // strips, which can precede the app's actual window in the stack.
    if (title == "Window" && rect.size.width < 100.0 && rect.size.height < 28.0)
        || (title.trim().is_empty() && rect.size.width.min(rect.size.height) < 24.0)
    {
        return None;
    }
    let app = text("kCGWindowOwnerName");
    Some(Window {
        id: number("kCGWindowNumber")? as u32,
        pid: number("kCGWindowOwnerPID")? as i32,
        app: if app.trim().is_empty() {
            "App".into()
        } else {
            app
        },
        title,
        bounds: rect,
        shareable: number("kCGWindowSharingState").is_some_and(|state| state > 0.0),
    })
}

pub(super) fn visible() -> Vec<Window> {
    let options =
        CGWindowListOption::OptionOnScreenOnly | CGWindowListOption::ExcludeDesktopElements;
    let Some(windows) = CGWindowListCopyWindowInfo(options, 0) else {
        return Vec::new();
    };
    // CGWindowListCopyWindowInfo returns an array of window dictionaries,
    // documented to have CFString keys and CFType values.
    let windows = unsafe { CFRetained::cast_unchecked::<CFArray<Info>>(windows) };
    windows.iter().filter_map(|info| read(&info)).collect()
}

fn choose(windows: Vec<Window>, front: i32, own: i32) -> Result<Window, &'static str> {
    if front == own {
        // The page opens the window picker on this text (`IN_RCODE`).
        return Err("Switch to the window you want to capture, or choose one from the composer.");
    }
    windows
        .into_iter()
        .find(|window| window.pid == front)
        .ok_or("The front app has no visible window.")
        .and_then(|window| {
            window
                .shareable
                .then_some(window)
                .ok_or("That window is protected.")
        })
}

pub(super) fn frontmost() -> Result<Window, &'static str> {
    let app = NSWorkspace::sharedWorkspace()
        .frontmostApplication()
        .ok_or("There’s no front app to capture.")?;
    choose(
        visible(),
        app.processIdentifier(),
        std::process::id() as i32,
    )
}

pub(super) fn capturable(window: &Window) -> bool {
    window.shareable && window.pid != std::process::id() as i32
}

#[cfg(test)]
mod tests {
    use super::*;

    fn window(id: u32, pid: i32, shareable: bool) -> Window {
        Window {
            id,
            pid,
            shareable,
            app: String::new(),
            title: String::new(),
            bounds: CGRect::ZERO,
        }
    }

    #[test]
    fn selects_front_window_of_front_app_without_falling_through_protection() {
        let stack = || {
            vec![
                window(1, 10, true),
                window(2, 20, false),
                window(3, 20, true),
                window(4, 30, true),
            ]
        };
        assert_eq!(choose(stack(), 10, 30).unwrap().id, 1);
        assert!(choose(stack(), 20, 30).is_err());
        assert!(choose(stack(), 30, 30).is_err());
        assert!(choose(stack(), 40, 30).is_err());
    }
}
