use lru::LruCache;
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::num::NonZeroUsize;
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheStats {
    pub capacity: usize,
    pub len: usize,
    pub hits: u64,
    pub misses: u64,
    pub last_hit_us: u64,
}

struct Inner {
    lru: LruCache<String, Value>,
    hits: u64,
    misses: u64,
    last_hit_us: u64,
}

/// Bounded LRU calculation cache keyed by (build_rev, op, canonical payload)
/// so repeat item hover checks and passive tree hover previews return in <1ms.
pub struct CalcCache {
    capacity: usize,
    inner: Mutex<Inner>,
}

impl CalcCache {
    pub fn new(capacity: usize) -> Self {
        let cap = capacity.max(16);
        Self {
            capacity: cap,
            inner: Mutex::new(Inner {
                lru: LruCache::new(NonZeroUsize::new(cap).unwrap()),
                hits: 0,
                misses: 0,
                last_hit_us: 0,
            }),
        }
    }

    pub fn key(build_rev: u64, op: &str, canonical_payload: &str) -> String {
        let mut hasher = Sha256::new();
        hasher.update(build_rev.to_le_bytes());
        hasher.update(b":");
        hasher.update(op.as_bytes());
        hasher.update(b":");
        hasher.update(canonical_payload.as_bytes());
        hex::encode(hasher.finalize())
    }

    pub fn get(&self, key: &str) -> Option<(Value, u64)> {
        let t0 = std::time::Instant::now();
        let mut guard = self.inner.lock().ok()?;
        let found = guard.lru.get(key).cloned();
        let elapsed_us = t0.elapsed().as_micros() as u64;
        if let Some(val) = found {
            guard.hits += 1;
            guard.last_hit_us = elapsed_us;
            Some((val, elapsed_us))
        } else {
            guard.misses += 1;
            None
        }
    }

    pub fn insert(&self, key: String, value: Value) {
        if let Ok(mut guard) = self.inner.lock() {
            guard.lru.put(key, value);
        }
    }

    pub fn stats(&self) -> CacheStats {
        let guard = self.inner.lock().unwrap();
        CacheStats {
            capacity: self.capacity,
            len: guard.lru.len(),
            hits: guard.hits,
            misses: guard.misses,
            last_hit_us: guard.last_hit_us,
        }
    }
}
