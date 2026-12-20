use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};

use serde::{Deserialize, Serialize};

use crate::error::{CoreError, CoreResult};
use crate::paths::AppPaths;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct SecretsFile {
    #[serde(default)]
    keys: BTreeMap<String, String>,
}

/// Safe public view of a stored secret (never exposes the full key).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SecretMask {
    pub id: String,
    pub is_set: bool,
    pub preview: String,
}

/// Isolated API key store persisted solely in `AppPaths::secrets_file()` (`secrets.json`),
/// kept strictly out of SQLite settings and export bundles.
#[derive(Clone)]
pub struct SecretsStore {
    file_path: PathBuf,
    inner: Arc<RwLock<BTreeMap<String, String>>>,
}

impl SecretsStore {
    pub fn open(paths: &AppPaths) -> CoreResult<Self> {
        paths.ensure_dirs()?;
        let file_path = paths.secrets_file();
        let keys = if file_path.exists() {
            let raw = std::fs::read_to_string(&file_path).map_err(|source| CoreError::Io {
                path: file_path.display().to_string(),
                source,
            })?;
            serde_json::from_str::<SecretsFile>(&raw)
                .map(|f| f.keys)
                .unwrap_or_default()
        } else {
            BTreeMap::new()
        };

        Ok(Self {
            file_path,
            inner: Arc::new(RwLock::new(keys)),
        })
    }

    pub fn get(&self, id: &str) -> Option<String> {
        let guard = self.inner.read().ok()?;
        guard.get(id).cloned()
    }

    pub fn set(&self, id: impl Into<String>, value: impl Into<String>) -> CoreResult<()> {
        let id = id.into();
        let value = value.into();
        let snapshot = {
            let mut guard = self
                .inner
                .write()
                .map_err(|_| CoreError::InvalidConfig("secrets lock poisoned".to_string()))?;
            if value.trim().is_empty() {
                guard.remove(&id);
            } else {
                guard.insert(id, value);
            }
            guard.clone()
        };
        self.persist(&snapshot)
    }

    pub fn delete(&self, id: &str) -> CoreResult<()> {
        let snapshot = {
            let mut guard = self
                .inner
                .write()
                .map_err(|_| CoreError::InvalidConfig("secrets lock poisoned".to_string()))?;
            guard.remove(id);
            guard.clone()
        };
        self.persist(&snapshot)
    }

    pub fn list_masked(&self) -> Vec<SecretMask> {
        let Ok(guard) = self.inner.read() else {
            return Vec::new();
        };
        guard
            .iter()
            .map(|(id, val)| SecretMask {
                id: id.clone(),
                is_set: !val.is_empty(),
                preview: mask_secret(val),
            })
            .collect()
    }

    fn persist(&self, keys: &BTreeMap<String, String>) -> CoreResult<()> {
        let payload = SecretsFile { keys: keys.clone() };
        let json = serde_json::to_string_pretty(&payload)
            .map_err(|e| CoreError::InvalidConfig(format!("failed to serialize secrets: {e}")))?;
        let tmp_path = self.file_path.with_extension("json.tmp");
        std::fs::write(&tmp_path, json).map_err(|source| CoreError::Io {
            path: tmp_path.display().to_string(),
            source,
        })?;
        std::fs::rename(&tmp_path, &self.file_path).map_err(|source| CoreError::Io {
            path: self.file_path.display().to_string(),
            source,
        })?;
        Ok(())
    }
}

pub fn mask_secret(secret: &str) -> String {
    let chars: Vec<char> = secret.chars().collect();
    if chars.is_empty() {
        return String::new();
    }
    if chars.len() <= 8 {
        return "••••••••".to_string();
    }
    let head: String = chars[..4].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}••••{tail}")
}

#[cfg(test)]
mod tests {
    use super::{SecretsStore, mask_secret};
    use crate::AppPaths;

    #[test]
    fn secrets_store_persists_and_masks() {
        let base = std::env::temp_dir().join(format!("rst_secrets_{}", uuid::Uuid::new_v4()));
        let paths = AppPaths::new(&base);
        let store = SecretsStore::open(&paths).expect("open secrets");
        store
            .set("openai_api_key", "sk-test-1234567890abcdef")
            .expect("save key");

        assert_eq!(
            store.get("openai_api_key").as_deref(),
            Some("sk-test-1234567890abcdef")
        );
        assert_eq!(mask_secret("sk-test-1234567890abcdef"), "sk-t••••cdef");

        let reopened = SecretsStore::open(&paths).expect("reopen");
        let masks = reopened.list_masked();
        assert_eq!(masks.len(), 1);
        assert_eq!(masks[0].preview, "sk-t••••cdef");

        let _ = std::fs::remove_dir_all(&base);
    }
}
