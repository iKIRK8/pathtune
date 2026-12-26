use pathtune_engine::{AskResponse, CachedResult, EngineSupervisor, GoldenBuildMeta, HealthStatus};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{Manager, State};

struct AppState {
    engine: Arc<EngineSupervisor>,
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
async fn tree_preview(st: State<'_, AppState>, node_id: u64) -> Result<CachedResult, String> {
    run_blocking(st.engine.clone(), move |eng| eng.preview_tree_node(node_id).map_err(err_str)).await
}

#[tauri::command]
async fn tree_toggle(st: State<'_, AppState>, node_id: u64) -> Result<Value, String> {
    run_blocking(st.engine.clone(), move |eng| eng.toggle_tree_node(node_id).map_err(err_str)).await
}

#[tauri::command]
async fn ask(st: State<'_, AppState>, query: String) -> Result<AskResponse, String> {
    run_blocking(st.engine.clone(), move |eng| eng.ask(&query).map_err(err_str)).await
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
            if let Err(err) = engine.load_golden("invoker_monk") {
                log_startup_error(&format!("Warning: preload invoker_monk failed: {}\n", err));
            }
            app.manage(AppState { engine });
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
            oauth_prepare,
            get_snapshot,
            export_code,
            export_xml,
            export_poe2_planner,
            preview_item,
            equip_item,
            set_weapon_set,
            set_config,
            skill_action,
            tree_preview,
            tree_toggle,
            ask,
        ])
        .run(tauri::generate_context!())
        .expect("error while running PathTune desktop application");
}
