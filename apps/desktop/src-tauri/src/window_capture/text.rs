//! The AX tree is optional. Read only the selected window, and never ask
//! editable controls for their values.
use std::ptr::NonNull;
use std::time::{Duration, Instant};

use objc2_application_services::{AXError, AXIsProcessTrusted, AXUIElement, AXValue, AXValueType};
use objc2_core_foundation::{CFArray, CFRetained, CFString, CFType, CGPoint, CGSize};

use super::windows::Window;

pub(super) const TIMEOUT: Duration = Duration::from_millis(750);
const MAX_CHARS: usize = 4_000;
const MAX_NODES: usize = 200;
const MAX_DEPTH: usize = 20;

pub(super) fn trusted() -> bool {
    // This form checks permission without prompting.
    unsafe { AXIsProcessTrusted() }
}

fn value(element: &AXUIElement, key: &str) -> Option<CFRetained<CFType>> {
    let mut raw = std::ptr::null();
    let status =
        unsafe { element.copy_attribute_value(&CFString::from_str(key), NonNull::from(&mut raw)) };
    if status != AXError::Success {
        return None;
    }
    // CopyAttributeValue transfers one owned reference on success.
    NonNull::new(raw.cast_mut()).map(|ptr| unsafe { CFRetained::from_raw(ptr) })
}

fn children(element: &AXUIElement, key: &str, limit: usize) -> Option<CFRetained<CFArray<CFType>>> {
    let mut raw = std::ptr::null();
    let status = unsafe {
        element.copy_attribute_values(
            &CFString::from_str(key),
            0,
            limit as isize,
            NonNull::from(&mut raw),
        )
    };
    if status != AXError::Success {
        return None;
    }
    // AXChildren and AXWindows contain retained accessibility objects.
    NonNull::new(raw.cast_mut())
        .map(|ptr| unsafe { CFRetained::cast_unchecked(CFRetained::from_raw(ptr)) })
}

fn string(element: &AXUIElement, key: &str) -> Option<String> {
    let text = value(element, key)?.downcast::<CFString>().ok()?;
    // Avoid copying a very large document or terminal buffer into the draft.
    if text.length() > MAX_CHARS as isize {
        return None;
    }
    Some(text.to_string())
}

fn frame_matches(element: &AXUIElement, window: &Window) -> Option<bool> {
    let position = value(element, "AXPosition")?.downcast::<AXValue>().ok()?;
    let size = value(element, "AXSize")?.downcast::<AXValue>().ok()?;
    let mut point = CGPoint::ZERO;
    let mut dimensions = CGSize::ZERO;
    // The output buffers match the requested AXValue types.
    let matches_type = unsafe {
        position.value(AXValueType::CGPoint, NonNull::from(&mut point).cast())
            && size.value(AXValueType::CGSize, NonNull::from(&mut dimensions).cast())
    };
    let close = |a: f64, b: f64| (a - b).abs() < 3.0;
    let bounds = window.bounds;
    Some(
        matches_type
            && close(point.x, bounds.origin.x)
            && close(point.y, bounds.origin.y)
            && close(dimensions.width, bounds.size.width)
            && close(dimensions.height, bounds.size.height),
    )
}

fn clean(text: &str, limit: usize) -> String {
    text.chars()
        .filter(|c| !c.is_control() || matches!(c, '\n' | '\t'))
        .take(limit)
        .collect::<String>()
        .trim()
        .to_owned()
}

struct Read {
    deadline: Instant,
    nodes: usize,
    remaining: usize,
    lines: Vec<String>,
}

impl Read {
    fn visit(&mut self, element: &AXUIElement, depth: usize) {
        if Instant::now() >= self.deadline
            || depth > MAX_DEPTH
            || self.nodes == MAX_NODES
            || self.remaining == 0
        {
            return;
        }
        self.nodes += 1;
        let Some(role) = string(element, "AXRole") else {
            return;
        };
        let subrole = string(element, "AXSubrole").unwrap_or_default();
        if role.contains("Secure")
            || subrole.contains("Secure")
            || role.contains("Password")
            || subrole.contains("Password")
        {
            return;
        }
        let attributes: &[_] = if role == "AXStaticText" {
            &["AXValue", "AXTitle", "AXDescription"]
        } else {
            &["AXTitle", "AXDescription"]
        };
        for attribute in attributes {
            if Instant::now() >= self.deadline || self.remaining == 0 {
                return;
            }
            let Some(text) = string(element, attribute) else {
                continue;
            };
            let line = clean(&text, self.remaining.saturating_sub(1));
            if line.is_empty() || self.lines.last() == Some(&line) {
                continue;
            }
            self.remaining -= line.chars().count() + 1;
            self.lines.push(line);
        }
        if Instant::now() < self.deadline
            && let Some(children) = children(element, "AXChildren", MAX_NODES - self.nodes)
        {
            for child in children
                .iter()
                .filter_map(|item| item.downcast::<AXUIElement>().ok())
            {
                self.visit(&child, depth + 1);
            }
        }
    }
}

pub(super) fn read(window: &Window, deadline: Instant) -> Option<String> {
    if !trusted() {
        return None;
    }
    // Requests go to this PID only. A hung provider gets a short per-call limit.
    let app = unsafe { AXUIElement::new_application(window.pid) };
    if unsafe { app.set_messaging_timeout(0.08) } != AXError::Success {
        return None;
    }
    let windows = children(&app, "AXWindows", 40)?;
    let mut found = None;
    for item in windows.iter() {
        if Instant::now() >= deadline {
            return None;
        }
        let Ok(candidate) = item.downcast::<AXUIElement>() else {
            continue;
        };
        if !frame_matches(&candidate, window).unwrap_or(false)
            || (!window.title.is_empty()
                && string(&candidate, "AXTitle").as_deref() != Some(window.title.as_str()))
        {
            continue;
        }
        if found.replace(candidate).is_some() {
            // Overlapping, indistinguishable windows: don't read either.
            return None;
        }
    }
    let mut read = Read {
        deadline,
        nodes: 0,
        remaining: MAX_CHARS,
        lines: Vec::new(),
    };
    let selected = found?;
    read.visit(&selected, 0);
    (!read.lines.is_empty()).then(|| read.lines.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleans_controls_and_limits_unicode_by_character() {
        assert_eq!(clean(" \0好👍🏽text", 4), "好👍🏽");
        assert_eq!(clean("hi\tthere\n\x1bworld", 100), "hi\tthere\nworld");
        assert!(clean(&"a".repeat(MAX_CHARS + 10), MAX_CHARS).len() <= MAX_CHARS);
    }
}
