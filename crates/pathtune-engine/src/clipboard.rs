/// Detects whether raw clipboard text looks like a copied Path of Exile 2 item.
pub fn is_poe2_item_text(text: &str) -> bool {
    let has_class = text.contains("Item Class:");
    let has_rarity = text.contains("Rarity:");
    has_class && has_rarity
}

/// Platform clipboard listener contract.
/// On Windows, v1 wires `AddClipboardFormatListener` via Win32 message window so
/// pressing Ctrl+C inside PoE 2 triggers instant non-blocking item preview offers.
/// On Linux/macOS dev hosts, polling/manual Ctrl+V paste in the app is used.
pub trait ClipboardWatcher: Send + Sync {
    fn platform_name(&self) -> &'static str;
    fn is_live_listener_supported(&self) -> bool;
}

pub struct DefaultClipboardWatcher;

impl ClipboardWatcher for DefaultClipboardWatcher {
    #[cfg(target_os = "windows")]
    fn platform_name(&self) -> &'static str {
        "windows-AddClipboardFormatListener"
    }

    #[cfg(not(target_os = "windows"))]
    fn platform_name(&self) -> &'static str {
        "manual-paste-listener"
    }

    #[cfg(target_os = "windows")]
    fn is_live_listener_supported(&self) -> bool {
        true
    }

    #[cfg(not(target_os = "windows"))]
    fn is_live_listener_supported(&self) -> bool {
        false
    }
}
