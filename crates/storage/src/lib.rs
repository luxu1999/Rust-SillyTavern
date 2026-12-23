//! SQLite (WAL + FTS5) persistence and schema migration engine.
#![forbid(unsafe_code)]

pub mod error;
pub mod migrations;
pub mod repo;
pub mod repo_m2;
pub mod repo_m3;
pub mod repo_m4;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use rusqlite::Connection;
use tracing::info;

use rst_core::AppPaths;

pub use error::{StorageError, StorageResult};
pub use repo::{
    SearchHit, StoredCharacter, StoredCharacterSummary, StoredChatDetail, StoredChatSummary,
    StoredMessage, StoredPreset, StoredPresetSummary, StoredWorldbook, StoredWorldbookSummary,
};
pub use repo_m2::{
    ConnectionProfile, QuickReplyItem, QuickReplySet, StoredRegexScript, StoredTheme,
    flatten_vars_to_strings,
};
pub use repo_m3::{ChatSummaryData, StoredGroup};
pub use repo_m4::{
    ChatStatsReport, DataMaidCleanResult, DataMaidReport, LocalUserRecord, VectorChunkInput,
    VectorCollectionSummary, VectorSearchHit, chunk_text, cosine_similarity, embed_text_local,
};

/// Thread-safe handle to the local SQLite database.
#[derive(Clone)]
pub struct Storage {
    db_path: PathBuf,
    conn: Arc<Mutex<Connection>>,
}

/// Summary returned by storage health & schema checks.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
pub struct StorageHealth {
    pub journal_mode: String,
    pub foreign_keys_enabled: bool,
    pub fts5_available: bool,
    pub schema_version: u32,
}

impl Storage {
    /// Opens (or creates) the SQLite database under `paths.database_file()`,
    /// configures WAL & foreign keys, and executes pending schema migrations.
    pub fn open(paths: &AppPaths) -> StorageResult<Self> {
        paths.ensure_dirs()?;
        let db_path = paths.database_file();
        let conn = Connection::open(&db_path)?;
        Self::configure_and_migrate(conn, db_path)
    }

    /// Opens an in-memory SQLite database (useful for unit tests).
    pub fn open_in_memory() -> StorageResult<Self> {
        let conn = Connection::open_in_memory()?;
        Self::configure_and_migrate(conn, PathBuf::from(":memory:"))
    }

    fn configure_and_migrate(mut conn: Connection, db_path: PathBuf) -> StorageResult<Self> {
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.pragma_update(None, "busy_timeout", 5000_i64)?;

        let applied = migrations::apply_all(&mut conn)?;
        info!(
            db_path = %db_path.display(),
            schema_version = applied,
            "SQLite storage initialized"
        );

        Ok(Self {
            db_path,
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    pub fn db_path(&self) -> &Path {
        &self.db_path
    }

    /// Runs a read/write closure against the underlying SQLite connection.
    pub fn with_conn<T, F>(&self, f: F) -> StorageResult<T>
    where
        F: FnOnce(&Connection) -> StorageResult<T>,
    {
        let guard = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        f(&guard)
    }

    /// Inspects active SQLite pragmas, FTS5 availability, and applied migration version.
    pub fn health(&self) -> StorageResult<StorageHealth> {
        self.with_conn(|conn| {
            let journal_mode: String =
                conn.pragma_query_value(None, "journal_mode", |row| row.get(0))?;
            let fk_int: i64 =
                conn.pragma_query_value(None, "foreign_keys", |row| row.get(0))?;
            let schema_version = migrations::current_version(conn)?;
            let fts5_available: bool = conn
                .query_row(
                    "SELECT count(*) > 0 FROM pragma_compile_options WHERE compile_options LIKE 'ENABLE_FTS5%'",
                    [],
                    |row| row.get(0),
                )
                .unwrap_or(false);

            Ok(StorageHealth {
                journal_mode,
                foreign_keys_enabled: fk_int != 0,
                fts5_available,
                schema_version,
            })
        })
    }
}

#[cfg(test)]
mod tests {
    use super::Storage;
    use rst_core::AppPaths;

    #[test]
    fn open_file_db_sets_wal_fk_fts5_and_migrations() {
        let base = std::env::temp_dir().join(format!("rst_storage_test_{}", uuid::Uuid::new_v4()));
        let paths = AppPaths::new(&base);

        let storage = Storage::open(&paths).expect("should open and migrate SQLite db");
        let health = storage.health().expect("health check should succeed");

        assert_eq!(health.journal_mode.to_lowercase(), "wal");
        assert!(health.foreign_keys_enabled);
        assert!(health.fts5_available);
        assert_eq!(health.schema_version, crate::migrations::LATEST_VERSION);

        // Re-opening must be idempotent.
        drop(storage);
        let reopened = Storage::open(&paths).expect("re-opening should succeed idempotently");
        let health2 = reopened.health().expect("health check 2 should succeed");
        assert_eq!(health2.schema_version, crate::migrations::LATEST_VERSION);

        drop(reopened);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn fts5_message_search_works() {
        let storage = Storage::open_in_memory().expect("in-memory db should open");
        storage
            .with_conn(|conn| {
                conn.execute(
                    "INSERT INTO characters (id, name, avatar_file, spec_version, raw_json, created_at, updated_at)
                     VALUES ('char-1', 'Alice', 'alice.png', 'v2', '{}', 0, 0)",
                    [],
                )?;
                conn.execute(
                    "INSERT INTO chats (id, character_id, title, created_at, updated_at)
                     VALUES ('chat-1', 'char-1', 'First Adventure', 0, 0)",
                    [],
                )?;
                conn.execute(
                    "INSERT INTO messages (chat_id, mes_index, role, name, content, swipes_json, swipe_id, extra_json, created_at, updated_at)
                     VALUES ('chat-1', 0, 'assistant', 'Alice', 'Welcome to Rust SillyTavern tavern world!', '[]', 0, '{}', 0, 0)",
                    [],
                )?;

                let matched: i64 = conn.query_row(
                    "SELECT count(*) FROM messages_fts WHERE messages_fts MATCH 'SillyTavern'",
                    [],
                    |row| row.get(0),
                )?;
                assert_eq!(matched, 1);
                Ok(())
            })
            .expect("FTS5 trigger and search should succeed");
    }

    #[test]
    fn per_swipe_reasoning_is_isolated_across_swipes_and_jsonl_export() {
        let storage = Storage::open_in_memory().expect("in-memory db should open");
        let chat = storage
            .create_chat(
                None,
                "Swipe Reasoning Test",
                "Player",
                "Heroine",
                vec!["Opening greeting without reasoning".to_string()],
            )
            .expect("create chat");
        let greeting_id = chat.messages[0].id;
        assert_eq!(chat.messages[0].reasoning, None);

        // Append reply #2 with reasoning R1
        let _u1 = storage
            .append_message(&chat.id, "user", "Player", "Hello", None)
            .expect("append user");
        let a2 = storage
            .append_message(
                &chat.id,
                "assistant",
                "Heroine",
                "Reply v1",
                Some("Thinking for v1".to_string()),
            )
            .expect("append assistant");
        assert_eq!(a2.reasoning.as_deref(), Some("Thinking for v1"));

        // Push swipe v2 with reasoning R2
        let pushed_v2 = storage
            .update_message(
                a2.id,
                None,
                Some(Some("Thinking for v2".to_string())),
                None,
                None,
                Some("Reply v2".to_string()),
            )
            .expect("push v2")
            .expect("msg exists");
        assert_eq!(pushed_v2.swipe_id, 1);
        assert_eq!(pushed_v2.content, "Reply v2");
        assert_eq!(pushed_v2.reasoning.as_deref(), Some("Thinking for v2"));

        // Push swipe v3 with NO reasoning (None) — must NOT inherit R2!
        let pushed_v3 = storage
            .update_message(
                a2.id,
                None,
                Some(None),
                None,
                None,
                Some("Reply v3".to_string()),
            )
            .expect("push v3")
            .expect("msg exists");
        assert_eq!(pushed_v3.swipe_id, 2);
        assert_eq!(pushed_v3.content, "Reply v3");
        assert_eq!(pushed_v3.reasoning, None);

        // Switch back to swipe 0 -> must restore R1 exactly
        let back_v1 = storage
            .update_message(a2.id, None, None, None, Some(0), None)
            .expect("switch to v1")
            .expect("msg exists");
        assert_eq!(back_v1.content, "Reply v1");
        assert_eq!(back_v1.reasoning.as_deref(), Some("Thinking for v1"));

        // Switch to swipe 1 -> must restore R2 exactly
        let back_v2 = storage
            .update_message(a2.id, None, None, None, Some(1), None)
            .expect("switch to v2")
            .expect("msg exists");
        assert_eq!(back_v2.content, "Reply v2");
        assert_eq!(back_v2.reasoning.as_deref(), Some("Thinking for v2"));

        // Switch to swipe 2 -> must restore None
        let back_v3 = storage
            .update_message(a2.id, None, None, None, Some(2), None)
            .expect("switch to v3")
            .expect("msg exists");
        assert_eq!(back_v3.content, "Reply v3");
        assert_eq!(back_v3.reasoning, None);

        // Greeting #0 remains untouched with no reasoning
        let exported = storage
            .export_parsed_chat(&chat.id)
            .expect("export")
            .expect("chat exists");
        assert_eq!(exported.messages[0].reasoning_text(), None);
        assert_eq!(
            exported.messages[2]
                .swipe_info
                .as_ref()
                .map(Vec::len),
            Some(3)
        );
        assert!(greeting_id > 0);
    }
}
