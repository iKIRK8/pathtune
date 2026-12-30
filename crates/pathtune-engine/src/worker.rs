use crate::ask::{answer_question, AskResponse};
use crate::cache::{CacheStats, CalcCache};
use crate::share_code::{decode_share_code, encode_share_code};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum EngineError {
    #[error("worker spawn failed: {0}")]
    Spawn(String),
    #[error("worker IPC failed: {0}")]
    Ipc(String),
    #[error("{0}")]
    Lua(String),
    #[error("share code error: {0}")]
    ShareCode(#[from] crate::share_code::ShareCodeError),
    #[error("golden build not found: {0}")]
    GoldenNotFound(String),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoldenBuildMeta {
    pub id: &'static str,
    pub file: &'static str,
    pub name: &'static str,
    pub class_name: &'static str,
    pub ascend_class_name: &'static str,
    pub summary: &'static str,
}

pub const GOLDEN_BUILDS: &[GoldenBuildMeta] = &[
    GoldenBuildMeta {
        id: "invoker_monk",
        file: "invoker_monk.xml",
        name: "Invoker Ice Strike Monk",
        class_name: "Monk",
        ascend_class_name: "Invoker",
        summary: "EV/ES Quarterstaff · Lightning Res ~14% below cap (upgrade demo)",
    },
    GoldenBuildMeta {
        id: "stormweaver_spark",
        file: "stormweaver_spark.xml",
        name: "Stormweaver Spark Archmage",
        class_name: "Sorceress",
        ascend_class_name: "Stormweaver",
        summary: "ES/Mana Wand + Focus · Constant Gale active-source demo",
    },
    GoldenBuildMeta {
        id: "deadeye_la",
        file: "deadeye_la.xml",
        name: "Deadeye Lightning Arrow",
        class_name: "Ranger",
        ascend_class_name: "Deadeye",
        summary: "Bow + Quiver · Dual Weapon Set I / II swap demo",
    },
    GoldenBuildMeta {
        id: "titan_warrior",
        file: "titan_warrior.xml",
        name: "Titan Sunder Warrior",
        class_name: "Warrior",
        ascend_class_name: "Titan",
        summary: "Heavy Armour/Life 2H Mace · Sunder + Rolling Slam",
    },
    GoldenBuildMeta {
        id: "witchhunter_xbow",
        file: "witchhunter_xbow.xml",
        name: "Witchhunter Explosive Crossbow",
        class_name: "Mercenary",
        ascend_class_name: "Witchhunter",
        summary: "Armour/Evasion Crossbow · Explosive Shot + Herald of Thunder",
    },
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthStatus {
    pub ok: bool,
    pub pid: u32,
    pub respawn_count: u32,
    pub pob_version: String,
    pub pob_commit: String,
    pub boot_ms: u64,
    pub build_rev: u64,
    pub can_undo: bool,
    pub can_redo: bool,
    /// Plain names of the last ten changes, newest first (F06). The first one is what Undo takes back.
    pub history: Vec<String>,
    pub redo_label: Option<String>,
    /// Present while the player is trying changes (F11).
    pub sandbox: Option<SandboxStatus>,
    pub xml_hash: String,
    /// Plain-English message when a saved build could not be opened at start-up.
    pub startup_notice: Option<String>,
    /// File opened at start-up, reported only while the build is still unchanged.
    pub startup_path: Option<String>,
    pub cache: CacheStats,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SandboxStatus {
    pub changes: usize,
    /// `vitals` of the build before the first tried change.
    pub before: Value,
}

/// Removes raw Lua file paths and stack traces from errors shown to players (B22).
pub fn sanitize_lua_error(raw: &str) -> String {
    let first_line = raw
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty() && !l.starts_with("stack traceback:") && !l.starts_with("[C]:"))
        .unwrap_or(raw.trim());
    let mut cleaned = first_line;
    // Strip leading file.lua:123: prefix if present
    if let Some(lua_pos) = cleaned.find(".lua:") {
        let after = &cleaned[lua_pos + 5..];
        if let Some(colon) = after.find(':') {
            let candidate = after[colon + 1..].trim();
            if !candidate.is_empty() {
                cleaned = candidate;
            }
        }
    }
    if cleaned.is_empty() {
        "PathTune could not complete that calculation. Please try again.".into()
    } else {
        cleaned.to_string()
    }
}

/// Validates that raw text is a well-formed PoB / PoB 2 build XML before passing it to LuaJIT (B02).
pub fn validate_pob_xml(xml: &str) -> Result<(), EngineError> {
    let err = || EngineError::Lua("This file or code is not a valid Path of Building 2 build.".into());
    let trimmed = xml.trim();
    if trimmed.is_empty() {
        return Err(err());
    }
    let trimmed = trimmed.strip_prefix('\u{feff}').unwrap_or(trimmed).trim();
    if !trimmed.starts_with('<') {
        return Err(err());
    }
    let has_root_open = trimmed.contains("<PathOfBuilding2") || trimmed.contains("<PathOfBuilding");
    let has_root_close = trimmed.contains("</PathOfBuilding2>") || trimmed.contains("</PathOfBuilding>");
    if !has_root_open || !has_root_close || !trimmed.contains("<Build") {
        return Err(err());
    }

    // Lightweight stack check for balanced XML element tags (ignores comments, declarations, PI).
    let bytes = trimmed.as_bytes();
    let mut i = 0usize;
    let mut stack: Vec<&str> = Vec::new();
    while i < bytes.len() {
        if bytes[i] == b'<' {
            if trimmed[i..].starts_with("<!--") {
                let Some(end) = trimmed[i + 4..].find("-->") else { return Err(err()); };
                i = i + 4 + end + 3;
                continue;
            }
            if trimmed[i..].starts_with("<![CDATA[") {
                let Some(end) = trimmed[i + 9..].find("]]>") else { return Err(err()); };
                i = i + 9 + end + 3;
                continue;
            }
            if trimmed[i..].starts_with("<?") {
                let Some(end) = trimmed[i + 2..].find("?>") else { return Err(err()); };
                i = i + 2 + end + 2;
                continue;
            }
            if trimmed[i..].starts_with("<!") {
                let Some(end) = trimmed[i + 2..].find('>') else { return Err(err()); };
                i = i + 2 + end + 1;
                continue;
            }
            // Find matching '>' outside quotes
            let mut j = i + 1;
            let mut in_quote: u8 = 0;
            while j < bytes.len() {
                let b = bytes[j];
                if in_quote != 0 {
                    if b == in_quote {
                        in_quote = 0;
                    }
                } else if b == b'"' || b == b'\'' {
                    in_quote = b;
                } else if b == b'>' {
                    break;
                }
                j += 1;
            }
            if j >= bytes.len() || in_quote != 0 {
                return Err(err());
            }
            let inner = trimmed[i + 1..j].trim();
            if inner.is_empty() {
                return Err(err());
            }
            if let Some(rest) = inner.strip_prefix('/') {
                let tag_name = rest.split_whitespace().next().unwrap_or("");
                if stack.pop() != Some(tag_name) {
                    return Err(err());
                }
            } else {
                let self_close = inner.ends_with('/');
                let name_src = if self_close { inner[..inner.len() - 1].trim() } else { inner };
                let tag_name = name_src
                    .split(|c: char| c.is_whitespace() || c == '/')
                    .next()
                    .unwrap_or("");
                if tag_name.is_empty() || !tag_name.bytes().next().unwrap().is_ascii_alphabetic() {
                    return Err(err());
                }
                if !self_close {
                    stack.push(tag_name);
                }
            }
            i = j + 1;
        } else {
            i += 1;
        }
    }
    if !stack.is_empty() {
        return Err(err());
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedResult {
    pub data: Value,
    pub cached: bool,
    pub elapsed_ms: f64,
    pub elapsed_us: u64,
}

#[derive(Debug, Deserialize)]
struct WorkerResponse {
    #[allow(dead_code)]
    id: u64,
    ok: bool,
    data: Option<Value>,
    error: Option<String>,
    #[serde(rename = "calcMs")]
    calc_ms: Option<f64>,
    /// Plain name of the change this command made, such as "equipped The Leviathan"
    change: Option<String>,
}

/// One undo or redo step: the build to go back to, and the change that leads away from it.
#[derive(Clone)]
struct Step {
    xml: String,
    name: String,
    label: String,
}

/// Everything "Discard" needs to put the build back exactly as it was.
struct Sandbox {
    xml: String,
    name: String,
    before: Value,
    undo_stack: VecDeque<Step>,
    redo_stack: Vec<Step>,
}

const MAX_UNDO: usize = 40;

struct WorkerProc {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    pid: u32,
    pob_version: String,
    boot_ms: u64,
}

struct State {
    worker: Option<WorkerProc>,
    next_id: u64,
    respawn_count: u32,
    build_rev: u64,
    active_xml: Option<(String, String)>,
    undo_stack: VecDeque<Step>,
    redo_stack: Vec<Step>,
    sandbox: Option<Sandbox>,
    last_snapshot: Option<Value>,
    stderr_tail: Arc<Mutex<VecDeque<String>>>,
}

pub struct EngineSupervisor {
    root_dir: PathBuf,
    luajit_bin: PathBuf,
    worker_lua: PathBuf,
    pob_src: PathBuf,
    lib_dir: PathBuf,
    golden_dir: PathBuf,
    state: Mutex<State>,
    cache: CalcCache,
    tree_static_cache: Mutex<HashMap<String, Value>>,
    startup_notice: Mutex<Option<String>>,
    /// (relative path, content hash) of the file opened at start-up
    startup_file: Mutex<Option<(String, String)>>,
}

fn strip_unc(path: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let s = path.to_string_lossy();
        if let Some(stripped) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(stripped);
        }
    }
    path
}

impl EngineSupervisor {
    pub fn discover(root_dir: impl AsRef<Path>) -> Result<Self, EngineError> {
        let root = strip_unc(root_dir.as_ref().to_path_buf());
        let luajit_bin = root.join("engine").join("bin").join(if cfg!(windows) {
            "luajit.exe"
        } else {
            "luajit"
        });
        let worker_lua = root.join("engine").join("pathtune_worker.lua");
        let pob_src = root
            .join("vendor")
            .join("PathOfBuilding-PoE2")
            .join("src");
        let lib_dir = root.join("engine").join("lib");
        let golden_dir = root.join("engine").join("golden_builds");

        let sup = Self {
            root_dir: root,
            luajit_bin,
            worker_lua,
            pob_src,
            lib_dir,
            golden_dir,
            state: Mutex::new(State {
                worker: None,
                next_id: 1,
                respawn_count: 0,
                build_rev: 0,
                active_xml: None,
                undo_stack: VecDeque::with_capacity(MAX_UNDO),
                redo_stack: Vec::new(),
                sandbox: None,
                last_snapshot: None,
                stderr_tail: Arc::new(Mutex::new(VecDeque::with_capacity(120))),
            }),
            cache: CalcCache::new(512),
            tree_static_cache: Mutex::new(HashMap::new()),
            startup_notice: Mutex::new(None),
            startup_file: Mutex::new(None),
        };
        sup.ensure_worker()?;
        Ok(sup)
    }

    pub fn root_dir(&self) -> &Path {
        &self.root_dir
    }

    fn spawn_worker(&self, stderr_tail: Arc<Mutex<VecDeque<String>>>) -> Result<WorkerProc, EngineError> {
        let cpath_ext = if cfg!(windows) { "dll" } else { "so" };
        let lua_path = "../runtime/lua/?.lua;../runtime/lua/?/init.lua;./?.lua";
        let lib_dir_str = self.lib_dir.to_string_lossy().replace('\\', "/");
        let lua_cpath = format!("{}/?.{};;", lib_dir_str, cpath_ext);

        let mut cmd = Command::new(&self.luajit_bin);
        cmd.arg(&self.worker_lua)
            .current_dir(&self.pob_src)
            .env("LUA_PATH", lua_path)
            .env("LUA_CPATH", lua_cpath)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
            let bin_dir = self
                .luajit_bin
                .parent()
                .map(|p| p.to_string_lossy().into_owned())
                .unwrap_or_default();
            let lib_dir_win = self.lib_dir.to_string_lossy().into_owned();
            let existing = std::env::var("PATH").unwrap_or_default();
            let combined = if existing.is_empty() {
                format!("{};{}", bin_dir, lib_dir_win)
            } else {
                format!("{};{};{}", bin_dir, lib_dir_win, existing)
            };
            cmd.env("PATH", combined);
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| EngineError::Spawn(format!("{}: {}", self.luajit_bin.display(), e)))?;
        let pid = child.id();
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| EngineError::Spawn("missing worker stdin".into()))?;
        let stdout = BufReader::new(
            child
                .stdout
                .take()
                .ok_or_else(|| EngineError::Spawn("missing worker stdout".into()))?,
        );
        if let Some(stderr) = child.stderr.take() {
            std::thread::spawn(move || {
                let reader = BufReader::new(stderr);
                for line in reader.lines().flatten() {
                    if let Ok(mut buf) = stderr_tail.lock() {
                        if buf.len() >= 100 {
                            buf.pop_front();
                        }
                        buf.push_back(line);
                    }
                }
            });
        }

        let mut proc = WorkerProc {
            child,
            stdin,
            stdout,
            pid,
            pob_version: "1.0".into(),
            boot_ms: 0,
        };

        let ping_resp = Self::send_raw(&mut proc, 0, "ping", &json!({}))?;
        if !ping_resp.ok {
            return Err(EngineError::Spawn(
                ping_resp.error.unwrap_or_else(|| "ping failed".into()),
            ));
        }
        if let Some(data) = ping_resp.data {
            if let Some(v) = data.get("pobVersion").and_then(|x| x.as_str()) {
                proc.pob_version = v.to_string();
            }
            if let Some(b) = data.get("bootMs").and_then(|x| x.as_u64()) {
                proc.boot_ms = b;
            }
        }
        Ok(proc)
    }

    fn send_raw(proc: &mut WorkerProc, id: u64, cmd: &str, params: &Value) -> Result<WorkerResponse, EngineError> {
        let req = json!({
            "id": id,
            "cmd": cmd,
            "params": params,
        });
        let mut line = serde_json::to_string(&req).map_err(|e| EngineError::Ipc(e.to_string()))?;
        line.push('\n');
        proc.stdin
            .write_all(line.as_bytes())
            .map_err(|e| EngineError::Ipc(format!("write failed: {}", e)))?;
        proc.stdin
            .flush()
            .map_err(|e| EngineError::Ipc(format!("flush failed: {}", e)))?;

        let mut resp_line = String::new();
        let n = proc
            .stdout
            .read_line(&mut resp_line)
            .map_err(|e| EngineError::Ipc(format!("read failed: {}", e)))?;
        if n == 0 {
            return Err(EngineError::Ipc("worker stdout EOF (process exited)".into()));
        }
        serde_json::from_str::<WorkerResponse>(&resp_line)
            .map_err(|e| EngineError::Ipc(format!("invalid JSON from worker: {} ({})", e, &resp_line[..resp_line.len().min(200)])))
    }

    fn ensure_worker(&self) -> Result<(), EngineError> {
        let mut st = self.state.lock().unwrap();
        if st.worker.is_none() {
            let tail = st.stderr_tail.clone();
            st.worker = Some(self.spawn_worker(tail)?);
        }
        Ok(())
    }

    fn call_worker(&self, cmd: &str, params: Value, mutates: bool) -> Result<(Value, f64), EngineError> {
        self.call_worker_inner(cmd, params, mutates, mutates, false)
    }

    fn call_worker_load(&self, cmd: &str, params: Value) -> Result<(Value, f64), EngineError> {
        self.call_worker_inner(cmd, params, true, false, true)
    }

    fn call_worker_inner(
        &self,
        cmd: &str,
        params: Value,
        mutates: bool,
        record_undo: bool,
        clear_history: bool,
    ) -> Result<(Value, f64), EngineError> {
        let mut st = self.state.lock().unwrap();
        let prev_xml = if mutates && record_undo && !clear_history {
            st.active_xml.clone()
        } else {
            None
        };
        let saved_prev_for_load = if cmd == "load_xml" {
            st.active_xml.clone()
        } else {
            None
        };
        let mut attempt = 0;
        loop {
            if st.worker.is_none() {
                let tail = st.stderr_tail.clone();
                let mut w = self.spawn_worker(tail)?;
                if let Some((xml, name)) = st.active_xml.clone() {
                    let reload_id = st.next_id;
                    st.next_id += 1;
                    let _ = Self::send_raw(&mut w, reload_id, "load_xml", &json!({ "xml": xml, "name": name }))?;
                }
                st.worker = Some(w);
            }

            let req_id = st.next_id;
            st.next_id += 1;
            let res = {
                let w = st.worker.as_mut().unwrap();
                Self::send_raw(w, req_id, cmd, &params)
            };

            match res {
                Ok(resp) => {
                    let calc_ms = resp.calc_ms.unwrap_or(0.0);
                    if !resp.ok {
                        let raw_err = resp.error.unwrap_or_else(|| "unknown Lua error".into());
                        tracing::warn!("PoB 2 Lua error on {}: {}", cmd, raw_err);
                        if cmd == "load_xml" {
                            // Respawn and restore previous good build so poisoned state never lingers (B02)
                            if let Some(mut bad) = st.worker.take() {
                                let _ = bad.child.kill();
                                let _ = bad.child.wait();
                            }
                            st.respawn_count += 1;
                            if let Ok(mut w) = self.spawn_worker(st.stderr_tail.clone()) {
                                if let Some((pxml, pname)) = saved_prev_for_load.clone() {
                                    let rid = st.next_id;
                                    st.next_id += 1;
                                    let _ = Self::send_raw(&mut w, rid, "load_xml", &json!({ "xml": pxml, "name": pname }));
                                }
                                st.worker = Some(w);
                            }
                        }
                        return Err(EngineError::Lua(sanitize_lua_error(&raw_err)));
                    }
                    let data = resp.data.unwrap_or(Value::Null);
                    let label = resp.change.unwrap_or_else(|| "changed the build".into());
                    if mutates {
                        // Party changes answer with { party, snapshot }
                        let snapshot = data.get("snapshot").unwrap_or(&data);
                        if cmd == "load_xml" {
                            // Post-load export_xml health check BEFORE touching active_xml/last_snapshot/undo_stack (B02)
                            let exp_id = st.next_id;
                            st.next_id += 1;
                            let exp_res = st.worker.as_mut().map(|w| {
                                Self::send_raw(w, exp_id, "export_xml", &json!({}))
                            });
                            let exported_xml = match exp_res {
                                Some(Ok(exp)) if exp.ok => exp
                                    .data
                                    .and_then(|d| d.get("xml").and_then(|x| x.as_str()).map(String::from))
                                    .filter(|s| !s.trim().is_empty()),
                                _ => None,
                            };
                            let Some(verified_xml) = exported_xml else {
                                tracing::warn!("Post-load export_xml health check failed; rolling back worker");
                                if let Some(mut bad) = st.worker.take() {
                                    let _ = bad.child.kill();
                                    let _ = bad.child.wait();
                                }
                                st.respawn_count += 1;
                                if let Ok(mut w) = self.spawn_worker(st.stderr_tail.clone()) {
                                    if let Some((pxml, pname)) = saved_prev_for_load.clone() {
                                        let rid = st.next_id;
                                        st.next_id += 1;
                                        let _ = Self::send_raw(&mut w, rid, "load_xml", &json!({ "xml": pxml, "name": pname }));
                                    }
                                    st.worker = Some(w);
                                }
                                return Err(EngineError::Lua(
                                    "This file or code is not a valid Path of Building 2 build.".into(),
                                ));
                            };
                            let name = params
                                .get("name")
                                .and_then(|x| x.as_str())
                                .unwrap_or("Build")
                                .to_string();
                            st.active_xml = Some((verified_xml, name));
                        } else if st.worker.is_some() {
                            let exp_id = st.next_id;
                            st.next_id += 1;
                            let exp = {
                                let w = st.worker.as_mut().unwrap();
                                Self::send_raw(w, exp_id, "export_xml", &json!({}))
                            };
                            if let Ok(exp) = exp {
                                if exp.ok {
                                    if let Some(xml) = exp.data.and_then(|d| d.get("xml").and_then(|x| x.as_str()).map(String::from)) {
                                        let name = snapshot
                                            .get("meta")
                                            .and_then(|m| m.get("name"))
                                            .and_then(|x| x.as_str())
                                            .unwrap_or("Build")
                                            .to_string();
                                        st.active_xml = Some((xml, name));
                                    }
                                }
                            }
                        }
                        st.build_rev += 1;
                        st.last_snapshot = Some(snapshot.clone());
                        if clear_history {
                            st.undo_stack.clear();
                            st.redo_stack.clear();
                            st.sandbox = None;
                        } else if record_undo {
                            if let Some(prev) = prev_xml {
                                if st.active_xml.as_ref() != Some(&prev) {
                                    if st.undo_stack.len() >= MAX_UNDO {
                                        st.undo_stack.pop_front();
                                    }
                                    st.undo_stack.push_back(Step { xml: prev.0, name: prev.1, label });
                                    st.redo_stack.clear();
                                }
                            }
                        }
                    } else if cmd == "get_snapshot" {
                        st.last_snapshot = Some(data.clone());
                    }
                    return Ok((data, calc_ms));
                }
                Err(ipc_err) if attempt == 0 => {
                    // Worker crashed or pipe broke: auto-respawn and reload active XML!
                    tracing::warn!("PoB 2 worker error ({}); respawning...", ipc_err);
                    if let Some(mut dead) = st.worker.take() {
                        let _ = dead.child.kill();
                        let _ = dead.child.wait();
                    }
                    st.respawn_count += 1;
                    attempt += 1;
                    continue;
                }
                Err(e) => return Err(e),
            }
        }
    }

    pub fn health(&self) -> Result<HealthStatus, EngineError> {
        self.ensure_worker()?;
        let st = self.state.lock().unwrap();
        let (pid, pob_version, boot_ms) = match st.worker.as_ref() {
            Some(w) => (w.pid, w.pob_version.clone(), w.boot_ms),
            None => (0, "unknown".into(), 0),
        };
        let xml_hash = st
            .active_xml
            .as_ref()
            .map(|(xml, _)| crate::builds::normalized_xml_hash(xml))
            .unwrap_or_default();
        let startup_path = self
            .startup_file
            .lock()
            .unwrap()
            .as_ref()
            .filter(|(_, hash)| *hash == xml_hash)
            .map(|(path, _)| path.clone());
        Ok(HealthStatus {
            ok: pid > 0,
            pid,
            respawn_count: st.respawn_count,
            pob_version,
            pob_commit: "cce19dd".into(),
            boot_ms,
            build_rev: st.build_rev,
            can_undo: !st.undo_stack.is_empty(),
            can_redo: !st.redo_stack.is_empty(),
            history: st.undo_stack.iter().rev().take(10).map(|s| s.label.clone()).collect(),
            redo_label: st.redo_stack.last().map(|s| s.label.clone()),
            sandbox: st.sandbox.as_ref().map(|s| SandboxStatus {
                changes: st.undo_stack.len(),
                before: s.before.clone(),
            }),
            xml_hash,
            startup_notice: self.startup_notice.lock().unwrap().clone(),
            startup_path,
            cache: self.cache.stats(),
        })
    }

    pub fn golden_builds(&self) -> &'static [GoldenBuildMeta] {
        GOLDEN_BUILDS
    }

    pub fn load_golden(&self, id: &str) -> Result<Value, EngineError> {
        let meta = GOLDEN_BUILDS
            .iter()
            .find(|g| g.id == id)
            .ok_or_else(|| EngineError::GoldenNotFound(id.to_string()))?;
        let path = self.golden_dir.join(meta.file);
        let xml = std::fs::read_to_string(&path)?;
        self.load_xml(&xml, meta.name)
    }

    pub fn load_xml(&self, xml: &str, name: &str) -> Result<Value, EngineError> {
        validate_pob_xml(xml)?;
        let (snap, _) = self.call_worker_load("load_xml", json!({ "xml": xml, "name": name }))?;
        Ok(snap)
    }

    pub fn load_share_code(&self, code: &str, name: &str) -> Result<Value, EngineError> {
        let xml = decode_share_code(code)?;
        validate_pob_xml(&xml)?;
        self.load_xml(&xml, name)
    }

    pub fn load_url(&self, url: &str, name: Option<&str>) -> Result<Value, EngineError> {
        let (code, source) = crate::import_url::fetch_share_code(url)?;
        let label = name
            .filter(|s| !s.trim().is_empty())
            .map(String::from)
            .unwrap_or_else(|| format!("Imported from {}", source));
        if code.starts_with('<') {
            self.load_xml(&code, &label)
        } else {
            self.load_share_code(&code, &label)
        }
    }

    /// Opens the newest saved build that works, or a blank build when none does.
    /// Files that cannot be opened are left untouched and named in the start-up notice.
    pub fn load_startup_build(&self, library: Result<crate::LibraryState, EngineError>) -> Result<(), EngineError> {
        let mut notice = None;
        let mut opened = None;
        let mut opened_path = None;
        match library {
            Ok(lib) => {
                let root = PathBuf::from(&lib.builds_dir);
                let mut failed = Vec::new();
                // list_library_in sorts newest first
                for b in &lib.builds {
                    let loaded = !b.damaged
                        && crate::read_build_from(&root, &b.rel_path)
                            .and_then(|(name, xml)| self.load_xml(&xml, &name))
                            .is_ok();
                    if loaded {
                        opened = Some(b.name.clone());
                        opened_path = Some(b.rel_path.clone());
                        break;
                    }
                    failed.push(format!("\"{}\"", b.name));
                }
                if !failed.is_empty() {
                    let now = match &opened {
                        Some(n) => format!("PathTune opened \"{}\" instead.", n),
                        None => "PathTune opened a blank build instead.".into(),
                    };
                    notice = Some(format!(
                        "Could not open {}. {} Nothing in your builds folder was changed.",
                        failed.join(", "),
                        now
                    ));
                }
            }
            Err(e) => {
                notice = Some(format!(
                    "Your builds folder could not be opened ({}). PathTune started with a blank build.",
                    e
                ));
            }
        }
        *self.startup_notice.lock().unwrap() = notice;
        if opened.is_none() {
            self.new_blank_build(0, "Current Build")?;
        }
        let hash = self.health()?.xml_hash;
        *self.startup_file.lock().unwrap() = opened_path.map(|path| (path, hash));
        Ok(())
    }

    /// Saves the character that was just imported, next to any build with the same name.
    /// Adds `savedRelPath` or `saveError` to the snapshot so the screen can say what happened.
    pub fn save_import(&self, mut snap: Value, root: &Path, name: &str) -> Value {
        let saved = self
            .export_xml()
            .and_then(|xml| crate::save_import_to(root, name, &xml));
        match saved {
            Ok(meta) => snap["savedRelPath"] = json!(meta.rel_path),
            Err(e) => snap["saveError"] = json!(e.to_string()),
        }
        snap
    }

    pub fn load_character_json(&self, json_text: &str, name: &str) -> Result<Value, EngineError> {
        let (snap, _) = self.call_worker_load(
            "load_json",
            json!({ "json": json_text, "name": name }),
        )?;
        Ok(snap)
    }

    pub fn get_snapshot(&self) -> Result<Value, EngineError> {
        let (snap, _) = self.call_worker("get_snapshot", json!({}), false)?;
        Ok(snap)
    }

    pub fn export_xml(&self) -> Result<String, EngineError> {
        let (data, _) = self.call_worker("export_xml", json!({}), false)?;
        data.get("xml")
            .and_then(|x| x.as_str())
            .map(String::from)
            .ok_or_else(|| EngineError::Lua("empty XML returned".into()))
    }

    pub fn export_share_code(&self) -> Result<(String, usize), EngineError> {
        let xml = self.export_xml()?;
        let code = encode_share_code(&xml)?;
        let len = code.len();
        Ok((code, len))
    }

    pub fn export_poe2_planner(&self) -> Result<Value, EngineError> {
        let (data, _) = self.call_worker("export_poe2_planner", json!({}), false)?;
        Ok(data)
    }

    pub fn preview_item(&self, raw_text: &str, slot_name: Option<&str>) -> Result<CachedResult, EngineError> {
        let rev = self.state.lock().unwrap().build_rev;
        let canonical = format!("{}|{}", slot_name.unwrap_or(""), raw_text.trim());
        let key = CalcCache::key(rev, "preview_item", &canonical);
        if let Some((data, us)) = self.cache.get(&key) {
            return Ok(CachedResult {
                data,
                cached: true,
                elapsed_ms: us as f64 / 1000.0,
                elapsed_us: us,
            });
        }
        let t0 = Instant::now();
        let params = match slot_name {
            Some(s) if !s.is_empty() => json!({ "rawText": raw_text, "slotName": s }),
            _ => json!({ "rawText": raw_text }),
        };
        let (data, _) = self.call_worker("preview_item", params, false)?;
        let us = t0.elapsed().as_micros() as u64;
        self.cache.insert(key, data.clone());
        Ok(CachedResult {
            data,
            cached: false,
            elapsed_ms: us as f64 / 1000.0,
            elapsed_us: us,
        })
    }

    pub fn equip_item(&self, raw_text: &str, slot_name: Option<&str>) -> Result<Value, EngineError> {
        let params = match slot_name {
            Some(s) if !s.is_empty() => json!({ "rawText": raw_text, "slotName": s }),
            _ => json!({ "rawText": raw_text }),
        };
        let (snap, _) = self.call_worker("equip_item", params, true)?;
        Ok(snap)
    }

    pub fn set_weapon_set(&self, set: u32) -> Result<Value, EngineError> {
        let (snap, _) = self.call_worker("set_weapon_set", json!({ "set": set }), true)?;
        Ok(snap)
    }

    pub fn set_config(&self, params: Value) -> Result<Value, EngineError> {
        let (snap, _) = self.call_worker("set_config", params, true)?;
        Ok(snap)
    }

    pub fn skill_action(&self, params: Value) -> Result<Value, EngineError> {
        let (snap, _) = self.call_worker("skill_action", params, true)?;
        Ok(snap)
    }

    pub fn preview_tree_node(&self, node_id: u64) -> Result<CachedResult, EngineError> {
        let rev = self.state.lock().unwrap().build_rev;
        let key = CalcCache::key(rev, "tree_preview", &node_id.to_string());
        if let Some((data, us)) = self.cache.get(&key) {
            return Ok(CachedResult {
                data,
                cached: true,
                elapsed_ms: us as f64 / 1000.0,
                elapsed_us: us,
            });
        }
        let t0 = Instant::now();
        let (data, _) = self.call_worker("tree_action", json!({ "op": "preview", "nodeId": node_id }), false)?;
        let us = t0.elapsed().as_micros() as u64;
        self.cache.insert(key, data.clone());
        Ok(CachedResult {
            data,
            cached: false,
            elapsed_ms: us as f64 / 1000.0,
            elapsed_us: us,
        })
    }

    pub fn toggle_tree_node(&self, node_id: u64) -> Result<Value, EngineError> {
        self.toggle_tree_node_with_mode(node_id, None)
    }

    pub fn toggle_tree_node_with_mode(
        &self,
        node_id: u64,
        alloc_mode: Option<u32>,
    ) -> Result<Value, EngineError> {
        let params = match alloc_mode {
            Some(m) => json!({ "op": "toggle", "nodeId": node_id, "allocMode": m }),
            None => json!({ "op": "toggle", "nodeId": node_id }),
        };
        let (snap, _) = self.call_worker("tree_action", params, true)?;
        Ok(snap)
    }

    pub fn get_tree_static(&self) -> Result<Value, EngineError> {
        let ver = {
            let st = self.state.lock().unwrap();
            st.last_snapshot
                .as_ref()
                .and_then(|s| s.get("tree"))
                .and_then(|t| t.get("treeVersion"))
                .and_then(|v| v.as_str())
                .map(String::from)
        };
        if let Some(ref v) = ver {
            if let Some(cached) = self.tree_static_cache.lock().unwrap().get(v).cloned() {
                return Ok(cached);
            }
        }
        let (data, _) = self.call_worker("get_tree_static", json!({}), false)?;
        let actual_ver = data
            .get("treeVersion")
            .and_then(|v| v.as_str())
            .unwrap_or("1_0")
            .to_string();
        self.tree_static_cache
            .lock()
            .unwrap()
            .insert(actual_ver, data.clone());
        Ok(data)
    }

    pub fn tree_set_alloc_mode(&self, alloc_mode: u32) -> Result<Value, EngineError> {
        let (snap, _) = self.call_worker(
            "tree_action",
            json!({ "op": "set_alloc_mode", "allocMode": alloc_mode }),
            true,
        )?;
        Ok(snap)
    }

    pub fn tree_set_attribute(
        &self,
        node_id: u64,
        attribute: &str,
        alloc_mode: Option<u32>,
    ) -> Result<Value, EngineError> {
        let mut params = json!({
            "op": "set_attribute",
            "nodeId": node_id,
            "attribute": attribute,
        });
        if let Some(m) = alloc_mode {
            params["allocMode"] = json!(m);
        }
        let (snap, _) = self.call_worker("tree_action", params, true)?;
        Ok(snap)
    }

    pub fn tree_set_quest_variant(&self, node_id: u64, effect_id: u64) -> Result<Value, EngineError> {
        let (snap, _) = self.call_worker(
            "tree_action",
            json!({ "op": "set_quest_variant", "nodeId": node_id, "effectId": effect_id }),
            true,
        )?;
        Ok(snap)
    }

    pub fn tree_power_report(
        &self,
        stat: &str,
        max_depth: u32,
        limit: u32,
    ) -> Result<CachedResult, EngineError> {
        let rev = self.state.lock().unwrap().build_rev;
        let canonical = format!("{}|{}|{}", stat, max_depth, limit);
        let key = CalcCache::key(rev, "tree_power", &canonical);
        if let Some((data, us)) = self.cache.get(&key) {
            return Ok(CachedResult {
                data,
                cached: true,
                elapsed_ms: us as f64 / 1000.0,
                elapsed_us: us,
            });
        }
        let t0 = Instant::now();
        let (data, _) = self.call_worker(
            "tree_action",
            json!({
                "op": "power_report",
                "stat": stat,
                "maxDepth": max_depth,
                "limit": limit,
            }),
            false,
        )?;
        let us = t0.elapsed().as_micros() as u64;
        self.cache.insert(key, data.clone());
        Ok(CachedResult {
            data,
            cached: false,
            elapsed_ms: us as f64 / 1000.0,
            elapsed_us: us,
        })
    }

    pub fn new_blank_build(&self, class_id: u32, name: &str) -> Result<Value, EngineError> {
        let (snap, _) = self.call_worker_load(
            "new_blank_build",
            json!({ "classId": class_id, "name": name }),
        )?;
        Ok(snap)
    }

    pub fn set_character(&self, params: Value) -> Result<Value, EngineError> {
        let (snap, _) = self.call_worker("set_character", params, true)?;
        Ok(snap)
    }

    pub fn set_loadout(&self, params: Value) -> Result<Value, EngineError> {
        let (snap, _) = self.call_worker("set_loadout", params, true)?;
        Ok(snap)
    }

    pub fn manage_sets(&self, params: Value) -> Result<Value, EngineError> {
        let (snap, _) = self.call_worker("manage_sets", params, true)?;
        Ok(snap)
    }

    pub fn item_bench_action(&self, params: Value) -> Result<Value, EngineError> {
        let (snap, _) = self.call_worker("item_bench_action", params, true)?;
        Ok(snap)
    }

    pub fn list_gems_ranked(&self, params: Value) -> Result<Value, EngineError> {
        let rev = self.state.lock().unwrap().build_rev;
        let key = CalcCache::key(rev, "gems_ranked", &params.to_string());
        if let Some((data, _)) = self.cache.get(&key) {
            return Ok(data);
        }
        let (data, _) = self.call_worker("list_gems_ranked", params, false)?;
        self.cache.insert(key, data.clone());
        Ok(data)
    }

    pub fn search_uniques_ranked(&self, params: Value) -> Result<Value, EngineError> {
        let rev = self.state.lock().unwrap().build_rev;
        let key = CalcCache::key(rev, "uniques_ranked", &params.to_string());
        if let Some((data, _)) = self.cache.get(&key) {
            return Ok(data);
        }
        let (data, _) = self.call_worker("search_uniques_ranked", params, false)?;
        self.cache.insert(key, data.clone());
        Ok(data)
    }

    pub fn crafter_catalog(&self, params: Value) -> Result<Value, EngineError> {
        let rev = self.state.lock().unwrap().build_rev;
        let key = CalcCache::key(rev, "crafter_cat", &params.to_string());
        if let Some((data, _)) = self.cache.get(&key) {
            return Ok(data);
        }
        let (data, _) = self.call_worker("crafter_catalog", params, false)?;
        self.cache.insert(key, data.clone());
        Ok(data)
    }

    pub fn crafter_build_item(&self, params: Value) -> Result<Value, EngineError> {
        let action = params.get("action").and_then(|v| v.as_str()).unwrap_or("preview");
        let mutates = action != "preview";
        let (data, _) = self.call_worker("crafter_build_item", params, mutates)?;
        Ok(data)
    }

    pub fn get_calcs_overview(&self) -> Result<Value, EngineError> {
        let rev = self.state.lock().unwrap().build_rev;
        let key = CalcCache::key(rev, "calcs_overview", "all");
        if let Some((data, _)) = self.cache.get(&key) {
            return Ok(data);
        }
        let (data, _) = self.call_worker("get_calcs_overview", json!({}), false)?;
        self.cache.insert(key, data.clone());
        Ok(data)
    }

    pub fn get_stat_breakdown(&self, stat: &str) -> Result<Value, EngineError> {
        let rev = self.state.lock().unwrap().build_rev;
        let key = CalcCache::key(rev, "calcs_bd", stat);
        if let Some((data, _)) = self.cache.get(&key) {
            return Ok(data);
        }
        let (data, _) = self.call_worker("get_stat_breakdown", json!({ "stat": stat }), false)?;
        self.cache.insert(key, data.clone());
        Ok(data)
    }

    pub fn trade_suggest_slot(&self, params: Value) -> Result<Value, EngineError> {
        let rev = self.state.lock().unwrap().build_rev;
        let key = CalcCache::key(rev, "trade_suggest", &params.to_string());
        if let Some((data, _)) = self.cache.get(&key) {
            return Ok(data);
        }
        let (data, _) = self.call_worker("trade_suggest_slot", params, false)?;
        self.cache.insert(key, data.clone());
        Ok(data)
    }

    pub fn trade_generate_query(&self, params: Value) -> Result<Value, EngineError> {
        let (data, _) = self.call_worker("trade_generate_query", params, false)?;
        Ok(data)
    }

    pub fn trade_buy_similar(&self, params: Value) -> Result<Value, EngineError> {
        let (data, _) = self.call_worker("trade_buy_similar", params, false)?;
        Ok(data)
    }

    pub fn config_search_mods(&self, query: &str) -> Result<Value, EngineError> {
        let (data, _) = self.call_worker("config_search_mods", json!({ "query": query }), false)?;
        Ok(data)
    }

    pub fn party_action(&self, params: Value) -> Result<Value, EngineError> {
        let op = params.get("op").and_then(|v| v.as_str()).unwrap_or("get");
        let mutates = op != "get";
        let (data, _) = self.call_worker("party_action", params, mutates)?;
        Ok(data)
    }

    pub fn merge_character_json(&self, params: Value) -> Result<Value, EngineError> {
        let (snap, _) = self.call_worker("merge_character_json", params, true)?;
        Ok(snap)
    }

    pub fn tree_migrate_version(&self, version: Option<&str>) -> Result<Value, EngineError> {
        let (snap, _) = self.call_worker(
            "tree_action",
            json!({ "op": "migrate_version", "version": version }),
            true,
        )?;
        Ok(snap)
    }

    pub fn tree_socket_jewel_preview(&self, node_id: u64) -> Result<Value, EngineError> {
        let (data, _) = self.call_worker(
            "tree_action",
            json!({ "op": "socket_jewel_preview", "nodeId": node_id }),
            false,
        )?;
        Ok(data)
    }

    pub fn coach_analyze(&self) -> Result<Value, EngineError> {
        let rev = self.state.lock().unwrap().build_rev;
        let key = CalcCache::key(rev, "coach_analyze", "main");
        if let Some((data, _)) = self.cache.get(&key) {
            return Ok(data);
        }
        let (data, _) = self.call_worker("coach_analyze", json!({}), false)?;
        self.cache.insert(key, data.clone());
        Ok(data)
    }

    pub fn survival_fixes(&self) -> Result<Value, EngineError> {
        self.cached_worker_call("survival_fixes", json!({}))
    }

    pub fn support_swaps(&self, params: Value) -> Result<Value, EngineError> {
        self.cached_worker_call("support_swaps", params)
    }

    /// Optimize Supports (2.1). `mode: "check"` only judges the supports in use; without a mode it plans.
    pub fn support_plan(&self, params: Value) -> Result<Value, EngineError> {
        self.cached_worker_call("support_plan", params)
    }

    /// Read-only advice about the whole build (2.3): `mode: "defence"` or `mode: "guide"`.
    pub fn build_advice(&self, params: Value) -> Result<Value, EngineError> {
        self.cached_worker_call("build_advice", params)
    }

    /// The game text of every gem, or with `skills` and `support`/`skill`, how those gems link. Used by the release gate.
    pub fn gem_text(&self, params: Value) -> Result<Value, EngineError> {
        Ok(self.call_worker("gem_text", params, false)?.0)
    }

    /// What one gem does, for the pop-up beside its name (2.2).
    pub fn gem_info(&self, gem_id: &str) -> Result<Value, EngineError> {
        self.cached_worker_call("gem_info", json!({ "gemId": gem_id }))
    }

    pub fn tree_plan(&self, mut params: Value) -> Result<Value, EngineError> {
        params["op"] = json!("plan");
        self.cached_worker_call("tree_action", params)
    }

    pub fn tree_apply_plan(&self, mut params: Value) -> Result<Value, EngineError> {
        params["op"] = json!("apply_plan");
        let (snap, _) = self.call_worker("tree_action", params, true)?;
        Ok(snap)
    }

    /// One step of the guided new build, or the leveling stages. `start` opens a blank build; `skills` only measures.
    pub fn wizard(&self, params: Value) -> Result<Value, EngineError> {
        match params["op"].as_str().unwrap_or("") {
            "skills" => self.cached_worker_call("wizard", params),
            "start" => Ok(self.call_worker_load("wizard", params)?.0),
            _ => Ok(self.call_worker("wizard", params, true)?.0),
        }
    }

    /// The search of one helper engine (long_fight.rs), in slices of about 2 seconds.
    pub(crate) fn long_fight(&self, params: Value) -> Result<Value, EngineError> {
        Ok(self.call_worker("long_fight", params, false)?.0)
    }

    pub fn budget_plan(&self, params: Value) -> Result<Value, EngineError> {
        self.cached_worker_call("budget_plan", params)
    }

    fn cached_worker_call(&self, cmd: &str, params: Value) -> Result<Value, EngineError> {
        let rev = self.state.lock().unwrap().build_rev;
        let key = CalcCache::key(rev, cmd, &params.to_string());
        if let Some((data, _)) = self.cache.get(&key) {
            return Ok(data);
        }
        let (data, _) = self.call_worker(cmd, params, false)?;
        self.cache.insert(key, data.clone());
        Ok(data)
    }

    pub fn share_pobbin(&self) -> Result<Value, EngineError> {
        let (code, bytes) = self.export_share_code()?;
        let url = crate::import_url::upload_to_pobbin(&code)?;
        Ok(json!({ "url": url, "bytes": bytes }))
    }

    /// Loads a build that was open before, without touching the undo history.
    fn reload(&self, xml: &str, name: &str) -> Result<Value, EngineError> {
        let (snap, _) = self.call_worker_inner("load_xml", json!({ "xml": xml, "name": name }), true, false, false)?;
        Ok(snap)
    }

    pub fn undo(&self) -> Result<Value, EngineError> {
        self.undo_steps(1)
    }

    /// Takes back the last `steps` changes at once (F06).
    pub fn undo_steps(&self, steps: usize) -> Result<Value, EngineError> {
        let (target, undone, before) = {
            let st = self.state.lock().unwrap();
            let steps = steps.max(1);
            if st.undo_stack.is_empty() {
                return Err(EngineError::Lua("Nothing to undo.".into()));
            }
            if steps > st.undo_stack.len() {
                return Err(EngineError::Lua("That change is no longer in the list.".into()));
            }
            let keep = st.undo_stack.len() - steps;
            // The state after each undone change is the state before the next one
            let mut after: Vec<(String, String)> = st.undo_stack.iter().skip(keep + 1).map(|s| (s.xml.clone(), s.name.clone())).collect();
            after.extend(st.active_xml.clone());
            let undone: Vec<Step> = st
                .undo_stack
                .iter()
                .skip(keep)
                .zip(after)
                .map(|(s, (xml, name))| Step { xml, name, label: s.label.clone() })
                .rev()
                .collect();
            (st.undo_stack[keep].clone(), undone, keep)
        };
        let snap = self.reload(&target.xml, &target.name)?;
        let mut st = self.state.lock().unwrap();
        st.undo_stack.truncate(before);
        st.redo_stack.extend(undone);
        Ok(snap)
    }

    pub fn redo(&self) -> Result<Value, EngineError> {
        let (next, cur) = {
            let st = self.state.lock().unwrap();
            let Some(next) = st.redo_stack.last().cloned() else {
                return Err(EngineError::Lua("Nothing to redo.".into()));
            };
            (next, st.active_xml.clone())
        };
        let snap = self.reload(&next.xml, &next.name)?;
        let mut st = self.state.lock().unwrap();
        st.redo_stack.pop();
        if let Some((xml, name)) = cur {
            st.undo_stack.push_back(Step { xml, name, label: next.label });
        }
        Ok(snap)
    }

    /// "Try Changes" (F11): from here on every change can be thrown away together.
    pub fn sandbox_begin(&self) -> Result<Value, EngineError> {
        let snap = self.get_snapshot()?;
        let mut st = self.state.lock().unwrap();
        if st.sandbox.is_some() {
            return Err(EngineError::Lua("You are already trying changes.".into()));
        }
        let Some((xml, name)) = st.active_xml.clone() else {
            return Err(EngineError::Lua("Open a build first.".into()));
        };
        let undo_stack = std::mem::take(&mut st.undo_stack);
        let redo_stack = std::mem::take(&mut st.redo_stack);
        st.sandbox = Some(Sandbox { xml, name, before: snap["vitals"].clone(), undo_stack, redo_stack });
        Ok(snap)
    }

    /// Keeps the tried changes. Together they become one Undo step.
    pub fn sandbox_apply(&self) -> Result<Value, EngineError> {
        {
            let mut st = self.state.lock().unwrap();
            let Some(sb) = st.sandbox.take() else {
                return Err(EngineError::Lua("You are not trying changes right now.".into()));
            };
            let tried = std::mem::replace(&mut st.undo_stack, sb.undo_stack);
            if tried.is_empty() {
                st.redo_stack = sb.redo_stack;
            } else {
                st.redo_stack.clear();
                if st.undo_stack.len() >= MAX_UNDO {
                    st.undo_stack.pop_front();
                }
                let label = match tried.len() {
                    1 => tried[0].label.clone(),
                    n => format!("applied {} tried changes", n),
                };
                st.undo_stack.push_back(Step { xml: sb.xml, name: sb.name, label });
            }
        }
        self.get_snapshot()
    }

    /// Throws the tried changes away and brings back the build, its Undo list and its Redo list.
    pub fn sandbox_discard(&self) -> Result<Value, EngineError> {
        let (xml, name) = {
            let st = self.state.lock().unwrap();
            let Some(sb) = st.sandbox.as_ref() else {
                return Err(EngineError::Lua("You are not trying changes right now.".into()));
            };
            (sb.xml.clone(), sb.name.clone())
        };
        let snap = self.reload(&xml, &name)?;
        let mut st = self.state.lock().unwrap();
        if let Some(sb) = st.sandbox.take() {
            st.active_xml = Some((sb.xml, sb.name));
            st.undo_stack = sb.undo_stack;
            st.redo_stack = sb.redo_stack;
        }
        Ok(snap)
    }

    /// Saves the tried build as a new file, then brings back the original.
    pub fn sandbox_save_copy(&self, root: &Path) -> Result<Value, EngineError> {
        let name = match self.state.lock().unwrap().sandbox.as_ref() {
            Some(sb) => sb.name.clone(),
            None => return Err(EngineError::Lua("You are not trying changes right now.".into())),
        };
        let saved = crate::builds::save_new_build(root, &format!("{} (Tried changes)", name), &self.export_xml()?)?;
        let mut snap = self.sandbox_discard()?;
        snap["savedRelPath"] = json!(saved.rel_path);
        Ok(snap)
    }

    pub fn sandbox(&self, op: &str) -> Result<Value, EngineError> {
        match op {
            "begin" => self.sandbox_begin(),
            "apply" => self.sandbox_apply(),
            "discard" => self.sandbox_discard(),
            "copy" => self.sandbox_save_copy(&crate::active_builds_dir().0),
            _ => Err(EngineError::Lua("Unknown choice.".into())),
        }
    }

    /// Writes the open build to My Builds. Tried changes never reach the player's file this way.
    pub fn save_build(&self, root: &Path, rel_path: &str, name: Option<&str>) -> Result<crate::SavedBuildMeta, EngineError> {
        if self.state.lock().unwrap().sandbox.is_some() {
            return Err(EngineError::Lua(
                "You are trying changes. Choose Apply All, Save as Copy or Discard first.".into(),
            ));
        }
        if let Some(n) = name.filter(|s| !s.trim().is_empty()) {
            let _ = self.set_character(json!({ "name": n }));
        }
        crate::save_build_to(root, rel_path, &self.export_xml()?)
    }

    pub fn ask(&self, query: &str) -> Result<AskResponse, EngineError> {
        let snap = {
            let st = self.state.lock().unwrap();
            st.last_snapshot.clone()
        };
        let snapshot = match snap {
            Some(s) => s,
            None => self.get_snapshot()?,
        };
        Ok(answer_question(query, &snapshot))
    }

    #[cfg(test)]
    pub fn force_kill_worker_for_test(&self) -> u32 {
        let mut st = self.state.lock().unwrap();
        if let Some(ref mut w) = st.worker {
            let pid = w.pid;
            let _ = w.child.kill();
            let _ = w.child.wait();
            return pid;
        }
        0
    }
}

impl Drop for EngineSupervisor {
    fn drop(&mut self) {
        if let Ok(mut st) = self.state.lock() {
            if let Some(mut w) = st.worker.take() {
                let _ = Self::send_raw(&mut w, 999999, "shutdown", &json!({}));
                let _ = w.child.kill();
                let _ = w.child.wait();
            }
        }
    }
}
