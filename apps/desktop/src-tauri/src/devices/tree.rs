//! What is on a device's screen, read from its accessibility tree.
use super::Platform;
use serde::Serialize;
use serde_json::Value;

const MAX_ELEMENTS: usize = 400;
const MAX_TEXT: usize = 300;

/// Something on the screen. Places and sizes go from 0 to 1.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Element {
    role: String,
    label: String,
    value: String,
    /// The id its app gave it, when it has one.
    id: String,
    is_enabled: bool,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Screen {
    elements: Vec<Element>,
    /// Whether there were more than fit.
    is_cut: bool,
}

/// Text, which says so when it's cut.
fn text(value: &Value) -> String {
    let text = value.as_str().unwrap_or_default().trim();
    match text.char_indices().nth(MAX_TEXT) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text.to_owned(),
    }
}

fn number(value: &Value) -> f64 {
    value.as_f64().unwrap_or_default()
}

impl Screen {
    pub fn read(platform: Platform, tree: &Value) -> Result<Self, String> {
        let mut screen = Self::default();
        match platform {
            Platform::Ios => {
                let roots = tree.as_array().ok_or_else(|| unreadable(tree))?;
                let frame = &roots.first().unwrap_or(&Value::Null)["frame"];
                let size = (number(&frame["width"]), number(&frame["height"]));
                for root in roots {
                    screen.add_ios(root, size);
                }
            }
            Platform::Android => {
                let nodes = tree["nodes"].as_array().ok_or_else(|| unreadable(tree))?;
                let size = (
                    number(&tree["screen"]["width"]),
                    number(&tree["screen"]["height"]),
                );
                for node in nodes {
                    screen.add_android(node, size);
                }
            }
        }
        Ok(screen)
    }

    fn add_ios(&mut self, node: &Value, size: (f64, f64)) {
        let frame = &node["frame"];
        let element = Element {
            role: text(&node["type"]),
            label: text(&node["AXLabel"]),
            value: text(&node["AXValue"]),
            id: text(&node["AXUniqueId"]),
            is_enabled: node["enabled"] != false,
            x: number(&frame["x"]),
            y: number(&frame["y"]),
            width: number(&frame["width"]),
            height: number(&frame["height"]),
        };
        if element.role != "Application" {
            self.add(element, size, false);
        }
        for child in node["children"].as_array().into_iter().flatten() {
            self.add_ios(child, size);
        }
    }

    fn add_android(&mut self, node: &Value, size: (f64, f64)) {
        let bounds = &node["bounds"];
        let (left, top) = (number(&bounds["left"]), number(&bounds["top"]));
        let written = text(&node["text"]);
        let described = text(&node["contentDescription"]);
        let (label, value) = if described.is_empty() {
            (written, String::new())
        } else {
            (described, written)
        };
        let class = text(&node["className"]);
        let element = Element {
            role: class.rsplit('.').next().unwrap_or_default().to_owned(),
            label,
            value,
            id: text(&node["resourceId"]),
            is_enabled: node["enabled"] != false,
            x: left,
            y: top,
            width: number(&bounds["right"]) - left,
            height: number(&bounds["bottom"]) - top,
        };
        self.add(element, size, node["clickable"] == true);
    }

    /// Keeps what says something or can be tapped, and is on the screen.
    fn add(&mut self, mut element: Element, (width, height): (f64, f64), is_tappable: bool) {
        if width <= 0.0 || height <= 0.0 || element.width <= 0.0 || element.height <= 0.0 {
            return;
        }
        let is_field = element.role.contains("Text") && element.role != "TextView";
        let says = !element.label.is_empty() || !element.value.is_empty();
        if !says && !is_tappable && !is_field && element.role != "Button" {
            return;
        }
        // Only what shows of it counts, so its middle can be tapped.
        let (left, top) = (element.x.max(0.0), element.y.max(0.0));
        let right = (element.x + element.width).min(width);
        let bottom = (element.y + element.height).min(height);
        if right <= left || bottom <= top {
            return;
        }
        if self.elements.len() >= MAX_ELEMENTS {
            self.is_cut = true;
            return;
        }
        let round = |part: f64| (part * 10_000.0).round() / 10_000.0;
        element.x = round(left / width);
        element.y = round(top / height);
        element.width = round((right - left) / width);
        element.height = round((bottom - top) / height);
        self.elements.push(element);
    }
}

fn unreadable(tree: &Value) -> String {
    tree["error"]
        .as_str()
        .unwrap_or("The device didn’t say what is on its screen.")
        .to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_a_simulator() {
        let tree = json!([{
            "type": "Application", "AXLabel": "Demo",
            "frame": {"x": 0, "y": 0, "width": 400, "height": 800},
            "children": [
                {"type": "Group", "frame": {"x": 0, "y": 0, "width": 400, "height": 400}, "children": [
                    {"type": "Button", "AXLabel": "Save", "AXUniqueId": "save", "enabled": false,
                     "frame": {"x": 100, "y": 200, "width": 200, "height": 40}, "children": []}
                ]},
                {"type": "TextField", "AXLabel": null,
                 "frame": {"x": -100, "y": 780, "width": 300, "height": 40}, "children": []},
                {"type": "StaticText", "AXLabel": "Below",
                 "frame": {"x": 0, "y": 900, "width": 400, "height": 40}, "children": []}
            ]
        }]);
        let screen = Screen::read(Platform::Ios, &tree).unwrap();
        assert_eq!(screen.elements.len(), 2);
        let save = &screen.elements[0];
        assert_eq!((save.label.as_str(), save.is_enabled), ("Save", false));
        assert_eq!(
            (save.x, save.y, save.width, save.height),
            (0.25, 0.25, 0.5, 0.05)
        );
        // Cut to the part that shows.
        let field = &screen.elements[1];
        assert_eq!((field.x, field.width, field.height), (0.0, 0.5, 0.025));
    }

    #[test]
    fn reads_an_emulator() {
        let node = |class: &str, text: &str, described: &str, clickable: bool| {
            json!({"className": class, "text": text, "contentDescription": described,
                "resourceId": "app:id/x", "clickable": clickable, "enabled": true,
                "bounds": {"left": 0, "top": 100, "right": 500, "bottom": 200}})
        };
        let tree = json!({"screen": {"width": 1000, "height": 1000}, "nodes": [
            node("android.widget.FrameLayout", "", "", false),
            node("android.widget.Button", "OK", "", true),
            node("android.widget.ImageView", "", "", true),
            node("android.widget.EditText", "typed", "Name", true),
        ]});
        let screen = Screen::read(Platform::Android, &tree).unwrap();
        let read: Vec<_> = screen
            .elements
            .iter()
            .map(|element| (&*element.role, &*element.label, &*element.value))
            .collect();
        assert_eq!(
            read,
            [
                ("Button", "OK", ""),
                ("ImageView", "", ""),
                ("EditText", "Name", "typed")
            ]
        );
    }

    #[test]
    fn says_when_text_is_cut() {
        assert_eq!(text(&json!("ñ".repeat(MAX_TEXT))), "ñ".repeat(MAX_TEXT));
        let cut = text(&json!("ñ".repeat(MAX_TEXT + 1)));
        assert_eq!(cut, "ñ".repeat(MAX_TEXT) + "…");
    }

    #[test]
    fn says_what_went_wrong() {
        let error = Screen::read(Platform::Ios, &json!({"error": "No app"}));
        assert_eq!(error.unwrap_err(), "No app");
    }
}
