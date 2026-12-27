use serde::{Deserialize, Serialize};
use std::time::Duration;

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
pub fn check_app_update(current_version: &str) -> UpdateCheckResult {
    let fallback = UpdateCheckResult {
        update_available: false,
        current_version: current_version.to_string(),
        latest_version: current_version.to_string(),
        release_tag: format!("v{}", current_version),
        download_url: None,
        release_url: None,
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
        }
    } else {
        fallback
    }
}
