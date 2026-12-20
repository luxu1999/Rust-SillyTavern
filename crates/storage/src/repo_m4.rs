use std::collections::HashSet;
use std::path::Path;

use chrono::Utc;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use rst_core::AppPaths;

use crate::Storage;
use crate::error::StorageResult;

const LOCAL_EMBED_DIM: usize = 256;

fn fnv1a_64(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        hash ^= u64::from(b);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

fn is_cjk(c: char) -> bool {
    matches!(
        c as u32,
        0x4E00..=0x9FFF | 0x3400..=0x4DBF | 0x3040..=0x30FF | 0xAC00..=0xD7AF
    )
}

/// Offline, deterministic 256-dim L2-normalized embedding (word tokens + Latin trigrams + CJK unigrams/bigrams).
/// Works identically on Windows and Android with zero external models required.
pub fn embed_text_local(text: &str) -> Vec<f32> {
    let mut vec = vec![0.0_f32; LOCAL_EMBED_DIM];
    let lower = text.to_lowercase();

    let mut add_feat = |feat: &str, weight: f32| {
        let h = fnv1a_64(feat.as_bytes());
        let idx = (h as usize) % LOCAL_EMBED_DIM;
        let sign = if ((h >> 8) & 1) == 0 {
            1.0_f32
        } else {
            -1.0_f32
        };
        vec[idx] += sign * weight;
    };

    // 1. Word tokens + Latin char trigrams
    for token in lower.split(|c: char| !c.is_alphanumeric()) {
        if token.len() >= 2 {
            add_feat(token, 2.0);
            if token.is_ascii() && token.len() >= 3 {
                let bytes = token.as_bytes();
                for win in bytes.windows(3) {
                    if let Ok(s) = std::str::from_utf8(win) {
                        add_feat(s, 0.7);
                    }
                }
            }
        }
    }

    // 2. CJK unigrams & bigrams for high-recall Chinese/Japanese/Korean matching
    let cjk_chars: Vec<char> = lower.chars().filter(|&c| is_cjk(c)).collect();
    for &ch in &cjk_chars {
        let mut buf = [0_u8; 4];
        add_feat(ch.encode_utf8(&mut buf), 1.0);
    }
    for pair in cjk_chars.windows(2) {
        let bigram: String = pair.iter().collect();
        add_feat(&bigram, 2.5);
    }

    let norm: f32 = vec.iter().map(|v| v * v).sum::<f32>().sqrt();
    if norm > 1e-6 {
        for v in &mut vec {
            *v /= norm;
        }
    }
    vec
}

pub fn cosine_similarity(a: &[f32], b: &[f32]) -> f32 {
    if a.is_empty() || a.len() != b.len() {
        return 0.0;
    }
    let mut dot = 0.0_f32;
    let mut na = 0.0_f32;
    let mut nb = 0.0_f32;
    for (x, y) in a.iter().zip(b.iter()) {
        dot += x * y;
        na += x * x;
        nb += y * y;
    }
    let denom = na.sqrt() * nb.sqrt();
    if denom <= 1e-6 { 0.0 } else { dot / denom }
}

/// Splits long text into overlapping character chunks respecting UTF-8 boundaries.
pub fn chunk_text(text: &str, max_chars: usize, overlap: usize) -> Vec<String> {
    let clean = text.trim();
    if clean.is_empty() {
        return Vec::new();
    }
    let max_c = max_chars.max(64);
    let step = max_c.saturating_sub(overlap.min(max_c / 2)).max(32);
    let chars: Vec<char> = clean.chars().collect();
    if chars.len() <= max_c {
        return vec![clean.to_string()];
    }

    let mut out = Vec::new();
    let mut start = 0;
    while start < chars.len() {
        let end = (start + max_c).min(chars.len());
        let piece: String = chars[start..end].iter().collect();
        let trimmed = piece.trim();
        if !trimmed.is_empty() {
            out.push(trimmed.to_string());
        }
        if end >= chars.len() {
            break;
        }
        start += step;
    }
    out
}

#[derive(Debug, Clone)]
pub struct VectorChunkInput {
    pub source_id: String,
    pub chunk_index: i64,
    pub content: String,
    pub embedding: Vec<f32>,
    pub metadata: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VectorCollectionSummary {
    pub collection: String,
    pub chunk_count: i64,
    pub dim: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VectorSearchHit {
    pub id: String,
    pub collection: String,
    pub source_id: String,
    pub chunk_index: i64,
    pub content: String,
    pub score: f32,
    pub metadata: Value,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ChatStatsReport {
    pub scope: String,
    pub total_chats: i64,
    pub total_messages: i64,
    pub user_messages: i64,
    pub assistant_messages: i64,
    pub system_messages: i64,
    pub total_swipes: i64,
    pub total_chars: i64,
    pub cjk_chars: i64,
    pub total_words: i64,
    pub avg_assistant_chars: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct DataMaidReport {
    pub db_size_bytes: u64,
    pub orphan_thumbnails: Vec<String>,
    pub orphan_avatars: Vec<String>,
    pub backup_files: usize,
    pub backup_total_bytes: u64,
    pub gallery_files: usize,
    pub gallery_total_bytes: u64,
    pub vector_chunks: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct DataMaidCleanResult {
    pub deleted_thumbnails: usize,
    pub deleted_avatars: usize,
    pub deleted_backups: usize,
    pub freed_bytes: u64,
    pub vacuumed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalUserRecord {
    pub id: String,
    pub handle: String,
    pub display_name: String,
    pub is_admin: bool,
    pub created_at: i64,
}

fn hash_password(handle: &str, password: &str) -> String {
    if password.is_empty() {
        return String::new();
    }
    let salted = format!("rst-salt-v1:{handle}:{password}");
    let h1 = fnv1a_64(salted.as_bytes());
    let h2 = fnv1a_64(format!("{h1:016x}:{salted}").as_bytes());
    format!("{h1:016x}{h2:016x}")
}

fn dir_file_stats(dir: &Path) -> (usize, u64) {
    let mut count = 0usize;
    let mut bytes = 0u64;
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            if let Ok(meta) = entry.metadata() {
                if meta.is_file() {
                    count += 1;
                    bytes += meta.len();
                } else if meta.is_dir() {
                    let (sub_c, sub_b) = dir_file_stats(&entry.path());
                    count += sub_c;
                    bytes += sub_b;
                }
            }
        }
    }
    (count, bytes)
}

impl Storage {
    // -------------------------------------------------------------------------
    // M4-1: Vectors / RAG Store
    // -------------------------------------------------------------------------

    pub fn replace_vector_collection(
        &self,
        collection: &str,
        chunks: &[VectorChunkInput],
    ) -> StorageResult<usize> {
        let now = Utc::now().timestamp();
        self.with_conn(|conn| {
            conn.execute(
                "DELETE FROM vector_chunks WHERE collection = ?1",
                params![collection],
            )?;
            let mut stmt = conn.prepare(
                "INSERT INTO vector_chunks (id, collection, source_id, chunk_index, content, embedding_json, dim, metadata_json, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            )?;
            for ch in chunks {
                let id = uuid::Uuid::new_v4().to_string();
                let emb_json = serde_json::to_string(&ch.embedding)?;
                let meta_json = serde_json::to_string(&ch.metadata)?;
                stmt.execute(params![
                    &id,
                    collection,
                    &ch.source_id,
                    ch.chunk_index,
                    &ch.content,
                    &emb_json,
                    ch.embedding.len() as i64,
                    &meta_json,
                    now
                ])?;
            }
            Ok(chunks.len())
        })
    }

    pub fn append_vector_chunks(
        &self,
        collection: &str,
        chunks: &[VectorChunkInput],
    ) -> StorageResult<usize> {
        let now = Utc::now().timestamp();
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "INSERT INTO vector_chunks (id, collection, source_id, chunk_index, content, embedding_json, dim, metadata_json, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            )?;
            for ch in chunks {
                let id = uuid::Uuid::new_v4().to_string();
                let emb_json = serde_json::to_string(&ch.embedding)?;
                let meta_json = serde_json::to_string(&ch.metadata)?;
                stmt.execute(params![
                    &id,
                    collection,
                    &ch.source_id,
                    ch.chunk_index,
                    &ch.content,
                    &emb_json,
                    ch.embedding.len() as i64,
                    &meta_json,
                    now
                ])?;
            }
            Ok(chunks.len())
        })
    }

    pub fn list_vector_collections(&self) -> StorageResult<Vec<VectorCollectionSummary>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT collection, COUNT(*) AS cnt, MAX(dim) AS dim, MAX(created_at) AS ts
                 FROM vector_chunks
                 GROUP BY collection
                 ORDER BY ts DESC",
            )?;
            let rows = stmt.query_map([], |row| {
                Ok(VectorCollectionSummary {
                    collection: row.get(0)?,
                    chunk_count: row.get(1)?,
                    dim: row.get(2)?,
                    updated_at: row.get(3)?,
                })
            })?;
            let mut out = Vec::new();
            for r in rows {
                out.push(r?);
            }
            Ok(out)
        })
    }

    pub fn delete_vector_collection(&self, collection: &str) -> StorageResult<usize> {
        self.with_conn(|conn| {
            let deleted = conn.execute(
                "DELETE FROM vector_chunks WHERE collection = ?1",
                params![collection],
            )?;
            Ok(deleted)
        })
    }

    pub fn query_vectors(
        &self,
        collections: &[String],
        query_embedding: &[f32],
        top_k: usize,
        min_score: f32,
    ) -> StorageResult<Vec<VectorSearchHit>> {
        let filter_set: Option<HashSet<&str>> = if collections.is_empty() {
            None
        } else {
            Some(collections.iter().map(String::as_str).collect())
        };
        let target_dim = query_embedding.len() as i64;

        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, collection, source_id, chunk_index, content, embedding_json, metadata_json
                 FROM vector_chunks
                 WHERE dim = ?1",
            )?;
            let rows = stmt.query_map(params![target_dim], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, i64>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, String>(5)?,
                    row.get::<_, String>(6)?,
                ))
            })?;

            let mut hits = Vec::new();
            for row in rows {
                let (id, collection, source_id, chunk_index, content, emb_raw, meta_raw) = row?;
                if let Some(ref allowed) = filter_set
                    && !allowed.contains(collection.as_str())
                {
                    continue;
                }
                let emb: Vec<f32> = serde_json::from_str(&emb_raw).unwrap_or_default();
                let score = cosine_similarity(query_embedding, &emb);
                if score >= min_score {
                    let metadata: Value = serde_json::from_str(&meta_raw).unwrap_or(Value::Null);
                    hits.push(VectorSearchHit {
                        id,
                        collection,
                        source_id,
                        chunk_index,
                        content,
                        score,
                        metadata,
                    });
                }
            }

            hits.sort_by(|a, b| {
                b.score
                    .partial_cmp(&a.score)
                    .unwrap_or(std::cmp::Ordering::Equal)
            });
            hits.truncate(top_k.max(1));
            Ok(hits)
        })
    }

    // -------------------------------------------------------------------------
    // M4-4: Chat & Global Stats
    // -------------------------------------------------------------------------

    pub fn compute_stats(&self, chat_id: Option<&str>) -> StorageResult<ChatStatsReport> {
        self.with_conn(|conn| {
            let mut report = ChatStatsReport {
                scope: chat_id.unwrap_or("global").to_string(),
                ..Default::default()
            };

            report.total_chats = if chat_id.is_some() {
                1
            } else {
                conn.query_row("SELECT COUNT(*) FROM chats", [], |r| r.get(0))?
            };

            let sql = if chat_id.is_some() {
                "SELECT role, content, swipes_json FROM messages WHERE chat_id = ?1"
            } else {
                "SELECT role, content, swipes_json FROM messages"
            };
            let mut stmt = conn.prepare(sql)?;

            let mut assistant_chars: i64 = 0;
            let mut process = |role: String, content: String, swipes_raw: String| {
                report.total_messages += 1;
                let char_len = content.chars().count() as i64;
                let cjk_len = content.chars().filter(|&c| is_cjk(c)).count() as i64;
                let words = content.split_whitespace().count() as i64;
                report.total_chars += char_len;
                report.cjk_chars += cjk_len;
                report.total_words += words;

                let swipes: Vec<String> = serde_json::from_str(&swipes_raw).unwrap_or_default();
                report.total_swipes += swipes.len().max(1) as i64;

                match role.as_str() {
                    "user" => report.user_messages += 1,
                    "system" => report.system_messages += 1,
                    _ => {
                        report.assistant_messages += 1;
                        assistant_chars += char_len;
                    }
                }
            };

            if let Some(cid) = chat_id {
                let rows = stmt.query_map(params![cid], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                    ))
                })?;
                for r in rows {
                    let (role, content, swipes) = r?;
                    process(role, content, swipes);
                }
            } else {
                let rows = stmt.query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                    ))
                })?;
                for r in rows {
                    let (role, content, swipes) = r?;
                    process(role, content, swipes);
                }
            }

            if report.assistant_messages > 0 {
                report.avg_assistant_chars = assistant_chars / report.assistant_messages;
            }
            Ok(report)
        })
    }

    // -------------------------------------------------------------------------
    // M4-5: Data Maid Storage Scanner & Cleaner
    // -------------------------------------------------------------------------

    pub fn scan_data_maid(&self, paths: &AppPaths) -> StorageResult<DataMaidReport> {
        let mut referenced_avatars = HashSet::<String>::new();
        let vector_chunks: i64 = self.with_conn(|conn| {
            let mut stmt =
                conn.prepare("SELECT avatar_file FROM characters WHERE avatar_file != ''")?;
            let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
            for r in rows {
                referenced_avatars.insert(r?);
            }
            let mut p_stmt =
                conn.prepare("SELECT avatar_file FROM personas WHERE avatar_file != ''")?;
            let p_rows = p_stmt.query_map([], |r| r.get::<_, String>(0))?;
            for r in p_rows {
                referenced_avatars.insert(r?);
            }
            let vc: i64 = conn
                .query_row("SELECT COUNT(*) FROM vector_chunks", [], |r| r.get(0))
                .unwrap_or(0);
            Ok(vc)
        })?;

        let find_orphans = |dir: &Path| -> Vec<String> {
            let mut orphans = Vec::new();
            if let Ok(entries) = std::fs::read_dir(dir) {
                for entry in entries.flatten() {
                    if entry.metadata().map(|m| m.is_file()).unwrap_or(false) {
                        let name = entry.file_name().to_string_lossy().into_owned();
                        if !referenced_avatars.contains(&name) {
                            orphans.push(name);
                        }
                    }
                }
            }
            orphans.sort();
            orphans
        };

        let db_size_bytes = std::fs::metadata(paths.database_file())
            .map(|m| m.len())
            .unwrap_or(0);
        let (backup_files, backup_total_bytes) = dir_file_stats(&paths.backups_dir());
        let (gallery_files, gallery_total_bytes) = dir_file_stats(&paths.gallery_dir());

        Ok(DataMaidReport {
            db_size_bytes,
            orphan_thumbnails: find_orphans(&paths.thumbnails_dir()),
            orphan_avatars: find_orphans(&paths.avatars_dir()),
            backup_files,
            backup_total_bytes,
            gallery_files,
            gallery_total_bytes,
            vector_chunks,
        })
    }

    pub fn clean_data_maid(
        &self,
        paths: &AppPaths,
        clean_thumbnails: bool,
        clean_avatars: bool,
        clean_old_backups: bool,
        vacuum_db: bool,
    ) -> StorageResult<DataMaidCleanResult> {
        let report = self.scan_data_maid(paths)?;
        let mut result = DataMaidCleanResult::default();

        if clean_thumbnails {
            for fname in &report.orphan_thumbnails {
                let p = paths.thumbnails_dir().join(fname);
                if let Ok(meta) = std::fs::metadata(&p)
                    && std::fs::remove_file(&p).is_ok()
                {
                    result.deleted_thumbnails += 1;
                    result.freed_bytes += meta.len();
                }
            }
        }

        if clean_avatars {
            for fname in &report.orphan_avatars {
                let p = paths.avatars_dir().join(fname);
                if let Ok(meta) = std::fs::metadata(&p)
                    && std::fs::remove_file(&p).is_ok()
                {
                    result.deleted_avatars += 1;
                    result.freed_bytes += meta.len();
                }
            }
        }

        if clean_old_backups {
            // Keep the 5 newest backups, delete older ones
            if let Ok(entries) = std::fs::read_dir(paths.backups_dir()) {
                let mut files: Vec<(std::path::PathBuf, u64, std::time::SystemTime)> = entries
                    .flatten()
                    .filter_map(|e| {
                        let m = e.metadata().ok()?;
                        if !m.is_file() {
                            return None;
                        }
                        let ts = m.modified().unwrap_or(std::time::UNIX_EPOCH);
                        Some((e.path(), m.len(), ts))
                    })
                    .collect();
                files.sort_by_key(|f| std::cmp::Reverse(f.2));
                for (path, len, _) in files.into_iter().skip(5) {
                    if std::fs::remove_file(&path).is_ok() {
                        result.deleted_backups += 1;
                        result.freed_bytes += len;
                    }
                }
            }
        }

        if vacuum_db {
            self.with_conn(|conn| {
                conn.execute_batch("VACUUM;")?;
                Ok(())
            })?;
            result.vacuumed = true;
        }

        Ok(result)
    }

    // -------------------------------------------------------------------------
    // M4-5: Local Multi-User Accounts
    // -------------------------------------------------------------------------

    pub fn list_users(&self) -> StorageResult<Vec<LocalUserRecord>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, handle, display_name, is_admin, created_at
                 FROM users ORDER BY is_admin DESC, created_at ASC",
            )?;
            let rows = stmt.query_map([], |row| {
                Ok(LocalUserRecord {
                    id: row.get(0)?,
                    handle: row.get(1)?,
                    display_name: row.get(2)?,
                    is_admin: row.get::<_, i64>(3)? != 0,
                    created_at: row.get(4)?,
                })
            })?;
            let mut out = Vec::new();
            for r in rows {
                out.push(r?);
            }
            Ok(out)
        })
    }

    pub fn create_user(
        &self,
        handle: &str,
        display_name: &str,
        password: &str,
        is_admin: bool,
    ) -> StorageResult<LocalUserRecord> {
        let clean_handle = handle.trim().to_ascii_lowercase();
        let clean_name = if display_name.trim().is_empty() {
            clean_handle.clone()
        } else {
            display_name.trim().to_string()
        };
        let id = uuid::Uuid::new_v4().to_string();
        let now = Utc::now().timestamp();
        let pw_hash = hash_password(&clean_handle, password);

        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO users (id, handle, display_name, password_hash, is_admin, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    &id,
                    &clean_handle,
                    &clean_name,
                    &pw_hash,
                    i64::from(is_admin),
                    now
                ],
            )?;
            Ok(LocalUserRecord {
                id,
                handle: clean_handle,
                display_name: clean_name,
                is_admin,
                created_at: now,
            })
        })
    }

    pub fn delete_user(&self, id: &str) -> StorageResult<bool> {
        self.with_conn(|conn| {
            let changed = conn.execute("DELETE FROM users WHERE id = ?1", params![id])?;
            Ok(changed > 0)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_vector_store_recalls_cjk_and_english_semantically() {
        let storage = Storage::open_in_memory().expect("db");
        let docs = [
            "璃月港的海灯节每年都会放飞成千上万盏霄灯。",
            "蒙德城以风车和自由之神温迪闻名提瓦特大陆。",
            "Starlight iron blades require dragonfire to forge properly.",
        ];
        let chunks: Vec<VectorChunkInput> = docs
            .iter()
            .enumerate()
            .map(|(i, text)| VectorChunkInput {
                source_id: format!("doc-{i}"),
                chunk_index: i as i64,
                content: (*text).to_string(),
                embedding: embed_text_local(text),
                metadata: serde_json::json!({ "idx": i }),
            })
            .collect();
        storage
            .replace_vector_collection("databank", &chunks)
            .expect("insert vectors");

        let q_zh = embed_text_local("璃月海灯节放飞霄灯");
        let hits_zh = storage
            .query_vectors(&["databank".to_string()], &q_zh, 2, 0.1)
            .expect("query zh");
        assert!(!hits_zh.is_empty());
        assert!(hits_zh[0].content.contains("璃月港"));

        let q_en = embed_text_local("forging starlight iron blade");
        let hits_en = storage
            .query_vectors(&["databank".to_string()], &q_en, 2, 0.1)
            .expect("query en");
        assert!(!hits_en.is_empty());
        assert!(hits_en[0].content.contains("Starlight iron"));
    }
}
