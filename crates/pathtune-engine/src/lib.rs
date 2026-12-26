pub mod ask;
pub mod builds;
pub mod cache;
pub mod clipboard;
pub mod import_url;
pub mod oauth;
pub mod share_code;
pub mod worker;

pub use ask::AskResponse;
pub use builds::{
    active_builds_dir, create_folder_in, default_builds_dir, delete_build_from,
    detect_classic_pob2_builds_dir, duplicate_build_in, import_classic_pob2_builds, list_library,
    list_library_in, read_build_from, rename_build_in, safe_copy_import_from, save_build_to,
    set_custom_builds_dir, LibrarySettings, LibraryState, Pob2ImportResult, SavedBuildMeta,
};
pub use cache::{CacheStats, CalcCache};
pub use clipboard::{is_poe2_item_text, ClipboardWatcher, DefaultClipboardWatcher};
pub use import_url::{fetch_share_code, resolve_build_url};
pub use oauth::{
    build_authorization_request, build_pkce_challenge, AuthorizationRequest, PkceChallenge,
    POE_OAUTH_AUTHORIZE_URL, POE_OAUTH_SCOPES,
};
pub use share_code::{decode_share_code, encode_share_code, ShareCodeError};
pub use worker::{CachedResult, EngineError, EngineSupervisor, GoldenBuildMeta, HealthStatus, GOLDEN_BUILDS};

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn repo_root() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .parent()
            .unwrap()
            .to_path_buf()
    }

    #[test]
    fn test_share_code_roundtrip() {
        let sample_xml = "<PathOfBuilding2><Build level=\"88\" className=\"Monk\"/></PathOfBuilding2>";
        let encoded = encode_share_code(sample_xml).expect("encode should succeed");
        assert!(!encoded.contains('+'));
        assert!(!encoded.contains('/'));
        let decoded = decode_share_code(&format!("  {}\n  ", encoded)).expect("decode should succeed");
        assert_eq!(decoded, sample_xml);
    }

    #[test]
    fn test_golden_builds_load() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker should start");
        for g in GOLDEN_BUILDS {
            let snap = sup.load_golden(g.id).expect("golden build should load");
            let v = snap.get("vitals").expect("vitals present");
            let dps = v.get("CombinedDPS").and_then(|x| x.as_f64()).unwrap_or(0.0);
            let ehp = v.get("TotalEHP").and_then(|x| x.as_f64()).unwrap_or(0.0);
            let spirit = v.get("Spirit").and_then(|x| x.as_f64()).unwrap_or(0.0);
            assert!(dps > 0.0, "{} DPS was {}", g.id, dps);
            assert!(ehp > 0.0, "{} eHP was {}", g.id, ehp);
            assert!(spirit >= 100.0, "{} Spirit was {}", g.id, spirit);
        }
    }

    #[test]
    fn test_worker_crash_recovery() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker should start");
        let before = sup.load_golden("invoker_monk").expect("load invoker_monk");
        let before_dps = before["vitals"]["CombinedDPS"].as_f64().unwrap();
        let old_pid = sup.force_kill_worker_for_test();
        assert!(old_pid > 0);
        let after = sup.get_snapshot().expect("auto-respawn + reload should recover snapshot");
        let after_dps = after["vitals"]["CombinedDPS"].as_f64().unwrap();
        let health = sup.health().expect("health ok");
        assert!(health.respawn_count >= 1, "expected respawn_count >= 1, got {}", health.respawn_count);
        assert_ne!(health.pid, old_pid);
        assert!((before_dps - after_dps).abs() < 1e-6, "DPS mismatch after recovery: {} vs {}", before_dps, after_dps);
    }

    #[test]
    fn test_warm_cache_sub_ms() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker should start");
        sup.load_golden("invoker_monk").expect("load invoker_monk");
        let sample_ring = "\
Item Class: Rings
Rarity: Rare
Test Band
Biostatic Ring
LevelReq: 52
Implicits: 1
+12% to Lightning Resistance
+75 to maximum Life
+42% to Lightning Resistance
+30% to Cold Resistance";

        let cold = sup.preview_item(sample_ring, Some("Ring 1")).expect("cold preview ok");
        assert!(!cold.cached, "first preview should be cache miss");
        let warm = sup.preview_item(sample_ring, Some("Ring 1")).expect("warm preview ok");
        assert!(warm.cached, "second preview should be cache hit");
        assert!(warm.elapsed_us < 1000, "warm cache hit took {}us (expected <1000us)", warm.elapsed_us);
    }

    #[test]
    fn test_resolve_build_url() {
        assert_eq!(
            resolve_build_url("https://pobb.in/AbC123_-x"),
            Some(("https://pobb.in/pob/AbC123_-x".into(), "pobb.in"))
        );
        assert_eq!(
            resolve_build_url("https://poe.ninja/poe2/pob/77xYz?tab=tree"),
            Some(("https://poe.ninja/poe2/pob/raw/77xYz".into(), "poe.ninja"))
        );
        assert_eq!(
            resolve_build_url("https://pastebin.com/AbCd1234"),
            Some(("https://pastebin.com/raw/AbCd1234".into(), "pastebin.com"))
        );
        assert!(resolve_build_url("https://evil.example.com/pob/123").is_none());
        assert!(resolve_build_url("https://pobb.in/../../etc/passwd").is_none());
    }

    #[test]
    fn test_oauth_authorization_request() {
        let req = build_authorization_request("pathtune-demo", "http://127.0.0.1:1420/oauth/callback")
            .expect("should build PKCE URL");
        assert!(req.authorize_url.starts_with(POE_OAUTH_AUTHORIZE_URL));
        assert!(req.authorize_url.contains("code_challenge_method=S256"));
        assert!(req.authorize_url.contains("account%3Acharacters"));
        assert!(build_authorization_request("   ", "http://127.0.0.1:1420").is_err());
    }

    #[test]
    fn test_full_tree_static_and_undo_redo() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker should start");
        let snap1 = sup.load_golden("invoker_monk").expect("load invoker_monk");
        let lvl1 = snap1["meta"]["level"].as_u64().unwrap();
        let tree_static = sup.get_tree_static().expect("get_tree_static");
        let node_count = tree_static["nodes"].as_array().map(|a| a.len()).unwrap_or(0);
        let edge_count = tree_static["edges"].as_array().map(|a| a.len()).unwrap_or(0);
        assert!(node_count > 3000, "expected full PoE 2 tree (>3000 nodes), got {}", node_count);
        assert!(edge_count > 3000, "expected full PoE 2 edges (>3000), got {}", edge_count);

        let snap2 = sup
            .set_character(serde_json::json!({ "level": 95 }))
            .expect("set level 95");
        assert_eq!(snap2["meta"]["level"].as_u64().unwrap(), 95);
        assert!(sup.health().unwrap().can_undo);

        let snap_undo = sup.undo().expect("undo should restore previous level");
        assert_eq!(snap_undo["meta"]["level"].as_u64().unwrap(), lvl1);
        assert!(sup.health().unwrap().can_redo);

        let snap_redo = sup.redo().expect("redo should restore level 95");
        assert_eq!(snap_redo["meta"]["level"].as_u64().unwrap(), 95);
    }

    #[test]
    fn test_local_library_and_safe_pob2_import() {
        let base = std::env::temp_dir().join(format!("pathtune_lib_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let pob_dir = base.join("pob2_builds");
        let pt_dir = base.join("pathtune_builds");
        std::fs::create_dir_all(pob_dir.join("LeagueStarters")).unwrap();
        let sample_xml = "<PathOfBuilding2><Build level=\"88\" className=\"Monk\" ascendClassName=\"Invoker\"/></PathOfBuilding2>";
        std::fs::write(pob_dir.join("LeagueStarters").join("MyMonk.xml"), sample_xml).unwrap();

        let imp = safe_copy_import_from(&pob_dir, &pt_dir).expect("safe copy import");
        assert_eq!(imp.imported, 1);
        assert_eq!(imp.skipped, 0);
        // Classic PoB 2 file must remain untouched
        assert!(pob_dir.join("LeagueStarters").join("MyMonk.xml").is_file());

        let lib = list_library_in(&pt_dir, false).expect("list library");
        assert_eq!(lib.builds.len(), 1);
        assert_eq!(lib.builds[0].class_name, "Monk");
        assert_eq!(lib.builds[0].level, 88);
        assert_eq!(lib.builds[0].folder, "LeagueStarters");

        let dup = duplicate_build_in(&pt_dir, "LeagueStarters/MyMonk.xml", None).expect("duplicate");
        assert!(dup.name.contains("Copy"));
        delete_build_from(&pt_dir, &dup.rel_path).expect("delete dup");

        let _ = std::fs::remove_dir_all(&base);
    }
}
