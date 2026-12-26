use base64::engine::general_purpose::{STANDARD, STANDARD_NO_PAD, URL_SAFE, URL_SAFE_NO_PAD};
use base64::Engine;
use flate2::read::{DeflateDecoder, ZlibDecoder};
use flate2::write::ZlibEncoder;
use flate2::Compression;
use std::io::{Read, Write};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum ShareCodeError {
    #[error("share code is empty")]
    Empty,
    #[error("invalid base64 encoding: {0}")]
    Base64(String),
    #[error("zlib decompression failed: {0}")]
    Inflate(String),
    #[error("zlib compression failed: {0}")]
    Deflate(String),
    #[error("decompressed XML is not valid UTF-8: {0}")]
    Utf8(#[from] std::string::FromUtf8Error),
}

/// Encodes a PoB 2 XML string into a classic PoB 2 share code:
/// zlib compress (default level) + URL-safe Base64 (`-` and `_`, standard `=` padding).
pub fn encode_share_code(xml: &str) -> Result<String, ShareCodeError> {
    if xml.trim().is_empty() {
        return Err(ShareCodeError::Empty);
    }
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
    encoder
        .write_all(xml.as_bytes())
        .map_err(|e| ShareCodeError::Deflate(e.to_string()))?;
    let compressed = encoder
        .finish()
        .map_err(|e| ShareCodeError::Deflate(e.to_string()))?;
    Ok(URL_SAFE.encode(compressed))
}

/// Decodes a classic PoB 2 share code back into raw XML.
/// Accepts whitespace/newlines, URL-safe or standard Base64, padded or unpadded,
/// and zlib or raw-deflate streams.
pub fn decode_share_code(code: &str) -> Result<String, ShareCodeError> {
    let cleaned: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    if cleaned.is_empty() {
        return Err(ShareCodeError::Empty);
    }

    let compressed = URL_SAFE
        .decode(&cleaned)
        .or_else(|_| URL_SAFE_NO_PAD.decode(&cleaned))
        .or_else(|_| STANDARD.decode(&cleaned))
        .or_else(|_| STANDARD_NO_PAD.decode(&cleaned))
        .map_err(|e| ShareCodeError::Base64(e.to_string()))?;

    let mut zlib_bytes = Vec::new();
    let mut zdec = ZlibDecoder::new(compressed.as_slice());
    if zdec.read_to_end(&mut zlib_bytes).is_ok() && !zlib_bytes.is_empty() {
        return Ok(String::from_utf8(zlib_bytes)?);
    }

    let mut raw_bytes = Vec::new();
    let mut ddec = DeflateDecoder::new(compressed.as_slice());
    ddec.read_to_end(&mut raw_bytes)
        .map_err(|e| ShareCodeError::Inflate(e.to_string()))?;
    Ok(String::from_utf8(raw_bytes)?)
}
