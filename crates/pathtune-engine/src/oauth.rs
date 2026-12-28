use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc, Mutex,
};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Read-only GGG OAuth 2.1 PKCE scope requested for character gear/tree import.
pub const POE_OAUTH_SCOPES: &str = "account:profile account:characters";

/// Official Path of Exile OAuth 2.1 endpoints.
pub const POE_OAUTH_AUTHORIZE_URL: &str = "https://www.pathofexile.com/oauth/authorize";
pub const POE_OAUTH_TOKEN_URL: &str = "https://www.pathofexile.com/oauth/token";
pub const POE_API_BASE_URL: &str = "https://api.pathofexile.com";

/// Account sign-in needs PathTune's own registration with Grinding Gear Games, who are not taking new applications (December 2026).
/// While it is off nothing is sent to the account API, and a login saved by an older version is neither read nor deleted.
pub const ACCOUNT_SIGN_IN: bool = false;
const SIGN_IN_OFF: &str = "Account sign-in is switched off because PathTune is not registered with Grinding Gear Games. Import a link, a code or a file instead.";
pub(crate) const USER_AGENT: &str = concat!("PathTune/", env!("CARGO_PKG_VERSION"), " (+https://github.com/iKIRK8/pathtune)");

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PkceChallenge {
    pub code_verifier: String,
    pub code_challenge: String,
    pub code_challenge_method: &'static str,
    pub scope: &'static str,
    pub keychain_backend: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthorizationRequest {
    pub authorize_url: String,
    pub state: String,
    pub redirect_uri: String,
    pub scope: &'static str,
    pub code_challenge: String,
    pub keychain_backend: &'static str,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredToken {
    client_id: String,
    access_token: String,
    refresh_token: Option<String>,
    expires_at: u64,
    #[serde(default)]
    last_character: Option<String>,
    #[serde(default)]
    last_league: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthSessionStatus {
    pub available: bool,
    pub authenticated: bool,
    pub pending: bool,
    pub authorize_url: Option<String>,
    pub error: Option<String>,
    pub client_id: String,
    pub expires_at: Option<u64>,
    pub last_character: Option<String>,
    pub last_league: Option<String>,
    pub keychain_backend: &'static str,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PoeCharacterSummary {
    pub name: String,
    #[serde(default)]
    pub class: String,
    #[serde(default)]
    pub level: u32,
    #[serde(default)]
    pub league: String,
}

fn keychain_label() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "Windows Local Vault"
    }
    #[cfg(target_os = "macos")]
    {
        "macOS Keychain"
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        "Local App Vault"
    }
}

fn now_epoch_s() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn oauth_token_path() -> PathBuf {
    #[cfg(windows)]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            if !appdata.trim().is_empty() {
                return PathBuf::from(appdata).join("PathTune").join("poe_oauth.json");
            }
        }
        let home = std::env::var("USERPROFILE").unwrap_or_else(|_| ".".into());
        PathBuf::from(home)
            .join("AppData")
            .join("Roaming")
            .join("PathTune")
            .join("poe_oauth.json")
    }
    #[cfg(not(windows))]
    {
        let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
        PathBuf::from(home)
            .join(".config")
            .join("pathtune")
            .join("poe_oauth.json")
    }
}

fn pct_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn pct_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex_str, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Computes an RFC 7636 S256 PKCE code challenge from a caller-generated verifier.
pub fn build_pkce_challenge(code_verifier: &str) -> PkceChallenge {
    let digest = Sha256::digest(code_verifier.as_bytes());
    let challenge = URL_SAFE_NO_PAD.encode(digest);
    PkceChallenge {
        code_verifier: code_verifier.to_string(),
        code_challenge: challenge,
        code_challenge_method: "S256",
        scope: POE_OAUTH_SCOPES,
        keychain_backend: keychain_label(),
    }
}

/// Generates an official read-only GGG OAuth 2.1 PKCE authorization URL.
pub fn build_authorization_request(
    client_id: &str,
    redirect_uri: &str,
) -> Result<AuthorizationRequest, String> {
    let cid = client_id.trim();
    if cid.is_empty() {
        return Err("Enter your GGG-approved OAuth client_id first.".into());
    }
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seed = format!("{}:{}:{}", std::process::id(), nanos, cid);
    let verifier = URL_SAFE_NO_PAD.encode(Sha256::digest(seed.as_bytes()));
    let state = hex::encode(&Sha256::digest(format!("state:{}", seed).as_bytes())[..8]);
    let pkce = build_pkce_challenge(&verifier);

    let authorize_url = format!(
        "{}?client_id={}&response_type=code&scope={}&state={}&redirect_uri={}&code_challenge={}&code_challenge_method=S256",
        POE_OAUTH_AUTHORIZE_URL,
        pct_encode(cid),
        pct_encode(pkce.scope),
        pct_encode(&state),
        pct_encode(redirect_uri),
        pct_encode(&pkce.code_challenge),
    );

    Ok(AuthorizationRequest {
        authorize_url,
        state,
        redirect_uri: redirect_uri.to_string(),
        scope: pkce.scope,
        code_challenge: pkce.code_challenge,
        keychain_backend: pkce.keychain_backend,
    })
}

#[derive(Default)]
struct OAuthInner {
    token: Option<StoredToken>,
    pending: bool,
    authorize_url: Option<String>,
    error: Option<String>,
    client_id: String,
}

#[derive(Clone)]
pub struct OAuthManager {
    inner: Arc<Mutex<OAuthInner>>,
    attempt_seq: Arc<AtomicU64>,
}

impl Default for OAuthManager {
    fn default() -> Self {
        Self::new()
    }
}

impl OAuthManager {
    pub fn new() -> Self {
        let loaded = if ACCOUNT_SIGN_IN { Self::load_token_from_disk() } else { None };
        let cid = loaded
            .as_ref()
            .map(|t| t.client_id.clone())
            .unwrap_or_default();
        Self {
            inner: Arc::new(Mutex::new(OAuthInner {
                token: loaded,
                pending: false,
                authorize_url: None,
                error: None,
                client_id: cid,
            })),
            attempt_seq: Arc::new(AtomicU64::new(0)),
        }
    }

    fn load_token_from_disk() -> Option<StoredToken> {
        let path = oauth_token_path();
        let raw = fs::read_to_string(path).ok()?;
        let tok: StoredToken = serde_json::from_str(&raw).ok()?;
        if tok.access_token.trim().is_empty() {
            return None;
        }
        Some(tok)
    }

    fn save_token_to_disk(tok: &StoredToken) {
        let path = oauth_token_path();
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string_pretty(tok) {
            let _ = fs::write(&path, json);
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
            }
        }
    }

    pub fn status(&self) -> OAuthSessionStatus {
        let g = self.inner.lock().unwrap();
        OAuthSessionStatus {
            available: ACCOUNT_SIGN_IN,
            authenticated: g.token.is_some(),
            pending: g.pending,
            authorize_url: g.authorize_url.clone(),
            error: g.error.clone(),
            client_id: g.client_id.clone(),
            expires_at: g.token.as_ref().map(|t| t.expires_at),
            last_character: g.token.as_ref().and_then(|t| t.last_character.clone()),
            last_league: g.token.as_ref().and_then(|t| t.last_league.clone()),
            keychain_backend: keychain_label(),
        }
    }

    pub fn logout(&self) -> OAuthSessionStatus {
        self.attempt_seq.fetch_add(1, Ordering::SeqCst);
        {
            let mut g = self.inner.lock().unwrap();
            g.token = None;
            g.pending = false;
            g.authorize_url = None;
            g.error = None;
        }
        let _ = fs::remove_file(oauth_token_path());
        self.status()
    }

    /// Starts a 1-click Path of Exile OAuth 2.1 PKCE login flow on `127.0.0.1:49082` (or 49083/49084),
    /// matching open-source Path of Building 2 (`PoEAPI.lua` + `LaunchServer.lua`).
    pub fn start_login(
        &self,
        custom_client_id: Option<&str>,
        open_system_browser: bool,
    ) -> Result<OAuthSessionStatus, String> {
        if !ACCOUNT_SIGN_IN {
            return Err(SIGN_IN_OFF.into());
        }
        let cid = custom_client_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or("Enter PathTune's own client ID first.")?
            .to_string();
        let scopes = POE_OAUTH_SCOPES;

        // Supersede any previous waiting listener first and give it 160ms to release port 49082
        let my_seq = self.attempt_seq.fetch_add(1, Ordering::SeqCst) + 1;
        std::thread::sleep(Duration::from_millis(160));

        let mut bound: Option<(TcpListener, u16)> = None;
        for port in [49082u16, 49083, 49084] {
            if let Ok(listener) = TcpListener::bind(("127.0.0.1", port)) {
                let _ = listener.set_nonblocking(true);
                bound = Some((listener, port));
                break;
            }
        }
        let (listener, port) = bound.ok_or_else(|| {
            "Could not open local OAuth callback port (49082-49084). Close classic Path of Building if it is currently mid-login and try again.".to_string()
        })?;

        let redirect_uri = format!("http://localhost:{}", port);
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let seed = format!("pathtune:{}:{}:{}:{}", std::process::id(), nanos, port, my_seq);
        let code_verifier = URL_SAFE_NO_PAD.encode(Sha256::digest(seed.as_bytes()));
        let code_challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(code_verifier.as_bytes()));
        let state = hex::encode(&Sha256::digest(format!("st:{}", seed).as_bytes())[..8]);

        let authorize_url = format!(
            "{}?client_id={}&response_type=code&scope={}&state={}&code_challenge={}&code_challenge_method=S256&redirect_uri={}",
            POE_OAUTH_AUTHORIZE_URL,
            pct_encode(&cid),
            pct_encode(scopes),
            pct_encode(&state),
            pct_encode(&code_challenge),
            pct_encode(&redirect_uri),
        );

        {
            let mut g = self.inner.lock().unwrap();
            g.pending = true;
            g.error = None;
            g.client_id = cid.clone();
            g.authorize_url = Some(authorize_url.clone());
        }

        if open_system_browser {
            open_url_in_os(&authorize_url);
        }

        let inner_ref = Arc::clone(&self.inner);
        let seq_ref = Arc::clone(&self.attempt_seq);
        let scopes_owned = scopes.to_string();

        std::thread::spawn(move || {
            let deadline = Instant::now() + Duration::from_secs(120);
            let mut auth_code: Option<String> = None;
            let mut callback_err: Option<String> = None;

            while Instant::now() < deadline {
                if seq_ref.load(Ordering::SeqCst) != my_seq {
                    return;
                }
                match listener.accept() {
                    Ok((mut stream, _addr)) => {
                        let _ = stream.set_nonblocking(false);
                        let _ = stream.set_read_timeout(Some(Duration::from_secs(4)));
                        let mut buf = [0u8; 4096];
                        let n = stream.read(&mut buf).unwrap_or(0);
                        if n == 0 {
                            continue;
                        }
                        let req = String::from_utf8_lossy(&buf[..n]);
                        let first_line = req.lines().next().unwrap_or("");
                        let mut parts = first_line.split_whitespace();
                        let method = parts.next().unwrap_or("");
                        let path = parts.next().unwrap_or("");
                        if method != "GET" {
                            continue;
                        }
                        if path.starts_with("/favicon") {
                            let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
                            continue;
                        }
                        let query = path.split_once('?').map(|x| x.1).unwrap_or("");
                        let mut got_code: Option<String> = None;
                        let mut got_state: Option<String> = None;
                        let mut got_err: Option<String> = None;
                        let mut got_err_desc: Option<String> = None;

                        for pair in query.split('&') {
                            if let Some((k, v)) = pair.split_once('=') {
                                let val = pct_decode(v);
                                match k {
                                    "code" => got_code = Some(val),
                                    "state" => got_state = Some(val),
                                    "error" => got_err = Some(val),
                                    "error_description" => got_err_desc = Some(val),
                                    _ => {}
                                }
                            }
                        }

                        if let Some(err_code) = got_err {
                            let msg = match got_err_desc {
                                Some(d) if !d.is_empty() => format!("{}: {}", err_code, d),
                                _ => err_code,
                            };
                            let html = oauth_callback_html(false, &msg);
                            let resp = format!(
                                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                                html.len(),
                                html
                            );
                            let _ = stream.write_all(resp.as_bytes());
                            callback_err = Some(msg);
                            break;
                        }

                        if let Some(c) = got_code {
                            if got_state.as_deref() != Some(state.as_str()) {
                                let msg = "OAuth state mismatch — please click Sign in again.";
                                let html = oauth_callback_html(false, msg);
                                let resp = format!(
                                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                                    html.len(),
                                    html
                                );
                                let _ = stream.write_all(resp.as_bytes());
                                callback_err = Some(msg.to_string());
                                break;
                            }
                            let html = oauth_callback_html(
                                true,
                                "Your Path of Exile 2 account is connected! Return to PathTune to pick your character.",
                            );
                            let resp = format!(
                                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                                html.len(),
                                html
                            );
                            let _ = stream.write_all(resp.as_bytes());
                            auth_code = Some(c);
                            break;
                        }

                        let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(150));
                    }
                    Err(_) => {
                        std::thread::sleep(Duration::from_millis(150));
                    }
                }
            }

            if seq_ref.load(Ordering::SeqCst) != my_seq {
                return;
            }

            if let Some(err) = callback_err {
                let mut g = inner_ref.lock().unwrap();
                g.pending = false;
                g.error = Some(err);
                return;
            }

            let Some(code) = auth_code else {
                let mut g = inner_ref.lock().unwrap();
                g.pending = false;
                g.error = Some("Timed out waiting for Path of Exile browser approval (2 minutes). Click Sign in to try again.".into());
                return;
            };

            // Exchange authorization code for access_token using PKCE verifier
            let form_body = format!(
                "client_id={}&grant_type=authorization_code&code={}&redirect_uri={}&scope={}&code_verifier={}",
                pct_encode(&cid),
                pct_encode(&code),
                pct_encode(&redirect_uri),
                pct_encode(&scopes_owned),
                pct_encode(&code_verifier),
            );

            match exchange_token_http(&form_body, &cid) {
                Ok(tok) => {
                    Self::save_token_to_disk(&tok);
                    let mut g = inner_ref.lock().unwrap();
                    g.token = Some(tok);
                    g.pending = false;
                    g.error = None;
                }
                Err(e) => {
                    let mut g = inner_ref.lock().unwrap();
                    g.pending = false;
                    g.error = Some(e);
                }
            }
        });

        Ok(self.status())
    }

    fn ensure_valid_access_token(&self) -> Result<String, String> {
        if !ACCOUNT_SIGN_IN {
            return Err(SIGN_IN_OFF.into());
        }
        let current = {
            let g = self.inner.lock().unwrap();
            g.token.clone()
        };
        let Some(tok) = current else {
            return Err("Not signed in to Path of Exile yet. Click 'Sign in with Path of Exile' first.".into());
        };

        let now = now_epoch_s();
        if tok.expires_at > now + 30 {
            return Ok(tok.access_token);
        }

        // Token expired — attempt refresh_token renewal
        if let Some(refresh) = tok.refresh_token.as_deref().filter(|s| !s.is_empty()) {
            let form_body = format!(
                "client_id={}&grant_type=refresh_token&refresh_token={}",
                pct_encode(&tok.client_id),
                pct_encode(refresh),
            );
            if let Ok(mut new_tok) = exchange_token_http(&form_body, &tok.client_id) {
                new_tok.last_character = tok.last_character.clone();
                Self::save_token_to_disk(&new_tok);
                let access = new_tok.access_token.clone();
                let mut g = self.inner.lock().unwrap();
                g.token = Some(new_tok);
                g.error = None;
                return Ok(access);
            }
        }

        self.logout();
        Err("Your Path of Exile session expired. Please click 'Sign in with Path of Exile' again.".into())
    }

    /// Lists all Path of Exile 2 characters on the signed-in account (`GET /character/poe2`).
    pub fn list_poe2_characters(&self) -> Result<Vec<PoeCharacterSummary>, String> {
        let access_token = self.ensure_valid_access_token()?;
        let url = format!("{}/character/poe2", POE_API_BASE_URL);
        let agent = ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(15))
            .user_agent(USER_AGENT)
            .build();

        let resp = match agent
            .get(&url)
            .set("Authorization", &format!("Bearer {}", access_token))
            .set("Accept", "application/json")
            .call()
        {
            Ok(r) => r,
            Err(ureq::Error::Status(401, _)) => {
                self.logout();
                return Err("Path of Exile session expired (401). Please sign in again.".into());
            }
            Err(ureq::Error::Status(403, _)) => {
                return Err("Your Path of Exile profile is set to Private (403). Uncheck 'Hide Characters' in your privacy settings on pathofexile.com.".into());
            }
            Err(ureq::Error::Status(429, _)) => {
                return Err("Path of Exile API rate limit reached (429). Wait a few seconds and try again.".into());
            }
            Err(e) => return Err(format!("Failed to fetch PoE 2 character list: {}", e)),
        };

        let body = resp
            .into_string()
            .map_err(|e| format!("Failed reading character list response: {}", e))?;

        #[derive(Deserialize)]
        struct CharListEnvelope {
            #[serde(default)]
            characters: Vec<PoeCharacterSummary>,
        }

        let mut env: CharListEnvelope = serde_json::from_str(&body)
            .map_err(|e| format!("Unexpected character list JSON from GGG API: {}", e))?;

        env.characters.sort_by(|a, b| {
            b.level
                .cmp(&a.level)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(env.characters)
    }

    /// Downloads full equipped items, jewels, passive tree, weapon sets, and skills JSON for a PoE 2 character.
    pub fn fetch_poe2_character_json(&self, character_name: &str) -> Result<String, String> {
        let cname = character_name.trim();
        if cname.is_empty() {
            return Err("Select a character name to import.".into());
        }
        let access_token = self.ensure_valid_access_token()?;
        let url = format!("{}/character/poe2/{}", POE_API_BASE_URL, pct_encode(cname));
        let agent = ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(20))
            .user_agent(USER_AGENT)
            .build();

        let resp = match agent
            .get(&url)
            .set("Authorization", &format!("Bearer {}", access_token))
            .set("Accept", "application/json")
            .call()
        {
            Ok(r) => r,
            Err(ureq::Error::Status(401, _)) => {
                self.logout();
                return Err("Path of Exile session expired (401). Please sign in again.".into());
            }
            Err(ureq::Error::Status(404, _)) => {
                return Err(format!("Character '{}' was not found on your PoE 2 account.", cname));
            }
            Err(ureq::Error::Status(429, _)) => {
                return Err("Path of Exile API rate limit reached (429). Wait a few seconds and try again.".into());
            }
            Err(e) => return Err(format!("Failed downloading character '{}': {}", cname, e)),
        };

        let body = resp
            .into_string()
            .map_err(|e| format!("Failed reading character JSON: {}", e))?;

        let parsed_league = serde_json::from_str::<serde_json::Value>(&body)
            .ok()
            .and_then(|v| {
                v.get("character")
                    .and_then(|c| c.get("league"))
                    .or_else(|| v.get("league"))
                    .and_then(|l| l.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
            });

        let updated_tok = {
            let mut g = self.inner.lock().unwrap();
            if let Some(ref mut tok) = g.token {
                tok.last_character = Some(cname.to_string());
                if parsed_league.is_some() {
                    tok.last_league = parsed_league;
                }
                Some(tok.clone())
            } else {
                None
            }
        };
        if let Some(tok) = updated_tok {
            Self::save_token_to_disk(&tok);
        }

        Ok(body)
    }
}

fn exchange_token_http(form_body: &str, client_id: &str) -> Result<StoredToken, String> {
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(15))
        .user_agent(USER_AGENT)
        .build();

    let resp = match agent
        .post(POE_OAUTH_TOKEN_URL)
        .set("Content-Type", "application/x-www-form-urlencoded")
        .set("Accept", "application/json")
        .send_string(form_body)
    {
        Ok(r) => r,
        Err(ureq::Error::Status(code, r)) => {
            let detail = r.into_string().unwrap_or_default();
            return Err(format!(
                "Path of Exile token exchange failed (HTTP {}): {}",
                code,
                detail.chars().take(200).collect::<String>()
            ));
        }
        Err(e) => return Err(format!("Network error exchanging OAuth token: {}", e)),
    };

    let text = resp
        .into_string()
        .map_err(|e| format!("Failed reading OAuth token response: {}", e))?;

    #[derive(Deserialize)]
    struct TokenResp {
        access_token: String,
        #[serde(default)]
        refresh_token: Option<String>,
        #[serde(default)]
        expires_in: Option<u64>,
    }

    let parsed: TokenResp = serde_json::from_str(&text)
        .map_err(|e| format!("Invalid OAuth token JSON: {}", e))?;

    let expires_at = now_epoch_s() + parsed.expires_in.unwrap_or(3600 * 10);
    Ok(StoredToken {
        client_id: client_id.to_string(),
        access_token: parsed.access_token,
        refresh_token: parsed.refresh_token,
        expires_at,
        last_character: None,
        last_league: None,
    })
}

fn oauth_callback_html(ok: bool, msg: &str) -> String {
    let title = if ok {
        "PathTune — Connected to Path of Exile 2"
    } else {
        "PathTune — Sign-In Issue"
    };
    let accent = if ok { "#1d6b47" } else { "#b83b2e" };
    let safe_msg = msg
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    format!(
        "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"UTF-8\"><title>{title}</title>\
        <style>body{{font-family:system-ui,-apple-system,sans-serif;background:#e4e7ec;color:#21252e;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}}\
        .card{{background:#f2f4f7;border:1px solid #cfd4dd;border-radius:12px;padding:28px 32px;max-width:420px;text-align:center;box-shadow:0 8px 24px rgba(0,0,0,0.08)}}\
        h1{{font-size:20px;color:{accent};margin:0 0 10px}}p{{font-size:14.5px;line-height:1.5;margin:0;color:#434a58}}</style></head>\
        <body><div class=\"card\"><h1>{title}</h1><p>{safe_msg}</p></div></body></html>"
    )
}

/// Strictly allowlists HTTPS URLs that PathTune is permitted to launch in the user's system browser.
pub fn is_allowed_external_url(url: &str) -> bool {
    let trimmed = url.trim();
    const ALLOWED_PREFIXES: &[&str] = &[
        "https://www.pathofexile.com/trade2/",
        "https://www.pathofexile.com/oauth/",
        "https://pobb.in/",
        "https://maxroll.gg/",
        "https://github.com/iKIRK8/pathtune/releases/",
        "https://github.com/iKIRK8/pathtune/issues/new/",
    ];
    ALLOWED_PREFIXES.iter().any(|p| trimmed.starts_with(p))
}

pub fn open_external_url(url: &str) -> Result<bool, String> {
    let trimmed = url.trim();
    if !is_allowed_external_url(trimmed) {
        return Err(format!("Blocked external URL outside allowlist: {}", trimmed));
    }
    Ok(open_url_in_os(trimmed))
}

fn open_url_in_os(url: &str) -> bool {
    #[cfg(target_os = "windows")]
    {
        // The normal Windows way. A hidden PowerShell window did this before, and virus scanners distrust that.
        #[link(name = "shell32")]
        extern "system" {
            fn ShellExecuteW(hwnd: isize, verb: *const u16, file: *const u16, args: *const u16, dir: *const u16, show: i32) -> isize;
        }
        let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
        let (verb, file) = (wide("open"), wide(url));
        // SAFETY: both strings end in a zero and outlive the call. The other pointers may be null.
        return unsafe { ShellExecuteW(0, verb.as_ptr(), file.as_ptr(), std::ptr::null(), std::ptr::null(), 1) } > 32;
    }
    #[cfg(target_os = "macos")]
    {
        return std::process::Command::new("open").arg(url).spawn().is_ok();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        // Only try xdg-open if a graphical DISPLAY/WAYLAND_DISPLAY is present
        if std::env::var_os("DISPLAY").is_some() || std::env::var_os("WAYLAND_DISPLAY").is_some() {
            return std::process::Command::new("xdg-open").arg(url).spawn().is_ok();
        }
        false
    }
}
