use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::Serialize;
use sha2::{Digest, Sha256};

/// Read-only GGG OAuth 2.1 PKCE scope requested for character gear/tree import.
/// PathTune never asks for write permissions or stores a client secret.
pub const POE_OAUTH_SCOPES: &str = "account:profile account:characters";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PkceChallenge {
    pub code_verifier: String,
    pub code_challenge: String,
    pub code_challenge_method: &'static str,
    pub scope: &'static str,
    pub keychain_backend: &'static str,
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
