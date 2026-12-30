use axum::{
    extract::{Query, State},
    http::StatusCode,
    response::{IntoResponse, Json, Response},
    routing::{get, post},
    Router,
};
use pathtune_engine::{EngineError, EngineSupervisor};
use serde::Deserialize;
use serde_json::{json, Value};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use tower_http::cors::CorsLayer;
use tower_http::services::{ServeDir, ServeFile};

struct AppState {
    engine: Arc<EngineSupervisor>,
    compare: Arc<pathtune_engine::CompareManager>,
    long_fight: Arc<pathtune_engine::LongFightSearch>,
    guides: Arc<pathtune_engine::GuideCatalog>,
    oauth: pathtune_engine::OAuthManager,
}

struct ApiErr(EngineError);

impl From<EngineError> for ApiErr {
    fn from(e: EngineError) -> Self {
        Self(e)
    }
}

impl IntoResponse for ApiErr {
    fn into_response(self) -> Response {
        let code = match self.0 {
            EngineError::GoldenNotFound(_) => StatusCode::NOT_FOUND,
            EngineError::ShareCode(_) | EngineError::Lua(_) => StatusCode::BAD_REQUEST,
            _ => StatusCode::INTERNAL_SERVER_ERROR,
        };
        (code, Json(json!({ "ok": false, "error": self.0.to_string() }))).into_response()
    }
}

type ApiResult = Result<Json<Value>, ApiErr>;

async fn health(State(st): State<Arc<AppState>>) -> ApiResult {
    let eng = st.engine.clone();
    let h = tokio::task::spawn_blocking(move || eng.health())
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(serde_json::to_value(h).unwrap()))
}

async fn list_golden(State(st): State<Arc<AppState>>) -> ApiResult {
    Ok(Json(json!({ "builds": st.engine.golden_builds() })))
}

#[derive(Deserialize)]
struct LoadGoldenReq {
    id: String,
}

async fn load_golden(State(st): State<Arc<AppState>>, Json(req): Json<LoadGoldenReq>) -> ApiResult {
    let eng = st.engine.clone();
    let snap = tokio::task::spawn_blocking(move || eng.load_golden(&req.id))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

#[derive(Deserialize)]
struct LoadCodeReq {
    code: String,
    name: Option<String>,
}

async fn load_code(State(st): State<Arc<AppState>>, Json(req): Json<LoadCodeReq>) -> ApiResult {
    let eng = st.engine.clone();
    let name = req.name.unwrap_or_else(|| "Imported Build".into());
    let snap = tokio::task::spawn_blocking(move || eng.load_share_code(&req.code, &name))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

#[derive(Deserialize)]
struct LoadXmlReq {
    xml: String,
    name: Option<String>,
}

async fn load_xml(State(st): State<Arc<AppState>>, Json(req): Json<LoadXmlReq>) -> ApiResult {
    let eng = st.engine.clone();
    let name = req.name.unwrap_or_else(|| "Imported Build".into());
    let snap = tokio::task::spawn_blocking(move || eng.load_xml(&req.xml, &name))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

#[derive(Deserialize)]
struct LoadUrlReq {
    url: String,
    name: Option<String>,
}

async fn load_url(State(st): State<Arc<AppState>>, Json(req): Json<LoadUrlReq>) -> ApiResult {
    let eng = st.engine.clone();
    let snap = tokio::task::spawn_blocking(move || eng.load_url(&req.url, req.name.as_deref()))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

#[derive(Deserialize)]
struct LoadJsonReq {
    json: String,
    name: Option<String>,
}

async fn load_json(State(st): State<Arc<AppState>>, Json(req): Json<LoadJsonReq>) -> ApiResult {
    let eng = st.engine.clone();
    let name = req.name.unwrap_or_else(|| "Imported Character".into());
    let snap = tokio::task::spawn_blocking(move || eng.load_character_json(&req.json, &name))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OAuthPrepareReq {
    client_id: String,
    redirect_uri: Option<String>,
}

async fn oauth_prepare(Json(req): Json<OAuthPrepareReq>) -> ApiResult {
    let redirect = req
        .redirect_uri
        .unwrap_or_else(|| "http://127.0.0.1:1420/oauth/callback".into());
    let auth = pathtune_engine::build_authorization_request(&req.client_id, &redirect)
        .map_err(EngineError::Lua)?;
    Ok(Json(serde_json::to_value(auth).unwrap()))
}

async fn oauth_status(State(st): State<Arc<AppState>>) -> ApiResult {
    Ok(Json(serde_json::to_value(st.oauth.status()).unwrap()))
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct OAuthStartReq {
    client_id: Option<String>,
    open_browser: Option<bool>,
}

async fn oauth_start_login(
    State(st): State<Arc<AppState>>,
    Json(req): Json<OAuthStartReq>,
) -> ApiResult {
    let oauth = st.oauth.clone();
    let open_b = req.open_browser.unwrap_or(false);
    let cid = req.client_id;
    let status = tokio::task::spawn_blocking(move || oauth.start_login(cid.as_deref(), open_b))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))?
        .map_err(EngineError::Lua)?;
    Ok(Json(serde_json::to_value(status).unwrap()))
}

async fn oauth_logout(State(st): State<Arc<AppState>>) -> ApiResult {
    Ok(Json(serde_json::to_value(st.oauth.logout()).unwrap()))
}

async fn oauth_list_characters(State(st): State<Arc<AppState>>) -> ApiResult {
    let oauth = st.oauth.clone();
    let chars = tokio::task::spawn_blocking(move || oauth.list_poe2_characters())
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))?
        .map_err(EngineError::Lua)?;
    Ok(Json(json!({ "characters": chars })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OAuthImportCharReq {
    character_name: String,
}

async fn oauth_import_character(
    State(st): State<Arc<AppState>>,
    Json(req): Json<OAuthImportCharReq>,
) -> ApiResult {
    let oauth = st.oauth.clone();
    let eng = st.engine.clone();
    let cname = req.character_name;
    let snap = tokio::task::spawn_blocking(move || -> Result<Value, EngineError> {
        let raw_json = oauth
            .fetch_poe2_character_json(&cname)
            .map_err(EngineError::Lua)?;
        let snap = eng.load_character_json(&raw_json, &cname)?;
        let (dir, _) = pathtune_engine::active_builds_dir();
        Ok(eng.save_import(snap, &dir, &cname))
    })
    .await
    .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

async fn get_snapshot(State(st): State<Arc<AppState>>) -> ApiResult {
    let eng = st.engine.clone();
    let snap = tokio::task::spawn_blocking(move || eng.get_snapshot())
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

async fn export_code(State(st): State<Arc<AppState>>) -> ApiResult {
    let eng = st.engine.clone();
    let (code, bytes) = tokio::task::spawn_blocking(move || eng.export_share_code())
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(json!({ "code": code, "bytes": bytes })))
}

async fn export_xml(State(st): State<Arc<AppState>>) -> ApiResult {
    let eng = st.engine.clone();
    let xml = tokio::task::spawn_blocking(move || eng.export_xml())
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(json!({ "xml": xml })))
}

async fn export_poe2_planner(State(st): State<Arc<AppState>>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.export_poe2_planner())
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ItemReq {
    raw_text: String,
    slot_name: Option<String>,
}

async fn preview_item(State(st): State<Arc<AppState>>, Json(req): Json<ItemReq>) -> ApiResult {
    let eng = st.engine.clone();
    let res = tokio::task::spawn_blocking(move || {
        eng.preview_item(&req.raw_text, req.slot_name.as_deref())
    })
    .await
    .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(serde_json::to_value(res).unwrap()))
}

async fn equip_item(State(st): State<Arc<AppState>>, Json(req): Json<ItemReq>) -> ApiResult {
    let eng = st.engine.clone();
    let snap = tokio::task::spawn_blocking(move || {
        eng.equip_item(&req.raw_text, req.slot_name.as_deref())
    })
    .await
    .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

#[derive(Deserialize)]
struct WeaponSetReq {
    set: u32,
}

async fn set_weapon_set(State(st): State<Arc<AppState>>, Json(req): Json<WeaponSetReq>) -> ApiResult {
    let eng = st.engine.clone();
    let snap = tokio::task::spawn_blocking(move || eng.set_weapon_set(req.set))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

async fn set_config(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let snap = tokio::task::spawn_blocking(move || eng.set_config(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

async fn skill_action(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let snap = tokio::task::spawn_blocking(move || eng.skill_action(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TreeNodeReq {
    node_id: u64,
    alloc_mode: Option<u32>,
}

async fn tree_static(State(st): State<Arc<AppState>>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.get_tree_static())
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn tree_preview(State(st): State<Arc<AppState>>, Json(req): Json<TreeNodeReq>) -> ApiResult {
    let eng = st.engine.clone();
    let res = tokio::task::spawn_blocking(move || eng.preview_tree_node(req.node_id))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(serde_json::to_value(res).unwrap()))
}

async fn tree_toggle(State(st): State<Arc<AppState>>, Json(req): Json<TreeNodeReq>) -> ApiResult {
    let eng = st.engine.clone();
    let snap = tokio::task::spawn_blocking(move || {
        eng.toggle_tree_node_with_mode(req.node_id, req.alloc_mode)
    })
    .await
    .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AllocModeReq {
    alloc_mode: u32,
}

async fn tree_set_alloc_mode(
    State(st): State<Arc<AppState>>,
    Json(req): Json<AllocModeReq>,
) -> ApiResult {
    let eng = st.engine.clone();
    let snap = tokio::task::spawn_blocking(move || eng.tree_set_alloc_mode(req.alloc_mode))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TreeAttrReq {
    node_id: u64,
    attribute: String,
    alloc_mode: Option<u32>,
}

async fn tree_set_attribute(
    State(st): State<Arc<AppState>>,
    Json(req): Json<TreeAttrReq>,
) -> ApiResult {
    let eng = st.engine.clone();
    let snap = tokio::task::spawn_blocking(move || {
        eng.tree_set_attribute(req.node_id, &req.attribute, req.alloc_mode)
    })
    .await
    .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TreeQuestReq {
    node_id: u64,
    effect_id: u64,
}

async fn tree_set_quest_variant(
    State(st): State<Arc<AppState>>,
    Json(req): Json<TreeQuestReq>,
) -> ApiResult {
    let eng = st.engine.clone();
    let snap = tokio::task::spawn_blocking(move || {
        eng.tree_set_quest_variant(req.node_id, req.effect_id)
    })
    .await
    .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TreePowerReq {
    stat: Option<String>,
    max_depth: Option<u32>,
    limit: Option<u32>,
}

async fn tree_power_report(
    State(st): State<Arc<AppState>>,
    Json(req): Json<TreePowerReq>,
) -> ApiResult {
    let eng = st.engine.clone();
    let stat = req.stat.unwrap_or_else(|| "CombinedDPS".into());
    let max_depth = req.max_depth.unwrap_or(4);
    let limit = req.limit.unwrap_or(15);
    let res = tokio::task::spawn_blocking(move || eng.tree_power_report(&stat, max_depth, limit))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(serde_json::to_value(res).unwrap()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NewBlankReq {
    class_id: Option<u32>,
    name: Option<String>,
}

async fn new_blank_build(
    State(st): State<Arc<AppState>>,
    Json(req): Json<NewBlankReq>,
) -> ApiResult {
    let eng = st.engine.clone();
    let cid = req.class_id.unwrap_or(0);
    let name = req.name.unwrap_or_else(|| "New Build".into());
    let snap = tokio::task::spawn_blocking(move || eng.new_blank_build(cid, &name))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

async fn set_character(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let snap = tokio::task::spawn_blocking(move || eng.set_character(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

async fn set_loadout(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let snap = tokio::task::spawn_blocking(move || eng.set_loadout(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

#[derive(Deserialize)]
struct UndoQuery {
    steps: Option<usize>,
}

async fn build_undo(State(st): State<Arc<AppState>>, Query(q): Query<UndoQuery>) -> ApiResult {
    let eng = st.engine.clone();
    let snap = tokio::task::spawn_blocking(move || eng.undo_steps(q.steps.unwrap_or(1)))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

async fn build_redo(State(st): State<Arc<AppState>>) -> ApiResult {
    let eng = st.engine.clone();
    let snap = tokio::task::spawn_blocking(move || eng.redo())
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

async fn library_list() -> ApiResult {
    let lib = tokio::task::spawn_blocking(pathtune_engine::list_library)
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(serde_json::to_value(lib).unwrap()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LibrarySaveReq {
    rel_path: String,
    name: Option<String>,
}

async fn library_save(
    State(st): State<Arc<AppState>>,
    Json(req): Json<LibrarySaveReq>,
) -> ApiResult {
    let eng = st.engine.clone();
    let res = tokio::task::spawn_blocking(move || {
        let (dir, _) = pathtune_engine::active_builds_dir();
        let meta = eng.save_build(&dir, &req.rel_path, req.name.as_deref())?;
        let lib = pathtune_engine::list_library()?;
        Ok::<_, EngineError>(json!({ "saved": meta, "library": lib }))
    })
    .await
    .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(res))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LibraryPathReq {
    rel_path: String,
}

async fn library_open(
    State(st): State<Arc<AppState>>,
    Json(req): Json<LibraryPathReq>,
) -> ApiResult {
    let eng = st.engine.clone();
    let snap = tokio::task::spawn_blocking(move || {
        let (dir, _) = pathtune_engine::active_builds_dir();
        let (name, xml) = pathtune_engine::read_build_from(&dir, &req.rel_path)?;
        eng.load_xml(&xml, &name)
    })
    .await
    .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

async fn library_open_pob2(
    State(st): State<Arc<AppState>>,
    Json(req): Json<LibraryPathReq>,
) -> ApiResult {
    let eng = st.engine.clone();
    let snap = tokio::task::spawn_blocking(move || {
        let (name, xml) = pathtune_engine::read_pob2_build(&req.rel_path)?;
        eng.load_xml(&xml, &name)
    })
    .await
    .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

async fn library_delete(Json(req): Json<LibraryPathReq>) -> ApiResult {
    let lib = tokio::task::spawn_blocking(move || {
        let (dir, _) = pathtune_engine::active_builds_dir();
        pathtune_engine::delete_build_from(&dir, &req.rel_path)?;
        pathtune_engine::list_library()
    })
    .await
    .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(serde_json::to_value(lib).unwrap()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LibraryRenameReq {
    old_rel_path: String,
    new_rel_path: String,
}

async fn library_rename(Json(req): Json<LibraryRenameReq>) -> ApiResult {
    let lib = tokio::task::spawn_blocking(move || {
        let (dir, _) = pathtune_engine::active_builds_dir();
        pathtune_engine::rename_build_in(&dir, &req.old_rel_path, &req.new_rel_path)?;
        pathtune_engine::list_library()
    })
    .await
    .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(serde_json::to_value(lib).unwrap()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LibraryDupReq {
    rel_path: String,
    new_name: Option<String>,
}

async fn library_duplicate(Json(req): Json<LibraryDupReq>) -> ApiResult {
    let lib = tokio::task::spawn_blocking(move || {
        let (dir, _) = pathtune_engine::active_builds_dir();
        pathtune_engine::duplicate_build_in(&dir, &req.rel_path, req.new_name.as_deref())?;
        pathtune_engine::list_library()
    })
    .await
    .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(serde_json::to_value(lib).unwrap()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LibraryFolderReq {
    rel_folder: String,
}

async fn library_create_folder(Json(req): Json<LibraryFolderReq>) -> ApiResult {
    let lib = tokio::task::spawn_blocking(move || {
        let (dir, _) = pathtune_engine::active_builds_dir();
        pathtune_engine::create_folder_in(&dir, &req.rel_folder)?;
        pathtune_engine::list_library()
    })
    .await
    .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(serde_json::to_value(lib).unwrap()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LibraryImportPob2Req {
    source_dir: Option<String>,
}

async fn library_import_pob2(Json(req): Json<LibraryImportPob2Req>) -> ApiResult {
    let res = tokio::task::spawn_blocking(move || {
        let summary = pathtune_engine::import_classic_pob2_builds(req.source_dir.as_deref())?;
        let lib = pathtune_engine::list_library()?;
        Ok::<_, EngineError>(json!({ "import": summary, "library": lib }))
    })
    .await
    .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(res))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LibrarySetFolderReq {
    custom_dir: Option<String>,
}

async fn library_set_folder(Json(req): Json<LibrarySetFolderReq>) -> ApiResult {
    let lib = tokio::task::spawn_blocking(move || pathtune_engine::set_custom_builds_dir(req.custom_dir))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(serde_json::to_value(lib).unwrap()))
}

#[derive(Deserialize)]
struct AskReq {
    query: String,
}

async fn ask(State(st): State<Arc<AppState>>, Json(req): Json<AskReq>) -> ApiResult {
    let eng = st.engine.clone();
    let ans = tokio::task::spawn_blocking(move || eng.ask(&req.query))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(serde_json::to_value(ans).unwrap()))
}

async fn manage_sets(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.manage_sets(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn share_pobbin(State(st): State<Arc<AppState>>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.share_pobbin())
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn list_gems_ranked(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.list_gems_ranked(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn search_uniques_ranked(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.search_uniques_ranked(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn crafter_catalog(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.crafter_catalog(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn crafter_build_item(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.crafter_build_item(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn item_bench_action(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.item_bench_action(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn get_calcs_overview(State(st): State<Arc<AppState>>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.get_calcs_overview())
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

#[derive(Deserialize)]
struct BreakdownReq {
    stat: String,
}

async fn get_stat_breakdown(State(st): State<Arc<AppState>>, Json(req): Json<BreakdownReq>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.get_stat_breakdown(&req.stat))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

#[derive(Deserialize)]
struct CompareLoadReq {
    source: String,
    value: String,
    name: Option<String>,
    mode: Option<String>,
}

async fn compare_load(State(st): State<Arc<AppState>>, Json(req): Json<CompareLoadReq>) -> ApiResult {
    let eng = st.engine.clone();
    let cmp = st.compare.clone();
    let data = tokio::task::spawn_blocking(move || {
        cmp.load_reference_with_mode(&eng, &req.source, &req.value, req.name.as_deref(), req.mode.as_deref())
    })
    .await
    .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

#[derive(Deserialize)]
struct CompareCurrentQuery {
    mode: Option<String>,
}

async fn compare_current(State(st): State<Arc<AppState>>, Query(q): Query<CompareCurrentQuery>) -> ApiResult {
    let eng = st.engine.clone();
    let cmp = st.compare.clone();
    let data = tokio::task::spawn_blocking(move || cmp.compare_current_with_mode(&eng, q.mode.as_deref()))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn compare_sources(State(st): State<Arc<AppState>>) -> ApiResult {
    let eng = st.engine.clone();
    let cmp = st.compare.clone();
    let data = tokio::task::spawn_blocking(move || cmp.sources(&eng))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn compare_clear(State(st): State<Arc<AppState>>) -> ApiResult {
    st.compare.clear();
    Ok(Json(json!({ "ok": true })))
}

async fn trade_suggest_slot(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.trade_suggest_slot(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn trade_generate_query(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.trade_generate_query(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn trade_buy_similar(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.trade_buy_similar(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

#[derive(Deserialize)]
struct ConfigSearchReq {
    query: String,
}

async fn config_search_mods(State(st): State<Arc<AppState>>, Json(req): Json<ConfigSearchReq>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.config_search_mods(&req.query))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn party_action(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.party_action(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OAuthResyncReq {
    character_name: Option<String>,
    #[serde(default)]
    sync_tree: bool,
    #[serde(default = "default_true")]
    sync_items: bool,
    #[serde(default = "default_true")]
    sync_jewels: bool,
    #[serde(default)]
    sync_skills: bool,
}

fn default_true() -> bool {
    true
}

async fn oauth_resync_character(State(st): State<Arc<AppState>>, Json(req): Json<OAuthResyncReq>) -> ApiResult {
    let oauth = st.oauth.clone();
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || -> Result<Value, EngineError> {
        let cname = req
            .character_name
            .filter(|s| !s.trim().is_empty())
            .or_else(|| oauth.status().last_character)
            .ok_or_else(|| EngineError::Lua("No connected PoE 2 character selected yet.".into()))?;
        let raw_json = oauth
            .fetch_poe2_character_json(&cname)
            .map_err(EngineError::Lua)?;
        eng.merge_character_json(json!({
            "json": raw_json,
            "name": cname,
            "syncTree": req.sync_tree,
            "syncItems": req.sync_items,
            "syncJewels": req.sync_jewels,
            "syncSkills": req.sync_skills,
        }))
    })
    .await
    .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn merge_character_json(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.merge_character_json(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

#[derive(Deserialize)]
struct TreeMigrateReq {
    version: Option<String>,
}

async fn tree_migrate_version(State(st): State<Arc<AppState>>, Json(req): Json<TreeMigrateReq>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.tree_migrate_version(req.version.as_deref()))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct JewelPreviewReq {
    node_id: u64,
}

async fn tree_socket_jewel_preview(State(st): State<Arc<AppState>>, Json(req): Json<JewelPreviewReq>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.tree_socket_jewel_preview(req.node_id))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn coach_analyze(State(st): State<Arc<AppState>>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.coach_analyze())
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn survival_fixes(State(st): State<Arc<AppState>>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.survival_fixes())
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn support_swaps(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.support_swaps(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn gem_info(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.gem_info(req["gemId"].as_str().unwrap_or("")))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn support_plan(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.support_plan(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn build_advice(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.build_advice(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn wizard(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.wizard(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn long_fight_search(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let (eng, search) = (st.engine.clone(), st.long_fight.clone());
    let data = tokio::task::spawn_blocking(move || search.call(&eng, req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn tree_plan(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.tree_plan(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

async fn tree_apply_plan(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let snap = tokio::task::spawn_blocking(move || eng.tree_apply_plan(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

#[derive(Deserialize)]
struct SandboxReq {
    op: String,
}

async fn sandbox(State(st): State<Arc<AppState>>, Json(req): Json<SandboxReq>) -> ApiResult {
    let eng = st.engine.clone();
    let snap = tokio::task::spawn_blocking(move || eng.sandbox(&req.op))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

async fn budget_plan(State(st): State<Arc<AppState>>, Json(req): Json<Value>) -> ApiResult {
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || eng.budget_plan(req))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(data))
}

#[derive(Deserialize)]
struct GuidesQuery {
    refresh: Option<u8>,
}

async fn guides_list(State(st): State<Arc<AppState>>, Query(q): Query<GuidesQuery>) -> ApiResult {
    let guides = st.guides.clone();
    let eng = st.engine.clone();
    let force = q.refresh.unwrap_or(0) == 1;
    let data = tokio::task::spawn_blocking(move || {
        let latest = eng
            .get_snapshot()
            .ok()
            .and_then(|s| s.get("tree").and_then(|t| t.get("latestTreeVersion")).and_then(|v| v.as_str()).map(String::from))
            .unwrap_or_else(|| "1_0".into());
        guides.list(&latest, force)
    })
    .await
    .map_err(|e| EngineError::Ipc(e.to_string()))?;
    Ok(Json(json!(data)))
}

#[derive(Deserialize)]
struct GuidePinReq {
    url: String,
    title: Option<String>,
}

async fn guides_pin_url(State(st): State<Arc<AppState>>, Json(req): Json<GuidePinReq>) -> ApiResult {
    let guides = st.guides.clone();
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || {
        let latest = eng
            .get_snapshot()
            .ok()
            .and_then(|s| s.get("tree").and_then(|t| t.get("latestTreeVersion")).and_then(|v| v.as_str()).map(String::from))
            .unwrap_or_else(|| "1_0".into());
        guides.pin_url(&req.url, req.title.as_deref(), &latest)
    })
    .await
    .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(json!(data)))
}

#[derive(Deserialize)]
struct GuideIdReq {
    id: String,
}

async fn guides_unpin(State(st): State<Arc<AppState>>, Json(req): Json<GuideIdReq>) -> ApiResult {
    let guides = st.guides.clone();
    let removed = tokio::task::spawn_blocking(move || guides.unpin(&req.id))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(json!({ "ok": true, "removed": removed })))
}

async fn guides_refresh_pinned(State(st): State<Arc<AppState>>, Json(req): Json<GuideIdReq>) -> ApiResult {
    let guides = st.guides.clone();
    let eng = st.engine.clone();
    let data = tokio::task::spawn_blocking(move || {
        let latest = eng
            .get_snapshot()
            .ok()
            .and_then(|s| s.get("tree").and_then(|t| t.get("latestTreeVersion")).and_then(|v| v.as_str()).map(String::from))
            .unwrap_or_else(|| "1_0".into());
        guides.refresh_pinned(&req.id, &latest)
    })
    .await
    .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(json!(data)))
}

async fn guides_open_copy(State(st): State<Arc<AppState>>, Json(req): Json<GuideIdReq>) -> ApiResult {
    let guides = st.guides.clone();
    let eng = st.engine.clone();
    let snap = tokio::task::spawn_blocking(move || {
        let (title, xml) = guides.resolve_guide_xml(&req.id)?;
        let label = if title.starts_with("[Guide]") { title } else { format!("[Guide] {}", title) };
        eng.load_xml(&xml, &label)
    })
    .await
    .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
}

#[derive(Deserialize)]
struct OpenUrlReq {
    url: String,
}

async fn open_external_url(Json(req): Json<OpenUrlReq>) -> ApiResult {
    let opened = pathtune_engine::open_external_url(&req.url).map_err(EngineError::Lua)?;
    Ok(Json(json!({ "ok": true, "opened": opened })))
}

async fn check_app_update() -> ApiResult {
    let res = tokio::task::spawn_blocking(|| pathtune_engine::check_app_update(env!("CARGO_PKG_VERSION")))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))?;
    Ok(Json(json!(res)))
}

fn find_root() -> PathBuf {
    if let Ok(env_root) = std::env::var("PATHTUNE_ROOT") {
        return PathBuf::from(env_root);
    }
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    if cwd.join("engine").join("pathtune_worker.lua").exists() {
        return cwd;
    }
    if let Ok(exe) = std::env::current_exe() {
        let mut dir = exe.parent();
        while let Some(d) = dir {
            if d.join("engine").join("pathtune_worker.lua").exists() {
                return d.to_path_buf();
            }
            dir = d.parent();
        }
    }
    cwd
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env().add_directive("info".parse().unwrap()))
        .init();

    let root = find_root();
    tracing::info!("PathTune root: {}", root.display());
    let engine = Arc::new(EngineSupervisor::discover(&root).expect("failed to start PoB 2 LuaJIT worker"));
    let compare = Arc::new(pathtune_engine::CompareManager::new(root.clone()));
    let long_fight = Arc::new(pathtune_engine::LongFightSearch::new(root.clone()));
    let guides = Arc::new(pathtune_engine::GuideCatalog::new(root.clone()));
    if let Err(e) = engine.load_startup_build(pathtune_engine::list_library()) {
        tracing::warn!("Could not open a start-up build: {}", e);
    }

    let state = Arc::new(AppState {
        engine,
        compare,
        long_fight,
        guides,
        oauth: pathtune_engine::OAuthManager::new(),
    });
    let ui_dist = root.join("ui").join("dist");
    let serve_dir = ServeDir::new(&ui_dist).not_found_service(ServeFile::new(ui_dist.join("index.html")));

    let app = Router::new()
        .route("/api/health", get(health))
        .route("/api/golden", get(list_golden))
        .route("/api/build/load-golden", post(load_golden))
        .route("/api/build/load-code", post(load_code))
        .route("/api/build/load-xml", post(load_xml))
        .route("/api/build/load-url", post(load_url))
        .route("/api/build/load-json", post(load_json))
        .route("/api/build/merge-json", post(merge_character_json))
        .route("/api/build/new", post(new_blank_build))
        .route("/api/build/character", post(set_character))
        .route("/api/build/loadout", post(set_loadout))
        .route("/api/build/manage-sets", post(manage_sets))
        .route("/api/build/share-pobbin", post(share_pobbin))
        .route("/api/build/coach", get(coach_analyze))
        .route("/api/build/survival-fixes", get(survival_fixes))
        .route("/api/build/budget-plan", post(budget_plan))
        .route("/api/build/support-swaps", post(support_swaps))
        .route("/api/gem/info", post(gem_info))
        .route("/api/build/support-plan", post(support_plan))
        .route("/api/build/advice", post(build_advice))
        .route("/api/build/wizard", post(wizard))
        .route("/api/build/long-fight", post(long_fight_search))
        .route("/api/tree/plan", post(tree_plan))
        .route("/api/tree/apply-plan", post(tree_apply_plan))
        .route("/api/build/sandbox", post(sandbox))
        .route("/api/build/undo", post(build_undo))
        .route("/api/build/redo", post(build_redo))
        .route("/api/oauth/prepare", post(oauth_prepare))
        .route("/api/oauth/status", get(oauth_status))
        .route("/api/oauth/start", post(oauth_start_login))
        .route("/api/oauth/logout", post(oauth_logout))
        .route("/api/oauth/characters", get(oauth_list_characters))
        .route("/api/oauth/import-character", post(oauth_import_character))
        .route("/api/oauth/resync", post(oauth_resync_character))
        .route("/api/build/snapshot", get(get_snapshot))
        .route("/api/build/export-code", get(export_code))
        .route("/api/build/export-xml", get(export_xml))
        .route("/api/build/export-poe2-planner", get(export_poe2_planner))
        .route("/api/item/preview", post(preview_item))
        .route("/api/item/equip", post(equip_item))
        .route("/api/items/uniques", post(search_uniques_ranked))
        .route("/api/items/crafter-catalog", post(crafter_catalog))
        .route("/api/items/crafter-build", post(crafter_build_item))
        .route("/api/items/bench", post(item_bench_action))
        .route("/api/weapon-set", post(set_weapon_set))
        .route("/api/config", post(set_config))
        .route("/api/config/search-mods", post(config_search_mods))
        .route("/api/skill", post(skill_action))
        .route("/api/skills/gems-ranked", post(list_gems_ranked))
        .route("/api/calcs/overview", get(get_calcs_overview))
        .route("/api/calcs/breakdown", post(get_stat_breakdown))
        .route("/api/compare/load", post(compare_load))
        .route("/api/compare/current", get(compare_current))
        .route("/api/compare/sources", get(compare_sources))
        .route("/api/compare/clear", post(compare_clear))
        .route("/api/trade/suggest", post(trade_suggest_slot))
        .route("/api/trade/query", post(trade_generate_query))
        .route("/api/trade/buy-similar", post(trade_buy_similar))
        .route("/api/party", post(party_action))
        .route("/api/tree/static", get(tree_static))
        .route("/api/tree/preview", post(tree_preview))
        .route("/api/tree/toggle", post(tree_toggle))
        .route("/api/tree/alloc-mode", post(tree_set_alloc_mode))
        .route("/api/tree/attribute", post(tree_set_attribute))
        .route("/api/tree/quest-variant", post(tree_set_quest_variant))
        .route("/api/tree/power-report", post(tree_power_report))
        .route("/api/tree/migrate", post(tree_migrate_version))
        .route("/api/tree/jewel-preview", post(tree_socket_jewel_preview))
        .route("/api/guides", get(guides_list))
        .route("/api/guides/pin", post(guides_pin_url))
        .route("/api/guides/unpin", post(guides_unpin))
        .route("/api/guides/refresh", post(guides_refresh_pinned))
        .route("/api/guides/open", post(guides_open_copy))
        .route("/api/external/open", post(open_external_url))
        .route("/api/app/update-check", get(check_app_update))
        .route("/api/library", get(library_list))
        .route("/api/library/save", post(library_save))
        .route("/api/library/open", post(library_open))
        .route("/api/library/delete", post(library_delete))
        .route("/api/library/rename", post(library_rename))
        .route("/api/library/duplicate", post(library_duplicate))
        .route("/api/library/folder", post(library_create_folder))
        .route("/api/library/open-pob2", post(library_open_pob2))
        .route("/api/library/import-pob2", post(library_import_pob2))
        .route("/api/library/set-folder", post(library_set_folder))
        .route("/api/ask", post(ask))
        .fallback_service(serve_dir)
        .layer(CorsLayer::permissive())
        .with_state(state);

    let port: u16 = std::env::var("PATHTUNE_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(1420);
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    tracing::info!("PathTune server listening on http://{}", addr);
    let listener = tokio::net::TcpListener::bind(addr).await.expect("bind failed");
    axum::serve(listener, app).await.expect("server error");
}
