use pathtune_engine::{AskResponse, CachedResult, EngineSupervisor, GoldenBuildMeta, HealthStatus};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{Manager, State};

struct AppState {
    engine: Arc<EngineSupervisor>,
    compare: Arc<pathtune_engine::CompareManager>,
    long_fight: Arc<pathtune_engine::LongFightSearch>,
    guides: Arc<pathtune_engine::GuideCatalog>,
    oauth: pathtune_engine::OAuthManager,
}

fn err_str<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

async fn run_blocking<T, F>(engine: Arc<EngineSupervisor>, f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(Arc<EngineSupervisor>) -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(move || f(engine))
        .await
        .map_err(|e| format!("task join error: {}", e))?
}

#[tauri::command]
async fn engine_health(st: State<'_, AppState>) -> Result<HealthStatus, String> {
    run_blocking(st.engine.clone(), |eng| eng.health().map_err(err_str)).await
}

#[tauri::command]
async fn list_golden(st: State<'_, AppState>) -> Result<Vec<GoldenBuildMeta>, String> {
    Ok(st.engine.golden_builds().to_vec())
}

#[tauri::command]
async fn load_golden(st: State<'_, AppState>, id: String) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.load_golden(&id).map_err(err_str)).await
}

#[tauri::command]
async fn load_code(st: State<'_, AppState>, code: String, name: Option<String>) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| {
        eng.load_share_code(&code, name.as_deref().unwrap_or("Imported Build"))
            .map_err(err_str)
    })
    .await
}

#[tauri::command]
async fn load_xml(st: State<'_, AppState>, xml: String, name: Option<String>) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| {
        eng.load_xml(&xml, name.as_deref().unwrap_or("Imported Build"))
            .map_err(err_str)
    })
    .await
}

#[tauri::command]
async fn load_url(st: State<'_, AppState>, url: String, name: Option<String>) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| {
        eng.load_url(&url, name.as_deref()).map_err(err_str)
    })
    .await
}

#[tauri::command]
async fn load_character_json(st: State<'_, AppState>, json: String, name: Option<String>) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| {
        eng.load_character_json(&json, name.as_deref().unwrap_or("Imported Character"))
            .map_err(err_str)
    })
    .await
}

#[tauri::command]
async fn oauth_prepare(client_id: String, redirect_uri: Option<String>) -> Result<pathtune_engine::AuthorizationRequest, String> {
    let redirect = redirect_uri.unwrap_or_else(|| "http://127.0.0.1:1420/oauth/callback".into());
    pathtune_engine::build_authorization_request(&client_id, &redirect)
}

#[tauri::command]
async fn oauth_status(st: State<'_, AppState>) -> Result<pathtune_engine::OAuthSessionStatus, String> {
    Ok(st.oauth.status())
}

#[tauri::command]
async fn oauth_start_login(
    st: State<'_, AppState>,
    client_id: Option<String>,
    open_browser: Option<bool>,
) -> Result<pathtune_engine::OAuthSessionStatus, String> {
    let oauth = st.oauth.clone();
    let open_b = open_browser.unwrap_or(true);
    tauri::async_runtime::spawn_blocking(move || oauth.start_login(client_id.as_deref(), open_b))
        .await
        .map_err(|e| format!("task join error: {}", e))?
}

#[tauri::command]
async fn oauth_logout(st: State<'_, AppState>) -> Result<pathtune_engine::OAuthSessionStatus, String> {
    Ok(st.oauth.logout())
}

#[tauri::command]
async fn oauth_list_characters(st: State<'_, AppState>) -> Result<Value, String> {
    let oauth = st.oauth.clone();
    let chars = tauri::async_runtime::spawn_blocking(move || oauth.list_poe2_characters())
        .await
        .map_err(|e| format!("task join error: {}", e))??;
    Ok(serde_json::json!({ "characters": chars }))
}

#[tauri::command]
async fn oauth_import_character(
    st: State<'_, AppState>,
    character_name: String,
) -> Result<Value, String> {
    let oauth = st.oauth.clone();
    let eng = st.engine.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let raw_json = oauth.fetch_poe2_character_json(&character_name)?;
        let snap = eng
            .load_character_json(&raw_json, &character_name)
            .map_err(err_str)?;
        let (dir, _) = pathtune_engine::active_builds_dir();
        Ok(eng.save_import(snap, &dir, &character_name))
    })
    .await
    .map_err(|e| format!("task join error: {}", e))?
}

#[tauri::command]
async fn get_snapshot(st: State<'_, AppState>) -> Result<Value, String> {
    run_blocking(st.engine.clone(), |eng| eng.get_snapshot().map_err(err_str)).await
}

#[tauri::command]
async fn export_code(st: State<'_, AppState>) -> Result<Value, String> {
    run_blocking(st.engine.clone(), |eng| {
        let (code, bytes) = eng.export_share_code().map_err(err_str)?;
        Ok(serde_json::json!({ "code": code, "bytes": bytes }))
    })
    .await
}

#[tauri::command]
async fn export_xml(st: State<'_, AppState>) -> Result<Value, String> {
    run_blocking(st.engine.clone(), |eng| {
        let xml = eng.export_xml().map_err(err_str)?;
        Ok(serde_json::json!({ "xml": xml }))
    })
    .await
}

#[tauri::command]
async fn export_poe2_planner(st: State<'_, AppState>) -> Result<Value, String> {
    run_blocking(st.engine.clone(), |eng| eng.export_poe2_planner().map_err(err_str)).await
}

#[tauri::command]
async fn preview_item(st: State<'_, AppState>, raw_text: String, slot_name: Option<String>) -> Result<CachedResult, String> {
    run_blocking(st.engine.clone(), move |eng| {
        eng.preview_item(&raw_text, slot_name.as_deref()).map_err(err_str)
    })
    .await
}

#[tauri::command]
async fn equip_item(st: State<'_, AppState>, raw_text: String, slot_name: Option<String>) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| {
        eng.equip_item(&raw_text, slot_name.as_deref()).map_err(err_str)
    })
    .await
}

#[tauri::command]
async fn set_weapon_set(st: State<'_, AppState>, set: u32) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.set_weapon_set(set).map_err(err_str)).await
}

#[tauri::command]
async fn set_config(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.set_config(params).map_err(err_str)).await
}

#[tauri::command]
async fn skill_action(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.skill_action(params).map_err(err_str)).await
}

#[tauri::command]
async fn get_tree_static(st: State<'_, AppState>) -> Result<Value, String> {
    run_blocking(st.engine.clone(), |eng| eng.get_tree_static().map_err(err_str)).await
}

#[tauri::command]
async fn tree_preview(st: State<'_, AppState>, node_id: u64) -> Result<CachedResult, String> {
    run_blocking(st.engine.clone(), move |eng| eng.preview_tree_node(node_id).map_err(err_str)).await
}

#[tauri::command]
async fn tree_toggle(st: State<'_, AppState>, node_id: u64, alloc_mode: Option<u32>) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| {
        eng.toggle_tree_node_with_mode(node_id, alloc_mode).map_err(err_str)
    })
    .await
}

#[tauri::command]
async fn tree_set_alloc_mode(st: State<'_, AppState>, alloc_mode: u32) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| {
        eng.tree_set_alloc_mode(alloc_mode).map_err(err_str)
    })
    .await
}

#[tauri::command]
async fn tree_set_attribute(
    st: State<'_, AppState>,
    node_id: u64,
    attribute: String,
    alloc_mode: Option<u32>,
) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| {
        eng.tree_set_attribute(node_id, &attribute, alloc_mode).map_err(err_str)
    })
    .await
}

#[tauri::command]
async fn tree_set_quest_variant(
    st: State<'_, AppState>,
    node_id: u64,
    effect_id: u64,
) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| {
        eng.tree_set_quest_variant(node_id, effect_id).map_err(err_str)
    })
    .await
}

#[tauri::command]
async fn tree_power_report(
    st: State<'_, AppState>,
    stat: Option<String>,
    max_depth: Option<u32>,
    limit: Option<u32>,
) -> Result<CachedResult, String> {
    run_blocking(st.engine.clone(), move |eng| {
        eng.tree_power_report(
            stat.as_deref().unwrap_or("CombinedDPS"),
            max_depth.unwrap_or(4),
            limit.unwrap_or(15),
        )
        .map_err(err_str)
    })
    .await
}

#[tauri::command]
async fn new_blank_build(
    st: State<'_, AppState>,
    class_id: Option<u32>,
    name: Option<String>,
) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| {
        eng.new_blank_build(class_id.unwrap_or(0), name.as_deref().unwrap_or("New Build"))
            .map_err(err_str)
    })
    .await
}

#[tauri::command]
async fn set_character(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.set_character(params).map_err(err_str)).await
}

#[tauri::command]
async fn set_loadout(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.set_loadout(params).map_err(err_str)).await
}

#[tauri::command]
async fn build_undo(st: State<'_, AppState>, steps: Option<usize>) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.undo_steps(steps.unwrap_or(1)).map_err(err_str)).await
}

#[tauri::command]
async fn build_redo(st: State<'_, AppState>) -> Result<Value, String> {
    run_blocking(st.engine.clone(), |eng| eng.redo().map_err(err_str)).await
}

#[tauri::command]
async fn library_list() -> Result<pathtune_engine::LibraryState, String> {
    tauri::async_runtime::spawn_blocking(pathtune_engine::list_library)
        .await
        .map_err(|e| format!("task join error: {}", e))?
        .map_err(err_str)
}

#[tauri::command]
async fn library_save(
    st: State<'_, AppState>,
    rel_path: String,
    name: Option<String>,
) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| {
        let (dir, _) = pathtune_engine::active_builds_dir();
        let meta = eng.save_build(&dir, &rel_path, name.as_deref()).map_err(err_str)?;
        let lib = pathtune_engine::list_library().map_err(err_str)?;
        Ok(serde_json::json!({ "saved": meta, "library": lib }))
    })
    .await
}

#[tauri::command]
async fn library_open(st: State<'_, AppState>, rel_path: String) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| {
        let (dir, _) = pathtune_engine::active_builds_dir();
        let (name, xml) = pathtune_engine::read_build_from(&dir, &rel_path).map_err(err_str)?;
        eng.load_xml(&xml, &name).map_err(err_str)
    })
    .await
}

#[tauri::command]
async fn library_open_pob2(st: State<'_, AppState>, rel_path: String) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| {
        let (name, xml) = pathtune_engine::read_pob2_build(&rel_path).map_err(err_str)?;
        eng.load_xml(&xml, &name).map_err(err_str)
    })
    .await
}

#[tauri::command]
async fn library_delete(rel_path: String) -> Result<pathtune_engine::LibraryState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (dir, _) = pathtune_engine::active_builds_dir();
        pathtune_engine::delete_build_from(&dir, &rel_path)?;
        pathtune_engine::list_library()
    })
    .await
    .map_err(|e| format!("task join error: {}", e))?
    .map_err(err_str)
}

#[tauri::command]
async fn library_rename(
    old_rel_path: String,
    new_rel_path: String,
) -> Result<pathtune_engine::LibraryState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (dir, _) = pathtune_engine::active_builds_dir();
        pathtune_engine::rename_build_in(&dir, &old_rel_path, &new_rel_path)?;
        pathtune_engine::list_library()
    })
    .await
    .map_err(|e| format!("task join error: {}", e))?
    .map_err(err_str)
}

#[tauri::command]
async fn library_duplicate(
    rel_path: String,
    new_name: Option<String>,
) -> Result<pathtune_engine::LibraryState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (dir, _) = pathtune_engine::active_builds_dir();
        pathtune_engine::duplicate_build_in(&dir, &rel_path, new_name.as_deref())?;
        pathtune_engine::list_library()
    })
    .await
    .map_err(|e| format!("task join error: {}", e))?
    .map_err(err_str)
}

#[tauri::command]
async fn library_create_folder(rel_folder: String) -> Result<pathtune_engine::LibraryState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (dir, _) = pathtune_engine::active_builds_dir();
        pathtune_engine::create_folder_in(&dir, &rel_folder)?;
        pathtune_engine::list_library()
    })
    .await
    .map_err(|e| format!("task join error: {}", e))?
    .map_err(err_str)
}

#[tauri::command]
async fn library_import_pob2(source_dir: Option<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let summary = pathtune_engine::import_classic_pob2_builds(source_dir.as_deref())?;
        let lib = pathtune_engine::list_library()?;
        Ok::<_, pathtune_engine::EngineError>(serde_json::json!({ "import": summary, "library": lib }))
    })
    .await
    .map_err(|e| format!("task join error: {}", e))?
    .map_err(err_str)
}

#[tauri::command]
async fn library_set_folder(
    custom_dir: Option<String>,
) -> Result<pathtune_engine::LibraryState, String> {
    tauri::async_runtime::spawn_blocking(move || pathtune_engine::set_custom_builds_dir(custom_dir))
        .await
        .map_err(|e| format!("task join error: {}", e))?
        .map_err(err_str)
}

#[tauri::command]
async fn ask(st: State<'_, AppState>, query: String) -> Result<AskResponse, String> {
    run_blocking(st.engine.clone(), move |eng| eng.ask(&query).map_err(err_str)).await
}

#[tauri::command]
async fn manage_sets(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.manage_sets(params).map_err(err_str)).await
}

#[tauri::command]
async fn share_pobbin(st: State<'_, AppState>) -> Result<Value, String> {
    run_blocking(st.engine.clone(), |eng| eng.share_pobbin().map_err(err_str)).await
}

#[tauri::command]
async fn list_gems_ranked(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.list_gems_ranked(params).map_err(err_str)).await
}

#[tauri::command]
async fn search_uniques_ranked(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.search_uniques_ranked(params).map_err(err_str)).await
}

#[tauri::command]
async fn crafter_catalog(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.crafter_catalog(params).map_err(err_str)).await
}

#[tauri::command]
async fn crafter_build_item(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.crafter_build_item(params).map_err(err_str)).await
}

#[tauri::command]
async fn item_bench_action(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.item_bench_action(params).map_err(err_str)).await
}

#[tauri::command]
async fn get_calcs_overview(st: State<'_, AppState>) -> Result<Value, String> {
    run_blocking(st.engine.clone(), |eng| eng.get_calcs_overview().map_err(err_str)).await
}

#[tauri::command]
async fn get_stat_breakdown(st: State<'_, AppState>, stat: String) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.get_stat_breakdown(&stat).map_err(err_str)).await
}

#[tauri::command]
async fn compare_load(
    st: State<'_, AppState>,
    source: String,
    value: String,
    name: Option<String>,
    mode: Option<String>,
) -> Result<Value, String> {
    let eng = st.engine.clone();
    let cmp = st.compare.clone();
    tauri::async_runtime::spawn_blocking(move || {
        cmp.load_reference_with_mode(&eng, &source, &value, name.as_deref(), mode.as_deref())
            .map_err(err_str)
    })
    .await
    .map_err(|e| format!("task join error: {}", e))?
}

#[tauri::command]
async fn compare_current(st: State<'_, AppState>, mode: Option<String>) -> Result<Value, String> {
    let eng = st.engine.clone();
    let cmp = st.compare.clone();
    tauri::async_runtime::spawn_blocking(move || {
        cmp.compare_current_with_mode(&eng, mode.as_deref())
            .map_err(err_str)
    })
    .await
    .map_err(|e| format!("task join error: {}", e))?
}

#[tauri::command]
async fn compare_sources(st: State<'_, AppState>) -> Result<Value, String> {
    let eng = st.engine.clone();
    let cmp = st.compare.clone();
    tauri::async_runtime::spawn_blocking(move || cmp.sources(&eng).map_err(err_str))
        .await
        .map_err(|e| format!("task join error: {}", e))?
}

#[tauri::command]
async fn compare_clear(st: State<'_, AppState>) -> Result<Value, String> {
    st.compare.clear();
    Ok(serde_json::json!({ "ok": true }))
}

#[tauri::command]
async fn trade_suggest_slot(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.trade_suggest_slot(params).map_err(err_str)).await
}

#[tauri::command]
async fn trade_generate_query(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.trade_generate_query(params).map_err(err_str)).await
}

#[tauri::command]
async fn trade_buy_similar(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.trade_buy_similar(params).map_err(err_str)).await
}

#[tauri::command]
async fn config_search_mods(st: State<'_, AppState>, query: String) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.config_search_mods(&query).map_err(err_str)).await
}

#[tauri::command]
async fn party_action(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.party_action(params).map_err(err_str)).await
}

#[tauri::command]
async fn oauth_resync_character(
    st: State<'_, AppState>,
    character_name: Option<String>,
    sync_tree: Option<bool>,
    sync_items: Option<bool>,
    sync_jewels: Option<bool>,
    sync_skills: Option<bool>,
) -> Result<Value, String> {
    let oauth = st.oauth.clone();
    let eng = st.engine.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let cname = character_name
            .filter(|s| !s.trim().is_empty())
            .or_else(|| oauth.status().last_character)
            .ok_or_else(|| "No connected PoE 2 character selected yet.".to_string())?;
        let raw_json = oauth.fetch_poe2_character_json(&cname)?;
        eng.merge_character_json(serde_json::json!({
            "json": raw_json,
            "name": cname,
            "syncTree": sync_tree.unwrap_or(false),
            "syncItems": sync_items.unwrap_or(true),
            "syncJewels": sync_jewels.unwrap_or(true),
            "syncSkills": sync_skills.unwrap_or(false),
        }))
        .map_err(err_str)
    })
    .await
    .map_err(|e| format!("task join error: {}", e))?
}

#[tauri::command]
async fn merge_character_json(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.merge_character_json(params).map_err(err_str)).await
}

#[tauri::command]
async fn tree_migrate_version(st: State<'_, AppState>, version: Option<String>) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| {
        eng.tree_migrate_version(version.as_deref()).map_err(err_str)
    })
    .await
}

#[tauri::command]
async fn tree_socket_jewel_preview(st: State<'_, AppState>, node_id: u64) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| {
        eng.tree_socket_jewel_preview(node_id).map_err(err_str)
    })
    .await
}

#[tauri::command]
async fn coach_analyze(st: State<'_, AppState>) -> Result<Value, String> {
    run_blocking(st.engine.clone(), |eng| eng.coach_analyze().map_err(err_str)).await
}

#[tauri::command]
async fn survival_fixes(st: State<'_, AppState>) -> Result<Value, String> {
    run_blocking(st.engine.clone(), |eng| eng.survival_fixes().map_err(err_str)).await
}

#[tauri::command]
async fn long_fight(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    let search = st.long_fight.clone();
    run_blocking(st.engine.clone(), move |eng| search.call(&eng, params).map_err(err_str)).await
}

#[tauri::command]
async fn wizard(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.wizard(params).map_err(err_str)).await
}

#[tauri::command]
async fn support_swaps(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.support_swaps(params).map_err(err_str)).await
}

#[tauri::command]
async fn gem_info(st: State<'_, AppState>, gem_id: String) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.gem_info(&gem_id).map_err(err_str)).await
}

#[tauri::command]
async fn build_advice(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.build_advice(params).map_err(err_str)).await
}

#[tauri::command]
async fn support_plan(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.support_plan(params).map_err(err_str)).await
}

#[tauri::command]
async fn tree_plan(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.tree_plan(params).map_err(err_str)).await
}

#[tauri::command]
async fn tree_apply_plan(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.tree_apply_plan(params).map_err(err_str)).await
}

#[tauri::command]
async fn sandbox(st: State<'_, AppState>, op: String) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.sandbox(&op).map_err(err_str)).await
}

#[tauri::command]
async fn budget_plan(st: State<'_, AppState>, params: Value) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.budget_plan(params).map_err(err_str)).await
}

#[tauri::command]
async fn guides_list(st: State<'_, AppState>, refresh: Option<bool>) -> Result<Value, String> {
    let guides = st.guides.clone();
    let eng = st.engine.clone();
    let force = refresh.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        let latest = eng
            .get_snapshot()
            .ok()
            .and_then(|s| s.get("tree").and_then(|t| t.get("latestTreeVersion")).and_then(|v| v.as_str()).map(String::from))
            .unwrap_or_else(|| "1_0".into());
        Ok(serde_json::json!(guides.list(&latest, force)))
    })
    .await
    .map_err(|e| format!("task join error: {}", e))?
}

#[tauri::command]
async fn guides_pin_url(st: State<'_, AppState>, url: String, title: Option<String>) -> Result<Value, String> {
    let guides = st.guides.clone();
    let eng = st.engine.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let latest = eng
            .get_snapshot()
            .ok()
            .and_then(|s| s.get("tree").and_then(|t| t.get("latestTreeVersion")).and_then(|v| v.as_str()).map(String::from))
            .unwrap_or_else(|| "1_0".into());
        let entry = guides
            .pin_url(&url, title.as_deref(), &latest)
            .map_err(err_str)?;
        Ok(serde_json::json!(entry))
    })
    .await
    .map_err(|e| format!("task join error: {}", e))?
}

#[tauri::command]
async fn guides_unpin(st: State<'_, AppState>, id: String) -> Result<Value, String> {
    let guides = st.guides.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let removed = guides.unpin(&id).map_err(err_str)?;
        Ok(serde_json::json!({ "ok": true, "removed": removed }))
    })
    .await
    .map_err(|e| format!("task join error: {}", e))?
}

#[tauri::command]
async fn guides_refresh_pinned(st: State<'_, AppState>, id: String) -> Result<Value, String> {
    let guides = st.guides.clone();
    let eng = st.engine.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let latest = eng
            .get_snapshot()
            .ok()
            .and_then(|s| s.get("tree").and_then(|t| t.get("latestTreeVersion")).and_then(|v| v.as_str()).map(String::from))
            .unwrap_or_else(|| "1_0".into());
        let entry = guides.refresh_pinned(&id, &latest).map_err(err_str)?;
        Ok(serde_json::json!(entry))
    })
    .await
    .map_err(|e| format!("task join error: {}", e))?
}

#[tauri::command]
async fn guides_open_copy(st: State<'_, AppState>, id: String) -> Result<Value, String> {
    let guides = st.guides.clone();
    let eng = st.engine.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (title, xml) = guides.resolve_guide_xml(&id).map_err(err_str)?;
        let label = if title.starts_with("[Guide]") { title } else { format!("[Guide] {}", title) };
        eng.load_xml(&xml, &label).map_err(err_str)
    })
    .await
    .map_err(|e| format!("task join error: {}", e))?
}

#[tauri::command]
async fn open_external_url(url: String) -> Result<Value, String> {
    let opened = pathtune_engine::open_external_url(&url)?;
    Ok(serde_json::json!({ "ok": true, "opened": opened }))
}

#[tauri::command]
async fn check_app_update() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        Ok(serde_json::json!(pathtune_engine::check_app_update(env!("CARGO_PKG_VERSION"))))
    })
    .await
    .map_err(|e| format!("task join error: {}", e))?
}

fn has_worker(dir: &PathBuf) -> bool {
    dir.join("engine").join("pathtune_worker.lua").exists()
}

fn find_root(app: &tauri::App) -> PathBuf {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(env_root) = std::env::var("PATHTUNE_ROOT") {
        candidates.push(PathBuf::from(env_root));
    }
    if let Ok(res_dir) = app.path().resource_dir() {
        candidates.push(res_dir.clone());
        candidates.push(res_dir.join("resources"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            candidates.push(exe_dir.to_path_buf());
            candidates.push(exe_dir.join("resources"));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.clone());
        if let Some(parent) = cwd.parent() {
            candidates.push(parent.to_path_buf());
        }
    }

    for c in &candidates {
        if has_worker(c) {
            return c.clone();
        }
    }
    candidates.into_iter().next().unwrap_or_else(|| PathBuf::from("."))
}

fn log_startup_error(msg: &str) {
    let log_path = std::env::temp_dir().join("pathtune-startup.log");
    let _ = std::fs::write(log_path, msg);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let root = find_root(app);
            let engine = match EngineSupervisor::discover(&root) {
                Ok(e) => Arc::new(e),
                Err(err) => {
                    let msg = format!(
                        "PathTune failed to start PoB 2 LuaJIT worker.\nResolved root: {}\nError: {}\n",
                        root.display(),
                        err
                    );
                    log_startup_error(&msg);
                    return Err(Box::new(std::io::Error::new(std::io::ErrorKind::Other, msg)));
                }
            };
            let compare = Arc::new(pathtune_engine::CompareManager::new(root.clone()));
            let long_fight = Arc::new(pathtune_engine::LongFightSearch::new(root.clone()));
            let guides = Arc::new(pathtune_engine::GuideCatalog::new(root.clone()));
            if let Err(err) = engine.load_startup_build(pathtune_engine::list_library()) {
                log_startup_error(&format!("Warning: start-up build failed: {}\n", err));
            }
            app.manage(AppState {
                engine,
                compare,
                long_fight,
                guides,
                oauth: pathtune_engine::OAuthManager::new(),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            engine_health,
            list_golden,
            load_golden,
            load_code,
            load_xml,
            load_url,
            load_character_json,
            merge_character_json,
            new_blank_build,
            set_character,
            set_loadout,
            manage_sets,
            share_pobbin,
            coach_analyze,
            survival_fixes,
            budget_plan,
            support_swaps,
            gem_info,
            support_plan,
            build_advice,
            wizard,
            long_fight,
            tree_plan,
            tree_apply_plan,
            sandbox,
            build_undo,
            build_redo,
            oauth_prepare,
            oauth_status,
            oauth_start_login,
            oauth_logout,
            oauth_list_characters,
            oauth_import_character,
            oauth_resync_character,
            get_snapshot,
            export_code,
            export_xml,
            export_poe2_planner,
            preview_item,
            equip_item,
            search_uniques_ranked,
            crafter_catalog,
            crafter_build_item,
            item_bench_action,
            set_weapon_set,
            set_config,
            config_search_mods,
            skill_action,
            list_gems_ranked,
            get_calcs_overview,
            get_stat_breakdown,
            compare_load,
            compare_current,
            compare_sources,
            compare_clear,
            trade_suggest_slot,
            trade_generate_query,
            trade_buy_similar,
            party_action,
            get_tree_static,
            tree_preview,
            tree_toggle,
            tree_set_alloc_mode,
            tree_set_attribute,
            tree_set_quest_variant,
            tree_power_report,
            tree_migrate_version,
            tree_socket_jewel_preview,
            guides_list,
            guides_pin_url,
            guides_unpin,
            guides_refresh_pinned,
            guides_open_copy,
            open_external_url,
            check_app_update,
            library_list,
            library_save,
            library_open,
            library_delete,
            library_rename,
            library_duplicate,
            library_create_folder,
            library_open_pob2,
            library_import_pob2,
            library_set_folder,
            ask,
        ])
        .run(tauri::generate_context!())
        .expect("error while running PathTune desktop application");
}
