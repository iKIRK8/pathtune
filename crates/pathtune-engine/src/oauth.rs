use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::Serialize;
use sha2::{Digest, Sha256};

/// Read-only GGG OAuth 2.1 PKCE scope requested for character gear/tree import.
/// PathTune never asks for write permissions or stores a client secret.
pub const POE_OAUTH_SCOPES: &str = "account:profile account:characters";

/// Official Path of Exile OAuth 2.1 authorization endpoint.
pub const POE_OAUTH_AUTHORIZE_URL: &str = "https://www.pathofexile.com/oauth/authorize";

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

/// Computes an RFC 7636 S256 PKCE code challenge from a caller-generated verifier.
pub fn build_pkce_challenge(code_verifier: &str) -> PkceChallenge {
    let digest = Sha256::digest(code_verifier.as_bytes());
    let challenge = URL_SAFE_NO_PAD.encode(digest);
    #[cfg(target_os = "windows")]
    let keychain_backend = "Windows Credential Manager";
    #[cfg(target_os = "macos")]
    let keychain_backend = "macOS Keychain";
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let keychain_backend = "Secret Service / Libsecret";

    PkceChallenge {
        code_verifier: code_verifier.to_string(),
        code_challenge: challenge,
        code_challenge_method: "S256",
        scope: POE_OAUTH_SCOPES,
        keychain_backend,
    }
}

/// Generates an official read-only GGG OAuth 2.1 PKCE authorization URL.
/// Requires a GGG-approved public `client_id` (registered at pathofexile.com/developer/docs).
pub fn build_authorization_request(client_id: &str, redirect_uri: &str) -> Result<AuthorizationRequest, String> {
    let cid = client_id.trim();
    if cid.is_empty() {
        return Err("Enter your GGG-approved OAuth client_id first.".into());
    }
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seed = format!("{}:{}:{}", std::process::id(), nanos, cid);
    let verifier = URL_SAFE_NO_PAD.encode(Sha256::digest(seed.as_bytes()));
    let state = hex::encode(&Sha256::digest(format!("state:{}", seed).as_bytes())[..12]);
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
