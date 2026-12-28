use crate::worker::EngineError;
use std::time::Duration;

/// Maps supported PoB 2 build-sharing URLs to their raw download endpoint.
/// Uses a strict HTTPS allowlist matching PoB 2's own `Modules/BuildSiteTools.lua`.
pub fn resolve_build_url(input: &str) -> Option<(String, &'static str)> {
    let trimmed = input.trim().trim_end_matches('/');
    let without_query = trimmed.split('?').next().unwrap_or(trimmed).split('#').next().unwrap_or(trimmed);
    let url = without_query.strip_prefix("https://").or_else(|| without_query.strip_prefix("http://"))?;

    if let Some(rest) = url.strip_prefix("pobb.in/") {
        let id = rest.trim_matches('/');
        if id.starts_with("pob/") {
            let clean = id.trim_start_matches("pob/");
            if is_safe_id(clean) {
                return Some((format!("https://pobb.in/pob/{}", clean), "pobb.in"));
            }
        } else if is_safe_id(id) {
            return Some((format!("https://pobb.in/pob/{}", id), "pobb.in"));
        }
    }

    for prefix in ["poe.ninja/poe2/pob/", "poe2.ninja/pob/", "poe.ninja/pob/"] {
        if let Some(rest) = url.strip_prefix(prefix) {
            let clean = rest.trim_start_matches("raw/").trim_matches('/');
            if is_safe_id(clean) {
                return Some((format!("https://poe.ninja/poe2/pob/raw/{}", clean), "poe.ninja"));
            }
        }
    }

    if let Some(rest) = url.strip_prefix("pob.codes/b/") {
        let clean = rest.trim_matches('/');
        if is_safe_id(clean) {
            return Some((format!("https://api.pob.codes/{}/raw", clean), "pob.codes"));
        }
    }

    if let Some(rest) = url.strip_prefix("poe2db.tw/pob/") {
        let clean = rest.trim_end_matches("/raw").trim_matches('/');
        if is_safe_id(clean) {
            return Some((format!("https://poe2db.tw/pob/{}/raw", clean), "poe2db.tw"));
        }
    }

    if let Some(rest) = url.strip_prefix("maxroll.gg/poe2/pob/") {
        let clean = rest.trim_matches('/');
        if is_safe_id(clean) {
            return Some((format!("https://maxroll.gg/poe2/api/pob/{}", clean), "maxroll.gg"));
        }
    }

    if let Some(rest) = url.strip_prefix("pastebin.com/") {
        let clean = rest.trim_start_matches("raw/").trim_matches('/');
        if is_safe_id(clean) {
            return Some((format!("https://pastebin.com/raw/{}", clean), "pastebin.com"));
        }
    }

    None
}

fn is_safe_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.')
        && !id.contains("..")
}

/// Fetches a raw PoB 2 share code from an allowlisted build-sharing URL.
pub fn fetch_share_code(url: &str) -> Result<(String, &'static str), EngineError> {
    let (download_url, site_label) = resolve_build_url(url).ok_or_else(|| {
        EngineError::Lua(
            "Unsupported URL. Paste a pobb.in, maxroll.gg/poe2/pob, poe.ninja/poe2/pob, pob.codes, poe2db.tw/pob, or pastebin.com link."
                .into(),
        )
    })?;

    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(15))
        .user_agent("PathTune/1.0 (PoE2 Build Workbench)")
        .build();

    let resp = agent
        .get(&download_url)
        .call()
        .map_err(|e| EngineError::Lua(format!("Failed to fetch {} ({}): {}", site_label, download_url, e)))?;

    let body = resp
        .into_string()
        .map_err(|e| EngineError::Lua(format!("Could not read response from {}: {}", site_label, e)))?;

    let trimmed = body.trim().to_string();
    if trimmed.is_empty() {
        return Err(EngineError::Lua(format!("{} returned an empty build response.", site_label)));
    }
    Ok((trimmed, site_label))
}

/// The PoE 2 leagues the official trade site knows now. Asked once per run; without internet only the permanent ones.
pub fn trade_leagues() -> Vec<String> {
    static KNOWN: std::sync::OnceLock<Vec<String>> = std::sync::OnceLock::new();
    if let Some(list) = KNOWN.get() {
        return list.clone();
    }
    let ask = || -> Option<Vec<String>> {
        let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(6)).user_agent("PathTune/2.2 (PoE2 Build Workbench)").build();
        let body = agent.get("https://www.pathofexile.com/api/trade2/data/leagues").call().ok()?.into_string().ok()?;
        parse_leagues(&body)
    };
    match ask() {
        Some(list) => KNOWN.get_or_init(|| list).clone(),
        None => vec!["Standard".into(), "Hardcore".into()],
    }
}

pub(crate) fn parse_leagues(body: &str) -> Option<Vec<String>> {
    let v: serde_json::Value = serde_json::from_str(body).ok()?;
    let list: Vec<String> =
        v["result"].as_array()?.iter().filter(|l| l["realm"] == "poe2").filter_map(|l| l["id"].as_str().map(String::from)).collect();
    (!list.is_empty()).then_some(list)
}

/// Uploads a PoB 2 base64url share code directly to pobb.in and returns the public URL.
pub fn upload_to_pobbin(share_code: &str) -> Result<String, EngineError> {
    let code = share_code.trim();
    if code.is_empty() {
        return Err(EngineError::Lua("Cannot upload an empty share code.".into()));
    }
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(20))
        .user_agent("PathTune/1.0 (PoE2 Build Workbench)")
        .build();

    let resp = agent
        .post("https://pobb.in/pob/")
        .set("Content-Type", "text/plain")
        .send_string(code)
        .map_err(|e| EngineError::Lua(format!("Failed to upload build to pobb.in: {}", e)))?;

    let id = resp
        .into_string()
        .map_err(|e| EngineError::Lua(format!("Could not read pobb.in response: {}", e)))?
        .trim()
        .trim_matches('/')
        .to_string();

    if !is_safe_id(&id) {
        return Err(EngineError::Lua(format!(
            "pobb.in returned an unexpected ID: {}",
            crate::builds::safe_head(&id, 60)
        )));
    }
    Ok(format!("https://pobb.in/{}", id))
}
