use axum::{
    extract::State,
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
    let snap = tokio::task::spawn_blocking(move || eng.toggle_tree_node(req.node_id))
        .await
        .map_err(|e| EngineError::Ipc(e.to_string()))??;
    Ok(Json(snap))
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
    // Pre-load the first Golden Build so initial page load is instant
    if let Err(e) = engine.load_golden("invoker_monk") {
        tracing::warn!("Could not preload invoker_monk: {}", e);
    }

    let state = Arc::new(AppState { engine });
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
        .route("/api/oauth/prepare", post(oauth_prepare))
        .route("/api/build/snapshot", get(get_snapshot))
        .route("/api/build/export-code", get(export_code))
        .route("/api/build/export-xml", get(export_xml))
        .route("/api/build/export-poe2-planner", get(export_poe2_planner))
        .route("/api/item/preview", post(preview_item))
        .route("/api/item/equip", post(equip_item))
        .route("/api/weapon-set", post(set_weapon_set))
        .route("/api/config", post(set_config))
        .route("/api/skill", post(skill_action))
        .route("/api/tree/preview", post(tree_preview))
        .route("/api/tree/toggle", post(tree_toggle))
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
