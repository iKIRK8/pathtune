pub mod ask;
pub mod builds;
pub mod cache;
pub mod clipboard;
pub mod compare;
pub mod guides;
pub mod import_url;
pub mod long_fight;
pub mod oauth;
pub mod share_code;
pub mod updater;
pub mod worker;

pub use ask::AskResponse;
pub use builds::{
    active_builds_dir, create_folder_in, default_builds_dir, delete_build_from,
    detect_classic_pob2_builds_dir, duplicate_build_in, import_classic_pob2_builds, list_library,
    list_library_in, newest_builds_in, normalized_xml_hash, read_build_from, read_pob2_build, rename_build_in, safe_copy_import_from,
    save_build_to, save_import_to, set_custom_builds_dir, LibrarySettings, LibraryState, Pob2ImportResult,
    SavedBuildMeta,
};
pub use cache::{CacheStats, CalcCache};
pub use clipboard::{is_poe2_item_text, ClipboardWatcher, DefaultClipboardWatcher};
pub use compare::{build_compare_report, build_compare_report_with_mode, CompareManager};
pub use guides::{validate_guide_xml, GuideCatalog, GuideEntry, GuidesState};
pub use import_url::{fetch_share_code, resolve_build_url, upload_to_pobbin};
pub use long_fight::LongFightSearch;
pub use oauth::{
    build_authorization_request, build_pkce_challenge, is_allowed_external_url, open_external_url,
    AuthorizationRequest, OAuthManager, OAuthSessionStatus, PkceChallenge, PoeCharacterSummary,
    POE_OAUTH_AUTHORIZE_URL, POE_OAUTH_SCOPES,
};
pub use share_code::{decode_share_code, encode_share_code, ShareCodeError};
pub use updater::{check_app_update, UpdateCheckResult};
pub use worker::{
    sanitize_lua_error, validate_pob_xml, CachedResult, EngineError, EngineSupervisor,
    GoldenBuildMeta, HealthStatus, GOLDEN_BUILDS,
};

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};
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
        assert!(resolve_build_url("https://poe.ninja/poe2/pob/77xYz?tab=tree").is_none(), "poe.ninja does not allow it");
        assert!(fetch_share_code("https://poe.ninja/poe2/pob/77xYz").unwrap_err().to_string().contains("copy its Path of Building code"));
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
        assert_eq!(
            state.guides.iter().filter(|g| g.is_current_patch).count(),
            0,
            "B03: placeholder bundled guides must be removed from guides/catalog.json"
        );

        // Verify all 6 old placeholder fixture XMLs fail validate_guide_xml
        let fixtures = [
            ("deadeye_la.xml", "Lightning Arrow"),
            ("invoker_monk.xml", "Tempest Flurry"),
            ("master_at_arms.xml", "Cyclone"),
            ("stormweaver_spark.xml", "Spark"),
            ("titan_warrior.xml", "Rolling Slam"),
            ("witchhunter_xbow.xml", "Galvanic Shards"),
        ];
        for (file, skill) in fixtures {
            let xml = std::fs::read_to_string(root.join("guides/archetypes").join(file))
                .expect("archetype fixture readable");
            assert!(
                validate_guide_xml(&xml, skill, "1_0").is_err(),
                "B03: placeholder fixture {file} must fail validate_guide_xml"
            );
        }

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_marketplace_raw_stats_paste_and_req_warnings() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker should start");
        sup.load_golden("invoker_monk").expect("load invoker_monk");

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
        assert!(data["equippedItem"].is_object());
        assert!(data["deltas"]["lifeDiff"].as_f64().unwrap_or(0.0) > 50.0);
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

        assert!(
            sup.preview_item("definitely not a poe2 item", Some("Helmet")).is_err(),
            "gibberish non-item text must fail cleanly"
        );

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
        assert_eq!(helmet_after, helmet_before);
        assert!(after_bench["benchItems"]
            .as_array()
            .unwrap()
            .iter()
            .any(|b| b["name"].as_str().unwrap_or("").contains("Marketplace Candidate")));
    }

    // === META-INVARIANT SUITE 1: Promise == Result (Alloc, Refund B01, Item, Support B08, Anoint) ===
    #[test]
    fn test_invariant_promise_equals_result() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker");
        let snap0 = sup.load_golden("invoker_monk").expect("load invoker_monk");
        let dps0 = snap0["vitals"]["CombinedDPS"].as_f64().unwrap_or(0.0);
        let ehp0 = snap0["vitals"]["TotalEHP"].as_f64().unwrap_or(0.0);

        // (a) Allocate notable from heatmap
        let pr = sup
            .tree_power_report("CombinedDPS", 6, 5)
            .expect("power report")
            .data;
        let top_list = pr["top"].as_array().expect("power report top array");
        assert!(!top_list.is_empty(), "power report must return at least one notable");
        let top = top_list
            .iter()
            .find(|n| n["points"].as_u64() == Some(1))
            .unwrap_or(&top_list[0]);
        let pts = top["points"].as_u64().unwrap_or(1);
        let nid = top["nodeId"].as_u64().expect("nodeId");
        let prev = sup.preview_tree_node(nid).expect("alloc preview").data;
        let promised_dps = prev["preview"]["CombinedDPS"].as_f64().unwrap_or(0.0);
        let after_alloc = sup.toggle_tree_node(nid).expect("alloc toggle");
        let actual_dps = after_alloc["vitals"]["CombinedDPS"].as_f64().unwrap_or(0.0);
        let actual_ehp = after_alloc["vitals"]["TotalEHP"].as_f64().unwrap_or(0.0);
        let alloc_tol = if pts == 1 { 1.0 } else { 50.0 };
        assert!(
            (promised_dps - actual_dps).abs() < alloc_tol,
            "alloc preview promised {promised_dps}, actual {actual_dps} (pts={pts})"
        );

        // (b) B01 Refund preview == actual refund result and is not stuck at "no change"
        let ref_prev = sup.preview_tree_node(nid).expect("refund preview").data;
        assert_eq!(ref_prev["action"].as_str(), Some("refund"));
        let ref_promised_dps = ref_prev["preview"]["CombinedDPS"].as_f64().unwrap_or(0.0);
        let ref_promised_ehp = ref_prev["preview"]["TotalEHP"].as_f64().unwrap_or(0.0);
        let after_ref = sup.toggle_tree_node(nid).expect("refund toggle");
        let ref_actual_dps = after_ref["vitals"]["CombinedDPS"].as_f64().unwrap_or(0.0);
        let ref_actual_ehp = after_ref["vitals"]["TotalEHP"].as_f64().unwrap_or(0.0);
        assert!(
            (ref_promised_dps - ref_actual_dps).abs() < 1.0
                && (ref_promised_ehp - ref_actual_ehp).abs() < 1.0,
            "B01 refund preview ({ref_promised_dps}/{ref_promised_ehp}) != actual ({ref_actual_dps}/{ref_actual_ehp})"
        );
        assert!(
            (ref_promised_dps - actual_dps).abs() > 0.01 || (ref_promised_ehp - actual_ehp).abs() > 0.01,
            "B01 refund preview must not report no change when refunding node {nid}"
        );
        let _ = (dps0, ehp0);
        sup.load_golden("invoker_monk").expect("reload clean invoker_monk");

        // (c) Item preview == equip result
        let cand = "+120 to maximum Life\n+35% to Fire Resistance";
        let ip = sup.preview_item(cand, Some("Ring 1")).expect("preview item").data;
        let promised_life = ip["preview"]["Life"].as_f64().unwrap_or(0.0);
        let after_eq = sup.equip_item(cand, Some("Ring 1")).expect("equip item");
        let actual_life = after_eq["vitals"]["Life"].as_f64().unwrap_or(0.0);
        assert!(
            (promised_life - actual_life).abs() < 1.0,
            "item preview life {promised_life} != actual {actual_life}"
        );
        sup.undo().expect("undo ring equip");

        // (d) Support gem ranked promise == add/swap result (B08)
        let grp_idx = sup.get_snapshot().unwrap()["skills"]["mainSocketGroup"].as_u64().unwrap_or(1);
        let ranked = sup
            .list_gems_ranked(serde_json::json!({
                "groupIndex": grp_idx,
                "mode": "support",
                "limit": 5
            }))
            .expect("list_gems_ranked");
        if let Some(best) = ranked["gems"].as_array().and_then(|a| a.first()) {
            let base_dps = sup.get_snapshot().unwrap()["vitals"]["CombinedDPS"].as_f64().unwrap_or(0.0);
            let promised_diff = best["dpsDiff"].as_f64().unwrap_or(0.0);
            let gid = best["gemId"].as_str().unwrap();
            let gname = best["name"].as_str().unwrap();
            let glevel = best["defaultLevel"].as_u64().unwrap_or(1);
            let after_gem = if best["actionMode"].as_str() == Some("swap") {
                let r_idx = best["replaceGemIndex"].as_u64().unwrap();
                sup.skill_action(serde_json::json!({
                    "op": "replace_gem",
                    "groupIndex": grp_idx,
                    "gemIndex": r_idx,
                    "gemId": gid,
                    "gemName": gname,
                    "level": glevel,
                    "quality": 0
                }))
                .expect("swap gem")
            } else {
                sup.skill_action(serde_json::json!({
                    "op": "add_gem",
                    "groupIndex": grp_idx,
                    "gemId": gid,
                    "gemName": gname,
                    "level": glevel,
                    "quality": 0
                }))
                .expect("add gem")
            };
            let actual_diff = after_gem["vitals"]["CombinedDPS"].as_f64().unwrap_or(0.0) - base_dps;
            assert!(
                (promised_diff - actual_diff).abs() < 2.0,
                "support promise {promised_diff} != actual {actual_diff} for {gname}"
            );
            sup.undo().expect("undo gem change");
        }

        // (e) Anoint promise == equipped amulet anoint result
        let acat = sup
            .crafter_catalog(serde_json::json!({
                "slotName": "Amulet",
                "rankAnoints": true,
                "anointSortBy": "dps"
            }))
            .expect("anoint catalog");
        if let Some(top_a) = acat["anoints"].as_array().and_then(|a| a.first()) {
            let aname = top_a["name"].as_str().unwrap();
            let am_base = acat["selectedBase"]["name"].as_str().unwrap();
            let prev_a = sup
                .crafter_build_item(serde_json::json!({
                    "action": "preview",
                    "slotName": "Amulet",
                    "name": "Test Amulet",
                    "baseName": am_base,
                    "anointName": aname
                }))
                .expect("preview anoint");
            let promised = prev_a["preview"]["CombinedDPS"].as_f64().unwrap_or(0.0);
            let eq_a = sup
                .crafter_build_item(serde_json::json!({
                    "action": "equip",
                    "slotName": "Amulet",
                    "name": "Test Amulet",
                    "baseName": am_base,
                    "anointName": aname
                }))
                .expect("equip anoint");
            let actual = eq_a["snapshot"]["vitals"]["CombinedDPS"].as_f64().unwrap_or(0.0);
            assert!(
                (promised - actual).abs() < 1.0,
                "anoint preview {promised} != actual {actual}"
            );
        }
    }

    // === META-INVARIANT SUITE 2: Full Scan == Ranked List (B06, B07, B18) ===
    #[test]
    fn test_invariant_full_scan_equals_ranked_list() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker");
        let snap = sup.load_golden("invoker_monk").expect("load invoker_monk");
        let grp_idx = snap["skills"]["mainSocketGroup"].as_u64().unwrap_or(1);

        // Supports (B06): full scan, no 35 cap
        let sres = sup
            .list_gems_ranked(serde_json::json!({
                "groupIndex": grp_idx,
                "mode": "support",
                "limit": 10
            }))
            .expect("supports");
        let s_checked = sres["checkedCount"].as_u64().unwrap_or(0);
        let s_total = sres["totalCompatible"].as_u64().unwrap_or(0);
        assert!(s_total > 35 && s_checked == s_total, "B06 expected full support scan: {s_checked}/{s_total}");
        let sgems = sres["gems"].as_array().unwrap();
        for w in sgems.windows(2) {
            assert!(
                w[0]["dpsPct"].as_f64().unwrap_or(0.0) + 1e-6 >= w[1]["dpsPct"].as_f64().unwrap_or(0.0),
                "supports must be sorted descending"
            );
        }

        // Uniques (B07 / B18): full scan for Body Armour, no duplicate variant lines
        let ures = sup
            .search_uniques_ranked(serde_json::json!({
                "slotName": "Body Armour",
                "rollPct": 50,
                "sortBy": "dps",
                "limit": 20
            }))
            .expect("body armour uniques");
        let u_checked = ures["checkedCount"].as_u64().unwrap_or(0);
        let u_total = ures["totalMatches"].as_u64().unwrap_or(0);
        assert!(u_total > 25 && u_checked == u_total, "B07 expected full unique scan: {u_checked}/{u_total}");
        for u in ures["uniques"].as_array().unwrap() {
            let vlen = u["variants"].as_array().map(|a| a.len()).unwrap_or(0);
            if vlen > 1 {
                assert_eq!(
                    u["selectedVariant"].as_u64(),
                    Some(vlen as u64),
                    "B18 multi-variant unique must default to latest/current variant: {}",
                    u["name"]
                );
                for m in u["mods"].as_array().unwrap_or(&vec![]) {
                    let ms = m.as_str().unwrap_or("");
                    assert!(
                        !ms.starts_with("Variant:") && !ms.contains("{variant:"),
                        "B18 displayed mod line must be resolved to active variant: {ms}"
                    );
                }
            }
        }

        // Anoints (B07): full recipe-valid scan, no 75 cap, every anoint has non-empty recipe
        let acat = sup
            .crafter_catalog(serde_json::json!({
                "slotName": "Amulet",
                "rankAnoints": true,
                "anointSortBy": "dps"
            }))
            .expect("anoints");
        let a_checked = acat["anointCheckedCount"].as_u64().unwrap_or(0);
        let a_total = acat["anointTotalCount"].as_u64().unwrap_or(0);
        assert!(a_total > 75 && a_checked == a_total, "B07 expected full anoint scan: {a_checked}/{a_total}");
        for a in acat["anoints"].as_array().unwrap() {
            let rec = a["recipe"].as_array().expect("recipe array");
            assert!(!rec.is_empty(), "B07 every listed anoint must have a Distilled Emotion recipe: {}", a);
        }
    }

    // === META-INVARIANT SUITE 3: Deterministic Across Restarts ===
    #[test]
    fn test_invariant_deterministic_across_restarts() {
        let s1 = EngineSupervisor::discover(repo_root()).expect("worker 1");
        let s2 = EngineSupervisor::discover(repo_root()).expect("worker 2");
        let snap1 = s1.load_golden("invoker_monk").unwrap();
        let _ = s2.load_golden("invoker_monk").unwrap();
        let gi = snap1["skills"]["mainSocketGroup"].as_u64().unwrap_or(1);

        let u1 = s1.search_uniques_ranked(serde_json::json!({ "slotName": "Helmet", "limit": 10 })).unwrap();
        let u2 = s2.search_uniques_ranked(serde_json::json!({ "slotName": "Helmet", "limit": 10 })).unwrap();
        let unames = |v: &serde_json::Value| -> Vec<String> {
            v["uniques"].as_array().unwrap().iter().map(|x| x["name"].as_str().unwrap().to_string()).collect()
        };
        assert_eq!(unames(&u1), unames(&u2), "unique rankings must be deterministic across restarts");

        let g1 = s1.list_gems_ranked(serde_json::json!({ "groupIndex": gi, "mode": "support", "limit": 10 })).unwrap();
        let g2 = s2.list_gems_ranked(serde_json::json!({ "groupIndex": gi, "mode": "support", "limit": 10 })).unwrap();
        let gnames = |v: &serde_json::Value| -> Vec<String> {
            v["gems"].as_array().unwrap().iter().map(|x| x["gemId"].as_str().unwrap().to_string()).collect()
        };
        assert_eq!(gnames(&g1), gnames(&g2), "support rankings must be deterministic across restarts");

        let c1 = s1.crafter_catalog(serde_json::json!({ "slotName": "Boots", "itemLevel": 82 })).unwrap();
        let c2 = s2.crafter_catalog(serde_json::json!({ "slotName": "Boots", "itemLevel": 82 })).unwrap();
        assert_eq!(c1["prefixes"], c2["prefixes"], "crafter prefixes must be deterministic");
        assert_eq!(c1["suffixes"], c2["suffixes"], "crafter suffixes must be deterministic");

        let t1 = s1.trade_suggest_slot(serde_json::json!({ "slotName": "Ring 1", "mode": "balanced" })).unwrap();
        let t2 = s2.trade_suggest_slot(serde_json::json!({ "slotName": "Ring 1", "mode": "balanced" })).unwrap();
        assert_eq!(t1["suggestions"], t2["suggestions"], "trade suggestions must be deterministic");
    }

    // === META-INVARIANT SUITE 4: Bad XML / Share Code Harmless (B02) ===
    #[test]
    fn test_invariant_bad_xml_harmless() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker");
        let base = sup.load_golden("invoker_monk").expect("load invoker_monk");
        let dps0 = base["vitals"]["CombinedDPS"].as_f64().unwrap_or(0.0);
        let ehp0 = base["vitals"]["TotalEHP"].as_f64().unwrap_or(0.0);

        for bad in ["hello", "<PathOfBuilding2><Build", "<NotPoB><Foo/></NotPoB>", ""] {
            let err = sup.load_xml(bad, "bad").expect_err("invalid XML must fail");
            let msg = err.to_string();
            assert!(
                !msg.contains("stack traceback:") && !msg.contains("Modules/Common.lua"),
                "B02/B22 error must be plain English, got: {msg}"
            );
            let after = sup.get_snapshot().expect("snapshot intact");
            assert_eq!(after["vitals"]["CombinedDPS"].as_f64().unwrap_or(0.0), dps0);
            assert_eq!(after["vitals"]["TotalEHP"].as_f64().unwrap_or(0.0), ehp0);
            assert!(sup.export_xml().expect("export_xml still works").contains("</PathOfBuilding"));
        }
        assert!(sup.load_share_code("hello", "bad").is_err());
    }

    // === META-INVARIANT SUITE 5: Compare With Self Normalized (B04) ===
    #[test]
    fn test_invariant_compare_self_normalized() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker");
        let orig = sup.load_golden("invoker_monk").expect("load invoker_monk");
        let orig_xml = sup.export_xml().expect("export original xml");

        // Change config option on active build so raw snapshots differ
        let _ = sup.set_config(serde_json::json!({ "key": "enemyIsBoss", "value": "Pinnacle" }));
        let cmp = CompareManager::new(repo_root());
        let report = cmp
            .load_reference_with_mode(&sup, "xml", &orig_xml, Some("Self Copy"), Some("normalized"))
            .expect("normalized self compare");
        assert_eq!(report["skillsComparable"].as_bool(), Some(true));
        let dps_row = report["vitalsDiff"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["key"].as_str() == Some("CombinedDPS"))
            .expect("CombinedDPS diff row");
        assert!(
            dps_row["pct"].as_f64().unwrap_or(99.0).abs() < 0.01,
            "B04 normalized self compare must show 0% DPS diff, got {}",
            dps_row
        );
        let diffs: Vec<_> = report["gearDiff"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|g| g["same"].as_bool() == Some(false))
            .collect();
        assert!(diffs.is_empty(), "B04 self compare must show 0 gear diffs, got {:?}", diffs);

        // Equip an amulet with an anoint -> exactly 1 gear diff (Amulet)
        let _ = orig;
        let am_cat = sup.crafter_catalog(serde_json::json!({ "slotName": "Amulet" })).unwrap();
        let am_base = am_cat["selectedBase"]["name"].as_str().unwrap();
        let an_name = am_cat["anoints"][0]["name"].as_str().unwrap();
        sup.crafter_build_item(serde_json::json!({
            "action": "equip",
            "slotName": "Amulet",
            "name": "Anoint Test",
            "baseName": am_base,
            "anointName": an_name
        }))
        .expect("equip anodized amulet");
        let rep2 = cmp.compare_current_with_mode(&sup, Some("normalized")).expect("recompare");
        let diffs2: Vec<&str> = rep2["gearDiff"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|g| g["same"].as_bool() == Some(false))
            .filter_map(|g| g["slotName"].as_str())
            .collect();
        assert_eq!(diffs2, vec!["Amulet"], "B04 single amulet change must produce 1 diff");
    }

    // === Feature Regression Tests: Jewels, Base-Filtered Crafter, Runes B16, Guided Trade B09, Spirit B10, B11/B12/B17/F01 ===
    #[test]
    fn test_character_json_imports_passive_tree_jewels() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker");
        // Verified connected Monk path to jewelSlots[52] == 32671 (x: 51) so BuildAllDependsAndPaths keeps it allocated
        let socket_nid: u64 = 32671;

        let char_json = serde_json::json!({
            "character": {
                "name": "JewelTestHero",
                "class": "Monk",
                "level": 75,
                "league": "Standard",
                "passives": {
                    "hashes": [32671, 34300, 31888, 29408, 11604, 56045, 61196, 8975, 53960, 17248, 55342, 10364],
                    "jewels": [{
                        "id": "test-jewel-1",
                        "ilvl": 75,
                        "name": "Sol Scar",
                        "baseType": "Ruby",
                        "typeLine": "Ruby",
                        "frameType": 2,
                        "inventoryId": "PassiveJewels",
                        "x": 51,
                        "explicitMods": ["10% increased maximum Life", "12% increased Fire Damage"]
                    }]
                },
                "equipment": []
            }
        });
        let snap = sup
            .load_character_json(&char_json.to_string(), "JewelTestHero")
            .expect("load_character_json with jewel");
        let j_arr = snap["tree"]["jewels"].as_array().expect("tree.jewels");
        let j_slots = snap["jewelSlots"].as_array().expect("jewelSlots");
        assert!(
            j_arr.iter().any(|j| j["nodeId"].as_u64() == Some(socket_nid) && j["itemName"].as_str().unwrap_or("").contains("Sol Scar")),
            "expected Sol Scar in tree.jewels at node {socket_nid}, got: {j_arr:?}"
        );
        assert!(
            j_slots.iter().any(|j| j["nodeId"].as_u64() == Some(socket_nid) && j["empty"].as_bool() == Some(false)),
            "expected non-empty jewelSlots entry at node {socket_nid}, got: {j_slots:?}"
        );
    }

    #[test]
    fn test_crafter_catalog_filters_by_chosen_base() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker");
        sup.load_golden("titan_warrior").expect("load titan_warrior");

        // Two Hand Sword must NOT offer Spell Skills, Minion Skills, or Spell Damage
        let sw_cat = sup
            .crafter_catalog(serde_json::json!({
                "slotName": "Two Hand Sword",
                "itemLevel": 82
            }))
            .expect("2h sword catalog");
        for m in sw_cat["prefixes"]
            .as_array()
            .unwrap()
            .iter()
            .chain(sw_cat["suffixes"].as_array().unwrap().iter())
        {
            let prev = m["preview"].as_str().unwrap_or("");
            assert!(
                !prev.contains("Minion Skills") && !prev.contains("Spell Skills") && !prev.contains("Spell Damage"),
                "B21 Greatsword must not offer caster/minion mod: {prev}"
            );
        }

        // Boots must include Movement Speed and reject impossible 6-socket / +5 Melee items unless allowFantasy
        let bt_cat = sup
            .crafter_catalog(serde_json::json!({
                "slotName": "Boots",
                "baseName": "Tasalian Greaves",
                "itemLevel": 82
            }))
            .expect("boots catalog");
        assert!(
            bt_cat["prefixes"]
                .as_array()
                .unwrap()
                .iter()
                .any(|m| m["preview"].as_str().unwrap_or("").contains("Movement Speed")),
            "B21 Tasalian Greaves must offer Movement Speed"
        );
        let base_name = bt_cat["selectedBase"]["name"].as_str().unwrap();
        assert!(
            sup.crafter_build_item(serde_json::json!({
                "action": "preview",
                "slotName": "Boots",
                "baseName": base_name,
                "sockets": 6,
                "itemLevel": 82
            }))
            .is_err(),
            "B21 6-socket boots must be rejected when allowFantasy=false"
        );
        assert!(
            sup.crafter_build_item(serde_json::json!({
                "action": "preview",
                "slotName": "Boots",
                "baseName": base_name,
                "prefixes": ["+5 to Level of all Melee Skills"],
                "itemLevel": 82,
                "allowFantasy": false
            }))
            .is_err(),
            "B21 impossible Melee level prefix on boots must be rejected when allowFantasy=false"
        );
        assert!(
            sup.crafter_build_item(serde_json::json!({
                "action": "preview",
                "slotName": "Boots",
                "baseName": base_name,
                "prefixes": ["+5 to Level of all Melee Skills"],
                "sockets": 6,
                "itemLevel": 82,
                "allowFantasy": true
            }))
            .is_ok(),
            "B21 allowFantasy=true should allow theorycraft override"
        );
    }

    #[test]
    fn test_rune_socket_counting_b16() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker");
        sup.load_golden("titan_warrior").expect("load titan_warrior");

        let two_same = "Rarity: RARE\nTest Boots\nIron Greaves\nSockets: S S\nImplicits: 2\n{rune}20% increased Armour, Evasion and Energy Shield\n{rune}20% increased Armour, Evasion and Energy Shield\nRune: Iron Rune\nRune: Iron Rune";
        let prev1 = sup.preview_item(two_same, Some("Boots")).expect("preview 2 same runes").data;
        assert_eq!(prev1["item"]["sockets"].as_u64(), Some(2));
        assert_eq!(prev1["item"]["usedRunes"].as_u64(), Some(2), "B16 two identical runes must count as 2");

        let one_empty = "Rarity: RARE\nTest Helm\nIron Crown\nSockets: S S\nImplicits: 1\n{rune}20% increased Armour, Evasion and Energy Shield\nRune: Iron Rune\nRune: None";
        let prev2 = sup.preview_item(one_empty, Some("Helmet")).expect("preview 1 rune + None").data;
        assert_eq!(prev2["item"]["sockets"].as_u64(), Some(2));
        assert_eq!(prev2["item"]["usedRunes"].as_u64(), Some(1), "B16 Rune: None must count as empty");
    }

    #[test]
    fn test_guided_trade_slot_valid_affixes_meta_and_weapon_dps_floor() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker");
        // Empty weapon slot on Spark Sorceress (B09 findFirstBaseOfType fix)
        sup.load_golden("stormweaver_spark").expect("load stormweaver_spark");
        let _ = sup.item_bench_action(serde_json::json!({ "op": "unequip", "slotName": "Weapon 1" }));
        let wand_sugg = sup
            .trade_suggest_slot(serde_json::json!({ "slotName": "Weapon 1", "mode": "dps" }))
            .expect("empty weapon trade suggest");
        assert!(
            !wand_sugg["suggestions"].as_array().unwrap().is_empty(),
            "B09 empty caster weapon slot must yield non-empty trade suggestions"
        );

        // Body Armour must NOT emit Attack Speed (explicit.stat_681332047 / 210067635)
        let ba_sugg = sup
            .trade_suggest_slot(serde_json::json!({ "slotName": "Body Armour", "mode": "balanced" }))
            .expect("body armour suggest");
        for s in ba_sugg["suggestions"].as_array().unwrap() {
            let sid = s["id"].as_str().unwrap_or("");
            assert!(
                sid != "explicit.stat_681332047" && sid != "explicit.stat_210067635",
                "B09 Body Armour must never suggest Attack Speed: {s}"
            );
        }

        // Equipped weapon build has +5% Beat-Equipped Weapon DPS floor in queryJson
        sup.load_golden("titan_warrior").expect("load titan_warrior");
        let w_sugg = sup
            .trade_suggest_slot(serde_json::json!({ "slotName": "Weapon 1", "mode": "dps" }))
            .expect("titan weapon suggest");
        let eq_dps = w_sugg["equippedWeaponDps"].as_u64().unwrap_or(0);
        let min_dps = w_sugg["suggestedMinWeaponDps"].as_u64().unwrap_or(0);
        assert!(eq_dps > 0 && min_dps > 0, "{w_sugg}");
        assert_eq!(Some(min_dps), w_sugg["weaponTargets"][0]["weaponDps"].as_u64(), "{w_sugg}");
        let q = sup
            .trade_generate_query(serde_json::json!({
                "slotName": "Weapon 1",
                "mode": "dps",
                "minWeaponDps": min_dps
            }))
            .expect("weapon trade query");
        let qjson: serde_json::Value = serde_json::from_str(q["queryJson"].as_str().unwrap()).unwrap();
        assert_eq!(qjson["filters"]["equipment_filters"]["filters"]["dps"]["min"].as_u64(), Some(min_dps));

        // Flask returns unsupported cleanly
        let fl = sup
            .trade_suggest_slot(serde_json::json!({ "slotName": "Flask 1" }))
            .expect("flask suggest");
        assert_eq!(fl["unsupported"].as_bool(), Some(true));
    }

    #[test]
    fn test_negative_spirit_verdict_warning() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker");
        sup.load_golden("invoker_monk").expect("load invoker_monk");
        // Equip a chest granting +100 Spirit? Even simpler: check Body Armour slot preview with a synthetic -Spirit modifier
        let drain_item = "Rarity: RARE\nSpirit Drain\nGold Ring\nImplicits: 0\n-200 to Spirit";
        let prev = sup.preview_item(drain_item, Some("Ring 1")).expect("preview -200 spirit").data;
        let warns: Vec<&str> = prev["reqWarnings"]
            .as_array()
            .expect("reqWarnings")
            .iter()
            .filter_map(|w| w.as_str())
            .collect();
        assert!(
            warns.iter().any(|w| w.contains("Spirit would be")),
            "B10 negative Spirit must trigger explicit red warning, got {:?}",
            warns
        );
    }

    #[test]
    fn test_b11_b12_b13_b17_f01_regressions() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker");
        // B11: Adding Spark on Lv 30 character picks a legal level < 18
        sup.new_blank_build(3, "Lv30Sorc").expect("blank sorc");
        sup.set_character(serde_json::json!({ "level": 30 })).expect("set level 30");
        let after_g = sup
            .skill_action(serde_json::json!({ "op": "create_group", "label": "Main" }))
            .expect("new group");
        let gi = after_g["skills"]["groups"].as_array().unwrap().last().unwrap()["index"].as_u64().unwrap();
        let after_spark = sup
            .skill_action(serde_json::json!({ "op": "add_gem", "groupIndex": gi, "gemName": "Spark" }))
            .expect("add spark at lv 30");
        let spark_lvl = after_spark["skills"]["groups"]
            .as_array()
            .unwrap()
            .last()
            .unwrap()["gems"][0]["level"]
            .as_u64()
            .unwrap_or(99);
        assert!(spark_lvl < 18, "B11 Spark added at Lv 30 must not default to Lv 18, got {spark_lvl}");

        // B12: Active skill picker deduplicates Spark
        let active_spark = sup
            .list_gems_ranked(serde_json::json!({ "groupIndex": gi, "mode": "active", "search": "spark", "showAll": false, "limit": 20 }))
            .expect("active spark list");
        let spark_count = active_spark["gems"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|g| g["name"].as_str().map(|n| n.eq_ignore_ascii_case("Spark")).unwrap_or(false))
            .count();
        assert_eq!(spark_count, 1, "B12 searching 'spark' must yield exactly 1 Spark gem");

        // B17: Deleting skill group 1 while mainSocketGroup == 2 keeps mainSocketGroup pointing at the same skill (index 1)
        let after_g2 = sup
            .skill_action(serde_json::json!({ "op": "create_group", "label": "KeepMain" }))
            .expect("new group 2");
        let g2_idx = after_g2["skills"]["groups"].as_array().unwrap().last().unwrap()["index"].as_u64().unwrap();
        sup.skill_action(serde_json::json!({ "op": "select_main", "groupIndex": g2_idx }))
            .expect("select main group 2");
        let after_del = sup
            .skill_action(serde_json::json!({ "op": "delete_group", "groupIndex": 1 }))
            .expect("delete group 1");
        assert_eq!(
            after_del["skills"]["mainSocketGroup"].as_u64(),
            Some(g2_idx - 1),
            "B17 deleting group above main must decrement mainSocketGroup"
        );

        // F01 & B20: LowestMaxHit works, unknown stat returns Err
        sup.load_golden("titan_warrior").expect("load titan_warrior");
        let mh = sup.tree_power_report("LowestMaxHit", 6, 5).expect("LowestMaxHit report");
        assert!(
            !mh.data["top"].as_array().expect("LowestMaxHit top array").is_empty(),
            "F01 LowestMaxHit report must return ranked notables"
        );
        assert!(
            sup.tree_power_report("UnknownFakeStat", 4, 5).is_err(),
            "B20 unknown power_report stat must error explicitly"
        );
    }

    /// Fresh temp folder for tests that write build files.
    fn temp_builds(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("pathtune_{}_{}", tag, std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn small_build(level: u32) -> String {
        format!("<PathOfBuilding2><Build level=\"{level}\" className=\"Monk\"/></PathOfBuilding2>")
    }

    #[test]
    fn test_b24_accented_letter_at_header_cut_does_not_panic() {
        let dir = temp_builds("b24");
        for pos in 2044..=2050 {
            for letter in ["é", "漢", "😀"] {
                let head = "<PathOfBuilding2><Build level=\"77\" className=\"Monk\"/><Notes>";
                let xml = format!("{head}{}{letter}</Notes></PathOfBuilding2>", "a".repeat(pos - head.len()));
                std::fs::write(dir.join("Accent.xml"), xml).unwrap();
                let lib = list_library_in(&dir, false).expect("list library");
                assert_eq!((lib.builds[0].level, lib.builds[0].damaged), (77, false), "letter at byte {pos}");
            }
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_b28_rename_never_replaces_another_build() {
        let dir = temp_builds("b28");
        let (a, b) = (small_build(10), small_build(20));
        save_build_to(&dir, "A.xml", &a).unwrap();
        save_build_to(&dir, "B.xml", &b).unwrap();
        let err = rename_build_in(&dir, "B.xml", "A.xml").expect_err("name is taken").to_string();
        assert!(err.contains("already exists"), "{err}");
        assert_eq!(std::fs::read_to_string(dir.join("A.xml")).unwrap(), a);
        assert_eq!(std::fs::read_to_string(dir.join("B.xml")).unwrap(), b);
        // A free name and a capital-letter change both still work
        rename_build_in(&dir, "B.xml", "Boss.xml").expect("free name");
        rename_build_in(&dir, "Boss.xml", "BOSS.xml").expect("capital letters only");
        assert_eq!(list_library_in(&dir, false).unwrap().builds.len(), 2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_b25_account_import_never_replaces_a_build() {
        let dir = temp_builds("b25");
        let plan = small_build(90);
        save_build_to(&dir, "Hero.xml", &plan).unwrap();
        let first = save_import_to(&dir, "Hero", &small_build(50)).unwrap();
        let again = save_import_to(&dir, "Hero", &small_build(50)).unwrap();
        let later = save_import_to(&dir, "Hero", &small_build(51)).unwrap();
        assert_eq!(first.rel_path, "Hero (import 2).xml");
        assert_eq!(again.rel_path, first.rel_path, "the same import is not copied twice");
        assert_eq!(later.rel_path, "Hero (import 3).xml");
        assert_eq!(std::fs::read_to_string(dir.join("Hero.xml")).unwrap(), plan);
        assert!(!dir.join("Hero.xml.bak").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_b25_import_reports_where_it_saved_or_why_not() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker should start");
        let snap = sup.load_golden("invoker_monk").expect("load invoker_monk");
        let dir = temp_builds("b25_save");
        save_build_to(&dir, "Hero.xml", &small_build(90)).unwrap();
        let ok = sup.save_import(snap.clone(), &dir, "Hero");
        assert_eq!(ok["savedRelPath"].as_str(), Some("Hero (import 2).xml"));
        // A file where the folder should be makes every save fail
        let blocked = dir.join("Hero.xml");
        let bad = sup.save_import(snap, &blocked, "Hero");
        assert!(bad["savedRelPath"].is_null() && bad["saveError"].is_string());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_pob2_import_twice_keeps_edited_copies() {
        let dir = temp_builds("pob2_twice");
        let (src, dst) = (dir.join("src"), dir.join("dst"));
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(src.join("A.xml"), small_build(1)).unwrap();
        save_build_to(&dst, "A.xml", &small_build(2)).unwrap();
        save_build_to(&dst, "A (PoB2 Import).xml", &small_build(3)).unwrap();
        assert_eq!(safe_copy_import_from(&src, &dst).unwrap().imported, 1);
        assert_eq!(safe_copy_import_from(&src, &dst).unwrap().skipped, 1);
        assert_eq!(std::fs::read_to_string(dst.join("A.xml")).unwrap(), small_build(2));
        assert_eq!(std::fs::read_to_string(dst.join("A (PoB2 Import).xml")).unwrap(), small_build(3));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_b31_startup_skips_damaged_builds_and_says_so() {
        let sup = EngineSupervisor::discover(repo_root()).expect("worker should start");
        let dir = temp_builds("b31");
        let good = std::fs::read_to_string(repo_root().join("engine/golden_builds/invoker_monk.xml")).unwrap();
        let cut = safe_cut(&good);
        let at = |secs: u64| std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000 + secs);
        for (name, body, when) in [
            ("Good.xml", good.as_bytes(), 10),
            ("Cut.xml", cut.as_bytes(), 20),
            ("Empty.xml", &b""[..], 30),
            ("NotText.xml", &[0xff, 0xfe, 0x00, 0x80][..], 40),
        ] {
            std::fs::write(dir.join(name), body).unwrap();
            let f = std::fs::File::options().write(true).open(dir.join(name)).unwrap();
            f.set_modified(at(when)).unwrap();
        }
        sup.load_startup_build(list_library_in(&dir, false)).expect("starts");
        let h = sup.health().unwrap();
        let notice = h.startup_notice.expect("notice");
        assert_eq!(h.startup_path.as_deref(), Some("Good.xml"));
        sup.set_character(serde_json::json!({ "level": 91 })).unwrap();
        assert!(sup.health().unwrap().startup_path.is_none(), "a changed build is not the file any more");
        for word in ["Cut", "Empty", "NotText", "opened \"Good\""] {
            assert!(notice.contains(word), "{notice}");
        }
        assert_eq!(sup.get_snapshot().unwrap()["meta"]["className"].as_str(), Some("Monk"));
        assert_eq!(std::fs::read_to_string(dir.join("Cut.xml")).unwrap(), cut, "damaged file is untouched");

        // Only damaged builds: a blank build opens, with the reason
        std::fs::remove_file(dir.join("Good.xml")).unwrap();
        sup.load_startup_build(list_library_in(&dir, false)).expect("starts blank");
        assert!(sup.health().unwrap().startup_notice.unwrap().contains("blank build"));

        // An empty folder is normal: no notice
        let empty = temp_builds("b31_empty");
        sup.load_startup_build(list_library_in(&empty, false)).expect("starts blank");
        assert!(sup.health().unwrap().startup_notice.is_none());
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&empty);
    }

    /// First half of a build file, as left by an interrupted copy.
    fn weakest_hit(snap: &Value) -> f64 {
        ["Physical", "Fire", "Cold", "Lightning", "Chaos"]
            .iter()
            .filter_map(|t| snap["vitals"][format!("{t}MaximumHitTaken")].as_f64())
            .filter(|h| *h > 0.0)
            .fold(f64::MAX, f64::min)
    }

    fn main_dps(snap: &Value) -> f64 {
        let v = &snap["vitals"];
        let combined = v["CombinedDPS"].as_f64().unwrap_or(0.0);
        if combined > 0.0 { combined } else { v["TotalDPS"].as_f64().unwrap_or(0.0) }
    }

    /// Applies every step that has an Apply button and checks the build ends up exactly where the step promised.
    fn assert_steps_keep_their_promise(sup: &EngineSupervisor, golden: &str, steps: &[Value]) -> usize {
        let mut checked = 0;
        for step in steps {
            let a = &step["apply"];
            if a.is_null() {
                continue;
            }
            let title = step["title"].as_str().unwrap_or("?");
            let before = sup.load_golden(golden).expect("reload");
            let after = match a["kind"].as_str().unwrap() {
                "passive" => sup.toggle_tree_node(a["nodeId"].as_u64().unwrap()),
                "item" => sup.equip_item(a["rawText"].as_str().unwrap(), a["slotName"].as_str()),
                _ => {
                    let mut p = json!({ "groupIndex": a["groupIndex"], "gemId": a["gemId"], "level": a["level"], "op": "add_gem" });
                    if !a["replaceGemIndex"].is_null() {
                        p["op"] = json!("replace_gem");
                        p["gemIndex"] = a["replaceGemIndex"].clone();
                    }
                    sup.skill_action(p)
                }
            }
            .unwrap_or_else(|e| panic!("{golden}: {title}: {e}"));
            let (hit, dps) = (step["after"]["hit"].as_f64().unwrap(), step["after"]["dps"].as_f64().unwrap());
            assert!((weakest_hit(&after) - hit).abs() < 1.0, "{golden}: {title}: hit {} promised {hit}", weakest_hit(&after));
            assert!((main_dps(&after) - dps).abs() <= dps.max(1.0) * 1e-3, "{golden}: {title}: dps {} promised {dps}", main_dps(&after));
            for elem in ["Fire", "Cold", "Lightning"] {
                let key = format!("{elem}Resist");
                let (was, now) = (before["vitals"][&key].as_f64().unwrap_or(0.0), after["vitals"][&key].as_f64().unwrap_or(0.0));
                assert!(now >= was.min(75.0) - 0.01, "{golden}: {title} breaks {key}: {was} to {now}");
            }
            assert!(
                after["vitals"]["SpiritUnreserved"].as_f64().unwrap_or(0.0)
                    >= before["vitals"]["SpiritUnreserved"].as_f64().unwrap_or(0.0).min(0.0),
                "{golden}: {title} breaks Spirit"
            );
            checked += 1;
        }
        checked
    }

    #[test]
    fn test_b26_refund_preview_matches_real_refund_and_starts_are_refused() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        let snap = sup.load_golden("invoker_monk").unwrap();
        let ids = |s: &Value| -> std::collections::BTreeSet<u64> {
            s["tree"]["allocNodes"].as_array().unwrap().iter().filter_map(|n| n.as_u64().or(n["id"].as_u64())).collect()
        };
        let all = ids(&snap);
        assert!(all.len() > 20, "golden build has a tree");
        let (mut refunds, mut starts) = (0, 0);
        for id in &all {
            let preview = sup.preview_tree_node(*id).unwrap().data;
            if preview["action"] == "start" {
                let err = sup.toggle_tree_node(*id).expect_err("a starting point cannot be refunded").to_string();
                assert!(err.contains("start"), "{err}");
                starts += 1;
                continue;
            }
            assert_eq!(preview["action"], "refund", "node {id}");
            let after = sup.toggle_tree_node(*id).unwrap();
            let gone: std::collections::BTreeSet<u64> = all.difference(&ids(&after)).copied().collect();
            let promised: std::collections::BTreeSet<u64> =
                preview["affectedIds"].as_array().unwrap().iter().filter_map(|x| x.as_u64()).collect();
            assert_eq!(gone, promised, "node {id}");
            for key in ["CombinedDPS", "TotalEHP"] {
                let (real, said) = (after["vitals"][key].as_f64().unwrap(), preview["preview"][key].as_f64().unwrap());
                assert!((real - said).abs() < 1.0, "node {id} {key}: {real} promised {said}");
            }
            sup.load_golden("invoker_monk").unwrap();
            refunds += 1;
        }
        assert!(refunds > 20 && starts > 0, "{refunds} refunds, {starts} starts");
    }

    #[test]
    fn test_b27_empty_weapon_and_minion_damage() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        sup.new_blank_build(0, "x").unwrap();
        let classes = sup.get_tree_static().unwrap()["classes"].as_array().unwrap().clone();
        let with_skill = |class: &str, skill: &str, level: u32| -> Value {
            let id = classes.iter().find(|c| c["name"] == class).unwrap()["id"].as_u64().unwrap() as u32;
            sup.new_blank_build(id, "x").unwrap();
            sup.set_character(json!({ "level": level })).unwrap();
            sup.skill_action(json!({ "op": "create_group", "label": "" })).unwrap();
            sup.skill_action(json!({ "op": "add_gem", "groupIndex": 1, "gemName": skill })).unwrap()
        };
        let weapon = || sup.trade_suggest_slot(json!({ "slotName": "Weapon 1" })).unwrap();

        with_skill("Sorceress", "Spark", 60);
        let t = weapon();
        assert!(t["category"].as_str().unwrap().to_lowercase().contains("wand"), "Spark: {}", t["category"]);
        assert!(t["archetype"]["label"].as_str().unwrap().starts_with("Spell Elemental"));
        with_skill("Ranger", "Lightning Arrow", 60);
        assert!(weapon()["category"].as_str().unwrap().to_lowercase().contains("bow"));

        let snap = with_skill("Witch", "Skeletal Sniper", 70);
        assert!(snap["vitals"]["MinionDPS"].as_f64().unwrap() > 0.0, "one minion's damage is shown");
        let gems = sup.list_gems_ranked(json!({ "groupIndex": 1, "mode": "support" })).unwrap();
        let pct: Vec<f64> = gems["gems"].as_array().unwrap().iter().filter(|g| g["needs"].as_array().unwrap().is_empty()).filter_map(|g| g["dpsPct"].as_f64()).collect();
        assert!(pct[0] > 0.0 && pct.windows(2).all(|w| w[0] >= w[1] - 0.05), "supports ranked by minion damage: {:?}", &pct[..5]);
    }

    #[test]
    fn test_f02_survival_fixes_keep_their_promise() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        let mut checked = 0;
        for golden in ["invoker_monk", "titan_warrior"] {
            let snap = sup.load_golden(golden).unwrap();
            let hits = snap["survival"]["hits"].as_array().unwrap().clone();
            assert_eq!(hits.len(), 5);
            assert!((hits[0]["hit"].as_f64().unwrap() - weakest_hit(&snap)).abs() < 1.0, "weakest hit is listed first");
            let res = sup.survival_fixes().unwrap();
            let fixes = res["fixes"].as_array().unwrap().clone();
            assert!(fixes.len() <= 3);
            let list = |k: &str| res[k].as_array().cloned().unwrap_or_default();
            assert!(fixes.iter().chain(&list("more")).all(|f| f["ready"] == true) && list("later").iter().all(|f| f["ready"] != true), "{golden}: what needs more points stands apart");
            for f in &fixes {
                assert!(f["after"]["hit"].as_f64() > f["before"]["hit"].as_f64(), "{golden}: {} must help", f["title"]);
            }
            checked += assert_steps_keep_their_promise(&sup, golden, &fixes);
        }
        assert!(checked > 0, "at least one fix has an Apply button");
    }

    #[test]
    fn test_f03_budget_plan_keeps_its_promise_and_its_budget() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        let golden = "deadeye_la";
        sup.load_golden(golden).unwrap();
        let plan = sup.budget_plan(json!({ "goal": "damage", "budget": 10, "currency": "divine" })).unwrap();
        let list = |key: &str| plan[key].as_array().cloned().unwrap_or_default();
        let limits: f64 = list("trade").iter().filter_map(|s| s["maxPrice"].as_f64()).sum();
        assert!(limits <= 10.0, "trade searches together stay inside the budget, got {limits}");
        let mut places: Vec<String> = list("free")
            .iter()
            .filter(|s| s["kind"] == "support")
            .map(|s| format!("{}:{}", s["apply"]["groupIndex"], s["apply"]["replaceGemIndex"]))
            .collect();
        let shown = places.len();
        places.sort();
        places.dedup();
        assert_eq!(shown, places.len(), "one gem per place: {places:?}");
        for anoint in list("craft").iter().filter(|s| s["kind"] == "anoint") {
            assert_eq!(anoint["emotions"].as_array().unwrap().len(), 3, "an anoint needs exactly three emotions");
        }
        let steps: Vec<Value> = list("free").into_iter().chain(list("craft")).collect();
        assert!(assert_steps_keep_their_promise(&sup, golden, &steps) > 0, "the plan has steps to apply");
    }

    #[test]
    fn test_f04_stack_limits_and_presets_restore_the_same_numbers() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        let start = sup.load_golden("deadeye_la").unwrap();
        let tailwind = start["config"]["options"].as_array().unwrap().iter().find(|o| o["var"] == "multiplierTailwind").unwrap();
        assert_eq!(tailwind["max"], 10, "PoB 2 states 10 stacks");
        let best = sup.set_config(json!({ "options": { "multiplierTailwind": 10, "conditionEnemyShocked": true } })).unwrap();
        assert!(main_dps(&best) > main_dps(&start), "stacks and shock add damage");
        let back = sup.set_config(json!({ "options": {}, "unset": ["multiplierTailwind", "conditionEnemyShocked"] })).unwrap();
        assert!((main_dps(&start) - main_dps(&back)).abs() < 0.5, "clearing a setting restores the damage");
    }

    fn hash(sup: &EngineSupervisor) -> String {
        sup.health().unwrap().xml_hash
    }

    fn alloc_ids(snap: &Value) -> std::collections::BTreeSet<u64> {
        snap["tree"]["allocNodes"].as_array().unwrap().iter().filter_map(|n| n.as_u64().or(n["id"].as_u64())).collect()
    }

    #[test]
    fn test_f06_undo_names_every_change_and_goes_back_several_steps() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        let snap = sup.load_golden("titan_warrior").unwrap();
        assert!(sup.health().unwrap().history.is_empty());
        let start = hash(&sup);
        let gi = snap["skills"]["mainSocketGroup"].as_u64().unwrap();
        let gem = &snap["skills"]["groups"][gi as usize - 1]["gems"][1];
        let gem_name = gem["name"].as_str().unwrap().to_string();

        sup.skill_action(json!({ "op": "toggle_gem", "groupIndex": gi, "gemIndex": 2, "enabled": false })).unwrap();
        let after_gem = hash(&sup);
        sup.set_config(json!({ "key": "conditionEnemyShocked", "value": true })).unwrap();
        sup.equip_item("Rarity: RARE\nDoom Loop\nRuby Ring\n--------\nItem Level: 80\n--------\n+30 to maximum Life", Some("Ring 1")).unwrap();
        let end = hash(&sup);
        let h = sup.health().unwrap().history;
        assert_eq!(h.len(), 3, "{h:?}");
        assert!(h[0].starts_with("equipped") && h[0].contains("Doom Loop"), "{h:?}");
        assert!(h[1].starts_with("turned on \"") && h[1].contains("Shocked"), "{h:?}");
        assert_eq!(h[2], format!("turned off {gem_name}"));

        assert!(sup.undo_steps(4).is_err(), "only three changes were made");
        assert_eq!(hash(&sup), end, "a refused undo changes nothing");
        sup.undo_steps(2).unwrap();
        assert_eq!(hash(&sup), after_gem);
        assert_eq!(sup.health().unwrap().history.len(), 1);
        assert!(sup.health().unwrap().redo_label.unwrap().contains("Shocked"));
        sup.redo().unwrap();
        sup.redo().unwrap();
        assert_eq!(hash(&sup), end, "redo walks forward again");
        assert_eq!(sup.health().unwrap().history, h, "with the same names");
        sup.undo_steps(3).unwrap();
        assert_eq!(hash(&sup), start);
    }

    #[test]
    fn test_f06_party_change_keeps_build_name_and_snapshot() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        let snap = sup.load_golden("titan_warrior").unwrap();
        sup.party_action(json!({ "op": "set", "common": ["intimidated"] })).unwrap();
        assert_eq!(sup.health().unwrap().history, ["changed party buffs"]);
        assert!(format!("{:?}", sup.ask("how much damage do I do?").unwrap()).contains("DPS"));
        let back = sup.undo().unwrap();
        assert_eq!(back["meta"]["name"], snap["meta"]["name"]);
        sup.redo().unwrap();
        sup.undo().unwrap();
        assert!((main_dps(&back) - main_dps(&snap)).abs() < 0.5);
    }

    #[test]
    fn test_f11_discard_is_exact_and_tried_changes_never_reach_the_file() {
        let dir = temp_builds("sandbox");
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        sup.load_golden("deadeye_la").unwrap();
        sup.set_character(json!({ "level": 80 })).unwrap();
        sup.save_build(&dir, "Mine.xml", None).unwrap();
        let file = std::fs::read(dir.join("Mine.xml")).unwrap();
        let (start, xml, history) = (hash(&sup), sup.export_xml().unwrap(), sup.health().unwrap().history);

        assert!(sup.sandbox_apply().is_err() && sup.sandbox_discard().is_err(), "nothing to finish yet");
        let snap = sup.sandbox_begin().unwrap();
        assert!(sup.sandbox_begin().is_err(), "no second one inside the first");
        assert!(!sup.health().unwrap().can_undo, "Undo cannot leave the experiment");
        let gi = snap["skills"]["mainSocketGroup"].as_u64().unwrap();
        sup.set_character(json!({ "level": 60 })).unwrap();
        sup.skill_action(json!({ "op": "remove_gem", "groupIndex": gi, "gemIndex": 2 })).unwrap();
        sup.party_action(json!({ "op": "set", "common": ["despair"] })).unwrap();
        let sb = sup.health().unwrap().sandbox.expect("trying changes");
        assert_eq!(sb.changes, 3);
        assert_eq!(sb.before["CombinedDPS"], snap["vitals"]["CombinedDPS"]);

        assert!(sup.save_build(&dir, "Mine.xml", None).is_err(), "Save waits until the player decides");
        assert_eq!(std::fs::read(dir.join("Mine.xml")).unwrap(), file);

        sup.sandbox_discard().unwrap();
        assert_eq!(hash(&sup), start);
        assert_eq!(sup.export_xml().unwrap(), xml, "Discard leaves the build exactly as it was");
        assert_eq!(sup.health().unwrap().history, history, "and the Undo list too");
        assert!(sup.health().unwrap().sandbox.is_none());

        // Save as Copy: the tried build is a new file, the open build is the original again
        sup.sandbox_begin().unwrap();
        sup.set_character(json!({ "level": 61 })).unwrap();
        let tried = hash(&sup);
        let snap = sup.sandbox_save_copy(&dir).unwrap();
        assert_eq!(hash(&sup), start);
        let rel = snap["savedRelPath"].as_str().unwrap();
        assert_ne!(rel, "Mine.xml");
        let copy = std::fs::read_to_string(dir.join(rel)).unwrap();
        assert_eq!(normalized_xml_hash(&copy), tried);
        assert_eq!(std::fs::read(dir.join("Mine.xml")).unwrap(), file);
        sup.sandbox_begin().unwrap();
        sup.set_character(json!({ "level": 62 })).unwrap();
        assert_ne!(sup.sandbox_save_copy(&dir).unwrap()["savedRelPath"], rel, "a second copy gets its own file");
        assert_eq!(std::fs::read_to_string(dir.join(rel)).unwrap(), copy);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_f11_apply_all_is_one_undo_and_loading_a_build_ends_the_experiment() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        sup.load_golden("deadeye_la").unwrap();
        sup.set_character(json!({ "level": 80 })).unwrap();
        let start = hash(&sup);
        sup.sandbox_begin().unwrap();
        sup.set_character(json!({ "level": 60 })).unwrap();
        sup.set_config(json!({ "key": "conditionEnemyShocked", "value": true })).unwrap();
        let tried = hash(&sup);
        sup.sandbox_apply().unwrap();
        assert_eq!(hash(&sup), tried);
        assert_eq!(sup.health().unwrap().history, ["applied 2 tried changes", "set level to 80"]);
        sup.undo().unwrap();
        assert_eq!(hash(&sup), start);
        sup.redo().unwrap();
        assert_eq!(hash(&sup), tried);

        sup.undo().unwrap();
        sup.sandbox_begin().unwrap();
        sup.sandbox_apply().unwrap();
        assert!(sup.health().unwrap().can_redo, "an experiment without changes leaves Redo alone");

        sup.sandbox_begin().unwrap();
        sup.load_golden("titan_warrior").unwrap();
        assert!(sup.health().unwrap().sandbox.is_none());
    }

    fn check_support_swaps(golden: &str) {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        let start = sup.load_golden(golden).unwrap();
        let hash0 = hash(&sup);
        let r = sup.support_swaps(json!({})).unwrap();
        assert_eq!(hash(&sup), hash0, "searching changes nothing");
        assert!(r["checkedGems"].as_u64().unwrap() > 20, "{golden}: {r}");
        let swaps = r["swaps"].as_array().unwrap();
        assert!(!swaps.is_empty(), "{golden} has a better support");
        for sw in swaps {
            assert!(!sw["changes"].as_array().unwrap().iter().any(|c| c["lineage"] == true), "Lineage gems only when asked");
            let mut p = sw["apply"].clone();
            p["op"] = json!("apply_supports");
            let after = sup.skill_action(p).unwrap();
            let dps = sw["after"]["dps"].as_f64().unwrap();
            assert!((main_dps(&after) - dps).abs() <= dps * 1e-3, "{golden}: got {} promised {dps}", main_dps(&after));
            assert!(main_dps(&after) > main_dps(&start));
            let gems = after["skills"]["groups"][r["groupIndex"].as_u64().unwrap() as usize - 1]["gems"].as_array().unwrap().clone();
            assert!(gems.len() <= 6 && gems.iter().filter(|g| g["isSupport"] == true).count() <= 5, "{golden}: too many gems");
            for a in ["Str", "Dex", "Int"] {
                let short = |s: &Value| s["vitals"][format!("Req{a}")].as_f64().unwrap_or(0.0) - s["vitals"][a].as_f64().unwrap_or(0.0);
                assert!(short(&after) <= short(&start).max(0.0), "{golden}: not enough {a}");
            }
            let was = start["vitals"]["SpiritUnreserved"].as_f64().unwrap();
            assert!(after["vitals"]["SpiritUnreserved"].as_f64().unwrap() >= was.min(0.0), "{golden}: Spirit");
            sup.undo().unwrap();
            assert_eq!(hash(&sup), hash0, "{golden}: one Undo takes the whole swap back");
        }
    }

    #[test]
    fn test_f07_support_swaps_monk() {
        check_support_swaps("invoker_monk");
    }

    #[test]
    fn test_f07_support_swaps_warrior() {
        check_support_swaps("titan_warrior");
    }

    /// Cyclone (main), Engage and Sandblast on a level 90 Duelist with a two hand sword.
    fn duelist(sup: &EngineSupervisor) -> Value {
        sup.new_blank_build(0, "x").unwrap();
        let classes = sup.get_tree_static().unwrap()["classes"].as_array().unwrap().clone();
        let id = classes.iter().find(|c| c["name"] == "Duelist").unwrap()["id"].as_u64().unwrap() as u32;
        sup.new_blank_build(id, "x").unwrap();
        sup.set_character(json!({ "level": 90 })).unwrap();
        for (gi, gems) in [vec!["Cyclone", "Rageforged I"], vec!["Engage", "Rage II"], vec!["Sandblast"]].iter().enumerate() {
            sup.skill_action(json!({ "op": "create_group", "label": "" })).unwrap();
            for gem in gems {
                sup.skill_action(json!({ "op": "add_gem", "groupIndex": gi + 1, "gemName": gem })).unwrap();
            }
        }
        let sword = "Rarity: RARE\nTest Sword\nGreatsword\nImplicits: 0\nAdds 50 to 90 Physical Damage\n+200 to Strength\n+200 to Dexterity\n+200 to Intelligence";
        sup.equip_item(sword, Some("Weapon 1")).unwrap()
    }

    fn all_picks(r: &Value) -> Vec<Value> {
        ["swaps", "aspects", "setups"].iter().flat_map(|k| r[k].as_array().unwrap().clone()).collect()
    }

    #[test]
    fn test_f11_costs_are_not_hidden_behind_dps() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        duelist(&sup);
        let r = sup.support_swaps(json!({ "lineage": true, "groupIndex": 1 })).unwrap();
        let has = |list: &str, gem: &str| r[list].as_array().unwrap().iter().any(|s| s["changes"].as_array().unwrap().iter().any(|c| c["to"] == gem));
        for gem in ["Zerphi's Infamy", "Meginord's Pride", "Hit and Run", "Hourglass", "Combo Finisher II"] {
            assert!(!has("swaps", gem) && !has("aspects", gem), "{gem} is not a simple swap");
        }
        let glory = r["setups"].as_array().unwrap().iter().find(|s| s["changes"][0]["to"] == "Zerphi's Infamy").expect("shown apart, with its cost").clone();
        for a in r["aspects"].as_array().unwrap() {
            assert!(!a["changes"][0]["to"].as_str().unwrap().starts_with("Efficiency") || a["id"] == "cost", "a gem gets no credit for what it does not do: {a}");
        }
        // With no Rage counted, Rageforged shows no damage. That is no reason to throw it out.
        assert_eq!(r["left"][0]["name"], "Rageforged I", "{}", r["left"]);
        assert!(all_picks(&r).iter().all(|p| p["changes"].as_array().unwrap().iter().all(|c| c["from"] != "Rageforged I")));
        assert!(glory["needs"][0]["text"].as_str().unwrap().contains("50 Glory"));
        assert!(glory["now"][0].as_str().unwrap().contains("1,000 Life"), "{}", glory["now"]);
        assert!(glory["helps"].as_array().unwrap().iter().any(|h| h.as_str().unwrap().contains("Glory")));
        for list in ["supportUpgrades"] {
            for s in sup.coach_analyze().unwrap()[list].as_array().unwrap() {
                assert!(!["Zerphi's Infamy", "Hit and Run", "Hourglass"].contains(&s["gemName"].as_str().unwrap()));
            }
        }
    }

    #[test]
    fn test_f11_any_skill_and_what_feeds_the_others() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        duelist(&sup);
        let hash0 = hash(&sup);
        let engage = sup.support_swaps(json!({ "groupIndex": 2 })).unwrap();
        assert_eq!(engage["skillName"], "Engage");
        assert_eq!(engage["kept"][0]["name"], "Rage II");
        assert!(engage["kept"][0]["text"].as_str().unwrap().contains("Rageforged I on Cyclone"), "{}", engage["kept"]);
        assert!(all_picks(&engage).iter().all(|p| p["changes"].as_array().unwrap().iter().all(|c| c["from"] != "Rage II")));

        let sand = sup.support_swaps(json!({ "groupIndex": 3 })).unwrap();
        assert_eq!(sand["part"], "Sand Disk", "the part that deals damage is measured");
        assert!(!sand["swaps"].as_array().unwrap().is_empty());
        assert_eq!(hash(&sup), hash0, "searching changes nothing");

        // The promised damage is the damage once Sandblast is the main skill, showing its Sand Disk
        let mut p = sand["swaps"][0]["apply"].clone();
        p["op"] = json!("apply_supports");
        sup.skill_action(p).unwrap();
        sup.skill_action(json!({ "op": "set_main_skill_context", "groupIndex": 3, "gemIndex": 1, "statSetIndex": 2 })).unwrap();
        let after = sup.skill_action(json!({ "op": "select_main", "groupIndex": 3 })).unwrap();
        let dps = sand["swaps"][0]["after"]["dps"].as_f64().unwrap();
        assert!((main_dps(&after) - dps).abs() <= dps * 1e-3, "got {} promised {dps}", main_dps(&after));
    }

    #[test]
    fn test_f11_removed_gems_and_unique_only_bases_are_not_offered() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        let snap = duelist(&sup);
        assert!(!snap.to_string().contains("\"retired\":true"));
        for gem in ["Bleed III", "Ruthless", "Poison I"] {
            let r = sup.list_gems_ranked(json!({ "groupIndex": 1, "mode": "support", "search": gem.to_lowercase() })).unwrap();
            assert!(r["gems"].as_array().unwrap().iter().all(|g| g["name"] != gem), "{gem} is no longer in the game");
        }
        let snap = sup.skill_action(json!({ "op": "add_gem", "groupIndex": 1, "gemName": "Bleed III" })).unwrap();
        let gems = snap["skills"]["groups"][0]["gems"].as_array().unwrap();
        assert!(gems.iter().any(|g| g["name"] == "Bleed III" && g["retired"] == true), "an old build says so");
        let ring = sup.crafter_catalog(json!({ "slotName": "Ring 1" })).unwrap();
        assert!(!ring["bases"].to_string().contains("Golden Hoop") && ring["bases"].to_string().contains("Iron Ring"));
    }

    fn same_json(a: &Value, b: &Value) -> bool {
        match (a, b) {
            (Value::Number(x), Value::Number(y)) => (x.as_f64().unwrap() - y.as_f64().unwrap()).abs() < 1e-9,
            (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(p, q)| same_json(p, q)),
            // Lua writes an empty object as an empty list
            (Value::Array(x), Value::Object(y)) | (Value::Object(y), Value::Array(x)) => x.is_empty() && y.is_empty(),
            (Value::Object(x), Value::Object(y)) => x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| same_json(v, w))),
            _ => a == b,
        }
    }

    fn read_json(path: &str) -> Vec<Value> {
        serde_json::from_str(&std::fs::read_to_string(repo_root().join(path)).unwrap()).unwrap()
    }

    #[test]
    fn test_f13_weapon_search_counts_the_whole_weapon() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        golden(&sup, "titan_warrior");
        let first = sup.trade_suggest_slot(json!({ "slotName": "Weapon 1" })).unwrap();
        let base = first["equippedBase"].as_str().unwrap();
        let rare = |inc: u64, more: &str| format!("Rarity: RARE\nTest\n{base}\nQuality: 20\nImplicits: 0\n{inc}% increased Physical Damage{more}");
        sup.equip_item(&rare(150, "\n+5 to Level of all Melee Skills\n+10 to Intelligence"), Some("Weapon 1")).unwrap();
        let t = sup.trade_suggest_slot(json!({ "slotName": "Weapon 1" })).unwrap();
        let have = t["equippedWeaponDps"].as_f64().unwrap();
        let targets = t["weaponTargets"].as_array().unwrap();
        assert!(targets.len() == 3 && targets[0]["levels"] == 0, "{targets:?}");
        let need = targets[0]["weaponDps"].as_f64().unwrap();
        assert!(need > have * 1.05, "without the levels a rare needs clearly more than {have}: {targets:?}");
        assert_eq!(t["suggestedMinWeaponDps"], targets[0]["weaponDps"]);
        assert!(targets.windows(2).all(|w| w[0]["weaponDps"].as_f64() > w[1]["weaponDps"].as_f64()), "{targets:?}");
        let worth = |line: &str| t["weaponMods"].as_array().unwrap().iter().find(|m| m["line"] == line).unwrap_or_else(|| panic!("{t}"))["dpsPct"].as_f64().unwrap();
        assert!(worth("+5 to Level of all Melee Skills") > 5.0 && worth("+10 to Intelligence").abs() < 0.01);
        // a rare with exactly that weapon DPS really is as good
        let p = |inc: u64| sup.preview_item(&rare(inc, ""), Some("Weapon 1")).unwrap().data;
        let hit = (0..80).map(|i| p(150 + i * 10)).find(|r| r["item"]["weaponData"]["totalDPS"].as_f64().unwrap() >= need).unwrap();
        let pct = hit["deltas"]["dpsPct"].as_f64().unwrap();
        assert!((-0.5..6.0).contains(&pct), "{pct}");
        assert!(!hit["modValues"].as_array().unwrap().is_empty() && !hit["equippedModValues"].as_array().unwrap().is_empty());
    }

    #[test]
    fn test_f13_energy_shield_only_for_builds_that_use_it() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        let shield = |name: &str| {
            golden(&sup, name);
            let t = sup.trade_suggest_slot(json!({ "slotName": "Helmet", "mode": "ehp" })).unwrap();
            let n = t["suggestions"].as_array().unwrap().iter().filter(|s| s["label"].as_str().unwrap().contains("Energy Shield")).count();
            (t["archetype"]["usesEs"].as_bool().unwrap(), n, t["defenceNote"].as_str().unwrap().to_string())
        };
        let mut seen = (false, false);
        for name in ["titan_warrior", "invoker_monk", "stormweaver_spark", "deadeye_la"] {
            let (uses, n, note) = shield(name);
            assert_eq!(uses, n > 0, "{name}");
            assert_eq!(uses, note.is_empty(), "{name}");
            if uses { seen.0 = true } else { seen.1 = true }
        }
        assert_eq!(seen, (true, true), "both kinds of build are covered");
    }

    #[test]
    fn test_f13_trade_off_parts() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        duelist(&sup);
        let left = |allow: Value| -> Vec<String> {
            let r = sup.support_plan(json!({ "groupIndex": 1, "sockets": { "1": 5 }, "allow": allow })).unwrap();
            let names = |v: &Value| v.as_array().unwrap().iter().map(|x| x["name"].as_str().unwrap().to_string()).collect::<Vec<_>>();
            for g in r["skills"][0]["in"].as_array().unwrap() { assert!(g["groups"].as_array().map_or(true, |x| x.is_empty()), "{g}"); }
            names(&r["leftOut"])
        };
        // all off, then only "move first": the gem that needs a move is no longer left out, the ones with a cooldown still are
        let labels = read_json("engine/gem_classes.json");
        let has = |name: &str, tag: &str| labels.iter().any(|g| g["name"] == name && g["kind"] == "support" && g["play"] == "stops" && g["flow"].as_array().unwrap().iter().any(|f| f == tag));
        let none = left(json!({ "flow": false }));
        assert!(none.iter().any(|n| has(n, "F_MOVE")), "{none:?}");
        let moved = left(json!({ "flow": false, "parts": { "move": true } }));
        assert!(!moved.iter().any(|n| has(n, "F_MOVE")), "{moved:?}");
        let all_but = left(json!({ "flow": true, "parts": { "move": false } }));
        assert!(all_but.iter().any(|n| has(n, "F_MOVE")), "{all_but:?}");
    }

    #[test]
    fn test_f13_plan_only_the_chosen_skills() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        duelist(&sup);
        let check = sup.support_plan(json!({ "mode": "check" })).unwrap();
        let deals: Vec<u64> = check["skills"].as_array().unwrap().iter().filter(|s| s["deals"] == true).map(|s| s["groupIndex"].as_u64().unwrap()).collect();
        assert!(deals.len() >= 2, "{check}");
        for pick in [vec![deals[1]], deals.clone()] {
            let r = sup.support_plan(json!({ "groups": pick })).unwrap();
            let done: Vec<u64> = r["skills"].as_array().unwrap().iter().filter(|s| s["role"] != "skipped").map(|s| s["groupIndex"].as_u64().unwrap()).collect();
            let done: Vec<u64> = pick.iter().copied().filter(|g| done.contains(g)).chain(done.iter().copied().filter(|g| !pick.contains(g))).collect();
            assert_eq!(done, pick, "{r}");
            for g in r["apply"]["groups"].as_array().unwrap() { assert!(pick.contains(&g["groupIndex"].as_u64().unwrap())); }
        }
        assert!(sup.support_plan(json!({ "groups": [99] })).unwrap()["emptyReason"].as_str().unwrap().contains("Tick at least one"));
    }

    #[test]
    fn test_f13_average_counts_only_what_the_skill_keeps_up() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        let neutral = json!({ "conditionLeeching": false, "multiplierRage": 0, "conditionEnemyShocked": false, "conditionEnemyIgnited": false, "conditionEnemyChilled": false,
            "conditionEnemyFrozen": false, "conditionCritRecently": false, "conditionHitRecently": false, "buffOnslaught": false, "conditionChampionIntimidate": false, "nothing": true });
        let mut found = std::collections::BTreeSet::new();
        for golden in ["cyclone", "stormweaver_spark", "deadeye_la", "titan_warrior"] {
            let before = if golden == "cyclone" { duelist(&sup); sup.get_snapshot().unwrap() } else { sup.load_golden(golden).unwrap() };
            let r = sup.support_plan(json!({ "mode": "average", "neutral": neutral })).unwrap();
            eprintln!("{golden}: {r}");
            for x in r["rows"].as_array().unwrap() {
                let var = x["var"].as_str().unwrap();
                assert!(!["buffOnslaught", "conditionEnemyFrozen", "nothing"].contains(&var), "nobody can say how long these last: {r}");
                assert!(x["why"].as_str().unwrap().len() > 10, "{x}");
                found.insert(var.to_string());
            }
            assert_eq!(r["keep"], json!(["conditionChampionIntimidate"]), "{r}");
            let after = sup.get_snapshot().unwrap();
            assert_eq!(before["config"]["options"], after["config"]["options"], "{golden}: the settings are put back");
            assert_eq!(before["vitals"], after["vitals"], "{golden}: the numbers are put back");
        }
        assert!(found.contains("conditionHitRecently"), "{found:?}");
        duelist(&sup);
        sup.skill_action(json!({ "op": "add_gem", "groupIndex": 1, "gemId": gem_id("Rage I") })).unwrap();
        let r = sup.support_plan(json!({ "mode": "average", "neutral": neutral })).unwrap();
        assert!(r["rows"].as_array().unwrap().iter().any(|x| x["var"] == "multiplierRage" && x["value"].as_f64().unwrap() > 0.0), "{r}");
    }

    #[test]
    fn test_f13_more_heat_maps() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        for golden in ["deadeye_la", "titan_warrior"] {
            sup.load_golden(golden).unwrap();
            for stat in ["Speed", "CritChance", "AreaOfEffectMod", "ManaRegenRecovery", "LifeRegenRecovery", "EffectiveMovementSpeedMod", "Rage", "Glory"] {
                let r = sup.tree_power_report(stat, 8, 15).unwrap().data;
                let top = r["top"].as_array().unwrap();
                eprintln!("{golden} {stat} from {}: {:?} {}", r["baseValue"], top.iter().take(3).map(|t| format!("{} {:.1} {}", t["name"], t["pct"].as_f64().unwrap(), t["text"])).collect::<Vec<_>>(), r["emptyReason"]);
                assert!(!top.is_empty() || !r["emptyReason"].as_str().unwrap().is_empty());
                let words = stat == "Rage" || stat == "Glory";
                assert!(top.iter().all(|t| t["text"].as_str().is_some_and(|x| x.contains(stat)) == words), "{stat}: {top:?}");
            }
        }
    }

    #[test]
    fn test_f13_damage_sources_and_why_one_build_is_ahead() {
        let main = EngineSupervisor::discover(repo_root()).unwrap();
        let before = main.load_golden("titan_warrior").unwrap();
        let r = main.support_plan(json!({ "mode": "sources" })).unwrap();
        assert!((r["dps"].as_f64().unwrap() - main_dps(&before)).abs() < 1.0, "{}", r["dps"]);
        let rows = r["rows"].as_array().unwrap().clone();
        eprintln!("{r}");
        assert!(rows.iter().any(|x| x["kind"] == "item") && rows.iter().any(|x| x["kind"] == "support") && rows.iter().any(|x| x["kind"] == "passive"));
        let now = main.get_snapshot().unwrap();
        assert_eq!(before["vitals"], now["vitals"], "the build is put back");
        assert_eq!(before["config"], now["config"]);
        // Taking the best notable really costs what the list says
        let p = rows.iter().find(|x| x["kind"] == "support" && x["pct"].as_f64().unwrap() > 1.0).unwrap();
        let gi = before["skills"]["mainSocketGroup"].as_u64().unwrap();
        let gems = before["skills"]["groups"][gi as usize - 1]["gems"].as_array().unwrap();
        let at = gems.iter().position(|g| g["name"] == p["name"]).unwrap() + 1;
        let without = main_dps(&main.skill_action(json!({ "op": "remove_gem", "groupIndex": gi, "gemIndex": at })).unwrap());
        let said = r["dps"].as_f64().unwrap() * (1.0 - p["pct"].as_f64().unwrap() / 100.0);
        assert!((without - said).abs() <= said * 0.001, "{}: said {said}, got {without}", p["name"]);

        main.load_golden("titan_warrior").unwrap();
        let cmp = crate::compare::CompareManager::new(repo_root());
        assert!(cmp.sources(&main).is_err(), "nothing to compare yet");
        cmp.load_reference(&main, "golden", "deadeye_la", None).unwrap();
        let why = cmp.sources(&main).unwrap();
        assert_eq!(why["mine"]["rows"], r["rows"], "your side is the same measurement");
        assert!(!why["reference"]["rows"].as_array().unwrap().is_empty());
        assert!(!why["mine"]["items"].as_array().unwrap().is_empty(), "their items were tried on your build");
        assert!(why["mine"]["items"].as_array().unwrap().iter().all(|i| i["slotName"] != "Weapon 2"), "no off hand beside a two-handed weapon");
    }

    #[test]
    fn test_f13_gem_info() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        for g in read_json("engine/gem_classes.json") {
            let i = sup.gem_info(g["id"].as_str().unwrap()).unwrap_or_else(|e| panic!("{g}: {e}"));
            assert_eq!(i["support"], g["kind"] == "support", "{i}");
            assert!(!i["description"].as_str().unwrap().is_empty() || !i["lines"].as_array().unwrap().is_empty(), "{i}");
            assert!(!i.to_string().contains("^x"), "{i}");
        }
        assert!(sup.gem_info("nothing").is_err());
    }

    #[test]
    fn test_f12_every_gem_is_reviewed() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        let live = sup.gem_text(json!({})).unwrap()["gems"].as_array().unwrap().clone();
        let reviewed: std::collections::HashMap<String, Value> =
            read_json("engine/gem_review/game_text.json").into_iter().map(|g| (g["id"].as_str().unwrap().to_string(), g)).collect();
        let labels: std::collections::HashSet<String> =
            read_json("engine/gem_classes.json").iter().map(|g| g["id"].as_str().unwrap().to_string()).collect();
        assert_eq!(live.len(), reviewed.len(), "a gem was added or removed");
        for g in &live {
            let id = g["id"].as_str().unwrap();
            assert!(labels.contains(id), "no label for {}", g["name"]);
            let old = reviewed.get(id).unwrap_or_else(|| panic!("{} was never reviewed", g["name"]));
            assert!(same_json(g, old), "the text of {} changed:\n{g}\n{old}", g["name"]);
        }
    }

    #[test]
    fn test_f12_which_gems_feed_which() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        let feeds = |skills: &[&str], support: &str| sup.gem_text(json!({ "skills": skills, "support": support })).unwrap()["feeds"] == true;
        assert!(feeds(&["Permafrost Bolts"], "Biting Frost I"));
        assert!(!feeds(&["Stormcaller Arrow"], "Biting Frost I"));
        assert!(!feeds(&["Rolling Slam"], "Compound Fracture"), "it needs Heavy Stun and Bleeding");
        assert!(feeds(&["Rolling Slam", "Rake"], "Compound Fracture"));
        let partners = |skill: &str, others: &[&str]| sup.gem_text(json!({ "skills": others, "skill": skill })).unwrap()["partners"].clone();
        assert_eq!(partners("Mantra of Destruction", &["Ice Strike", "Cyclone"]), json!([["Ice Strike"]]));
        assert!(partners("Cyclone", &["Ice Strike"]).is_null());
    }

    /// The build as the engine holds it now, not the copy Rust keeps
    fn live_xml(sup: &EngineSupervisor) -> String {
        sup.export_xml().unwrap()
    }

    fn gem_id(name: &str) -> String {
        read_json("engine/gem_classes.json").iter().find(|g| g["name"] == name && g["kind"] == "support").unwrap()["id"].as_str().unwrap().to_string()
    }

    fn add_gem(sup: &EngineSupervisor, group: u64, name: &str) {
        sup.skill_action(json!({ "op": "add_gem", "groupIndex": group, "gemName": name })).unwrap();
    }

    #[test]
    fn test_f12_reads_what_supports_need() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        duelist(&sup);
        let check = || {
            let before = live_xml(&sup);
            let r = sup.support_plan(json!({ "mode": "check" })).unwrap();
            assert_eq!(live_xml(&sup), before, "checking changes nothing");
            r
        };
        let of = |r: &Value, group: u64, gem: &str| r["supports"].as_array().unwrap().iter().find(|s| s["groupIndex"] == group && s["name"] == gem).unwrap().clone();
        let r = check();
        assert_ne!(of(&r, 1, "Rageforged I")["verdict"], "Not a fit", "never said about a gem in use");
        assert_eq!(r["resources"]["rage"]["covered"], true, "Rage II on Engage gives it: {}", r["resources"]);
        assert_eq!(of(&r, 1, "Rageforged I")["verdict"], "Close", "only another skill gives Rage: {}", r["supports"]);
        sup.skill_action(json!({ "op": "remove_gem", "groupIndex": 2, "gemIndex": 2 })).unwrap();
        assert_eq!(check()["resources"]["rage"]["covered"], false);
        let sword = "Rarity: RARE\nRage Sword\nGreatsword\nImplicits: 0\nAdds 50 to 90 Physical Damage\n+200 to Strength\n+200 to Dexterity\n+200 to Intelligence\nGain 3 Rage on Melee Hit";
        sup.equip_item(sword, Some("Weapon 1")).unwrap();
        // Tested in the game: a held skill pays the Rage once, when it starts
        let held = of(&check(), 1, "Rageforged I");
        assert_eq!(held["verdict"], "Ready", "{held}");
        assert!(held["why"].as_str().unwrap().contains("when you start"), "{held}");

        add_gem(&sup, 1, "Zerphi's Infamy");
        assert_eq!(of(&check(), 1, "Zerphi's Infamy")["verdict"], "Can't tell", "Cyclone's own spin gives it no Glory");
        add_gem(&sup, 2, "Lifetap");
        add_gem(&sup, 3, "Lifetap");
        let uses = check()["resources"]["uses"].clone();
        assert!(uses["life"] == true && uses["glory"] == true, "switched on when the build already pays with them: {uses}");
        let z = of(&check(), 1, "Zerphi's Infamy");
        assert!(z["verdict"] == "Ready" || z["verdict"] == "Close", "{z}");
        assert!(z["why"].as_str().unwrap().contains("Glory"), "{z}");
    }

    #[test]
    fn test_f12_hidden_bonus_matches_pob() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        duelist(&sup);
        for (gem, switch) in [("Momentum", "momentumDamage"), ("Execute II", "conditionEnemyLowLife")] {
            let before = live_xml(&sup);
            let r = sup.support_plan(json!({ "mode": "switch", "groupIndex": 1, "gemId": gem_id(gem), "switch": switch })).unwrap();
            let (read, pob, off) = (r["read"].as_f64().unwrap(), r["pob"].as_f64().unwrap(), r["off"].as_f64().unwrap());
            assert!((read / pob - 1.0).abs() < 0.02 && pob > off * 1.1, "{gem}: read {read}, PoB {pob}, off {off}");
            assert_eq!(live_xml(&sup), before);
        }
    }

    fn golden(sup: &EngineSupervisor, name: &str) {
        let xml = std::fs::read_to_string(repo_root().join(format!("engine/golden_builds/{name}.xml"))).unwrap();
        sup.load_xml(&xml, name).unwrap();
    }

    /// Runs a plan and checks what must be true of every plan
    fn plan(sup: &EngineSupervisor, params: Value) -> Value {
        let before = live_xml(sup);
        let t = std::time::Instant::now();
        let r = sup.support_plan(params.clone()).unwrap_or_else(|e| panic!("{params}: {e:?}"));
        let shown = r.to_string();
        for code in ["G_", "R_", "S_", "F_", "Text does", "Description says"] {
            assert!(!shown.contains(code), "review words in the answer: {code}");
        }
        println!("plan took {:.1}s for {params}", t.elapsed().as_secs_f32());
        assert_eq!(live_xml(sup), before, "planning changes nothing");
        let labels = read_json("engine/gem_classes.json");
        let mut lineage: Vec<String> = vec![];
        for s in r["skills"].as_array().unwrap() {
            let (ins, keep) = (s["in"].as_array().unwrap(), s["keep"].as_array().unwrap());
            println!("  {} [{}] {:.0} -> {:.0} in {:?} out {} keep {}", s["name"], s["role"], s["before"].as_f64().unwrap(), s["after"].as_f64().unwrap(),
                ins.iter().map(|g| g["name"].as_str().unwrap()).collect::<Vec<_>>(), s["out"], keep.len());
            if s["role"] == "damage" {
                assert!((ins.len() + keep.len()) as u64 <= s["sockets"].as_u64().unwrap(), "{s}");
            }
            for g in ins {
                let l = labels.iter().find(|l| l["id"] == g["gemId"]).expect("only reviewed gems");
                let needs = |what: &str| l["needs"].as_array().unwrap().iter().any(|n| n["what"] == what && n["how"] == "pays");
                if params["accept"].is_null() {
                    assert_eq!(l["confidence"], "ok", "{g}");
                    assert!(l["play"] != "stops" || params["allow"]["flow"] == true, "{g}");
                    assert!(!needs("life") || params["use"]["life"] == true, "{g}");
                    for pool in ["energy_shield", "runic_ward", "flask"] {
                        assert!(!needs(pool), "no switch for {pool}: {g}");
                    }
                }
                if g["lineage"] == true {
                    assert_eq!(params["lineage"], true, "{g}");
                    let name = g["name"].as_str().unwrap().to_string();
                    assert!(!lineage.contains(&name), "{name} twice");
                    lineage.push(name);
                }
            }
        }
        r
    }

    fn skill(r: &Value, group: u64) -> Value {
        r["skills"].as_array().unwrap().iter().find(|s| s["groupIndex"] == group).unwrap_or_else(|| panic!("no group {group}: {r}")).clone()
    }

    fn names(list: &Value) -> Vec<String> {
        list.as_array().unwrap().iter().map(|g| g["name"].as_str().unwrap_or_default().to_string()).collect()
    }

    fn check_all_skills(name: &str) {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        if name == "duelist" { duelist(&sup); } else { golden(&sup, name); }
        let r = plan(&sup, json!({}));
        let main = r["skills"].as_array().unwrap().iter().find(|s| s["isMain"] == true).unwrap().clone();
        let before = main["before"].as_f64().unwrap();
        assert!(main["after"].as_f64().unwrap() >= before * 0.999, "{main}");
        let lasts = main["lullAfter"].as_f64().unwrap() >= r["lullSeconds"].as_f64().unwrap() * 0.979;
        assert!(lasts || main["notes"].to_string().contains("runs dry"), "{main}");
    }

    #[test]
    fn test_f12_plan_all_titan() { check_all_skills("titan_warrior"); }
    #[test]
    fn test_f12_plan_all_monk() { check_all_skills("invoker_monk"); }
    #[test]
    fn test_f12_plan_all_deadeye() { check_all_skills("deadeye_la"); }
    #[test]
    fn test_f12_plan_all_duelist() { check_all_skills("duelist"); }

    /// Applies the plan, measures every skill again, and takes it back with one undo
    fn apply_check(sup: &EngineSupervisor, params: Value) -> Value {
        let r = plan(sup, params.clone());
        let before = live_xml(sup);
        let mut op = json!({ "op": "apply_support_plan", "groups": r["apply"]["groups"], "one": false });
        if r["apply"]["tree"].is_object() {
            op["tree"] = r["apply"]["tree"].clone();
        }
        sup.skill_action(op).unwrap();
        assert_ne!(live_xml(sup), before, "something changed: {r}");
        let mut again = params;
        again["accept"] = json!([]);
        again["passives"] = Value::Null;
        again["locked"] = json!([]);
        let now = sup.support_plan(again).unwrap();
        for s in r["skills"].as_array().unwrap() {
            let (promised, got) = (s["after"].as_f64().unwrap(), skill(&now, s["groupIndex"].as_u64().unwrap())["before"].as_f64().unwrap());
            assert!((promised - got).abs() <= promised.abs() * 0.001 + 0.001, "{}: promised {promised}, got {got}", s["name"]);
        }
        sup.undo().unwrap();
        assert_eq!(live_xml(sup), before, "one undo takes back everything");
        r
    }

    #[test]
    fn test_newest_path_of_building_builds_come_first() {
        let dir = std::env::temp_dir().join(format!("pathtune-newest-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("League")).unwrap();
        let start = std::time::SystemTime::now() - std::time::Duration::from_secs(1000);
        for (i, rel) in ["Old.xml", "League/Newest.xml", "Middle.xml", "notes.txt"].iter().enumerate() {
            let xml = "<PathOfBuilding2><Build level=\"90\" className=\"Warrior\"></Build></PathOfBuilding2>";
            std::fs::write(dir.join(rel), xml).unwrap();
            let at = start + std::time::Duration::from_secs([10, 500, 100, 900][i]);
            std::fs::File::options().write(true).open(dir.join(rel)).unwrap().set_modified(at).unwrap();
        }
        let names: Vec<String> = newest_builds_in(&dir, 2).into_iter().map(|b| b.rel_path).collect();
        assert_eq!(names, ["League/Newest.xml", "Middle.xml"]);
        assert!(read_build_from(&dir, "../outside.xml").is_err(), "stays inside the folder");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn test_account_sign_in_is_off() {
        let m = OAuthManager::new();
        let s = m.status();
        assert!(!s.available && !s.authenticated, "a login saved by an older version is not used");
        for err in [
            m.start_login(None, false).unwrap_err(),
            m.list_poe2_characters().unwrap_err(),
            m.fetch_poe2_character_json("Anyone").unwrap_err(),
        ] {
            assert!(err.contains("switched off"), "{err}");
        }
        assert!(!m.status().pending);
        assert!(is_allowed_external_url("https://github.com/iKIRK8/pathtune/issues/new/choose"));
        assert!(!is_allowed_external_url("https://github.com/someone/else/issues/new/choose"));
    }

    #[test]
    fn test_f14_defence_versions() {
        for name in ["titan_warrior", "invoker_monk", "deadeye_la"] {
            let sup = EngineSupervisor::discover(repo_root()).unwrap();
            golden(&sup, name);
            let before = live_xml(&sup);
            let snap = sup.get_snapshot().unwrap();
            let r = sup.build_advice(json!({ "mode": "defence", "refunds": 4 })).unwrap();
            assert_eq!(live_xml(&sup), before, "{name}: comparing changes nothing");
            let versions = r["versions"].as_array().unwrap();
            assert_eq!(versions.len(), 3, "{r}");
            for v in versions {
                let key = match v["id"].as_str().unwrap() { "Armour" => "armour", "Evasion" => "evasion", _ => "energyShield" };
                // the version's own defence is the strongest it gets in any of the three, and life stays the same without passives
                for o in versions {
                    assert!(v["gear"][key].as_f64() >= o["gear"][key].as_f64(), "{name}: {v}");
                }
                assert_eq!(v["gear"]["life"], snap["vitals"]["Life"], "{name}: only the defence changes");
                assert!(v["lostResist"].is_null(), "{name}: {v}");
                assert!(v["back"].as_array().unwrap().len() <= 4 && v["take"].as_array().unwrap().len() <= v["back"].as_array().unwrap().len(), "{v}");
                if v["stay"] == true {
                    assert_eq!(v["gear"]["ehp"], snap["vitals"]["TotalEHP"], "{name}");
                    assert_eq!(v["pieces"].as_array().unwrap().len(), 0);
                } else {
                    assert!(!v["pieces"].as_array().unwrap().is_empty());
                }
            }
        }
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        duelist(&sup);
        assert!(sup.build_advice(json!({ "mode": "defence" })).unwrap()["emptyReason"].is_string(), "no gear to compare");
    }

    #[test]
    fn test_f14_act_guide() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        golden(&sup, "titan_warrior");
        let before = live_xml(&sup);
        let r = sup.build_advice(json!({ "mode": "guide" })).unwrap();
        assert_eq!(live_xml(&sup), before, "a guide changes nothing");
        let check = |r: &Value| {
            let acts = r["acts"].as_array().unwrap();
            assert_eq!((acts[0]["from"].as_u64(), acts.last().unwrap()["to"].as_u64()), (Some(1), Some(100)));
            for (i, a) in acts.iter().enumerate() {
                let (from, to) = (a["from"].as_u64().unwrap(), a["to"].as_u64().unwrap());
                assert!(i == 0 || acts[i - 1]["to"].as_u64().unwrap() + 1 == from);
                for list in ["passives", "skills", "supports", "items", "stages"] {
                    for x in a[list].as_array().unwrap() {
                        assert!((from..=to).contains(&x["level"].as_u64().unwrap()), "{list} in the wrong act: {x}");
                    }
                }
            }
            acts.iter().flat_map(|a| a["passives"].as_array().unwrap().clone()).map(|p| p["points"].as_u64().unwrap()).sum::<u64>()
        };
        let points = check(&r);
        assert!(points > 10, "{r}");
        assert_eq!(r["main"]["name"], "Sunder");
        sup.wizard(json!({ "op": "stages", "levels": [15, 45] })).unwrap();
        let staged = sup.build_advice(json!({ "mode": "guide" })).unwrap();
        assert_eq!(check(&staged), points, "the same passives with stages");
        assert_eq!(staged["acts"].as_array().unwrap().iter().map(|a| a["stages"].as_array().unwrap().len()).sum::<usize>(), 2);
        assert!(staged["acts"][0]["stages"][0]["skill"].is_string(), "{staged}");
    }

    fn check_with_passives(name: &str) {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        golden(&sup, name);
        let r = apply_check(&sup, json!({ "passives": { "goal": "damage", "points": 2, "refunds": 2 } }));
        let tree = &r["passives"]["plan"];
        assert!(tree["add"].as_array().unwrap().len() <= 2 + tree["remove"].as_array().unwrap().len(), "{tree}");
        let main = r["skills"].as_array().unwrap().iter().find(|s| s["isMain"] == true).unwrap().clone();
        // together never worse than the supports alone, and never worse than the passives promised on top of them
        assert!(main["after"].as_f64().unwrap() >= tree["after"]["dps"].as_f64().unwrap() * 0.995, "{main} {tree}");
        assert!(main["supportsOnly"].as_f64().unwrap() >= main["before"].as_f64().unwrap() * 0.999, "{main}");
        // a plan whose passives no longer fit changes nothing, not even the gems
        let before = live_xml(&sup);
        let bad = json!({ "op": "apply_support_plan", "groups": r["apply"]["groups"], "tree": { "refunds": [], "adds": [999999999u64] } });
        assert!(sup.skill_action(bad).is_err());
        assert_eq!(live_xml(&sup), before);
    }

    #[test]
    fn test_f14_supports_and_passives_titan() { check_with_passives("titan_warrior"); }
    #[test]
    fn test_f14_supports_and_passives_deadeye() { check_with_passives("deadeye_la"); }
    #[test]
    fn test_f14_supports_and_passives_monk() { check_with_passives("invoker_monk"); }

    fn check_apply(name: &str) {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        golden(&sup, name);
        let r = apply_check(&sup, json!({ "lineage": true, "sockets": { "1": 5, "2": 3 } }));
        // the number on the main screen is the promised one too
        let main = r["skills"].as_array().unwrap().iter().find(|s| s["isMain"] == true).unwrap().clone();
        assert!(main["part"].is_null());
        let snap = sup.skill_action(json!({ "op": "apply_support_plan", "groups": r["apply"]["groups"] })).unwrap();
        let shown = snap["vitals"]["CombinedDPS"].as_f64().unwrap_or_else(|| panic!("{}", snap["vitals"]));
        assert!((shown / main["after"].as_f64().unwrap() - 1.0).abs() < 0.001, "{shown} {main}");
    }

    #[test]
    fn test_f12_apply_is_what_was_promised_titan() { check_apply("titan_warrior"); }
    #[test]
    fn test_f12_apply_is_what_was_promised_monk() { check_apply("invoker_monk"); }
    #[test]
    fn test_f12_apply_is_what_was_promised_deadeye() { check_apply("deadeye_la"); }

    #[test]
    fn test_f12_apply_is_what_was_promised_duelist() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        duelist(&sup);
        // PoB fills in default fields the first time a new build is loaded again
        sup.load_xml(&live_xml(&sup), "duelist").unwrap();
        // Sandblast opens on a part that deals no damage; Momentum's switch is off
        apply_check(&sup, json!({ "sockets": { "1": 4, "2": 2, "3": 3 }, "use": { "mana": true, "rage": true, "life": true, "glory": true }, "lineage": true }));
        apply_check(&sup, json!({ "sockets": { "1": 4 }, "accept": [{ "groupIndex": 1, "gemId": gem_id("Momentum") }] }));
    }

    #[test]
    fn test_f12_bad_plan_changes_nothing() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        golden(&sup, "titan_warrior");
        let before = live_xml(&sup);
        let good = json!({ "groupIndex": 2, "gems": [{ "gemIndex": 3, "gemId": gem_id("Concentrated Area"), "level": 1 }], "remove": [] });
        for bad in [
            json!({ "groupIndex": 99, "gems": [], "remove": [] }),
            json!({ "groupIndex": 1, "gems": [{ "gemIndex": 1, "gemId": gem_id("Heft") }] }),
            json!({ "groupIndex": 1, "gems": [{ "gemIndex": 2, "gemId": "nothing" }] }),
            json!({ "groupIndex": 1, "gems": [], "remove": [1] }),
            json!({ "groupIndex": 1, "gems": [{ "gemIndex": 3, "gemId": gem_id("Heavy Swing") }] }),
        ] {
            assert!(sup.skill_action(json!({ "op": "apply_support_plan", "groups": [good, bad] })).is_err(), "{bad}");
            assert_eq!(live_xml(&sup), before, "{bad}");
        }
        assert!(sup.skill_action(json!({ "op": "apply_support_plan", "groups": [] })).is_err());
    }

    #[test]
    fn test_f12_plan_edges() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        golden(&sup, "invoker_monk");
        let none = plan(&sup, json!({ "use": { "mana": false, "rage": false, "life": false, "glory": false } }));
        assert_eq!(none["emptyReason"], "Switch on at least one resource.");
        // fewer sockets than supports in use
        let two = plan(&sup, json!({ "sockets": { "1": 2 } }));
        assert!(skill(&two, 1)["in"].as_array().unwrap().len() + skill(&two, 1)["keep"].as_array().unwrap().len() <= 2);

        duelist(&sup);
        // a locked gem wins over the switches, and the plan says so
        add_gem(&sup, 1, "Lifetap");
        let locked = plan(&sup, json!({ "groupIndex": 1, "use": { "mana": true, "rage": true, "life": false }, "locked": [{ "groupIndex": 1, "gemIndex": 3 }] }));
        let s = skill(&locked, 1);
        assert!(names(&s["keep"]).contains(&"Lifetap".to_string()), "{s}");
        assert!(s["notes"].to_string().contains("Life"), "{}", s["notes"]);
        // the same skill twice is planned twice, and a group that is off is left alone
        sup.skill_action(json!({ "op": "create_group", "label": "" })).unwrap();
        add_gem(&sup, 5, "Cyclone"); // 4 is the attack that comes with the sword
        sup.skill_action(json!({ "op": "toggle_group", "groupIndex": 3, "enabled": false })).unwrap();
        let r = plan(&sup, json!({ "sockets": { "1": 1, "5": 1 } }));
        skill(&r, 5);
        assert!(r["skills"].as_array().unwrap().iter().all(|s| s["groupIndex"] != 3));

        sup.new_blank_build(0, "x").unwrap();
        assert_eq!(plan(&sup, json!({}))["emptyReason"], "No skill in this build deals damage.");
    }

    #[test]
    fn test_f12_plan_one_skill() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        duelist(&sup);
        let one = plan(&sup, json!({ "groupIndex": 1, "sockets": { "1": 2 } }));
        assert!(one["apply"]["groups"].as_array().unwrap().iter().all(|g| g["groupIndex"] == 1), "{}", one["apply"]);
        assert_eq!(one["skills"].as_array().unwrap().len(), 1);
        let two = plan(&sup, json!({ "groupIndex": 2 }));
        assert!(names(&skill(&two, 2)["keep"]).contains(&"Rage II".to_string()), "Cyclone needs its Rage: {two}");
        assert!(two["main"]["before"].as_f64().unwrap() > 0.0);
        let life = plan(&sup, json!({ "groupIndex": 1, "sockets": { "1": 2 }, "use": { "mana": true, "rage": true, "life": true, "glory": true }, "lineage": true }));
        let helpers = life["helpers"].as_array().unwrap();
        assert!(helpers.iter().any(|h| h["change"].as_str().unwrap().contains("Lifetap") && h["groupIndex"] != 1), "{}", life["helpers"]);
        assert!(life["apply"]["groups"].as_array().unwrap().iter().all(|g| g["groupIndex"] == 1));
    }

    #[test]
    fn test_f12_tradeoffs() {
        let labels = read_json("engine/gem_classes.json");
        let get = |n: &str| labels.iter().find(|g| g["name"] == n && g["kind"] == "support").unwrap().clone();
        for n in ["Hit and Run", "Hourglass", "Expanse", "Echoing Cry", "Cadence", "Ratha's Assault"] { assert_eq!(get(n)["play"], "stops", "{n}"); }
        for n in ["Zerphi's Infamy", "Combo Finisher II"] { assert_eq!(get(n)["play"], "charge_first", "{n}"); }
        for n in ["Ambrosia II", "Sacrificial Offering"] { assert_eq!(get(n)["play"], "adjust", "{n}"); }
        assert!(get("Execute II")["play"] == "free" && get("Execute II")["when"] == "moment");
        assert_eq!(get("Heavy Swing")["play"], "free");
        assert!(!get("Concentrated Area")["loses"].as_array().unwrap().is_empty());
        for (n, t) in [("Hourglass", true), ("Rageforged II", true), ("Hit and Run", false), ("Zerphi's Infamy", false), ("Rageforged I", false), ("Heavy Swing", false)] { assert_eq!(get(n)["needs_test"], t, "{n}"); }

        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        duelist(&sup);
        let hit = gem_id("Hit and Run");
        let base = json!({ "groupIndex": 1, "sockets": { "1": 3 }, "allow": { "flow": false, "sometimes": false, "givesup": false } });
        let r = plan(&sup, base.clone());
        let left = r["leftOut"].as_array().unwrap().iter().find(|g| g["name"] == "Hit and Run").unwrap_or_else(|| panic!("{}", r["leftOut"])).clone();
        assert!(left["cost"].as_str().unwrap().contains("10 metres"), "{left}");
        assert_eq!(left["needsTest"], false, "tested in the game");
        let mut yes = base.clone();
        yes["accept"] = json!([{ "groupIndex": 1, "gemId": hit }]);
        let r = plan(&sup, yes);
        assert!(names(&skill(&r, 1)["in"]).contains(&"Hit and Run".to_string()), "{r}");
        assert!(!names(&skill(&r, 1)["in"]).contains(&"Hourglass".to_string()));
        let mut no = base.clone();
        no["refuse"] = json!([{ "groupIndex": 1, "gemId": hit }]);
        let r = plan(&sup, no);
        assert!(!r["leftOut"].to_string().contains("Hit and Run"));
        assert!(r["leftOut"].as_array().unwrap().iter().any(|g| g["needsTest"] == true), "{}", r["leftOut"]);
        add_gem(&sup, 1, "Hit and Run");
        let r = plan(&sup, base.clone());
        let left = r["leftOut"].as_array().unwrap().iter().find(|g| g["name"] == "Hit and Run").unwrap().clone();
        assert_eq!(left["usedNow"], true);
        let mut lock = base;
        lock["locked"] = json!([{ "groupIndex": 1, "gemIndex": 3 }]);
        assert!(names(&skill(&plan(&sup, lock), 1)["keep"]).contains(&"Hit and Run".to_string()));
    }

    #[test]
    fn test_f12_equal_damage_keeps_what_you_have() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        duelist(&sup);
        let sword = "Rarity: RARE\nRage Sword\nGreatsword\nImplicits: 0\nAdds 50 to 90 Physical Damage\n+200 to Strength\n+200 to Dexterity\n+200 to Intelligence\nGain 3 Rage on Melee Hit";
        sup.equip_item(sword, Some("Weapon 1")).unwrap();
        sup.set_config(json!({ "key": "multiplierRage", "value": 20 })).unwrap();
        for (now, twin) in [("Rageforged I", "Rageforged II"), ("Rageforged II", "Rageforged I")] {
            sup.skill_action(json!({ "op": "remove_gem", "groupIndex": 1, "gemIndex": 2 })).unwrap();
            add_gem(&sup, 1, now);
            let k = skill(&plan(&sup, json!({ "groupIndex": 1, "sockets": { "1": 3 } })), 1);
            assert!(!names(&k["in"]).is_empty() && names(&k["keep"]).contains(&now.to_string()), "{now} swapped for {twin}: {k}");
        }
    }

    #[test]
    fn test_f12_no_hidden_harm() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        golden(&sup, "deadeye_la");
        let r = plan(&sup, json!({ "sockets": { "1": 5 } }));
        assert!(names(&skill(&r, 1)["keep"]).contains(&"Fork".to_string()), "its worth is not in the damage number: {r}");
        assert!(r["stillCauses"]["shock"].as_array().unwrap().iter().any(|n| n != "Herald of Thunder"), "Herald of Thunder needs it: {r}");

        duelist(&sup);
        assert!(sup.support_plan(json!({ "mode": "check" })).unwrap()["resources"]["rage"]["perSec"].as_f64().unwrap() <= 2.0);
        // 3 active gems leave room for 3 supports
        add_gem(&sup, 1, "Engage");
        add_gem(&sup, 1, "Sandblast");
        let r = plan(&sup, json!({ "groupIndex": 1, "sockets": { "1": 5 } }));
        assert_eq!(skill(&r, 1)["sockets"], 3);
        // a free socket and no Mana trouble: a support that costs more is still allowed
        golden(&sup, "titan_warrior");
        let r = plan(&sup, json!({ "groupIndex": 2, "sockets": { "2": 3 } }));
        let s = skill(&r, 2);
        assert!(!s["in"].as_array().unwrap().is_empty() && s["after"].as_f64() > s["before"].as_f64(), "{s}");
    }

    #[test]
    fn test_f12_fast_search_gives_the_same_numbers() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        golden(&sup, "invoker_monk");
        let r = sup.support_plan(json!({ "mode": "speed", "groupIndex": 1 })).unwrap();
        assert!(r["tried"].as_u64().unwrap() >= 60, "{r}");
        assert_eq!(r["different"].as_array().unwrap().len(), 0, "{r}");
    }

    // ---------- 2.4: helpers judged fairly ----------
    /// Every switch on the Config screen, added on top of a cached base, gives PoB's own numbers
    fn check_states(sup: &EngineSupervisor, group: u64) -> Value {
        let before = live_xml(sup);
        let r = sup.support_plan(json!({ "mode": "states", "groupIndex": group })).unwrap();
        let states = r["states"].as_array().unwrap();
        assert!(states.len() > 20, "{r}");
        for s in states { assert_eq!(s["diffs"], 0, "{s}"); }
        assert_eq!(r["restored"], true, "{r}");
        assert_eq!(live_xml(sup), before);
        r
    }

    #[test]
    fn test_h01_states_match_the_full_calculation() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        for name in ["titan_warrior", "invoker_monk", "deadeye_la", "stormweaver_spark", "witchhunter_xbow"] {
            golden(&sup, name);
            check_states(&sup, 1);
        }
        duelist(&sup);
        sup.skill_action(json!({ "op": "set_group_weapon_set", "groupIndex": 2, "weaponSet": 2 })).unwrap();
        for group in [1, 2] {
            let r = check_states(&sup, group);
            assert!(r["states"].as_array().unwrap().iter().any(|s| s["changes"] == true), "{r}");
        }
    }

    #[test]
    fn test_h01b_nothing_is_left_behind() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        duelist(&sup);
        sup.set_config(json!({ "key": "multiplierRage", "value": 12 })).unwrap();
        let (xml, before) = (live_xml(&sup), check_states(&sup, 1));
        let err = sup.support_plan(json!({ "mode": "states", "groupIndex": 1, "failAt": 3 })).unwrap_err();
        assert!(format!("{err:?}").contains("Stopped by a test"), "{err:?}");
        assert_eq!(live_xml(&sup), xml);
        // another key, so the answer is not the saved one
        let after = sup.support_plan(json!({ "mode": "states", "groupIndex": 1, "again": 1 })).unwrap();
        assert_eq!(after, before);
        // a second build in the same engine gives the numbers of a fresh engine
        golden(&sup, "titan_warrior");
        sup.set_config(json!({ "key": "enemyIsBoss", "value": "Pinnacle" })).unwrap();
        sup.equip_item("Rarity: RARE\nTest Ring\nRuby Ring\nImplicits: 0\n+80 to maximum Life", Some("Ring 1")).unwrap();
        let fresh = EngineSupervisor::discover(repo_root()).unwrap();
        fresh.load_xml(&live_xml(&sup), "again").unwrap();
        sup.load_xml(&live_xml(&sup), "again").unwrap();
        assert_eq!(check_states(&sup, 1), check_states(&fresh, 1));
    }

    fn add_group(sup: &EngineSupervisor, gems: &[&str]) -> u64 {
        let snap = sup.skill_action(json!({ "op": "create_group", "label": "" })).unwrap();
        let at = snap["skills"]["groups"].as_array().unwrap().len() as u64;
        for g in gems { add_gem(sup, at, g); }
        at
    }

    const RAGE_SWORD: &str = "Rarity: RARE\nRage Sword\nGreatsword\nImplicits: 0\nAdds 50 to 90 Physical Damage\n+200 to Strength\n+200 to Dexterity\n+200 to Intelligence\nGain 3 Rage on Melee Hit";
    const SMALL_SWORD: &str = "Rarity: RARE\nSmall Sword\nShortsword\nImplicits: 0\nAdds 50 to 90 Physical Damage";

    /// Builds with helpers, one for every kind of job. Parry is no gem: the two swords of the second weapon set grant it.
    fn helpers(sup: &EngineSupervisor, kind: &str) {
        let weapon = |raw: &str, slot: &str| { sup.equip_item(raw, Some(slot)).unwrap(); };
        match kind {
            "chain" | "chain without swords" | "warcry" => {
                duelist(sup);
                // groups: 1 Cyclone, 2 Engage or Intimidate, 3 Eviscerate or Infernal Cry
                for g in [3, 2] { sup.skill_action(json!({ "op": "delete_group", "groupIndex": g })).unwrap(); }
                weapon(RAGE_SWORD, "Weapon 1");
                if kind.starts_with("chain") {
                    if kind == "chain" { for slot in ["Weapon 1 Swap", "Weapon 2 Swap"] { weapon(SMALL_SWORD, slot); } }
                    for g in [["Engage"], ["Eviscerate"], ["War Banner"], ["Berserk"]] { add_group(sup, &g); }
                    let at = group_of(sup, "Eviscerate");
                    sup.skill_action(json!({ "op": "set_gem_stats", "groupIndex": at, "gemIndex": 1, "quality": 20 })).unwrap();
                } else {
                    for g in [["Intimidate"], ["Infernal Cry"]] { add_group(sup, &g); }
                }
            }
            "curse" => {
                golden(sup, "stormweaver_spark");
                for g in ["Elemental Weakness", "Barkskin", "Ghost Dance", "Fireball"] { add_group(sup, &[g]); }
            }
            "minion" => {
                golden(sup, "stormweaver_spark");
                for g in ["Skeletal Sniper", "Raging Spirits"] { add_group(sup, &[g]); }
            }
            "totem" => {
                golden(sup, "titan_warrior");
                add_group(sup, &["Shockwave Totem"]);
            }
            "charge" => {
                golden(sup, "titan_warrior");
                for g in ["Boneshatter", "Spell Totem"] { add_group(sup, &[g]); }
            }
            _ => panic!("no build {kind}"),
        }
        // PoB fills in default fields the first time a new build is loaded again
        sup.load_xml(&live_xml(sup), kind).unwrap();
    }
    const HELPER_BUILDS: [&str; 6] = ["chain", "warcry", "curse", "minion", "totem", "charge"];

    fn group_of(sup: &EngineSupervisor, name: &str) -> u64 {
        let r = sup.support_plan(json!({ "mode": "check" })).unwrap();
        job(&r, name)["groupIndex"].as_u64().unwrap()
    }
    fn job(r: &Value, name: &str) -> Value {
        r["skills"].as_array().unwrap().iter().find(|s| s["name"].as_str().unwrap().starts_with(name)).unwrap_or_else(|| panic!("no {name}: {}", r["skills"])).clone()
    }
    fn has(list: &Value, what: &str) -> bool { list.as_array().is_some_and(|l| l.iter().any(|x| x == what)) }
    fn whole(sup: &EngineSupervisor, params: Value) -> Value {
        let mut p = params;
        p["mode"] = json!("check");
        let r = sup.support_plan(p).unwrap();
        // JSON has no way to write NaN or infinity, so a bad number arrives as null or text
        for k in ["dps", "ehp", "busy", "manaNet", "lifeNet"] { assert!(r["whole"][k].is_number(), "{k}: {}", r["whole"]); }
        assert!((0.0..=1.0).contains(&r["whole"]["busy"].as_f64().unwrap()), "{}", r["whole"]);
        r
    }
    fn whole_dps(sup: &EngineSupervisor, params: Value) -> f64 { whole(sup, params)["whole"]["dps"].as_f64().unwrap() }

    #[test]
    fn test_h02_jobs() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        // the only skills PathTune may call "not measured" here
        let unmeasured = ["Overwhelming Presence"];
        for kind in HELPER_BUILDS {
            helpers(&sup, kind);
            let r = whole(&sup, json!({}));
            for s in r["skills"].as_array().unwrap() {
                println!("{kind}: {} = {} also {} serves {}: {}", s["name"], s["job"], s["also"], s["serves"], s["jobText"]);
                assert!(s["job"] != "unmeasured" || unmeasured.contains(&s["name"].as_str().unwrap()), "{kind}: {s}");
                assert!(s["missing"].is_null() || kind == "charge", "{s}");
            }
            let is = |name: &str, want: &str| assert_eq!(job(&r, name)["job"], want, "{kind}: {}", job(&r, name));
            match kind {
                "chain" => {
                    is("Cyclone", "damage");
                    is("Engage", "feeds");
                    assert!(has(&job(&r, "Engage")["serves"], "Eviscerate"));
                    is("Eviscerate", "damage");
                    is("War Banner", "strengthens");
                    is("Berserk", "strengthens");
                }
                "warcry" => { is("Intimidate", "weakens"); is("Infernal Cry", "strengthens"); }
                "curse" => {
                    is("Elemental Weakness", "weakens");
                    is("Barkskin", "protects");
                    is("Ghost Dance", "protects");
                    is("Fireball", "damage");
                }
                "minion" => { is("Skeletal Sniper", "damage"); assert!(!r["whole"]["notCounted"].as_array().unwrap().is_empty()); }
                "totem" => { is("Sunder", "damage"); assert!(has(&job(&r, "Shockwave Totem")["also"], "damage")); }
                _ => {}
            }
        }
    }

    #[test]
    fn test_h03_broken_chain() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        helpers(&sup, "chain");
        let engage = group_of(&sup, "Engage");
        sup.skill_action(json!({ "op": "toggle_group", "groupIndex": engage, "enabled": false })).unwrap();
        let r = whole(&sup, json!({}));
        assert_eq!(job(&r, "Eviscerate")["missing"], "Frenzy Charge", "{r}");
        assert_eq!(r["whole"]["needsParry"], false);
        helpers(&sup, "chain without swords");
        let r = whole(&sup, json!({}));
        assert_eq!(job(&r, "Engage")["missing"], "Parry", "{r}");
    }

    #[test]
    fn test_h03b_settings_survive() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        helpers(&sup, "warcry");
        sup.set_config(json!({ "key": "conditionEnemyIntimidated", "value": true })).unwrap();
        sup.set_config(json!({ "key": "multiplierRage", "value": 30 })).unwrap();
        let (xml, good) = (live_xml(&sup), whole(&sup, json!({})));
        // stopped at every third calculation: while reading the skills, in the whole-build number, in the jobs
        let mut stops = 0;
        for at in (1..).step_by(3) {
            let Err(err) = sup.support_plan(json!({ "mode": "check", "failAt": at })) else { break };
            assert!(format!("{err:?}").contains("Stopped by a test"), "{at}: {err:?}");
            assert_eq!(live_xml(&sup), xml, "stopped at {at}");
            assert_eq!(whole(&sup, json!({ "again": at })), good, "stopped at {at}");
            stops += 1;
        }
        assert!(stops >= 5, "{stops}");
    }

    #[test]
    fn test_h04_parry_time() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        helpers(&sup, "chain");
        let d: Vec<f64> = [json!(false), json!(10), json!(5), json!(2)].iter().map(|p| whole_dps(&sup, json!({ "parryEvery": p }))).collect();
        println!("{d:?}");
        assert!(d.windows(2).all(|w| w[1] > w[0]), "{d:?}");
        assert_eq!(whole(&sup, json!({}))["whole"], whole(&sup, json!({ "parryEvery": 10 }))["whole"], "no answer means 10 seconds");
        assert_eq!(whole(&sup, json!({}))["whole"]["needsParry"], true);
        helpers(&sup, "warcry");
        let same: Vec<f64> = [json!(false), json!(10), json!(5), json!(2)].iter().map(|p| whole_dps(&sup, json!({ "parryEvery": p }))).collect();
        assert!(same.iter().all(|x| *x == same[0]), "{same:?}");
        assert_eq!(whole(&sup, json!({}))["whole"]["needsParry"], false);
    }

    #[test]
    fn test_h04b_player_settings() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        helpers(&sup, "warcry");
        let plain = whole_dps(&sup, json!({}));
        sup.set_config(json!({ "key": "conditionEnemyIntimidated", "value": true })).unwrap();
        assert_eq!(whole_dps(&sup, json!({})), plain, "a ticked effect of the warcry is not counted twice");
        let cry = group_of(&sup, "Intimidate");
        sup.skill_action(json!({ "op": "toggle_group", "groupIndex": cry, "enabled": false })).unwrap();
        // now nothing in the build causes it, so the player's own tick counts all the time and no time goes into shouting
        sup.set_config(json!({ "key": "conditionEnemyIntimidated", "value": false })).unwrap();
        let tough = |r: Value| r["whole"]["ehp"].as_f64().unwrap();
        let without = tough(whole(&sup, json!({})));
        sup.undo().unwrap();
        sup.undo().unwrap();
        assert!(without < tough(whole(&sup, json!({}))) * 0.95, "the warcry itself is counted");
        sup.set_config(json!({ "key": "multiplierRage", "value": 20 })).unwrap();
        let rage = whole_dps(&sup, json!({}));
        sup.set_config(json!({ "key": "multiplierRage", "value": 0 })).unwrap();
        assert_eq!(rage, whole_dps(&sup, json!({})));
    }

    #[test]
    fn test_h04c_bursts() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        helpers(&sup, "chain");
        let at = group_of(&sup, "Eviscerate");
        for (quality, strikes) in [(20, 12.0), (0, 9.0)] {
            sup.skill_action(json!({ "op": "set_gem_stats", "groupIndex": at, "gemIndex": 1, "quality": quality })).unwrap();
            let b = whole(&sup, json!({ "parryEvery": 2 }))["whole"]["bursts"][0].clone();
            assert_eq!(b["name"], "Eviscerate");
            assert_eq!(b["hits"], strikes, "{b}");
        }
        // its Mana is paid each time it fires
        let mana = |p: Value| whole(&sup, json!({ "parryEvery": p }))["whole"]["manaNet"].as_f64().unwrap();
        assert!(mana(json!(2)) < mana(json!(false)));
    }

    #[test]
    fn test_h04d_two_jobs() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        helpers(&sup, "charge");
        let b = job(&whole(&sup, json!({})), "Boneshatter");
        assert!(b["job"] == "damage" && has(&b["also"], "feeds") && has(&b["serves"], "Spell Totem"), "{b}");
    }

    #[test]
    fn test_h04e_no_boss_chosen() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        helpers(&sup, "chain");
        sup.set_config(json!({ "key": "enemyIsBoss", "value": "None" })).unwrap();
        let r = whole(&sup, json!({}));
        assert!(job(&r, "War Banner")["uptime"].as_f64().unwrap() > 0.0, "{r}");
    }

    #[test]
    fn test_h04f_curse_costs_time() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        helpers(&sup, "curse");
        let with = whole(&sup, json!({}))["whole"].clone();
        assert!(with["busy"].as_f64().unwrap() > 0.0, "{with}");
        let at = group_of(&sup, "Elemental Weakness");
        sup.skill_action(json!({ "op": "toggle_group", "groupIndex": at, "enabled": false })).unwrap();
        assert!(whole_dps(&sup, json!({})) < with["dps"].as_f64().unwrap());
    }

    /// The same builds with supports on the skills that help
    fn supported(sup: &EngineSupervisor, kind: &str) {
        helpers(sup, kind);
        let gems: &[(&str, &[&str])] = match kind {
            "chain" => &[("Engage", &["Charge Profusion I", "Rage I", "Heft"]), ("War Banner", &["Magnified Area I", "Prolonged Duration I"]), ("Eviscerate", &["Heft"]), ("Cyclone", &["Heavy Swing"])],
            "warcry" => &[("Intimidate", &["Cooldown Recovery I"]), ("Infernal Cry", &["Magnified Area I"]), ("Cyclone", &["Heavy Swing"])],
            "curse" => &[("Elemental Weakness", &["Magnified Area I", "Prolonged Duration I"]), ("Fireball", &["Rapid Casting I"])],
            "minion" => &[("Skeletal Sniper", &["Heft"])],
            "totem" => &[("Shockwave Totem", &["Prolonged Duration I"]), ("Overwhelming Presence", &["Magnified Area I"])],
            _ => &[("Boneshatter", &["Heft"])],
        };
        for (skill, list) in gems {
            let at = group_of(sup, skill);
            for g in *list { add_gem(sup, at, g); }
        }
    }
    fn planned(r: &Value, name: &str) -> Value { job(r, name) }
    fn kept(s: &Value, gem: &str) -> Value {
        s["keep"].as_array().unwrap().iter().find(|g| g["name"] == gem).unwrap_or_else(|| panic!("{gem} is not kept: {s}")).clone()
    }

    #[test]
    fn test_h05_feeders_are_kept() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        supported(&sup, "chain");
        let e = planned(&plan(&sup, json!({ "parryEvery": 2 })), "Engage");
        assert_eq!(e["role"], "helper", "{e}");
        for g in ["Charge Profusion I", "Rage I"] { assert!(kept_or_better(&e, g), "{g}: {e}"); }
        // Cyclone spends Rage, and the sword alone fills it: the number does not need the Rage of Engage, the player may.
        // With a weak Eviscerate the hits of Engage count for more, so a damage support in place of Rage I would win.
        add_gem(&sup, 1, "Rageforged I");
        for (skill, level) in [("Eviscerate", 1), ("Engage", 20)] {
            let at = group_of(&sup, skill);
            sup.skill_action(json!({ "op": "set_gem_stats", "groupIndex": at, "gemIndex": 1, "level": level })).unwrap();
        }
        let e = planned(&plan(&sup, json!({ "parryEvery": 2, "locked": [{ "groupIndex": 1, "gemIndex": 3 }] })), "Engage");
        assert_eq!(e["role"], "helper", "{e}");
        assert!(kept_or_better(&e, "Rage I"), "{e}");
    }
    /// The support is still there, or a gem of the same family took its place
    fn kept_or_better(s: &Value, gem: &str) -> bool {
        let family = gem.trim_end_matches(" I");
        s["keep"].as_array().unwrap().iter().chain(s["in"].as_array().unwrap()).any(|g| g["name"].as_str().unwrap().starts_with(family))
    }

    #[test]
    fn test_h06_unmeasured_stays() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        supported(&sup, "totem");
        let s = planned(&plan(&sup, json!({})), "Overwhelming Presence");
        assert_eq!(s["job"], "unmeasured");
        assert_eq!(kept(&s, "Magnified Area I")["measured"], false, "{s}");
        supported(&sup, "chain");
        let r = plan(&sup, json!({ "parryEvery": 2 }));
        assert_eq!(kept(&planned(&r, "War Banner"), "Magnified Area I")["measured"], false, "{r}");
        for g in planned(&r, "Engage")["keep"].as_array().unwrap() { assert_eq!(g["measured"], true, "{g}"); }
        supported(&sup, "totem");
        let s = planned(&plan(&sup, json!({ "sockets": { "1": 3, "2": 3 } })), "Shockwave Totem");
        assert!(has(&s["out"], "Prolonged Duration I"), "a weak support on a helper can go: {s}");
    }

    #[test]
    fn test_h06b_says_why_a_socket_stays_empty() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        supported(&sup, "totem");
        let at = group_of(&sup, "Shockwave Totem");
        add_gem(&sup, at, "Heft");
        let ask = |n: u64| planned(&plan(&sup, json!({ "sockets": { at.to_string(): n }, "locked": [{ "groupIndex": at, "gemIndex": 2 }] })), "Shockwave Totem");
        let says = |s: &Value| s["notes"].as_array().unwrap().iter().any(|n| n.as_str().unwrap().contains("more Mana than you get back"));
        let s = ask(3);
        assert!(s["in"].as_array().unwrap().is_empty() && says(&s), "{s}");
        assert!(!says(&ask(2)), "no socket is empty");
    }

    #[test]
    fn test_h06c_using_a_skill_less_often_is_no_gain() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        helpers(&sup, "warcry");
        let at = group_of(&sup, "Infernal Cry");
        add_gem(&sup, at, "Cooldown Recovery I");
        for n in [1, 3] {
            // one second lost to the shout costs more here than the shout gives: the player can wait, no support is needed for that
            let s = planned(&plan(&sup, json!({ "sockets": { at.to_string(): n } })), "Infernal Cry");
            assert!(!has(&s["in"], "Second Wind I") && kept(&s, "Cooldown Recovery I")["measured"] == true, "{s}");
        }
    }

    #[test]
    fn test_h07_small_gain_changes_nothing() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        for kind in ["chain", "warcry", "curse"] {
            supported(&sup, kind);
            // only the helpers, so every change in the number is theirs
            let r = whole(&sup, json!({}));
            let list: Vec<u64> = r["skills"].as_array().unwrap().iter().filter(|s| s["job"] != "damage").map(|s| s["groupIndex"].as_u64().unwrap()).collect();
            let r = plan(&sup, json!({ "groups": list }));
            let (w, swaps) = (&r["whole"], r["skills"].as_array().unwrap().iter().map(|s| s["out"].as_array().unwrap().len()).sum::<usize>());
            let of = |k: &str| w[k].as_f64().unwrap();
            let gain = (of("after") / of("before")).ln() + 0.5 * (of("ehpAfter") / of("ehpBefore")).ln();
            println!("{kind}: {swaps} swaps, {gain}");
            assert!(gain >= swaps as f64 * 1.01f64.ln() * 0.999, "{kind}: {gain} for {swaps}: {r}");
        }
    }

    #[test]
    fn test_h08_helper_plan_keeps_its_promise() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        let mut changed = 0;
        for kind in HELPER_BUILDS {
            supported(&sup, kind);
            let r = plan(&sup, json!({ "sockets": { "2": 3, "3": 3 } }));
            assert_eq!(r["whole"]["early"], false);
            changed += r["skills"].as_array().unwrap().iter().filter(|s| s["role"] == "helper" && !s["in"].as_array().unwrap().is_empty()).count();
            if r["apply"]["groups"].as_array().unwrap().is_empty() { continue }
            sup.skill_action(json!({ "op": "apply_support_plan", "groups": r["apply"]["groups"], "one": false })).unwrap();
            let now = whole(&sup, json!({}));
            let close = |a: f64, b: f64| (a - b).abs() <= a.abs() * 0.001 + 0.001;
            assert!(close(r["whole"]["after"].as_f64().unwrap(), now["whole"]["dps"].as_f64().unwrap()), "{kind}: {} {}", r["whole"], now["whole"]);
            let again = plan(&sup, json!({}));
            for s in r["skills"].as_array().unwrap() {
                let n = skill(&again, s["groupIndex"].as_u64().unwrap());
                assert!(close(s["after"].as_f64().unwrap(), n["before"].as_f64().unwrap()), "{kind}: {s} {n}");
                if n["role"] == "helper" { assert!(n["in"].as_array().unwrap().is_empty() && n["out"].as_array().unwrap().is_empty(), "{kind}, planned again: {n}"); }
            }
        }
        assert!(changed >= 3, "the plans do change helpers: {changed}");
    }

    #[test]
    fn test_h09_no_helpers_no_change() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        golden(&sup, "stormweaver_spark");
        // what 2.3.6 answered
        for (params, dps, gems) in [
            (json!({}), 2126.9574857143, vec!["Elemental Penetration", "Elemental Focus", "Efficiency II"]),
            (json!({ "sockets": { "1": 5 } }), 3043.8571428571, vec!["Elemental Penetration", "Elemental Focus", "Deliberation", "Efficiency II"]),
        ] {
            let s = skill(&plan(&sup, params), 1);
            assert_eq!(names(&s["in"]), gems);
            assert!((s["after"].as_f64().unwrap() - dps).abs() < 1e-6, "{s}");
        }
    }

    #[test]
    fn test_h10_locks_and_time() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        supported(&sup, "warcry");
        let cry = group_of(&sup, "Infernal Cry");
        let s = planned(&plan(&sup, json!({ "locked": [{ "groupIndex": cry, "gemIndex": 2 }] })), "Infernal Cry");
        assert_eq!(kept(&s, "Magnified Area I")["why"], "You locked it.");
        sup.skill_action(json!({ "op": "toggle_gem", "groupIndex": cry, "gemIndex": 2, "enabled": false })).unwrap();
        let s = planned(&plan(&sup, json!({})), "Infernal Cry");
        assert!(kept(&s, "Magnified Area I")["why"].as_str().unwrap().starts_with("Switched off"), "{s}");
        supported(&sup, "warcry");
        add_gem(&sup, cry, "Uhtred's Augury");
        let s = planned(&plan(&sup, json!({})), "Infernal Cry");
        assert!(kept(&s, "Uhtred's Augury")["why"].as_str().unwrap().starts_with("It is a Lineage"), "{s}");
        supported(&sup, "warcry");
        let r = plan(&sup, json!({ "helperSeconds": 0 }));
        assert_eq!(r["whole"]["early"], true);
        assert!(r["whole"]["after"].as_f64().unwrap() >= r["whole"]["before"].as_f64().unwrap());
    }

    #[test]
    fn test_h11_toughness_floor() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        for kind in HELPER_BUILDS {
            supported(&sup, kind);
            let limits = |sup: &EngineSupervisor| {
                let v = sup.get_snapshot().unwrap()["vitals"].clone();
                ["Fire", "Cold", "Lightning", "Chaos"].map(|e| v[format!("{e}ResistMax")].as_f64().or(v[format!("{e}Resist")].as_f64()).unwrap_or_else(|| panic!("{v}")))
            };
            let before = limits(&sup);
            let r = plan(&sup, json!({}));
            let of = |k: &str| r["whole"][k].as_f64().unwrap();
            assert!(of("ehpAfter") >= of("ehpBefore") * 0.95, "{kind}: {}", r["whole"]);
            if r["apply"]["groups"].as_array().unwrap().is_empty() { continue }
            sup.skill_action(json!({ "op": "apply_support_plan", "groups": r["apply"]["groups"], "one": false })).unwrap();
            assert!(limits(&sup).iter().zip(before).all(|(a, b)| *a >= b), "{kind}");
        }
    }

    #[test]
    fn test_h12_still_usable() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        let number = |sup: &EngineSupervisor, k: &str| { let v = sup.get_snapshot().unwrap()["vitals"].clone(); v[k].as_f64().unwrap_or_else(|| panic!("no {k}: {v}")) };
        // exactly enough of each attribute: every support asks for 5 more
        supported(&sup, "warcry");
        let sword = |n: [i64; 3], spirit: i64| format!("Rarity: RARE\nRage Sword\nGreatsword\nImplicits: 0\nAdds 50 to 90 Physical Damage\n+{} to Strength\n+{} to Dexterity\n+{} to Intelligence\n+{spirit} to Spirit\nGain 3 Rage on Melee Hit", n[0], n[1], n[2]);
        let short = |sup: &EngineSupervisor| {
            let r = sup.support_plan(json!({ "mode": "states", "groupIndex": 1 })).unwrap();
            ["Str", "Dex", "Int"].map(|a| -r["spare"][a].as_f64().unwrap())
        };
        sup.equip_item(&sword(short(&sup).map(|x| 200 + x as i64), 0), Some("Weapon 1")).unwrap();
        assert!(short(&sup).iter().all(|x| x.abs() <= 3.0), "{:?}", short(&sup));
        let had = short(&sup);
        let r = plan(&sup, json!({ "sockets": { "1": 3, "3": 3, "4": 3 } }));
        if !r["apply"]["groups"].as_array().unwrap().is_empty() {
            sup.skill_action(json!({ "op": "apply_support_plan", "groups": r["apply"]["groups"], "one": false })).unwrap();
            assert!(short(&sup).iter().zip(had).all(|(now, was)| *now <= was.max(0.0)), "{:?} {had:?} {r}", short(&sup));
        }
        // most of the Spirit is on the sword of the first weapon set, so the second set is short of it
        supported(&sup, "chain");
        sup.equip_item(&sword([200, 200, 200], 70), Some("Weapon 1")).unwrap();
        sup.equip_item("Rarity: RARE\nSpirit Ring\nGold Ring\nImplicits: 0\n+30 to Spirit", Some("Ring 1")).unwrap();
        let engage = group_of(&sup, "Engage");
        for g in ["War Banner", "Berserk"] { let at = group_of(&sup, g); sup.skill_action(json!({ "op": "set_group_weapon_set", "groupIndex": at, "weaponSet": 2 })).unwrap(); }
        sup.skill_action(json!({ "op": "set_group_weapon_set", "groupIndex": engage, "weaponSet": 2 })).unwrap();
        let spirit = |sup: &EngineSupervisor| {
            let list = [1, engage].map(|g| { sup.skill_action(json!({ "op": "select_main", "groupIndex": g })).unwrap(); number(sup, "SpiritUnreserved") });
            sup.skill_action(json!({ "op": "select_main", "groupIndex": 1 })).unwrap();
            list
        };
        let before = spirit(&sup);
        assert!(before[0] >= 0.0 && before[1] < 0.0, "{before:?} {}", live_xml(&sup));
        let r = plan(&sup, json!({ "parryEvery": 2 }));
        sup.skill_action(json!({ "op": "apply_support_plan", "groups": r["apply"]["groups"], "one": false })).unwrap();
        let after = spirit(&sup);
        assert!(after[0] >= 0.0 && after[1] >= before[1], "{before:?} {after:?}");
        for s in r["skills"].as_array().unwrap() {
            let (a, b) = (s["costAfter"]["mana"].as_f64().unwrap_or(0.0), s["costBefore"]["mana"].as_f64().unwrap_or(0.0));
            assert!(a <= number(&sup, "Mana") || a <= b * 1.001, "{s}");
        }
    }

    // ---------- one ruler: supports, helpers and passives are all judged by the whole build ----------
    const SOCKETS5: [&str; 8] = ["1", "2", "3", "4", "5", "6", "7", "8"];
    /// `supported`, a "chain" build whose damage skills hold more supports, or one of the example builds
    fn one_ruler(sup: &EngineSupervisor, kind: &str) {
        match kind {
            "full chain" => {
                helpers(sup, "chain");
                for (skill, list) in [("Cyclone", vec!["Heavy Swing"]), ("Engage", vec!["Charge Profusion I", "Rage I", "Heft"]), ("Eviscerate", vec!["Heft", "Heavy Swing"]),
                    ("War Banner", vec!["Magnified Area I", "Prolonged Duration I"]), ("Berserk", vec!["Vitality I"])] {
                    let at = group_of(sup, skill);
                    for g in list { add_gem(sup, at, g); }
                }
            }
            "invoker_monk" => golden(sup, kind),
            _ => supported(sup, kind),
        }
    }
    fn five() -> Value { json!({ "sockets": SOCKETS5.iter().map(|g| (g.to_string(), json!(5))).collect::<serde_json::Map<_, _>>() }) }
    fn use_plan(sup: &EngineSupervisor, r: &Value) {
        let mut op = json!({ "op": "apply_support_plan", "groups": r["apply"]["groups"], "one": false });
        if r["apply"]["tree"].is_object() { op["tree"] = r["apply"]["tree"].clone(); }
        sup.skill_action(op).unwrap();
    }

    /// No swap a player makes by hand may beat the plan without costing more mana or life, and a plan for a planned build may not take it back.
    fn check_no_hand_swap_wins(kind: &str, sockets: Value, swaps: &[&str]) {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        one_ruler(&sup, kind);
        let r = plan(&sup, sockets.clone());
        let promised = r["whole"]["after"].as_f64().unwrap();
        use_plan(&sup, &r);
        let done = live_xml(&sup);
        let used = whole(&sup, json!({}))["whole"].clone();
        let now = used["dps"].as_f64().unwrap();
        assert!((now / promised - 1.0).abs() < 0.001, "{kind}: {now}, promised {promised}");
        let again = plan(&sup, sockets.clone());
        assert!(again["whole"]["after"].as_f64().unwrap() >= now * 0.999, "{kind}: planned a good build down: {}", again["whole"]);
        let snap = sup.get_snapshot().unwrap();
        let groups = snap["skills"]["groups"].as_array().unwrap().clone();
        for s in r["skills"].as_array().unwrap().iter().filter(|s| s["role"] == "damage") {
            let at = s["groupIndex"].as_u64().unwrap();
            let gems = groups[at as usize - 1]["gems"].as_array().unwrap();
            for i in 1..gems.len() {
                for new in swaps {
                    if gems.iter().any(|g| g.to_string().contains(new)) { continue; }
                    if sup.skill_action(json!({ "op": "replace_gem", "groupIndex": at, "gemIndex": i + 1, "gemName": new })).is_ok() {
                        let w = whole(&sup, json!({}))["whole"].clone();
                        let runs_out = |k: &str| w[k].as_f64().unwrap() < used[k].as_f64().unwrap().min(0.0) - 0.5;
                        let x = if runs_out("manaNet") || runs_out("lifeNet") { 0.0 } else { w["dps"].as_f64().unwrap() };
                        assert!(x <= now * 1.01, "{kind}: {new} instead of {} on {} gives {x}, the plan {now}", gems[i], s["name"]);
                    }
                    sup.load_xml(&done, kind).unwrap();
                }
            }
        }
    }
    const MELEE: [&str; 6] = ["Heft", "Concentrated Area", "Heavy Swing", "Pure Brutality", "Rapid Attacks I", "Deliberation"];
    #[test]
    fn test_j01_no_hand_swap_wins_chain() { check_no_hand_swap_wins("chain", five(), &MELEE); }
    #[test]
    fn test_j01_no_hand_swap_wins_full_chain() { check_no_hand_swap_wins("full chain", five(), &MELEE); }
    #[test]
    fn test_j01_no_hand_swap_wins_warcry() { check_no_hand_swap_wins("warcry", five(), &MELEE); }
    #[test]
    fn test_j01_no_hand_swap_wins_charge() { check_no_hand_swap_wins("charge", five(), &MELEE); }
    #[test]
    fn test_j01_no_hand_swap_wins_totem() { check_no_hand_swap_wins("totem", five(), &MELEE); }
    #[test]
    fn test_j01_no_hand_swap_wins_curse() { check_no_hand_swap_wins("curse", five(), &["Elemental Focus", "Controlled Destruction", "Elemental Penetration", "Rapid Casting I"]); }
    // Rage lifts the whole build more than the supports with the best number of their own
    #[test]
    fn test_j01_no_hand_swap_wins_monk() { check_no_hand_swap_wins("invoker_monk", json!({}), &["Rage III", "Elemental Armament II", "Heft", "Close Combat I"]); }
    #[test]
    fn test_j01_no_hand_swap_wins_minion() { check_no_hand_swap_wins("minion", five(), &["Elemental Focus", "Controlled Destruction", "Rapid Casting I", "Feeding Frenzy II"]); }

    #[test]
    fn test_j02_refunds_go_on_after_a_weapon_set_passive() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        sup.load_golden("witchhunter_xbow").unwrap();
        let ask = json!({ "goal": "damage", "points": 0, "refunds": 4 });
        assert!(!sup.tree_plan(ask.clone()).unwrap()["plans"].as_array().unwrap().is_empty());
        // a weapon-set passive behind the cheapest refund: that one cannot be given back, the others still can
        sup.tree_set_alloc_mode(1).unwrap();
        sup.toggle_tree_node(28370).unwrap();
        sup.tree_set_alloc_mode(0).unwrap();
        let r = sup.tree_plan(ask).unwrap();
        let plans = r["plans"].as_array().unwrap();
        assert!(!plans.is_empty(), "{r}");
        assert!(plans.iter().all(|p| p["remove"].as_array().unwrap().iter().all(|n| n["nodeId"] != 28370)), "{r}");
    }

    #[test]
    fn test_j03_passives_are_judged_by_the_whole_build() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        supported(&sup, "chain");
        let start = whole_dps(&sup, json!({}));
        let r = sup.tree_plan(json!({ "goal": "damage", "points": 6, "refunds": 0 })).unwrap();
        for p in r["plans"].as_array().unwrap() {
            let (a, b) = (p["wholeBefore"].as_f64().unwrap(), p["wholeAfter"].as_f64().unwrap());
            assert!((a / start - 1.0).abs() < 0.001 && b > a, "{start} {p}");
            sup.tree_apply_plan(p["apply"].clone()).unwrap();
            let now = whole_dps(&sup, json!({}));
            assert!((now / b - 1.0).abs() < 0.001, "{now} {p}");
            sup.undo().unwrap();
        }
        assert!(!r["plans"].as_array().unwrap().is_empty(), "{r}");
        // one skill: the main skill's own damage is the whole build
        golden(&sup, "invoker_monk");
        assert!(sup.tree_plan(json!({ "goal": "damage", "points": 3, "refunds": 0 })).unwrap()["plans"].is_array());
    }

    /// Supports and passives in turns give at least what a player gets by using one planner after the other.
    fn check_turns(kind: &str) {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        one_ruler(&sup, kind);
        let start = whole_dps(&sup, json!({}));
        let both = plan(&sup, json!({ "passives": { "goal": "damage", "points": 4, "refunds": 4 } }));
        let after = both["whole"]["after"].as_f64().unwrap();
        assert!((both["whole"]["before"].as_f64().unwrap() / start - 1.0).abs() < 0.001, "{}", both["whole"]);
        let before = live_xml(&sup);
        use_plan(&sup, &both);
        let now = whole_dps(&sup, json!({}));
        assert!((now / after - 1.0).abs() < 0.001, "{kind}: {now}, promised {after}");
        sup.load_xml(&before, kind).unwrap();
        // by hand: the supports first, or the supports of the plan, and then the passives for them
        for gems in [plan(&sup, json!({})), json!({ "apply": { "groups": both["apply"]["groups"] } })] {
            use_plan(&sup, &gems);
            let tree = sup.tree_plan(json!({ "goal": "damage", "points": 4, "refunds": 4 })).unwrap();
            if let Some(p) = tree["plans"].get(0) { sup.tree_apply_plan(p["apply"].clone()).unwrap(); }
            let steps = whole_dps(&sup, json!({}));
            assert!(after >= steps * 0.995, "{kind}: together {after}, one after the other {steps}");
            sup.load_xml(&before, kind).unwrap();
        }
    }
    #[test]
    fn test_j04_turns_chain() { check_turns("chain"); }
    #[test]
    fn test_j04_turns_monk() { check_turns("invoker_monk"); }
    #[test]
    fn test_j04_turns_curse() { check_turns("curse"); }
    #[test]
    fn test_j04_turns_charge() { check_turns("charge"); }

    #[test]
    fn test_f07_refuses_a_sixth_support() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        let snap = sup.load_golden("invoker_monk").unwrap();
        let gi = snap["skills"]["mainSocketGroup"].as_u64().unwrap();
        let ranked = sup.list_gems_ranked(json!({ "groupIndex": gi, "mode": "support" })).unwrap();
        let n = snap["skills"]["groups"][gi as usize - 1]["gems"].as_array().unwrap().len();
        let hash0 = hash(&sup);
        let gems: Vec<Value> = ranked["gems"].as_array().unwrap().iter().take(6).enumerate()
            .map(|(i, g)| json!({ "gemIndex": n + 1 + i, "gemId": g["gemId"], "level": 1 })).collect();
        assert!(sup.skill_action(json!({ "op": "apply_supports", "groupIndex": gi, "gems": gems })).is_err());
        sup.get_snapshot().unwrap();
        assert_eq!(hash(&sup), hash0);
    }

    fn check_tree_plans(golden: &str, goal: &str, points: u64, refunds: u64) -> usize {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        let start = sup.load_golden(golden).unwrap();
        let hash0 = hash(&sup);
        let tree = sup.get_tree_static().unwrap();
        let r = sup.tree_plan(json!({ "goal": goal, "points": points, "refunds": refunds })).unwrap();
        sup.get_snapshot().unwrap();
        assert_eq!(hash(&sup), hash0, "searching changes nothing");
        let before = alloc_ids(&start);
        let plans = r["plans"].as_array().unwrap();
        assert!(plans.len() <= 3);
        for plan in plans {
            let ids = |k: &str| plan[k].as_array().unwrap().iter().map(|n| n["nodeId"].as_u64().unwrap()).collect::<std::collections::BTreeSet<u64>>();
            let (add, remove) = (ids("add"), ids("remove"));
            assert!(remove.len() as u64 <= refunds, "{golden}: {} refunds, {refunds} allowed", remove.len());
            assert!(add.len() <= points as usize + remove.len(), "{golden}: spends too many points");
            let after = sup.tree_apply_plan(plan["apply"].clone()).unwrap();
            let now = alloc_ids(&after);
            let mut want: std::collections::BTreeSet<u64> = before.union(&add).copied().collect();
            want.retain(|n| !remove.contains(n));
            assert_eq!(now, want, "{golden}: the tree is the promised tree");
            let (dps, hit, ehp) = (plan["after"]["dps"].as_f64().unwrap(), plan["after"]["hit"].as_f64().unwrap(), plan["after"]["ehp"].as_f64().unwrap());
            assert!((main_dps(&after) - dps).abs() <= dps * 1e-3, "{golden}: dps {} promised {dps}", main_dps(&after));
            assert!((weakest_hit(&after) - hit).abs() < 1.0, "{golden}: hit {} promised {hit}", weakest_hit(&after));
            assert!((after["vitals"]["TotalEHP"].as_f64().unwrap() - ehp).abs() <= ehp * 1e-3, "{golden}: eHP");
            // Every new passive hangs together with the tree that was there before
            let mut reached: std::collections::BTreeSet<u64> = before.intersection(&now).copied().collect();
            loop {
                let more: Vec<u64> = tree["edges"].as_array().unwrap().iter()
                    .filter_map(|e| Some((e[0].as_u64()?, e[1].as_u64()?)))
                    .flat_map(|(a, b)| [(a, b), (b, a)])
                    .filter(|(a, b)| reached.contains(a) && now.contains(b) && !reached.contains(b))
                    .map(|(_, b)| b)
                    .collect();
                if more.is_empty() {
                    break;
                }
                reached.extend(more);
            }
            assert_eq!(reached, now, "{golden}: connected");
            sup.undo().unwrap();
            assert_eq!(hash(&sup), hash0, "{golden}: one Undo takes the whole plan back");
        }
        plans.len()
    }

    #[test]
    fn test_f08_plans_with_points() {
        assert!(check_tree_plans("titan_warrior", "damage", 5, 0) > 0);
    }

    #[test]
    fn test_f08_plans_with_refunds() {
        assert!(check_tree_plans("deadeye_la", "balanced", 3, 4) > 0);
    }

    #[test]
    fn test_f08_plans_with_refunds_only() {
        assert!(check_tree_plans("invoker_monk", "survive", 0, 5) > 0);
    }

    #[test]
    fn test_f08_a_plan_that_no_longer_fits_changes_nothing() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        let start = sup.load_golden("titan_warrior").unwrap();
        let hash0 = hash(&sup);
        let leaf = *alloc_ids(&start).iter().find(|id| sup.preview_tree_node(**id).unwrap().data["pointDelta"] == -1).unwrap();
        assert!(sup.tree_apply_plan(json!({ "refunds": [leaf], "adds": [999999999u64] })).is_err());
        assert_eq!(alloc_ids(&sup.get_snapshot().unwrap()), alloc_ids(&start));
        assert_eq!(hash(&sup), hash0);
    }

    #[test]
    fn test_b23_party_ticks_add_and_remove_only_their_own_lines() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        let start = sup.load_golden("stormweaver_spark").unwrap();
        let ticks = |r: &Value| -> Vec<String> {
            r["party"]["common"].as_array().unwrap().iter().filter(|c| c["on"] == true).map(|c| c["id"].as_str().unwrap().into()).collect()
        };
        let own = "Condition:Bleeding\nCondition:Maimed";
        let r = sup.party_action(json!({ "op": "set", "enemyCond": own, "common": ["elemental_weakness", "snipers_mark", "unnerved"] })).unwrap();
        assert_eq!(ticks(&r), ["elemental_weakness", "snipers_mark", "unnerved"]);
        assert!(main_dps(&r["snapshot"]) > main_dps(&start) * 1.05, "Elemental Weakness helps a Lightning build: {}", main_dps(&r["snapshot"]));
        let r = sup.party_action(json!({ "op": "set", "common": ["snipers_mark"] })).unwrap();
        assert_eq!(ticks(&r), ["snipers_mark"]);
        assert_eq!(r["party"]["enemyCond"], own, "pasted lines stay");
        let r = sup.party_action(json!({ "op": "set", "common": [] })).unwrap();
        assert_eq!(r["party"]["curses"], "");
        assert_eq!(r["party"]["enemyCond"], own);
        let r = sup.party_action(json!({ "op": "clear" })).unwrap();
        assert!((main_dps(&r["snapshot"]) - main_dps(&start)).abs() < 0.5);
    }

    fn wizard_step(sup: &EngineSupervisor, params: Value) -> Value {
        let op = params["op"].clone();
        sup.wizard(params).unwrap_or_else(|e| panic!("wizard {op}: {e}"))
    }

    /// Checked from PoB 2's own numbers, not from the wizard's list of missing things.
    fn assert_legal(snap: &Value, level: u64, who: &str) {
        assert_eq!(snap["meta"]["level"].as_u64(), Some(level), "{who}: level");
        for a in ["Str", "Dex", "Int"] {
            let (need, have) = (snap["vitals"][format!("Req{a}")].as_f64().unwrap_or(0.0), snap["vitals"][a].as_f64().unwrap_or(0.0));
            assert!(need <= have, "{who}: needs {need} {a}, has {have}");
        }
        let quest = [(16, 4), (33, 8), (46, 12), (54, 16), (61, 20), (65, 24)].iter().rev().find(|q| level >= q.0).map_or(0, |q| q.1);
        let used = snap["meta"]["pointsUsed"].as_u64().unwrap();
        assert!(used <= level - 1 + quest, "{who}: {used} points at level {level}");
        assert!(main_dps(snap) > 0.0, "{who}: no damage");
    }

    /// Goes through the whole wizard for each class at the same time, each in its own engine.
    fn check_wizard(runs: &'static [(u32, u32, &str, u64, &str, bool)]) {
        let threads: Vec<_> = runs
            .iter()
            .map(|&(class_id, asc, kind, level, goal, stages)| {
                std::thread::spawn(move || {
                    let who = format!("class {class_id} {kind} {level} {goal}");
                    let sup = EngineSupervisor::discover(repo_root()).unwrap();
                    wizard_step(&sup, json!({ "op": "start", "classId": class_id, "ascendClassId": asc, "level": level, "name": "Wizard Test" }));
                    let list = wizard_step(&sup, json!({ "op": "skills", "kind": kind }));
                    let skill = list["skills"].as_array().unwrap().iter().find(|s| s["fits"] == true && s["setup"] == false).expect("a skill that fits");
                    let snap = wizard_step(&sup, json!({ "op": "skill", "gemId": skill["gemId"] }));
                    let mut dps = main_dps(&snap);
                    let snap = wizard_step(&sup, json!({ "op": "supports" }));
                    let supports = snap["wizard"]["supports"].as_array().unwrap();
                    assert!(!supports.is_empty() && supports.len() <= 5, "{who}: supports");
                    for s in supports {
                        let (before, after) = (s["before"].as_f64().unwrap(), s["after"].as_f64().unwrap());
                        assert!((before - dps).abs() <= dps * 0.001 + 0.01, "{who}: {} starts at {before}, build has {dps}", s["name"]);
                        assert!(after > before);
                        dps = after;
                    }
                    assert!((main_dps(&snap) - dps).abs() <= dps * 0.001 + 0.01, "{who}: promised {dps}, got {}", main_dps(&snap));
                    wizard_step(&sup, json!({ "op": "tree", "goal": goal }));
                    let snap = wizard_step(&sup, json!({ "op": "gear", "goal": goal }));
                    let targets = snap["wizard"]["targets"].as_array().unwrap();
                    assert!(targets.len() >= 9, "{who}: {} gear targets", targets.len());
                    assert!(targets.iter().all(|t| t["stats"].as_array().is_some_and(|s| !s.is_empty())), "{who}: {targets:?}");
                    if stages {
                        let made = wizard_step(&sup, json!({ "op": "stages", "goal": goal }));
                        let made = made["wizard"]["stages"].as_array().unwrap().clone();
                        assert!(!made.is_empty());
                        for st in &made {
                            assert_eq!(st["unmet"], json!([]), "{who} {}", st["name"]);
                            let on = sup.set_loadout(json!({ "name": st["name"] })).unwrap();
                            assert_legal(&on, st["level"].as_u64().unwrap(), &format!("{who} {}", st["name"]));
                            let promised = st["dps"].as_f64().unwrap();
                            assert!((main_dps(&on) - promised).abs() <= promised * 0.001 + 0.01, "{who} {}: promised {promised}, got {}", st["name"], main_dps(&on));
                        }
                        sup.set_loadout(json!({ "name": "Final" })).unwrap();
                    }
                    let done = wizard_step(&sup, json!({ "op": "finish" }));
                    assert_eq!(done["wizard"]["unmet"], json!([]), "{who}");
                    assert_legal(&done, level, &who);
                    for e in ["fire", "cold", "lightning"] {
                        assert!(done["wizard"]["resists"][e].as_f64().unwrap() >= 60.0, "{who}: {e} {}", done["wizard"]["resists"]);
                    }
                    if stages {
                        check_planner(&sup, &done, level, &who);
                    }
                })
            })
            .collect();
        for t in threads {
            if let Err(e) = t.join() {
                std::panic::resume_unwind(e);
            }
        }
    }

    /// One planner file: every level range is valid, no skill or slot is asked for twice at one level, and it opens again as the final tree.
    fn check_planner(sup: &EngineSupervisor, done: &Value, level: u64, who: &str) {
        let text = sup.export_poe2_planner().unwrap()["json"].as_str().unwrap().to_string();
        let plan: Value = serde_json::from_str(&text).unwrap();
        let range = |v: &Value| (v["level_interval"][0].as_u64().unwrap(), v["level_interval"][1].as_u64().unwrap());
        for key in ["passives", "skills", "inventory_slots"] {
            for v in plan[key].as_array().unwrap() {
                let (from, to) = range(v);
                assert!(1 <= from && from <= to && to <= 100, "{who}: {key} {v}");
            }
        }
        let skills = plan["skills"].as_array().unwrap();
        let slots = plan["inventory_slots"].as_array().unwrap();
        for at in [2, 10, 20, 35, 50, level, 100] {
            let on = |v: &&Value| range(v).0 <= at && at <= range(v).1;
            let gems = skills.iter().filter(on).count();
            assert!(gems >= 1, "{who}: no skill at level {at}");
            let mut places: Vec<_> = slots.iter().filter(on).map(|s| format!("{} {}", s["inventory_id"], s["slot_x"])).collect();
            let n = places.len();
            places.sort();
            places.dedup();
            assert_eq!(places.len(), n, "{who}: a slot twice at level {at}");
            // Ordinary passives that ask to be taken by this level fit the points of the level
            let quest = [(16, 4), (33, 8), (46, 12), (54, 16), (61, 20), (65, 24)].iter().rev().find(|q| at >= q.0).map_or(0, |q| q.1);
            let taken = plan["passives"].as_array().unwrap().iter().filter(on).filter(|p| p["additional_text"].as_str().unwrap_or("").contains("take at level")).count() as u64;
            assert!(taken <= at - 1 + quest, "{who}: {taken} passives at level {at}");
        }
        let again = sup.load_character_json(&text, "Planner Again").unwrap();
        assert_eq!(alloc_ids(&again), alloc_ids(done), "{who}: the planner file opens as the final tree");
    }

    #[test]
    fn test_f09_f10_wizard_and_stages_caster() {
        check_wizard(&[(7, 1, "spells", 65, "balanced", true), (1, 1, "minions", 70, "survive", true)]);
    }

    #[test]
    fn test_f09_f10_wizard_and_stages_weapons() {
        check_wizard(&[(3, 1, "melee", 90, "damage", true), (9, 3, "ranged", 40, "damage", true)]);
    }

    #[test]
    fn test_f09_wizard_other_classes() {
        check_wizard(&[(2, 1, "ranged", 65, "damage", false), (4, 1, "melee", 30, "balanced", false), (6, 1, "melee", 65, "survive", false)]);
    }

    #[test]
    fn test_f09_wizard_last_classes() {
        check_wizard(&[(8, 1, "ranged", 75, "survive", false), (10, 2, "melee", 65, "balanced", false), (11, 1, "spells", 20, "damage", false)]);
    }

    /// Quest rewards without a choice count from the last act on, and the gear step only keeps a round that is better.
    fn check_repairs(class_id: u32, asc: u32, kind: &str, level: u64, goal: &str) {
        let who = format!("{kind} {level} {goal}");
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        wizard_step(&sup, json!({ "op": "start", "classId": class_id, "ascendClassId": asc, "level": level, "name": "Repairs Test" }));
        let list = wizard_step(&sup, json!({ "op": "skills", "kind": kind }));
        let skill = list["skills"].as_array().unwrap().iter().find(|s| s["fits"] == true && s["setup"] == false).unwrap();
        wizard_step(&sup, json!({ "op": "skill", "gemId": skill["gemId"] }));
        wizard_step(&sup, json!({ "op": "supports" }));
        let quests = |snap: &Value| {
            // Uhtred's Boon and Gemcrust Skull have no choice, Clan Relics has one
            let ids = alloc_ids(snap);
            (ids.contains(&7753), snap["wizard"]["questRewards"].as_u64().unwrap())
        };
        let want = if level >= 65 { (true, 12) } else { (false, 0) };
        let tree = wizard_step(&sup, json!({ "op": "tree", "goal": goal }));
        assert_eq!(quests(&tree), want, "{who}: after the tree step");
        let snap = wizard_step(&sup, json!({ "op": "gear", "goal": goal }));
        assert_eq!(quests(&snap), want, "{who}: after the gear step");
        let (w, dps) = (&snap["wizard"], main_dps(&snap));
        assert!((w["measure"]["dps"].as_f64().unwrap() - dps).abs() <= dps * 0.001 + 0.01, "{who}: promise and result");
        for k in ["ehp", "hit"] {
            let (was, now) = (w["before"][k].as_f64().unwrap(), w["measure"][k].as_f64().unwrap());
            assert!(now >= was * 0.999, "{who}: {k} fell from {was} to {now}");
        }
        assert!(dps >= w["before"]["dps"].as_f64().unwrap() * 0.999, "{who}: damage fell");
        assert_eq!(w["unmet"], json!([]), "{who}");
        for k in ["manaHit", "manaLull", "lifeHit", "lifeLull"] {
            assert!(w["lasts"][k].as_f64().unwrap() > 0.0, "{who}: {k} {}", w["lasts"]);
        }
        for t in w["targets"].as_array().unwrap() {
            for s in t["stats"].as_array().unwrap() {
                assert!(t["note"].as_str().unwrap().contains(s["line"].as_str().unwrap()), "{who}: the note names every stat: {t}");
            }
        }
        println!("{who}: DPS {:.0} -> {dps:.0}, {} | {}", w["before"]["dps"].as_f64().unwrap(), w["lasts"], w["supportsNow"]);
        let xml = sup.export_xml().unwrap();
        let back = sup.undo_steps(1).unwrap();
        let back = if back["snapshot"].is_object() { &back["snapshot"] } else { &back };
        assert_eq!(alloc_ids(back), alloc_ids(&tree), "{who}: one undo takes the whole gear step back");
        assert!((main_dps(back) - main_dps(&tree)).abs() <= main_dps(&tree) * 0.0001, "{who}: undo");
        // The saved build is the same build
        let again = sup.load_xml(&xml, "Repairs Again").unwrap();
        assert_eq!(alloc_ids(&again), alloc_ids(&snap), "{who}: reload");
        assert!((main_dps(&again) - dps).abs() <= dps * 0.0001, "{who}: reload");
    }

    #[test]
    fn test_repairs_keep_the_best_round() {
        let runs = [(3, 1, "melee", 65, "balanced"), (7, 1, "spells", 65, "survive"), (9, 3, "ranged", 40, "damage"), (1, 1, "minions", 65, "damage")];
        let threads: Vec<_> = runs.into_iter().map(|(c, a, k, l, g)| std::thread::spawn(move || check_repairs(c, a, k, l, g))).collect();
        for t in threads {
            if let Err(e) = t.join() {
                std::panic::resume_unwind(e);
            }
        }
    }

    /// Doing the tree or gear step again gives the same build, unless the player changed something in between.
    fn check_redo(class_id: u32, asc: u32, kind: &str, level: u64, goal: &str) {
        let who = format!("{kind} {level} {goal}");
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        wizard_step(&sup, json!({ "op": "start", "classId": class_id, "ascendClassId": asc, "level": level, "name": "Redo Test" }));
        let list = wizard_step(&sup, json!({ "op": "skills", "kind": kind }));
        let skill = list["skills"].as_array().unwrap().iter().find(|s| s["fits"] == true && s["setup"] == false).unwrap();
        wizard_step(&sup, json!({ "op": "skill", "gemId": skill["gemId"] }));
        wizard_step(&sup, json!({ "op": "supports" }));
        let step = |op: &str| wizard_step(&sup, json!({ "op": op, "goal": goal }));
        let same = |a: &Value, b: &Value, what: &str| {
            assert!((main_dps(a) - main_dps(b)).abs() <= main_dps(a) * 0.0001, "{who}: {what} went from {} to {}", main_dps(a), main_dps(b));
            assert_eq!(alloc_ids(a), alloc_ids(b), "{who}: {what}");
        };
        let (tree, gear) = (step("tree"), step("gear"));
        same(&gear, &step("gear"), "gear again");
        same(&tree, &step("tree"), "tree again");
        same(&gear, &step("gear"), "gear after tree again");
    }

    #[test]
    fn test_redo_gives_the_same_build() {
        // The Monk is the case that lost a quarter of its damage
        let runs = [(10, 1, "melee", 65, "balanced"), (3, 1, "melee", 65, "balanced"), (9, 3, "ranged", 40, "damage")];
        let threads: Vec<_> = runs.into_iter().map(|(c, a, k, l, g)| std::thread::spawn(move || check_redo(c, a, k, l, g))).collect();
        for t in threads {
            if let Err(e) = t.join() {
                std::panic::resume_unwind(e);
            }
        }
    }

    /// PoB gives no leech per second for skills it shows per hit (Perfect Strike, Sunder). It counts all the same.
    #[test]
    fn test_leech_counts_for_skills_shown_per_hit() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        wizard_step(&sup, json!({ "op": "start", "classId": 3, "ascendClassId": 1, "level": 65, "name": "Leech Test" }));
        let list = wizard_step(&sup, json!({ "op": "skills", "kind": "melee" }));
        let sunder = list["skills"].as_array().unwrap().iter().find(|s| s["name"] == "Sunder").unwrap();
        let before = wizard_step(&sup, json!({ "op": "skill", "gemId": sunder["gemId"] }));
        assert_eq!(before["vitals"]["LifeLeechGainRate"].as_f64(), Some(0.0));
        let list = json!([{ "title": "Leech", "enabled": true, "text": "Leech 10% of Physical Attack Damage as Life\nLeech 10% of Physical Attack Damage as Mana" }]);
        let on = sup.set_config(json!({ "customModsList": list })).unwrap();
        for k in ["LifeLeechGainRate", "ManaLeechGainRate"] {
            assert!(on["vitals"][k].as_f64().unwrap() > 0.0, "{k}: {}", on["vitals"]);
        }
        let done = wizard_step(&sup, json!({ "op": "finish" }));
        let m = &done["wizard"]["measure"];
        assert!(m["heal"].as_f64().unwrap() > 0.0 && m["tough"].as_f64().unwrap() > m["ehp"].as_f64().unwrap(), "{m}");
    }

    /// PoB shows some skills per hit. Their DPS is still per second here: attack speed counts, and so does bleeding.
    #[test]
    fn test_attack_speed_counts_for_skills_shown_per_hit() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        for (class, name, bleeds) in [(3, "Sunder", false), (2, "Rake", true)] {
            wizard_step(&sup, json!({ "op": "start", "classId": class, "ascendClassId": 1, "level": 65, "name": "Speed Test" }));
            let list = wizard_step(&sup, json!({ "op": "skills", "kind": "melee" }));
            let skill = list["skills"].as_array().unwrap().iter().find(|s| s["name"] == name).unwrap();
            let plain = wizard_step(&sup, json!({ "op": "skill", "gemId": skill["gemId"] }));
            let v = |s: &Value, k: &str| s["vitals"][k].as_f64().unwrap();
            let per_second = v(&plain, "TotalDPS");
            assert!((per_second / (v(&plain, "AverageDamage") * v(&plain, "Speed")) - 1.0).abs() < 0.001, "{name}: {}", plain["vitals"]);
            if bleeds {
                assert!(v(&plain, "CombinedDPS") > per_second * 1.1, "{name}: bleeding counts: {}", plain["vitals"]);
            } else {
                assert!((v(&plain, "CombinedDPS") / per_second - 1.0).abs() < 0.001, "{name}: {}", plain["vitals"]);
            }
            let fast = sup.set_config(json!({ "customModsList": [{ "title": "Speed", "enabled": true, "text": "20% more Attack Speed" }] })).unwrap();
            assert!(v(&fast, "CombinedDPS") > v(&plain, "CombinedDPS") * 1.05, "{name}: attack speed counts: {}", fast["vitals"]);
        }
    }

    /// Numbers PathTune once showed under the wrong name, in the wrong unit, for the wrong character or as 0.
    #[test]
    fn test_numbers_mean_what_their_labels_say() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        let v = |s: &Value, k: &str| s["vitals"][k].as_f64().unwrap_or_else(|| panic!("{k}: {}", s["vitals"]));
        let row = |o: &Value, stat: &str| -> Value {
            o["sections"].as_array().unwrap().iter().flat_map(|s| s["rows"].as_array().unwrap()).find(|r| r["stat"] == stat).unwrap_or_else(|| panic!("{stat}")).clone()
        };
        let with = |text: &str| sup.set_config(json!({ "customModsList": [{ "title": "Test", "enabled": true, "text": text }] })).unwrap();

        let plain = sup.load_golden("deadeye_la").unwrap();
        let snap = with("+3000 to Evasion Rating\nGain Deflection Rating equal to 50% of Evasion Rating\n+5% to Maximum Fire Resistance\n+300% to Fire Resistance\n50% increased Movement Speed");
        assert!(v(&snap, "Deflection") > 1000.0 && v(&snap, "DeflectChance") > 0.0, "{}", snap["vitals"]);
        assert_eq!(v(&snap, "FireResistMax"), 80.0);
        assert_eq!(v(&snap, "FireResist"), 80.0);
        assert!(v(&snap, "MovementSpeedMod") > v(&plain, "MovementSpeedMod") + 0.3);
        let o = sup.get_calcs_overview().unwrap();
        assert!((row(&o, "CritMultiplier")["value"].as_f64().unwrap() - 100.0 * v(&snap, "CritMultiplier")).abs() < 0.01 && v(&snap, "CritMultiplier") > 1.0);
        assert!((row(&o, "MovementSpeedMod")["value"].as_f64().unwrap() - 100.0 * (v(&snap, "MovementSpeedMod") - 1.0)).abs() < 0.01);
        assert_eq!(row(&o, "FullDPS")["hide"], v(&snap, "FullDPS") == 0.0, "a Full DPS of 0 means there is none");
        let curves = &o["mitigationCurves"];
        assert!(curves["deflection"]["deflection"].as_f64().unwrap() > 1000.0);
        let (low, acc) = (curves["evasion"]["configAccuracy"].as_f64().unwrap(), |s: &EngineSupervisor| s.get_calcs_overview().unwrap()["mitigationCurves"]["evasion"]["configAccuracy"].as_f64().unwrap());
        sup.set_config(json!({ "key": "enemyLevel", "value": 20 })).unwrap();
        assert!(acc(&sup) < low, "the enemy's accuracy follows its level: {} then {low}", acc(&sup));

        let immune = with("Maximum Life becomes 1, Immune to Chaos Damage");
        assert_eq!(v(&immune, "ChaosImmune"), 1.0, "{}", immune["vitals"]);
        let o = sup.get_calcs_overview().unwrap();
        assert_eq!((&row(&o, "ChaosMaximumHitTaken")["text"], &row(&o, "ChaosResist")["text"]), (&json!("Immune"), &json!("Immune")));

        // A minion skill shows the minion's crit and speed
        wizard_step(&sup, json!({ "op": "start", "classId": 11, "ascendClassId": 1, "level": 65, "name": "Label Test" }));
        let all = wizard_step(&sup, json!({ "op": "skills" }));
        let id = |name: &str| all["skills"].as_array().unwrap().iter().find(|s| s["name"] == name).unwrap_or_else(|| panic!("{name}"))["gemId"].clone();
        let minion = wizard_step(&sup, json!({ "op": "skill", "gemId": id("Skeletal Storm Mage") }));
        assert!(v(&minion, "CritChance") > 0.0 && v(&minion, "Speed") > 0.0 && v(&minion, "AverageDamage") > 0.0, "{}", minion["vitals"]);
        assert_eq!(minion["wizard"]["measure"]["minion"], true);

        // Of the parts that always hit, the strongest counts, and the Calculations page shows the same one
        let snap = wizard_step(&sup, json!({ "op": "skill", "gemId": id("Glacial Cascade") }));
        assert_eq!(snap["wizard"]["part"], "Final Burst");
        let shown = row(&sup.get_calcs_overview().unwrap(), "TotalDPS")["value"].as_f64().unwrap();
        assert!((shown / v(&snap, "TotalDPS") - 1.0).abs() < 0.001, "Calculations shows {shown}, the build {}", v(&snap, "TotalDPS"));
        // Its first part deals nothing, so it was once missing from the list
        assert_eq!(wizard_step(&sup, json!({ "op": "skill", "gemId": id("Rolling Slam") }))["wizard"]["part"], "Second Slam");
        // Boneshatter's Shockwave is stronger, but it needs a Heavy Stun
        assert_eq!(wizard_step(&sup, json!({ "op": "skill", "gemId": id("Boneshatter") }))["wizard"]["part"], "Initial Strike");
    }

    /// The search runs beside the open build, and what it finds lasts one boss fight and is no easier to kill.
    #[test]
    fn test_long_fight_search() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        let search = LongFightSearch::new(repo_root());
        assert!(search.call(&sup, json!({ "op": "use" })).is_err(), "nothing to use before a search");
        wizard_step(&sup, json!({ "op": "start", "classId": 10, "ascendClassId": 1, "level": 65, "name": "Fight Test" }));
        let list = wizard_step(&sup, json!({ "op": "skills", "kind": "melee" }));
        let skill = list["skills"].as_array().unwrap().iter().filter(|s| s["fits"] == true && s["setup"] == false).nth(2).unwrap();
        wizard_step(&sup, json!({ "op": "skill", "gemId": skill["gemId"] }));
        wizard_step(&sup, json!({ "op": "supports" }));
        wizard_step(&sup, json!({ "op": "tree", "goal": "balanced" }));
        let gear = wizard_step(&sup, json!({ "op": "gear", "goal": "balanced" }));
        let was = &gear["wizard"];
        assert_eq!(was["lasts"]["fight"]["ok"]["boss"], false, "this build runs dry: {}", was["lasts"]);
        let hash0 = hash(&sup);

        // An unknown length says so instead of searching for another one
        search.call(&sup, json!({ "op": "start", "targets": was["targets"], "length": "nonsense" })).unwrap();
        let t0 = std::time::Instant::now();
        while search.call(&sup, json!({ "op": "status" })).unwrap()["state"] != "done" {
            assert!(t0.elapsed().as_secs() < 60);
            std::thread::sleep(std::time::Duration::from_millis(200));
        }
        assert!(search.call(&sup, json!({ "op": "status" })).unwrap()["error"].as_str().unwrap().contains("Unknown length"));

        // Stopping ends it, and nothing is left to use
        search.call(&sup, json!({ "op": "start", "targets": was["targets"] })).unwrap();
        assert_eq!(search.call(&sup, json!({ "op": "stop" })).unwrap()["state"], "none");
        assert!(search.call(&sup, json!({ "op": "use" })).is_err());

        search.call(&sup, json!({ "op": "start", "targets": was["targets"] })).unwrap();
        let t0 = std::time::Instant::now();
        let status = loop {
            let s = search.call(&sup, json!({ "op": "status" })).unwrap();
            assert!(sup.health().unwrap().ok, "the open build stays usable");
            if s["state"] == "done" { break s; }
            assert!(t0.elapsed().as_secs() < 400, "{s}");
            std::thread::sleep(std::time::Duration::from_millis(500));
        };
        assert_eq!(hash(&sup), hash0, "the search does not touch the open build");
        assert!(status["best"].is_object(), "{status}");

        // Looking again tries other starts and never loses the version it already has
        let had = status["best"]["measure"]["dps"].as_f64().unwrap();
        let more = search.call(&sup, json!({ "op": "start", "targets": was["targets"], "seconds": 5 })).unwrap();
        assert_eq!((more["state"].as_str(), more["best"]["measure"]["dps"].as_f64()), (Some("running"), Some(had)), "kept while it looks again");
        let status = loop {
            let s = search.call(&sup, json!({ "op": "status" })).unwrap();
            if s["state"] == "done" { break s; }
            assert!(t0.elapsed().as_secs() < 500, "{s}");
            std::thread::sleep(std::time::Duration::from_millis(500));
        };
        assert!(status["best"].is_object(), "{status}");
        // Stopping keeps what was found when the player asks for that
        search.call(&sup, json!({ "op": "start", "targets": was["targets"] })).unwrap();
        let kept = search.call(&sup, json!({ "op": "stop", "keep": true })).unwrap();
        assert_eq!((kept["state"].as_str(), kept["best"]["measure"]["dps"].as_f64() >= Some(had)), (Some("done"), true), "{kept}");
        // Another length is another question, so nothing is kept
        let other = search.call(&sup, json!({ "op": "start", "targets": was["targets"], "length": "short" })).unwrap();
        assert!(other["best"].is_null(), "{other}");
        search.call(&sup, json!({ "op": "stop" })).unwrap();
        search.call(&sup, json!({ "op": "start", "targets": was["targets"] })).unwrap();
        let status = loop {
            let s = search.call(&sup, json!({ "op": "status" })).unwrap();
            if s["state"] == "done" { break s; }
            assert!(t0.elapsed().as_secs() < 900, "{s}");
            std::thread::sleep(std::time::Duration::from_millis(500));
        };

        let snap = search.call(&sup, json!({ "op": "use" })).unwrap();
        let now = &snap["wizard"];
        println!("{} -> {} in {:?}, {}", was["measure"], now["measure"], t0.elapsed(), now["lasts"]);
        let ok = &now["lasts"]["fight"]["ok"];
        assert!(ok["boss"] == true && ok["short"] == true, "{}", now["lasts"]);
        assert_eq!(now["unmet"], json!([]));
        assert_eq!(snap["meta"]["name"], "Fight Test");
        for k in ["ehp", "hit"] {
            assert!(now["measure"][k].as_f64().unwrap() >= was["measure"][k].as_f64().unwrap() * 0.999, "{k}");
        }
        assert!((main_dps(&snap) / status["best"]["measure"]["dps"].as_f64().unwrap() - 1.0).abs() < 0.001, "promise and result");
        for t in now["targets"].as_array().unwrap() {
            for s in t["stats"].as_array().unwrap() {
                assert!(t["note"].as_str().unwrap().contains(s["line"].as_str().unwrap()), "{t}");
            }
        }
        // The saved build is the same build, and one undo brings the first one back
        let xml = sup.export_xml().unwrap();
        sup.undo_steps(1).unwrap();
        assert!((main_dps(&sup.get_snapshot().unwrap()) / main_dps(&gear) - 1.0).abs() < 0.0001, "undo");
        let again = sup.load_xml(&xml, "Fight Again").unwrap();
        assert!((main_dps(&again) / main_dps(&snap) - 1.0).abs() < 0.0001, "reload");
    }

    #[test]
    fn test_f09_a_step_that_fails_keeps_the_build() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        sup.load_golden("stormweaver_spark").unwrap();
        let hash0 = hash(&sup);
        for bad in [
            json!({ "op": "start", "classId": 0, "level": 65 }),
            json!({ "op": "start", "classId": 99, "level": 65 }),
            json!({ "op": "skill", "gemId": "no such gem" }),
            json!({ "op": "stages", "levels": [100] }),
            json!({ "op": "nonsense" }),
        ] {
            assert!(sup.wizard(bad.clone()).is_err(), "{bad}");
            assert_eq!(hash(&sup), hash0, "{bad}");
        }
        assert!(sup.new_blank_build(0, "Unknown Class").is_ok(), "an unknown class must not break the engine");
        assert!(sup.export_xml().is_ok());
    }

    #[test]
    fn test_f10_stages_for_an_existing_build() {
        let sup = EngineSupervisor::discover(repo_root()).unwrap();
        let start = sup.load_golden("titan_warrior").unwrap();
        let hash0 = hash(&sup);
        let snap = wizard_step(&sup, json!({ "op": "stages", "goal": "balanced", "levels": [15, 45] }));
        assert_eq!(snap["wizard"]["stages"].as_array().unwrap().len(), 2);
        assert_eq!(alloc_ids(&snap), alloc_ids(&start), "the open stage keeps its tree");
        assert!(start["sets"]["passiveOrder"].is_null(), "no order without stages");
        let order = snap["sets"]["passiveOrder"].as_array().unwrap();
        assert_eq!(order.len(), 3, "two stages and the final build");
        let mut taken = 0;
        for st in order {
            for step in st["steps"].as_array().unwrap() {
                taken += step["points"].as_u64().unwrap();
                assert_eq!(step["point"].as_u64().unwrap(), taken, "points add up: {step}");
                assert!(step["level"].as_u64().unwrap() <= st["level"].as_u64().unwrap(), "{} {step}", st["stage"]);
            }
        }
        assert!((main_dps(&snap) - main_dps(&start)).abs() <= main_dps(&start) * 0.0001, "and its damage");
        for (i, st) in snap["wizard"]["stages"].as_array().unwrap().iter().enumerate() {
            let on = sup.set_loadout(json!({ "name": st["name"] })).unwrap();
            assert_legal(&on, st["level"].as_u64().unwrap(), st["name"].as_str().unwrap());
            let ids = alloc_ids(&on);
            assert!(order[i]["steps"].as_array().unwrap().iter().all(|x| ids.contains(&x["nodeId"].as_u64().unwrap())), "{}: the stage has what its list names", st["name"]);
            assert!((main_dps(&on) - st["dps"].as_f64().unwrap()).abs() < 1.0, "{}", st["name"]);
        }
        sup.undo_steps(2).unwrap();
        // Making them again replaces them
        let again = wizard_step(&sup, json!({ "op": "stages", "goal": "balanced", "levels": [30] }));
        let names: Vec<_> = again["sets"]["loadouts"].as_array().unwrap().iter().filter(|l| l["level"].is_number()).map(|l| l["name"].as_str().unwrap().to_string()).collect();
        assert_eq!(names.len(), 2, "one stage and the final build: {names:?}");
        for st in again["wizard"]["stages"].as_array().unwrap() {
            assert_eq!(st["unmet"], json!([]));
        }
        sup.undo_steps(2).unwrap();
        assert_eq!(hash(&sup), hash0);
    }

    fn safe_cut(xml: &str) -> String {
        builds::safe_head(xml, xml.len() / 2).to_string()
    }
}
