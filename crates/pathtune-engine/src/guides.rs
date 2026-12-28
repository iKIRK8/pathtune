use crate::import_url::fetch_share_code;
use crate::share_code::decode_share_code;
use crate::worker::EngineError;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const REMOTE_CATALOG_URL: &str =
    "https://raw.githubusercontent.com/iKIRK8/pathtune/main/guides/catalog.json";
const CACHE_TTL_SECS: u64 = 6 * 3600;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GuideEntry {
    pub id: String,
    pub title: String,
    pub author: String,
    pub class_name: String,
    pub ascend_class_name: String,
    pub main_skill: String,
    #[serde(default)]
    pub playstyle: String,
    #[serde(default)]
    pub game_patch: String,
    pub tree_version: String,
    #[serde(default)]
    pub verified_at: String,
    #[serde(default)]
    pub source_type: String,
    #[serde(default)]
    pub source_url: Option<String>,
    #[serde(default)]
    pub bundled_xml_path: Option<String>,
    #[serde(default)]
    pub is_pinned: bool,
    #[serde(default)]
    pub is_current_patch: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PinnedGuideRecord {
    pub entry: GuideEntry,
    pub cached_xml: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteCacheFile {
    pub fetched_epoch_s: u64,
    pub guides: Vec<GuideEntry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GuidesState {
    pub latest_tree_version: String,
    pub source: String,
    pub guides: Vec<GuideEntry>,
    pub pinned: Vec<GuideEntry>,
}

fn now_epoch_s() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn today_iso_date() -> String {
    // Simple UTC YYYY-MM-DD formatter without pulling chrono
    let secs = now_epoch_s() as i64;
    let days = secs.div_euclid(86_400);
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let yr = if m <= 2 { y + 1 } else { y };
    format!("{:04}-{:02}-{:02}", yr, m, d)
}

fn config_dir() -> PathBuf {
    #[cfg(windows)]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            if !appdata.trim().is_empty() {
                return PathBuf::from(appdata).join("PathTune");
            }
        }
        let home = std::env::var("USERPROFILE").unwrap_or_else(|_| ".".into());
        PathBuf::from(home).join("AppData").join("Roaming").join("PathTune")
    }
    #[cfg(not(windows))]
    {
        let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
        PathBuf::from(home).join(".config").join("pathtune")
    }
}

fn xml_attr(xml: &str, tag: &str, attr: &str) -> Option<String> {
    let needle = format!("<{}", tag);
    let start = xml.find(&needle)?;
    let rest = &xml[start..];
    let end = rest.find('>')?;
    let header = &rest[..end];
    let key = format!("{}=\"", attr);
    let kpos = header.find(&key)?;
    let vrest = &header[kpos + key.len()..];
    let vend = vrest.find('"')?;
    Some(vrest[..vend].to_string())
}

fn extract_xml_meta(xml: &str) -> (String, String, String, String) {
    let class_name = xml_attr(xml, "Build", "className").unwrap_or_else(|| "Unknown".into());
    let asc_name = xml_attr(xml, "Build", "ascendClassName").unwrap_or_else(|| "None".into());
    let tree_version = xml_attr(xml, "Spec", "treeVersion")
        .or_else(|| xml_attr(xml, "TreeSpec", "treeVersion"))
        .unwrap_or_else(|| "1_0".into());
    let main_skill = xml_attr(xml, "Skill", "label")
        .filter(|s| !s.trim().is_empty())
        .or_else(|| xml_attr(xml, "Gem", "nameSpec"))
        .unwrap_or_else(|| "Guide Build".into());
    (class_name, asc_name, tree_version, main_skill)
}

fn xml_all_tags<'a>(xml: &'a str, tag: &str) -> Vec<&'a str> {
    let needle = format!("<{}", tag);
    let mut out = Vec::new();
    let mut pos = 0;
    while let Some(idx) = xml[pos..].find(&needle) {
        let abs = pos + idx;
        let after = abs + needle.len();
        let next_ch = xml[after..].chars().next().unwrap_or(' ');
        if next_ch == ' ' || next_ch == '\t' || next_ch == '\n' || next_ch == '\r' || next_ch == '>' || next_ch == '/' {
            if let Some(end) = xml[abs..].find('>') {
                out.push(&xml[abs..=abs + end]);
                pos = abs + end + 1;
                continue;
            }
        }
        pos = after;
    }
    out
}

fn attr_in_tag(tag_str: &str, attr: &str) -> Option<String> {
    let key = format!("{}=\"", attr);
    let kpos = tag_str.find(&key)?;
    let vrest = &tag_str[kpos + key.len()..];
    let vend = vrest.find('"')?;
    Some(vrest[..vend].to_string())
}

/// Validates that a guide XML represents a playable, complete build for the target patch.
pub fn validate_guide_xml(
    xml: &str,
    expected_skill: &str,
    latest_tree_version: &str,
) -> Result<(), String> {
    let trimmed = xml.trim();
    if trimmed.is_empty() || (!trimmed.contains("<PathOfBuilding2") && !trimmed.contains("<PathOfBuilding")) {
        return Err("Not a valid Path of Building 2 XML build.".into());
    }
    let build_tags = xml_all_tags(trimmed, "Build");
    let Some(build_tag) = build_tags.first() else {
        return Err("Missing <Build> section.".into());
    };
    let level: u32 = attr_in_tag(build_tag, "level")
        .and_then(|s| s.parse().ok())
        .unwrap_or(1);
    let ascend = attr_in_tag(build_tag, "ascendClassName").unwrap_or_else(|| "None".into());

    let spec_tags = xml_all_tags(trimmed, "Spec");
    let tree_version = spec_tags
        .first()
        .and_then(|t| attr_in_tag(t, "treeVersion"))
        .or_else(|| xml_attr(trimmed, "TreeSpec", "treeVersion"))
        .unwrap_or_default();
    if tree_version != latest_tree_version {
        return Err(format!(
            "Tree version '{}' does not match latest '{}'.",
            tree_version, latest_tree_version
        ));
    }

    let max_nodes = spec_tags
        .iter()
        .filter_map(|t| attr_in_tag(t, "nodes"))
        .map(|s| s.split(',').filter(|p| !p.trim().is_empty()).count())
        .max()
        .unwrap_or(0);
    let min_nodes = if level >= 70 { 50 } else { (level / 2).max(10) as usize };
    if max_nodes < min_nodes {
        return Err(format!(
            "Incomplete passive tree: only {} allocated nodes for level {} (need >= {}).",
            max_nodes, level, min_nodes
        ));
    }

    if level >= 40 && (ascend.trim().is_empty() || ascend.eq_ignore_ascii_case("None")) {
        return Err(format!(
            "Level {} guide is missing an Ascendancy class.",
            level
        ));
    }

    let equipped_slots = xml_all_tags(trimmed, "Slot")
        .into_iter()
        .filter(|t| {
            let id_ok = attr_in_tag(t, "itemId")
                .and_then(|v| v.parse::<u64>().ok())
                .unwrap_or(0)
                > 0;
            if !id_ok {
                return false;
            }
            let sname = attr_in_tag(t, "name").unwrap_or_default();
            !sname.starts_with("Flask") && !sname.starts_with("Charm") && !sname.starts_with("Jewel")
        })
        .count();
    if equipped_slots < 6 {
        return Err(format!(
            "Incomplete gear: only {} main gear slots equipped (need >= 6).",
            equipped_slots
        ));
    }

    let want = expected_skill.trim().to_lowercase();
    if !want.is_empty() && want != "guide build" {
        let matched = xml_all_tags(trimmed, "Gem").into_iter().any(|t| {
            let enabled = attr_in_tag(t, "enabled")
                .map(|v| !v.eq_ignore_ascii_case("false"))
                .unwrap_or(true);
            if !enabled {
                return false;
            }
            let nspec = attr_in_tag(t, "nameSpec").unwrap_or_default().to_lowercase();
            let sid = attr_in_tag(t, "skillId").unwrap_or_default().to_lowercase();
            nspec.contains(&want) || sid.contains(&want)
        });
        if !matched {
            return Err(format!(
                "Guide does not include an enabled '{}' skill gem.",
                expected_skill
            ));
        }
    }

    Ok(())
}

fn sanitize_id(input: &str) -> String {
    let mut out = String::new();
    for ch in input.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
        } else if (ch == '-' || ch == '_' || ch == ' ') && !out.ends_with('-') {
            out.push('-');
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        format!("pinned-{}", now_epoch_s())
    } else {
        trimmed.chars().take(48).collect()
    }
}

pub struct GuideCatalog {
    root_dir: PathBuf,
    cache_path: PathBuf,
    pinned_path: PathBuf,
}

impl GuideCatalog {
    pub fn new(root_dir: PathBuf) -> Self {
        let dir = config_dir();
        Self {
            root_dir,
            cache_path: dir.join("guides_cache.json"),
            pinned_path: dir.join("pinned_guides.json"),
        }
    }

    pub fn with_paths(root_dir: PathBuf, cache_path: PathBuf, pinned_path: PathBuf) -> Self {
        Self {
            root_dir,
            cache_path,
            pinned_path,
        }
    }

    fn load_bundled_catalog(&self) -> Vec<GuideEntry> {
        let path = self.root_dir.join("guides").join("catalog.json");
        let Ok(raw) = fs::read_to_string(path) else {
            return Vec::new();
        };
        serde_json::from_str::<Vec<GuideEntry>>(&raw).unwrap_or_default()
    }

    fn load_cached_catalog(&self) -> Option<RemoteCacheFile> {
        let raw = fs::read_to_string(&self.cache_path).ok()?;
        serde_json::from_str::<RemoteCacheFile>(&raw).ok()
    }

    fn save_cached_catalog(&self, guides: &[GuideEntry]) {
        if let Some(parent) = self.cache_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let payload = RemoteCacheFile {
            fetched_epoch_s: now_epoch_s(),
            guides: guides.to_vec(),
        };
        if let Ok(json) = serde_json::to_string_pretty(&payload) {
            let _ = fs::write(&self.cache_path, json);
        }
    }

    fn fetch_remote_catalog(&self) -> Option<Vec<GuideEntry>> {
        let agent = ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(5))
            .user_agent("PathTune/1.3 (PoE2 Build Workbench)")
            .build();
        let resp = agent.get(REMOTE_CATALOG_URL).call().ok()?;
        let body = resp.into_string().ok()?;
        let parsed = serde_json::from_str::<Vec<GuideEntry>>(&body).ok()?;
        if parsed.is_empty() {
            return None;
        }
        self.save_cached_catalog(&parsed);
        Some(parsed)
    }

    fn load_pinned_records(&self) -> Vec<PinnedGuideRecord> {
        let Ok(raw) = fs::read_to_string(&self.pinned_path) else {
            return Vec::new();
        };
        serde_json::from_str::<Vec<PinnedGuideRecord>>(&raw).unwrap_or_default()
    }

    fn save_pinned_records(&self, records: &[PinnedGuideRecord]) -> Result<(), EngineError> {
        if let Some(parent) = self.pinned_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let json = serde_json::to_string_pretty(records)
            .map_err(|e| EngineError::Ipc(format!("pinned guides serialize error: {}", e)))?;
        fs::write(&self.pinned_path, json)?;
        Ok(())
    }

    pub fn list(&self, latest_tree_version: &str, force_refresh: bool) -> GuidesState {
        let now = now_epoch_s();
        let (mut guides, source) = if force_refresh {
            if let Some(remote) = self.fetch_remote_catalog() {
                (remote, "remote".to_string())
            } else {
                (self.load_bundled_catalog(), "bundled".to_string())
            }
        } else if let Some(cached) = self.load_cached_catalog() {
            if now.saturating_sub(cached.fetched_epoch_s) <= CACHE_TTL_SECS && !cached.guides.is_empty() {
                (cached.guides, "cache".to_string())
            } else if let Some(remote) = self.fetch_remote_catalog() {
                (remote, "remote".to_string())
            } else {
                (cached.guides, "cache-stale".to_string())
            }
        } else if let Some(remote) = self.fetch_remote_catalog() {
            (remote, "remote".to_string())
        } else {
            (self.load_bundled_catalog(), "bundled".to_string())
        };

        // Always merge any bundled archetypes missing from a stale remote/cache catalog
        let bundled = self.load_bundled_catalog();
        for b in bundled {
            if !guides.iter().any(|g| g.id == b.id) {
                guides.push(b);
            }
        }

        // Filter out any bundled guide XML that fails the build completeness quality gate (B03)
        guides.retain(|g| {
            if let Some(rel) = g.bundled_xml_path.as_deref() {
                let safe_rel = Path::new(rel);
                if !safe_rel.is_absolute() && !rel.contains("..") {
                    let full = self.root_dir.join(safe_rel);
                    if let Ok(xml) = fs::read_to_string(&full) {
                        return validate_guide_xml(&xml, &g.main_skill, latest_tree_version).is_ok();
                    }
                }
                return false;
            }
            true
        });

        for g in &mut guides {
            g.is_pinned = false;
            g.is_current_patch = g.tree_version == latest_tree_version;
        }

        let pinned: Vec<GuideEntry> = self
            .load_pinned_records()
            .into_iter()
            .map(|mut rec| {
                rec.entry.is_pinned = true;
                rec.entry.is_current_patch = rec.entry.tree_version == latest_tree_version;
                rec.entry
            })
            .collect();

        GuidesState {
            latest_tree_version: latest_tree_version.to_string(),
            source,
            guides,
            pinned,
        }
    }

    pub fn pin_url(
        &self,
        url: &str,
        custom_title: Option<&str>,
        latest_tree_version: &str,
    ) -> Result<GuideEntry, EngineError> {
        let trimmed = url.trim();
        let (raw_code, site) = fetch_share_code(trimmed)?;
        let xml = if raw_code.trim_start().starts_with('<') {
            raw_code
        } else {
            decode_share_code(&raw_code).map_err(|e| EngineError::Lua(e.to_string()))?
        };
        let (class_name, asc_name, tree_version, main_skill) = extract_xml_meta(&xml);
        let title = custom_title
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from)
            .unwrap_or_else(|| format!("{} — {} ({})", asc_name, main_skill, site));

        let id = format!("pin-{}-{}", sanitize_id(&title), now_epoch_s() % 100_000);
        let entry = GuideEntry {
            id: id.clone(),
            title,
            author: site.to_string(),
            class_name,
            ascend_class_name: asc_name,
            main_skill,
            playstyle: "Pinned Creator Link".into(),
            game_patch: format!("Tree {}", tree_version.replace('_', ".")),
            tree_version: tree_version.clone(),
            verified_at: today_iso_date(),
            source_type: "pinned_url".into(),
            source_url: Some(trimmed.to_string()),
            bundled_xml_path: None,
            is_pinned: true,
            is_current_patch: tree_version == latest_tree_version,
        };

        let mut records = self.load_pinned_records();
        records.retain(|r| r.entry.source_url.as_deref() != Some(trimmed));
        records.insert(
            0,
            PinnedGuideRecord {
                entry: entry.clone(),
                cached_xml: xml,
            },
        );
        self.save_pinned_records(&records)?;
        Ok(entry)
    }

    pub fn unpin(&self, id: &str) -> Result<bool, EngineError> {
        let mut records = self.load_pinned_records();
        let before = records.len();
        records.retain(|r| r.entry.id != id);
        let removed = records.len() < before;
        if removed {
            self.save_pinned_records(&records)?;
        }
        Ok(removed)
    }

    pub fn refresh_pinned(&self, id: &str, latest_tree_version: &str) -> Result<GuideEntry, EngineError> {
        let mut records = self.load_pinned_records();
        let Some(rec) = records.iter_mut().find(|r| r.entry.id == id) else {
            return Err(EngineError::Lua(format!("Pinned guide '{}' not found.", id)));
        };
        let url = rec
            .entry
            .source_url
            .clone()
            .ok_or_else(|| EngineError::Lua("Pinned guide has no source URL.".into()))?;
        let (raw_code, _site) = fetch_share_code(&url)?;
        let xml = if raw_code.trim_start().starts_with('<') {
            raw_code
        } else {
            decode_share_code(&raw_code).map_err(|e| EngineError::Lua(e.to_string()))?
        };
        let (class_name, asc_name, tree_version, main_skill) = extract_xml_meta(&xml);
        rec.entry.class_name = class_name;
        rec.entry.ascend_class_name = asc_name;
        rec.entry.tree_version = tree_version.clone();
        rec.entry.game_patch = format!("Tree {}", tree_version.replace('_', "."));
        rec.entry.main_skill = main_skill;
        rec.entry.verified_at = today_iso_date();
        rec.entry.is_current_patch = tree_version == latest_tree_version;
        rec.cached_xml = xml;
        let out = rec.entry.clone();
        self.save_pinned_records(&records)?;
        Ok(out)
    }

    pub fn resolve_guide_xml(&self, id: &str) -> Result<(String, String), EngineError> {
        // 1. Check pinned guides first
        for rec in self.load_pinned_records() {
            if rec.entry.id == id {
                return Ok((rec.entry.title, rec.cached_xml));
            }
        }
        // 2. Check cached / bundled catalog
        let state = self.list("1_0", false);
        let entry = state
            .guides
            .into_iter()
            .find(|g| g.id == id)
            .ok_or_else(|| EngineError::Lua(format!("Guide '{}' not found.", id)))?;

        if let Some(rel) = entry.bundled_xml_path.as_deref() {
            let safe_rel = Path::new(rel);
            if !safe_rel.is_absolute() && !rel.contains("..") {
                let full = self.root_dir.join(safe_rel);
                if full.is_file() {
                    let xml = fs::read_to_string(&full)?;
                    return Ok((entry.title, xml));
                }
            }
        }

        if let Some(url) = entry.source_url.as_deref() {
            let (raw_code, _) = fetch_share_code(url)?;
            let xml = if raw_code.trim_start().starts_with('<') {
                raw_code
            } else {
                decode_share_code(&raw_code).map_err(|e| EngineError::Lua(e.to_string()))?
            };
            return Ok((entry.title, xml));
        }

        Err(EngineError::Lua(format!("Guide '{}' has no loadable XML or URL.", id)))
    }
}
