use chrono::Utc;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use rst_assets::{ChatHeader, RegexScript, ThemePreset};

use crate::Storage;
use crate::error::{StorageError, StorageResult};
use crate::repo::StoredChatDetail;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredRegexScript {
    pub id: String,
    pub name: String,
    pub scope: String,
    pub sort_order: i64,
    pub script: RegexScript,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredTheme {
    pub id: String,
    pub name: String,
    pub theme: ThemePreset,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuickReplyItem {
    pub id: String,
    pub label: String,
    pub message: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub execute_on_startup: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuickReplySet {
    pub id: String,
    pub name: String,
    #[serde(default = "default_global")]
    pub scope: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub items: Vec<QuickReplyItem>,
}

fn default_global() -> String {
    "global".to_string()
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectionProfile {
    pub id: String,
    pub name: String,
    pub provider: String,
    pub base_url: String,
    pub model: String,
    #[serde(default)]
    pub secret_id: Option<String>,
    #[serde(default)]
    pub preset_id: Option<String>,
}

impl Storage {
    // -------------------------------------------------------------------------
    // Regex Scripts (Global / Scoped)
    // -------------------------------------------------------------------------

    pub fn list_regex_scripts(&self) -> StorageResult<Vec<StoredRegexScript>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, name, scope, raw_json, sort_order, created_at, updated_at
                 FROM regex_scripts ORDER BY sort_order ASC, created_at ASC",
            )?;
            let rows = stmt.query_map([], |row| {
                let raw: String = row.get(3)?;
                let script: RegexScript = serde_json::from_str(&raw).unwrap_or_default();
                Ok(StoredRegexScript {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    scope: row.get(2)?,
                    sort_order: row.get(4)?,
                    script,
                    created_at: row.get(5)?,
                    updated_at: row.get(6)?,
                })
            })?;
            let mut out = Vec::new();
            for r in rows {
                out.push(r?);
            }
            Ok(out)
        })
    }

    pub fn upsert_regex_script(
        &self,
        id: Option<String>,
        scope: &str,
        sort_order: Option<i64>,
        mut script: RegexScript,
    ) -> StorageResult<StoredRegexScript> {
        let id = id
            .filter(|s| !s.trim().is_empty())
            .or_else(|| {
                if script.id.trim().is_empty() {
                    None
                } else {
                    Some(script.id.clone())
                }
            })
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        script.id = id.clone();
        let name = if script.script_name.trim().is_empty() {
            "Unnamed Regex".to_string()
        } else {
            script.script_name.clone()
        };
        let now = Utc::now().timestamp();
        let raw_json = serde_json::to_string(&script)?;

        self.with_conn(|conn| {
            let existing: Option<(i64, i64)> = conn
                .query_row(
                    "SELECT created_at, sort_order FROM regex_scripts WHERE id = ?1",
                    params![&id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .optional()?;
            let (created_at, order) = match existing {
                Some((c, o)) => (c, sort_order.unwrap_or(o)),
                None => (now, sort_order.unwrap_or(0)),
            };

            conn.execute(
                "INSERT INTO regex_scripts (id, name, scope, raw_json, sort_order, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    scope = excluded.scope,
                    raw_json = excluded.raw_json,
                    sort_order = excluded.sort_order,
                    updated_at = excluded.updated_at",
                params![&id, &name, scope, &raw_json, order, created_at, now],
            )?;

            Ok(StoredRegexScript {
                id,
                name,
                scope: scope.to_string(),
                sort_order: order,
                script,
                created_at,
                updated_at: now,
            })
        })
    }

    pub fn delete_regex_script(&self, id: &str) -> StorageResult<bool> {
        self.with_conn(|conn| {
            let changed = conn.execute("DELETE FROM regex_scripts WHERE id = ?1", params![id])?;
            Ok(changed > 0)
        })
    }

    // -------------------------------------------------------------------------
    // Themes
    // -------------------------------------------------------------------------

    pub fn list_themes(&self) -> StorageResult<Vec<StoredTheme>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, name, raw_json, created_at, updated_at
                 FROM themes ORDER BY updated_at DESC, name COLLATE NOCASE ASC",
            )?;
            let rows = stmt.query_map([], |row| {
                let raw: String = row.get(2)?;
                let theme: ThemePreset = serde_json::from_str(&raw).unwrap_or_default();
                Ok(StoredTheme {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    theme,
                    created_at: row.get(3)?,
                    updated_at: row.get(4)?,
                })
            })?;
            let mut out = Vec::new();
            for r in rows {
                out.push(r?);
            }
            Ok(out)
        })
    }

    pub fn upsert_theme(
        &self,
        id: Option<String>,
        name: &str,
        theme: &ThemePreset,
    ) -> StorageResult<StoredTheme> {
        let id = id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let display_name = if !name.trim().is_empty() {
            name.trim().to_string()
        } else if !theme.name.trim().is_empty() {
            theme.name.trim().to_string()
        } else {
            "Untitled Theme".to_string()
        };
        let now = Utc::now().timestamp();
        let raw_json = serde_json::to_string(theme)?;

        self.with_conn(|conn| {
            let created_at: i64 = conn
                .query_row(
                    "SELECT created_at FROM themes WHERE id = ?1",
                    params![&id],
                    |row| row.get(0),
                )
                .optional()?
                .unwrap_or(now);
            conn.execute(
                "INSERT INTO themes (id, name, raw_json, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    raw_json = excluded.raw_json,
                    updated_at = excluded.updated_at",
                params![&id, &display_name, &raw_json, created_at, now],
            )?;
            Ok(StoredTheme {
                id,
                name: display_name,
                theme: theme.clone(),
                created_at,
                updated_at: now,
            })
        })
    }

    pub fn delete_theme(&self, id: &str) -> StorageResult<bool> {
        self.with_conn(|conn| {
            let changed = conn.execute("DELETE FROM themes WHERE id = ?1", params![id])?;
            Ok(changed > 0)
        })
    }

    // -------------------------------------------------------------------------
    // Global & Chat-Local Variables (with nested dot-path support)
    // -------------------------------------------------------------------------

    pub fn get_global_variables(&self) -> StorageResult<Map<String, Value>> {
        self.with_conn(|conn| {
            let mut stmt =
                conn.prepare("SELECT key, value_json FROM variables_global ORDER BY key")?;
            let rows = stmt.query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?;
            let mut out = Map::new();
            for row in rows {
                let (k, raw) = row?;
                if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                    out.insert(k, v);
                }
            }
            Ok(out)
        })
    }

    pub fn replace_global_variables(&self, vars: &Map<String, Value>) -> StorageResult<()> {
        let now = Utc::now().timestamp();
        let mut guard = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = guard.transaction()?;
        tx.execute("DELETE FROM variables_global", [])?;
        {
            let mut stmt = tx.prepare(
                "INSERT INTO variables_global (key, value_json, updated_at) VALUES (?1, ?2, ?3)",
            )?;
            for (k, v) in vars {
                let raw = serde_json::to_string(v)?;
                stmt.execute(params![k, raw, now])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn get_chat_variables(&self, chat_id: &str) -> StorageResult<Map<String, Value>> {
        self.with_conn(|conn| {
            let raw: Option<String> = conn
                .query_row(
                    "SELECT metadata_json FROM chats WHERE id = ?1",
                    params![chat_id],
                    |row| row.get(0),
                )
                .optional()?;
            let Some(raw) = raw else {
                return Err(StorageError::NotFound(format!("chat {chat_id}")));
            };
            let header: ChatHeader = serde_json::from_str(&raw).unwrap_or_default();
            let vars = header
                .chat_metadata
                .get("variables")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            Ok(vars)
        })
    }

    pub fn set_chat_variables(
        &self,
        chat_id: &str,
        vars: Map<String, Value>,
    ) -> StorageResult<Map<String, Value>> {
        let now = Utc::now().timestamp();
        self.with_conn(|conn| {
            let raw: Option<String> = conn
                .query_row(
                    "SELECT metadata_json FROM chats WHERE id = ?1",
                    params![chat_id],
                    |row| row.get(0),
                )
                .optional()?;
            let Some(raw) = raw else {
                return Err(StorageError::NotFound(format!("chat {chat_id}")));
            };
            let mut header: ChatHeader = serde_json::from_str(&raw).unwrap_or_default();
            header
                .chat_metadata
                .insert("variables".to_string(), Value::Object(vars.clone()));
            let next_raw = serde_json::to_string(&header)?;
            conn.execute(
                "UPDATE chats SET metadata_json = ?1, updated_at = ?2 WHERE id = ?3",
                params![&next_raw, now, chat_id],
            )?;
            Ok(vars)
        })
    }

    // -------------------------------------------------------------------------
    // Quick Reply Sets
    // -------------------------------------------------------------------------

    pub fn list_quick_reply_sets(&self) -> StorageResult<Vec<QuickReplySet>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT raw_json FROM quick_reply_sets ORDER BY updated_at DESC, name COLLATE NOCASE ASC",
            )?;
            let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
            let mut out = Vec::new();
            for r in rows {
                if let Ok(set) = serde_json::from_str::<QuickReplySet>(&r?) {
                    out.push(set);
                }
            }
            Ok(out)
        })
    }

    pub fn upsert_quick_reply_set(
        &self,
        mut qr_set: QuickReplySet,
    ) -> StorageResult<QuickReplySet> {
        if qr_set.id.trim().is_empty() {
            qr_set.id = uuid::Uuid::new_v4().to_string();
        }
        if qr_set.name.trim().is_empty() {
            qr_set.name = "Default QR".to_string();
        }
        let now = Utc::now().timestamp();
        let raw_json = serde_json::to_string(&qr_set)?;

        self.with_conn(|conn| {
            let created_at: i64 = conn
                .query_row(
                    "SELECT created_at FROM quick_reply_sets WHERE id = ?1",
                    params![&qr_set.id],
                    |row| row.get(0),
                )
                .optional()?
                .unwrap_or(now);
            conn.execute(
                "INSERT INTO quick_reply_sets (id, name, scope, raw_json, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    scope = excluded.scope,
                    raw_json = excluded.raw_json,
                    updated_at = excluded.updated_at",
                params![
                    &qr_set.id,
                    &qr_set.name,
                    &qr_set.scope,
                    &raw_json,
                    created_at,
                    now
                ],
            )?;
            Ok(qr_set)
        })
    }

    pub fn delete_quick_reply_set(&self, id: &str) -> StorageResult<bool> {
        self.with_conn(|conn| {
            let changed =
                conn.execute("DELETE FROM quick_reply_sets WHERE id = ?1", params![id])?;
            Ok(changed > 0)
        })
    }

    // -------------------------------------------------------------------------
    // Connection Profiles
    // -------------------------------------------------------------------------

    pub fn list_connection_profiles(&self) -> StorageResult<Vec<ConnectionProfile>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT raw_json FROM connection_profiles ORDER BY updated_at DESC, name COLLATE NOCASE ASC",
            )?;
            let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
            let mut out = Vec::new();
            for r in rows {
                if let Ok(p) = serde_json::from_str::<ConnectionProfile>(&r?) {
                    out.push(p);
                }
            }
            Ok(out)
        })
    }

    pub fn upsert_connection_profile(
        &self,
        mut profile: ConnectionProfile,
    ) -> StorageResult<ConnectionProfile> {
        if profile.id.trim().is_empty() {
            profile.id = uuid::Uuid::new_v4().to_string();
        }
        if profile.name.trim().is_empty() {
            profile.name = "Unnamed Profile".to_string();
        }
        let now = Utc::now().timestamp();
        let raw_json = serde_json::to_string(&profile)?;

        self.with_conn(|conn| {
            let created_at: i64 = conn
                .query_row(
                    "SELECT created_at FROM connection_profiles WHERE id = ?1",
                    params![&profile.id],
                    |row| row.get(0),
                )
                .optional()?
                .unwrap_or(now);
            conn.execute(
                "INSERT INTO connection_profiles (id, name, raw_json, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    raw_json = excluded.raw_json,
                    updated_at = excluded.updated_at",
                params![&profile.id, &profile.name, &raw_json, created_at, now],
            )?;
            Ok(profile)
        })
    }

    pub fn delete_connection_profile(&self, id: &str) -> StorageResult<bool> {
        self.with_conn(|conn| {
            let changed =
                conn.execute("DELETE FROM connection_profiles WHERE id = ?1", params![id])?;
            Ok(changed > 0)
        })
    }

    // -------------------------------------------------------------------------
    // Chat Branching / Checkpoints & Bulk Message Operations
    // -------------------------------------------------------------------------

    /// Creates a new branched chat copying messages `0..=up_to_mes_index` from `source_chat_id`,
    /// recording lineage (`parent_chat_id`, `branch_from_mes_index`) in `chat_metadata`.
    pub fn branch_chat(
        &self,
        source_chat_id: &str,
        up_to_mes_index: i64,
        new_title: Option<&str>,
    ) -> StorageResult<StoredChatDetail> {
        let now = Utc::now().timestamp();
        let new_chat_id = uuid::Uuid::new_v4().to_string();

        let mut guard = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = guard.transaction()?;

        let source_row: Option<(Option<String>, String, String)> = tx
            .query_row(
                "SELECT character_id, title, metadata_json FROM chats WHERE id = ?1",
                params![source_chat_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?;

        let Some((character_id, old_title, meta_raw)) = source_row else {
            return Err(StorageError::NotFound(format!("chat {source_chat_id}")));
        };

        let mut header: ChatHeader = serde_json::from_str(&meta_raw).unwrap_or_default();
        header.chat_metadata.insert(
            "parent_chat_id".to_string(),
            Value::String(source_chat_id.to_string()),
        );
        header.chat_metadata.insert(
            "branch_from_mes_index".to_string(),
            Value::Number(up_to_mes_index.into()),
        );
        let new_meta_json = serde_json::to_string(&header)?;
        let title = new_title
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| format!("{old_title} [Branch #{up_to_mes_index}]"));

        tx.execute(
            "INSERT INTO chats (id, character_id, title, metadata_json, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                &new_chat_id,
                &character_id,
                &title,
                &new_meta_json,
                now,
                now
            ],
        )?;

        tx.execute(
            "INSERT INTO messages (chat_id, mes_index, role, name, content, reasoning, is_hidden, swipes_json, swipe_id, extra_json, created_at, updated_at)
             SELECT ?1, mes_index, role, name, content, reasoning, is_hidden, swipes_json, swipe_id, extra_json, created_at, ?2
             FROM messages WHERE chat_id = ?3 AND mes_index <= ?4 ORDER BY mes_index ASC",
            params![&new_chat_id, now, source_chat_id, up_to_mes_index],
        )?;

        tx.commit()?;
        drop(guard);

        self.get_chat(&new_chat_id)?
            .ok_or_else(|| StorageError::NotFound(format!("chat {new_chat_id}")))
    }

    /// Bulk hide, unhide, or delete selected message IDs atomically.
    pub fn bulk_message_action(&self, ids: &[i64], action: &str) -> StorageResult<usize> {
        if ids.is_empty() {
            return Ok(0);
        }
        let now = Utc::now().timestamp();
        let mut guard = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = guard.transaction()?;
        let mut affected = 0usize;

        for &id in ids {
            let n = match action {
                "hide" => tx.execute(
                    "UPDATE messages SET is_hidden = 1, updated_at = ?1 WHERE id = ?2",
                    params![now, id],
                )?,
                "unhide" => tx.execute(
                    "UPDATE messages SET is_hidden = 0, updated_at = ?1 WHERE id = ?2",
                    params![now, id],
                )?,
                "delete" => tx.execute("DELETE FROM messages WHERE id = ?1", params![id])?,
                _ => 0,
            };
            affected += n;
        }
        tx.commit()?;
        Ok(affected)
    }
}

/// Flattens a JSON object tree into dot-path string entries (for `{{getvar::player.hp}}`).
pub fn flatten_vars_to_strings(
    vars: &Map<String, Value>,
) -> std::collections::HashMap<String, String> {
    let mut out = std::collections::HashMap::new();
    fn walk(prefix: &str, val: &Value, out: &mut std::collections::HashMap<String, String>) {
        match val {
            Value::Object(map) => {
                if !prefix.is_empty()
                    && let Ok(s) = serde_json::to_string(val)
                {
                    out.insert(prefix.to_string(), s);
                }
                for (k, v) in map {
                    let next = if prefix.is_empty() {
                        k.clone()
                    } else {
                        format!("{prefix}.{k}")
                    };
                    walk(&next, v, out);
                }
            }
            Value::String(s) => {
                out.insert(prefix.to_string(), s.clone());
            }
            Value::Null => {
                out.insert(prefix.to_string(), String::new());
            }
            other => {
                out.insert(prefix.to_string(), other.to_string());
            }
        }
    }
    for (k, v) in vars {
        walk(k, v, &mut out);
    }
    out
}
