use serde::{Deserialize, Serialize};
use std::time::Duration;

/// Last game patch the bundled Path of Building data was compared with. Change both when the vendored PoB 2 is updated.
const DATA_PATCH: &str = "1.0.1.2";
const POB_VERSION: &str = "0.28.1";
/// One line with the live game version, from the public RePoE export of the game files.
const GAME_VERSION_URL: &str = "https://repoe-fork.github.io/poe2/version.txt";
const POB_MANIFEST_URL: &str = "https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/master/manifest.xml";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DataStatus {
    pub data_patch: String,
    pub game_patch: Option<String>,
    pub pob_version: String,
    pub latest_pob: Option<String>,
    /// "new-patch", "newer-data", "small-patch", "current" or "unknown" (offline)
    pub state: &'static str,
}

fn version_numbers(text: &str) -> Option<Vec<u32>> {
    let v: Option<Vec<u32>> = text.trim().split('.').map(|p| p.parse().ok()).collect();
    v.filter(|v| v.len() >= 3)
}

fn short(v: &[u32]) -> String {
    v.iter().take(3).map(u32::to_string).collect::<Vec<_>>().join(".")
}

fn compare_data(game: Option<&str>, pob: Option<&str>) -> DataStatus {
    let data = version_numbers(DATA_PATCH).unwrap_or_default();
    let game = game.and_then(version_numbers);
    let pob = pob.and_then(version_numbers);
    let state = match (&game, &pob) {
        (Some(g), _) if g[..3] > data[..3] => "new-patch",
        (_, Some(p)) if Some(p) > version_numbers(POB_VERSION).as_ref() => "newer-data",
        (Some(g), _) if g[..g.len().min(4)] > data[..] => "small-patch",
        (Some(_), _) => "current",
        _ => "unknown",
    };
    DataStatus {
        data_patch: short(&data),
        game_patch: game.map(|g| short(&g)),
        pob_version: POB_VERSION.into(),
        latest_pob: pob.map(|p| short(&p)),
        state,
    }
}

fn check_data() -> DataStatus {
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(5)).user_agent(crate::oauth::USER_AGENT).build();
    let get = |url: &str| agent.get(url).call().ok()?.into_string().ok();
    let game = get(GAME_VERSION_URL);
    let manifest = get(POB_MANIFEST_URL);
    let pob = manifest.as_deref().and_then(manifest_version);
    compare_data(game.as_deref(), pob)
}

fn manifest_version(xml: &str) -> Option<&str> {
    xml.split_once("<Version number=\"")?.1.split('"').next()
}

const RELEASES_API_URL: &str = "https://api.github.com/repos/iKIRK8/pathtune/releases?per_page=5";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub update_available: bool,
    pub current_version: String,
    pub latest_version: String,
    pub release_tag: String,
    pub download_url: Option<String>,
    pub release_url: Option<String>,
    pub data_status: Option<DataStatus>,
}

/// Looks for a newer PathTune, and for a game patch or Path of Building data newer than this version holds.
pub fn check_app_update(current_version: &str) -> UpdateCheckResult {
    std::thread::scope(|s| {
        let data = s.spawn(check_data);
        let mut result = check_release(current_version);
        result.data_status = data.join().ok();
        result
    })
}

fn parse_semver(tag: &str) -> Option<(u64, u64, u64)> {
    let cleaned = tag
        .trim()
        .trim_start_matches('v')
        .trim_start_matches('V');
    let core = cleaned.split('-').next().unwrap_or(cleaned);
    let mut parts = core.split('.');
    let maj = parts.next()?.parse().ok()?;
    let min = parts.next().unwrap_or("0").parse().ok()?;
    let pat = parts.next().unwrap_or("0").parse().ok()?;
    Some((maj, min, pat))
}

#[derive(Deserialize)]
struct GhRelease {
    tag_name: String,
    #[serde(default)]
    html_url: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    assets: Vec<GhAsset>,
}

#[derive(Deserialize)]
struct GhAsset {
    name: String,
    browser_download_url: String,
}

/// Non-blocking GitHub Releases check (includes prereleases because beta installers ship with --prerelease).
/// Always fails silently with `update_available: false` when offline or rate-limited.
fn check_release(current_version: &str) -> UpdateCheckResult {
    let fallback = UpdateCheckResult {
        update_available: false,
        current_version: current_version.to_string(),
        latest_version: current_version.to_string(),
        release_tag: format!("v{}", current_version),
        download_url: None,
        release_url: None,
        data_status: None,
    };

    let Some(cur_sv) = parse_semver(current_version) else {
        return fallback;
    };

    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(5))
        .user_agent(&format!("PathTune/{} (UpdateCheck)", current_version))
        .build();

    let Ok(resp) = agent
        .get(RELEASES_API_URL)
        .set("Accept", "application/vnd.github+json")
        .call()
    else {
        return fallback;
    };

    let Ok(body) = resp.into_string() else {
        return fallback;
    };

    let Ok(releases) = serde_json::from_str::<Vec<GhRelease>>(&body) else {
        return fallback;
    };

    let mut best: Option<((u64, u64, u64), GhRelease, String)> = None;
    for rel in releases {
        if rel.draft {
            continue;
        }
        let Some(sv) = parse_semver(&rel.tag_name) else {
            continue;
        };
        if sv <= cur_sv {
            continue;
        }
        let Some(exe) = rel
            .assets
            .iter()
            .find(|a| a.name.to_ascii_lowercase().ends_with("x64-setup.exe"))
        else {
            continue;
        };
        let download_url = exe.browser_download_url.clone();
        if best.as_ref().map(|(bsv, _, _)| sv > *bsv).unwrap_or(true) {
            best = Some((sv, rel, download_url));
        }
    }

    if let Some((sv, rel, dl)) = best {
        UpdateCheckResult {
            update_available: true,
            current_version: current_version.to_string(),
            latest_version: format!("{}.{}.{}", sv.0, sv.1, sv.2),
            release_tag: rel.tag_name,
            download_url: Some(dl),
            release_url: Some(rel.html_url),
            data_status: None,
        }
    } else {
        fallback
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn data_status_says_when_the_game_or_pob_moved_on() {
        let state = |game, pob| compare_data(game, pob).state;
        assert_eq!(state(Some("1.0.1.2.2\n"), Some("0.28.1")), "current");
        assert_eq!(state(Some("1.0.1.3"), Some("0.28.1")), "small-patch");
        assert_eq!(state(Some("1.0.2.1"), Some("0.29.0")), "new-patch");
        assert_eq!(state(Some("1.1.0"), None), "new-patch");
        assert_eq!(state(Some("1.0.1.2"), Some("0.28.2")), "newer-data");
        assert_eq!(state(None, Some("0.29.0")), "newer-data");
        assert_eq!(state(None, None), "unknown");
        assert_eq!(state(Some("<html>not found</html>"), None), "unknown", "an error page is not a patch");
        assert_eq!(compare_data(Some("1.0.2.1.4"), None).game_patch.as_deref(), Some("1.0.2"));
    }

    #[test]
    fn data_version_matches_the_vendored_pob() {
        let xml = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../vendor/PathOfBuilding-PoE2/manifest.xml")).unwrap();
        assert_eq!(manifest_version(&xml), Some(POB_VERSION));
    }
}
