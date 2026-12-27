pub mod ask;
pub mod builds;
pub mod cache;
pub mod clipboard;
pub mod compare;
pub mod guides;
pub mod import_url;
pub mod oauth;
pub mod share_code;
pub mod updater;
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
pub use compare::{build_compare_report, CompareManager};
pub use guides::{GuideCatalog, GuideEntry, GuidesState};
pub use import_url::{fetch_share_code, resolve_build_url, upload_to_pobbin};
pub use oauth::{
    build_authorization_request, build_pkce_challenge, is_allowed_external_url, open_external_url,
    AuthorizationRequest, OAuthManager, OAuthSessionStatus, PkceChallenge, PoeCharacterSummary,
    POE_OAUTH_AUTHORIZE_URL, POE_OAUTH_SCOPES,
};
pub use share_code::{decode_share_code, encode_share_code, ShareCodeError};
pub use updater::{check_app_update, UpdateCheckResult};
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

    #[test]
    fn test_undo_cleared_on_build_switch() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker should start");
        sup.load_golden("invoker_monk").expect("load invoker_monk");
        sup.set_character(serde_json::json!({ "level": 92 })).expect("mutate level");
        assert!(sup.health().unwrap().can_undo, "expected can_undo after mutation");
        sup.load_golden("stormweaver_spark").expect("switch build");
        let h = sup.health().unwrap();
        assert!(!h.can_undo && !h.can_redo, "undo/redo stacks must clear when loading a different build");
    }

    #[test]
    fn test_manage_sets_and_skill_gem_picker() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker should start");
        sup.load_golden("invoker_monk").expect("load invoker_monk");

        let snap = sup
            .manage_sets(serde_json::json!({ "op": "new_loadout", "name": "Endgame" }))
            .expect("new_loadout");
        let loadouts = snap["sets"]["loadouts"].as_array().expect("loadouts array");
        assert!(
            loadouts.iter().any(|l| l["name"].as_str() == Some("Endgame")),
            "Endgame loadout missing: {:?}",
            loadouts
        );
        // Switch back to Default so group 1 exists for gem ranking test
        sup.set_loadout(serde_json::json!({ "name": "Default" })).expect("switch back to Default");

        let ranked = sup
            .list_gems_ranked(serde_json::json!({ "groupIndex": 1, "mode": "support", "limit": 10 }))
            .expect("list_gems_ranked");
        assert!(ranked["totalCompatible"].as_u64().unwrap_or(0) > 50);
        assert!(!ranked["gems"].as_array().unwrap().is_empty());

        let snap2 = sup
            .skill_action(serde_json::json!({ "op": "create_group", "label": "Test Group", "includeInFullDPS": true }))
            .expect("create_group");
        let gi = snap2["skills"]["groups"].as_array().unwrap().len();
        let snap3 = sup
            .skill_action(serde_json::json!({ "op": "add_gem", "groupIndex": gi, "gemName": "Ice Strike" }))
            .expect("add_gem");
        assert_eq!(snap3["skills"]["groups"][gi - 1]["gems"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn test_uniques_crafter_and_bench() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker should start");
        sup.load_golden("invoker_monk").expect("load invoker_monk");

        let uniq = sup
            .search_uniques_ranked(serde_json::json!({ "slotName": "Ring 1", "search": "", "limit": 5 }))
            .expect("search_uniques_ranked");
        assert!(!uniq["uniques"].as_array().unwrap().is_empty());

        let cat = sup
            .crafter_catalog(serde_json::json!({ "slotName": "Amulet" }))
            .expect("crafter_catalog");
        assert!(!cat["bases"].as_array().unwrap().is_empty());
        assert!(!cat["anoints"].as_array().unwrap().is_empty());

        let preview = sup
            .crafter_build_item(serde_json::json!({
                "action": "preview",
                "slotName": "Amulet",
                "baseName": "Crimson Amulet",
                "name": "Test Amulet",
                "prefixes": ["+80 to maximum Life"],
                "suffixes": ["+40% to Lightning Resistance"],
            }))
            .expect("craft preview");
        assert!(preview["deltas"]["ehpPct"].is_number());

        let benched = sup
            .crafter_build_item(serde_json::json!({
                "action": "bench",
                "slotName": "Amulet",
                "baseName": "Crimson Amulet",
                "name": "Bench Test Amulet",
                "prefixes": ["+70 to maximum Life"],
            }))
            .expect("craft bench");
        let bench_items = benched["snapshot"]["benchItems"].as_array().unwrap();
        let added = bench_items
            .iter()
            .find(|i| i["name"].as_str().unwrap_or("").contains("Bench Test Amulet"))
            .expect("benched item should appear in benchItems");
        let item_id = added["id"].as_u64().unwrap();
        let after_del = sup
            .item_bench_action(serde_json::json!({ "op": "delete_item", "itemId": item_id }))
            .expect("delete bench item");
        assert!(!after_del["benchItems"].as_array().unwrap().iter().any(|i| i["id"].as_u64() == Some(item_id)));
    }

    #[test]
    fn test_compare_calcs_trade_party() {
        let root = repo_root();
        let sup = EngineSupervisor::discover(&root).expect("main worker");
        sup.load_golden("invoker_monk").expect("load invoker_monk");

        let cmp = CompareManager::new(root);
        let report = cmp
            .load_reference(&sup, "golden", "deadeye_la", None)
            .expect("compare load");
        assert!(!report["summary"].as_array().unwrap().is_empty());
        assert!(!report["vitalsDiff"].as_array().unwrap().is_empty());
        assert!(
            !report["treeDiff"]["onlyInMine"].as_array().unwrap().is_empty()
                || !report["treeDiff"]["onlyInRef"].as_array().unwrap().is_empty()
        );

        let overview = sup.get_calcs_overview().expect("calcs overview");
        assert_eq!(overview["sections"].as_array().unwrap().len(), 5);
        let bd = sup.get_stat_breakdown("Life").expect("breakdown Life");
        assert!(!bd["sources"]["base"].as_array().unwrap().is_empty());

        let trade = sup
            .trade_generate_query(serde_json::json!({ "slotName": "Ring 1", "mode": "balanced" }))
            .expect("trade query");
        assert!(trade["url"].as_str().unwrap().starts_with("https://www.pathofexile.com/trade2/search/poe2/"));

        let mods = sup.config_search_mods("lightning resistance").expect("search mods");
        assert!(!mods["mods"].as_array().unwrap().is_empty());

        let p0 = sup.party_action(serde_json::json!({ "op": "get" })).expect("party get");
        assert!(p0.is_object());
        sup.party_action(serde_json::json!({ "op": "set", "enemyCond": "Condition:Blinded" }))
            .expect("party set");
        let p_clr = sup.party_action(serde_json::json!({ "op": "clear" })).expect("party clear");
        assert_eq!(p_clr["party"]["enemyCond"].as_str(), Some(""));

        assert_eq!(
            resolve_build_url("https://maxroll.gg/poe2/pob/abc123"),
            Some(("https://maxroll.gg/poe2/api/pob/abc123".into(), "maxroll.gg"))
        );

        let tree_st = sup.get_tree_static().expect("tree static");
        assert!(!tree_st["watermarks"].as_array().unwrap().is_empty());

        let planner = sup.export_poe2_planner().expect("export planner");
        let planner_json = planner["json"].as_str().unwrap();
        let snap_planner = sup
            .load_character_json(planner_json, "Planner Import Test")
            .expect("import .build planner json");
        assert!(snap_planner["meta"]["pointsUsed"].as_f64().unwrap() > 10.0);

        let ggg_char_json = serde_json::json!({
            "character": {
                "name": "ExileTestMonk",
                "class": "Invoker",
                "league": "Standard",
                "level": 76,
                "passives": {
                    "hashes": [],
                    "jewel_data": {},
                    "specialisations": {},
                    "skill_overrides": {},
                    "quest_stats": []
                },
                "equipment": [],
                "jewels": [],
                "skills": []
            }
        })
        .to_string();
        let snap_char = sup
            .load_character_json(&ggg_char_json, "ExileTestMonk")
            .expect("import GGG character JSON");
        assert_eq!(snap_char["meta"]["level"].as_u64(), Some(76));
    }

    #[test]
    fn test_trade_weapon1_weights_and_schema() {
        use base64::engine::general_purpose::URL_SAFE_NO_PAD;
        use base64::Engine;
        use flate2::read::GzDecoder;
        use std::io::Read;

        let sup = EngineSupervisor::discover(repo_root()).expect("worker should start");
        sup.load_golden("invoker_monk").expect("load invoker_monk");

        let trade = sup
            .trade_generate_query(serde_json::json!({
                "slotName": "Weapon 1",
                "league": "Conquerors of Wraeclast",
                "mode": "balanced"
            }))
            .expect("trade_generate_query Weapon 1");
        let url = trade["url"].as_str().expect("url str");
        assert!(
            url.starts_with("https://www.pathofexile.com/trade2/search/poe2/Conquerors%20of%20Wraeclast/"),
            "unexpected Trade2 URL: {}",
            url
        );
        let weights = trade["weights"].as_array().expect("weights array");
        assert!(!weights.is_empty(), "Weapon 1 trade weights must be non-empty");
        for w in weights {
            let id = w["id"].as_str().unwrap_or("");
            assert!(!id.starts_with("pseudo."), "PoE 1 pseudo stat leaked: {}", id);
        }

        // Decode the B64Gzip query segment directly from the URL and verify PoE 2 top-level schema
        let b64 = url
            .rsplit('/')
            .next()
            .expect("b64 segment")
            .trim_end_matches('=');
        let gz_bytes = URL_SAFE_NO_PAD.decode(b64).expect("base64url decode");
        let mut decoder = GzDecoder::new(&gz_bytes[..]);
        let mut decoded = String::new();
        decoder.read_to_string(&mut decoded).expect("gzip decode");
        let q: serde_json::Value = serde_json::from_str(&decoded).expect("query json");
        assert!(q.get("query").is_none(), "queryTable must be top-level, not wrapped in {{query}}: {}", decoded);
        assert!(q.get("status").is_some(), "missing status: {}", decoded);
        assert!(q.get("stats").is_some(), "missing stats: {}", decoded);
        assert!(q.get("filters").is_some(), "missing filters: {}", decoded);
        let first_weight = q["stats"][0]["filters"][0]["value"]["weight"]
            .as_f64()
            .unwrap_or(0.0);
        assert!(first_weight > 0.0, "expected positive weight in decoded query: {}", decoded);

        // Buy Similar on equipped Weapon 1
        let similar = sup
            .trade_buy_similar(serde_json::json!({
                "slotName": "Weapon 1",
                "league": "Conquerors of Wraeclast"
            }))
            .expect("trade_buy_similar Weapon 1");
        assert!(
            similar["url"]
                .as_str()
                .unwrap_or("")
                .starts_with("https://www.pathofexile.com/trade2/search/poe2/Conquerors%20of%20Wraeclast/"),
            "unexpected Buy Similar URL: {:?}",
            similar["url"]
        );
        assert!(
            !similar["weights"].as_array().unwrap().is_empty(),
            "Buy Similar on equipped Weapon 1 must produce matched weights"
        );

        // Empty inactive weapon-set slot (Weapon 1 Swap while Set I is active) must infer weapon base & produce weights
        let empty_swap_trade = sup
            .trade_generate_query(serde_json::json!({
                "slotName": "Weapon 1 Swap",
                "league": "Conquerors of Wraeclast",
                "mode": "balanced"
            }))
            .expect("trade_generate_query empty Weapon 1 Swap");
        assert_eq!(empty_swap_trade["category"].as_str(), Some("weapon.warstaff"));
        assert!(
            !empty_swap_trade["weights"].as_array().unwrap().is_empty(),
            "empty Weapon 1 Swap must infer active weapon base and return non-empty weights"
        );

        // Unique Buy Similar with no maxPrice must NEVER serialize `"filters": []` (JSON array)
        let sable_raw = "\
Item Class: Two Hand Swords
Rarity: Unique
Sable Edge
Covetous Blade
310% increased Physical Damage
+3 to Level of all Melee Skills
+25 to Strength and Dexterity";
        sup.equip_item(sable_raw, Some("Weapon 1")).expect("equip Sable Edge");
        let uniq_sim = sup
            .trade_buy_similar(serde_json::json!({
                "slotName": "Weapon 1",
                "league": "Standard"
            }))
            .expect("trade_buy_similar Unique Sable Edge");
        let uniq_q: serde_json::Value =
            serde_json::from_str(uniq_sim["queryJson"].as_str().unwrap()).expect("unique queryJson");
        assert_eq!(uniq_q["name"].as_str(), Some("Sable Edge"));
        assert_eq!(uniq_q["type"].as_str(), Some("Covetous Blade"));
        assert!(
            uniq_q.get("filters").map(|f| f.is_object()).unwrap_or(true),
            "Unique Buy Similar filters must be omitted or an object, never an array: {}",
            uniq_sim["queryJson"]
        );
    }

    #[test]
    fn test_leviathan_locked_lightning_resistance() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker should start");
        sup.load_golden("invoker_monk").expect("load invoker_monk");

        let leviathan_raw = "\
Item Class: Body Armours
Rarity: Unique
The Leviathan
Chieftain Cuirass
250% increased Armour
+30 to Spirit
+45% to Fire and Cold Resistances
Gain 1 Leviathan Scale every 4 seconds
Gain 3 Leviathan Scales for each Endurance Charge you consume
You have no Lightning Resistance";
        let snap = sup
            .equip_item(leviathan_raw, Some("Body Armour"))
            .expect("equip The Leviathan");

        let l_state = &snap["resistState"]["lightning"];
        assert_eq!(
            l_state["locked"].as_bool(),
            Some(true),
            "expected lightning resistState.locked == true, got {}",
            snap["resistState"]
        );
        assert!(
            l_state["lockSource"].as_str().unwrap_or("").contains("Leviathan"),
            "expected lockSource to mention Leviathan, got {}",
            l_state["lockSource"]
        );

        let ask_res = ask::answer_question("why is my resist low?", &snap);
        let ask_text = format!("{} {} {}", ask_res.headline, ask_res.body, ask_res.grounded_facts.join(" "));
        assert!(
            !ask_text.to_lowercase().contains("get lightning resistance")
                && !ask_text.to_lowercase().contains("lightning is uncapped"),
            "Quick Ask should not recommend raising locked Lightning Res: {}",
            ask_text
        );

        let ring_trade = sup
            .trade_generate_query(serde_json::json!({ "slotName": "Ring 1", "mode": "balanced" }))
            .expect("Ring 1 trade query");
        let ring_ids: Vec<&str> = ring_trade["weights"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|w| w["id"].as_str())
            .collect();
        assert!(
            !ring_ids.contains(&"explicit.stat_1671376347"),
            "Trade weights for Ring 1 must omit locked Lightning Res stat_1671376347: {:?}",
            ring_ids
        );

        let has_scale_cfg = snap["config"]["options"]
            .as_array()
            .unwrap()
            .iter()
            .any(|o| o["var"].as_str() == Some("multiplierLeviathanScale"));
        assert!(
            has_scale_cfg,
            "multiplierLeviathanScale should appear in config.options when wearing The Leviathan"
        );
    }

    #[test]
    fn test_selective_merge_character_json() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker should start");
        let before = sup.load_golden("invoker_monk").expect("load invoker_monk");
        let pts_before = before["meta"]["pointsUsed"].as_u64().expect("pointsUsed");
        assert!(pts_before > 10);

        let empty_char = serde_json::json!({
            "character": {
                "name": "Invoker Selective Test",
                "class": "Invoker",
                "league": "Standard",
                "level": 90,
                "passives": {
                    "hashes": [],
                    "jewel_data": {},
                    "specialisations": {},
                    "skill_overrides": {},
                    "quest_stats": []
                },
                "equipment": [],
                "jewels": [],
                "skills": []
            }
        })
        .to_string();

        let after = sup
            .merge_character_json(serde_json::json!({
                "json": empty_char,
                "syncTree": false,
                "syncItems": true,
                "syncJewels": true,
                "syncSkills": false
            }))
            .expect("merge_character_json");
        assert_eq!(
            after["meta"]["pointsUsed"].as_u64(),
            Some(pts_before),
            "selective sync with syncTree=false must preserve allocated passive points"
        );
    }

    #[test]
    fn test_guides_catalog_and_freshness() {
        let root = repo_root();
        let tmp = std::env::temp_dir().join(format!("pathtune_guides_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).unwrap();

        let stale_cache = serde_json::json!({
            "fetchedEpochS": u64::MAX / 2,
            "guides": [{
                "id": "old_patch_test",
                "title": "Old 0.4 Guide",
                "author": "Test",
                "className": "Monk",
                "ascendClassName": "Invoker",
                "mainSkill": "Spark",
                "treeVersion": "0_4",
                "verifiedAt": "2026-01-01",
                "sourceType": "bundled"
            }]
        });
        let cache_path = tmp.join("guides_cache.json");
        let pinned_path = tmp.join("pinned_guides.json");
        std::fs::write(&cache_path, serde_json::to_string(&stale_cache).unwrap()).unwrap();

        let cat = GuideCatalog::with_paths(root.clone(), cache_path, pinned_path);
        let state = cat.list("1_0", false);
        let old = state
            .guides
            .iter()
            .find(|g| g.id == "old_patch_test")
            .expect("old guide merged from cache");
        assert!(!old.is_current_patch, "0_4 guide must be flagged not current patch on 1_0");
        let maa = state
            .guides
            .iter()
            .find(|g| g.id == "duelist-master-at-arms-cyclone")
            .expect("bundled duelist-master-at-arms-cyclone archetype should merge in");
        assert!(maa.is_current_patch, "bundled 1_0 master_at_arms must be current patch");

        let sup = EngineSupervisor::discover(&root).expect("main worker");
        sup.load_golden("invoker_monk").expect("load invoker_monk");
        let cmp = CompareManager::new(root);
        let report = cmp
            .load_reference(&sup, "guide", "duelist-master-at-arms-cyclone", Some("Master at Arms"))
            .expect("compare guide duelist-master-at-arms-cyclone");
        assert!(!report["summary"].as_array().unwrap().is_empty());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_marketplace_raw_stats_paste_and_req_warnings() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker should start");
        sup.load_golden("invoker_monk").expect("load invoker_monk");

        // 1. Bare marketplace stat lines (no Item Class: / Rarity: header) with tier range & requirement check
        let bare_marketplace_stats = "\
Requires: Level 99, 280 (unmet) Str
[rune] +12% to Cold Resistance
+215(200-230) to maximum Life
+42% to Fire Resistance
+33% to Chaos Resistance";

        let prev = sup
            .preview_item(bare_marketplace_stats, Some("Helmet"))
            .expect("bare marketplace stat lines should auto-wrap and preview against Helmet");
        let data = &prev.data;
        assert_eq!(data["slotName"].as_str(), Some("Helmet"));
        assert_eq!(data["item"]["wrappedStats"].as_bool(), Some(true));
        assert!(
            data["equippedItem"].is_object(),
            "expected equippedItem summary for Helmet, got {}",
            data
        );
        assert!(
            data["deltas"]["lifeDiff"].as_f64().unwrap_or(0.0) > 50.0,
            "expected positive Life delta from +215 Life, got {}",
            data["deltas"]
        );
        let req_warns: Vec<&str> = data["reqWarnings"]
            .as_array()
            .expect("reqWarnings array")
            .iter()
            .filter_map(|w| w.as_str())
            .collect();
        assert!(
            req_warns.iter().any(|w| w.contains("Requires Level 99"))
                && req_warns.iter().any(|w| w.contains("Requires 280 STR")),
            "expected unmet Level 99 and 280 STR warnings, got {:?}",
            req_warns
        );

        // 2. Gibberish text without modifiers or base name must still return an error
        assert!(
            sup.preview_item("definitely not a poe2 item", Some("Helmet")).is_err(),
            "gibberish non-item text must fail cleanly"
        );

        // 3. Save bare marketplace candidate to Build Item Bench without unequipping current Helmet
        let helmet_before = sup.get_snapshot().expect("snap")["gear"]
            .as_array()
            .unwrap()
            .iter()
            .find(|g| g["slotName"].as_str() == Some("Helmet"))
            .and_then(|g| g["name"].as_str())
            .unwrap_or("")
            .to_string();

        let after_bench = sup
            .item_bench_action(serde_json::json!({
                "op": "save_raw",
                "slotName": "Helmet",
                "rawText": "+140 to maximum Life\n+40% to Cold Resistance"
            }))
            .expect("save_raw bench action");
        let helmet_after = after_bench["gear"]
            .as_array()
            .unwrap()
            .iter()
            .find(|g| g["slotName"].as_str() == Some("Helmet"))
            .and_then(|g| g["name"].as_str())
            .unwrap_or("");
        assert_eq!(helmet_after, helmet_before, "save_raw must keep current Helmet equipped");
        assert!(
            after_bench["benchItems"]
                .as_array()
                .unwrap()
                .iter()
                .any(|b| b["name"].as_str().unwrap_or("").contains("Marketplace Candidate")),
            "saved marketplace candidate must appear in benchItems"
        );
    }
}
