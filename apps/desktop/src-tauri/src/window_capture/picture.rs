use std::sync::mpsc;
use std::time::Duration;

use block2::RcBlock;
use objc2::{AnyThread, available, rc::autoreleasepool};
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep};
use objc2_core_graphics::CGImage;
use objc2_foundation::{NSDictionary, NSError};
use objc2_screen_capture_kit::{
    SCContentFilter, SCScreenshotManager, SCShareableContent, SCStreamConfiguration,
};

use super::windows::Window;

const TOO_LARGE: &str = "The window picture is larger than the 20 MB attachment limit.";
const NO_PICTURE: &str = "macOS couldn’t capture that window.";

fn png(image: &CGImage) -> Result<Vec<u8>, &'static str> {
    autoreleasepool(|_| {
        let bitmap = NSBitmapImageRep::initWithCGImage(NSBitmapImageRep::alloc(), image);
        // PNG takes an empty dictionary of encoder options.
        let data = unsafe {
            bitmap.representationUsingType_properties(
                NSBitmapImageFileType::PNG,
                &NSDictionary::new(),
            )
        }
        .ok_or(NO_PICTURE)?;
        if data.length() > 20 * 1024 * 1024 {
            return Err(TOO_LARGE);
        }
        Ok(data.to_vec())
    })
}

pub(super) struct Picture {
    pub(super) png: Vec<u8>,
    pub(super) title: String,
}

pub(super) fn capture(window: &Window) -> Result<Picture, &'static str> {
    let (id, pid) = (window.id, window.pid);
    let (send, receive) = mpsc::sync_channel(1);
    let fallback_title = window.title.clone();
    let content = RcBlock::new(move |content: *mut SCShareableContent, _: *mut NSError| {
        // The content and image are borrowed for the duration of their respective callbacks.
        let selected = unsafe { content.as_ref() }.and_then(|content| unsafe {
            content.windows().iter().find(|window| {
                window.windowID() == id
                    && window
                        .owningApplication()
                        .is_some_and(|app| app.processID() == pid)
            })
        });
        let Some(selected) = selected else {
            let _ = send.try_send(Err("That window is no longer available."));
            return;
        };
        let title = unsafe { selected.title() }
            .map(|name| name.to_string())
            .filter(|name| !name.trim().is_empty())
            .unwrap_or_else(|| fallback_title.clone());
        let image_send = send.clone();
        let image = RcBlock::new(move |image: *mut CGImage, _: *mut NSError| {
            // Conversion stays within the callback, with no native image crossing threads.
            let result = unsafe { image.as_ref() }
                .ok_or(NO_PICTURE)
                .and_then(png)
                .map(|png| Picture {
                    png,
                    title: title.clone(),
                });
            let _ = image_send.try_send(result);
        });
        // The target is a single window, without its shadow, cursor or attached
        // helper windows. Size is in native pixels, including the Retina scale.
        unsafe {
            let filter = SCContentFilter::initWithDesktopIndependentWindow(
                SCContentFilter::alloc(),
                &selected,
            );
            let config = SCStreamConfiguration::new();
            let scale = f64::from(filter.pointPixelScale());
            let size = filter.contentRect().size;
            config.setWidth((size.width * scale).round().max(1.0) as usize);
            config.setHeight((size.height * scale).round().max(1.0) as usize);
            config.setShowsCursor(false);
            config.setIgnoreShadowsSingleWindow(true);
            config.setIgnoreGlobalClipSingleWindow(true);
            if available!(macos = 14.2) {
                config.setIncludeChildWindows(false);
            }
            SCScreenshotManager::captureImageWithFilter_configuration_completionHandler(
                &filter,
                &config,
                Some(&image),
            );
        }
    });
    // Unlike a display capture, the filter below can only capture the selected window.
    unsafe {
        SCShareableContent::getShareableContentExcludingDesktopWindows_onScreenWindowsOnly_completionHandler(
            true, true, &content,
        );
    }
    receive
        .recv_timeout(Duration::from_secs(5))
        .map_err(|_| "macOS took too long to capture the window.")?
}
