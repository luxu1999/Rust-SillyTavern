use chrono::Utc;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use rst_assets::ChatHeader;

use crate::Storage;
use crate::error::{StorageError, StorageResult};
use crate::repo::{StoredChatDetail, StoredChatSummary};

/// Multi-character Group Chat configuration (mirrors SillyTavern Group Chats).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct StoredGroup {
    pub id: String,
    pub name: String,
    /// Ordered list of `character_id`s belonging to this group.
    #[serde(default)]
    pub members: Vec<String>,
    /// Subset of `character_id`s currently muted.
    #[serde(default)]
    pub muted: Vec<String>,
    /// `0` = Natural Order (mention-based), `1` = List Order (round-robin), `2` = Manual.
    #[serde(default)]
    pub activation_strategy: u8,
    #[serde(default)]
    pub allow_self_responses: bool,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ChatSummaryData {
    pub text: String,
    #[serde(default = "default_summary_depth")]
    pub depth: u32,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

fn default_summary_depth() -> u32 {
    2
}

fn default_true() -> bool {
    true
}

impl Storage {
    pub fn list_groups(&self) -> StorageResult<Vec<StoredGroup>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, name, members_json, muted_json, activation_strategy, allow_self_responses, raw_json, created_at, updated_at
                 FROM groups ORDER BY updated_at DESC, name COLLATE NOCASE ASC",
            )?;
            let rows = stmt.query_map([], |row| {
                let members_raw: String = row.get(2)?;
                let muted_raw: String = row.get(3)?;
                let raw_json: String = row.get(6)?;
                let extra: Map<String, Value> = serde_json::from_str(&raw_json).unwrap_or_default();
                let description = extra
                    .get("description")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                Ok(StoredGroup {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    members: serde_json::from_str(&members_raw).unwrap_or_default(),
                    muted: serde_json::from_str(&muted_raw).unwrap_or_default(),
                    activation_strategy: row.get::<_, i64>(4)? as u8,
                    allow_self_responses: row.get::<_, i64>(5)? != 0,
                    description,
                    created_at: row.get(7)?,
                    updated_at: row.get(8)?,
                })
            })?;
            let mut out = Vec::new();
            for r in rows {
                out.push(r?);
            }
            Ok(out)
        })
    }

    pub fn get_group(&self, id: &str) -> StorageResult<Option<StoredGroup>> {
        let list = self.list_groups()?;
        Ok(list.into_iter().find(|g| g.id == id))
    }

    pub fn upsert_group(&self, mut group: StoredGroup) -> StorageResult<StoredGroup> {
        if group.id.trim().is_empty() {
            group.id = uuid::Uuid::new_v4().to_string();
        }
        if group.name.trim().is_empty() {
            group.name = "New Group".to_string();
        }
        let now = Utc::now().timestamp();
        let members_json = serde_json::to_string(&group.members)?;
        let muted_json = serde_json::to_string(&group.muted)?;
        let raw_json = serde_json::to_string(&serde_json::json!({
            "description": group.description,
        }))?;

        self.with_conn(|conn| {
            let created_at: i64 = conn
                .query_row(
                    "SELECT created_at FROM groups WHERE id = ?1",
                    params![&group.id],
                    |row| row.get(0),
                )
                .optional()?
                .unwrap_or(now);

            conn.execute(
                "INSERT INTO groups (id, name, members_json, muted_json, activation_strategy, allow_self_responses, raw_json, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                 ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    members_json = excluded.members_json,
                    muted_json = excluded.muted_json,
                    activation_strategy = excluded.activation_strategy,
                    allow_self_responses = excluded.allow_self_responses,
                    raw_json = excluded.raw_json,
                    updated_at = excluded.updated_at",
                params![
                    &group.id,
                    &group.name,
                    &members_json,
                    &muted_json,
                    group.activation_strategy as i64,
                    i64::from(group.allow_self_responses),
                    &raw_json,
                    created_at,
                    now
                ],
            )?;
            group.created_at = created_at;
            group.updated_at = now;
            Ok(group)
        })
    }

    pub fn delete_group(&self, id: &str) -> StorageResult<bool> {
        self.with_conn(|conn| {
            let changed = conn.execute("DELETE FROM groups WHERE id = ?1", params![id])?;
            Ok(changed > 0)
        })
    }

    pub fn list_group_chats(&self, group_id: &str) -> StorageResult<Vec<StoredChatSummary>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT c.id, c.character_id, c.title, c.created_at, c.updated_at,
                        (SELECT count(*) FROM messages m WHERE m.chat_id = c.id) AS msg_count,
                        COALESCE((SELECT content FROM messages m WHERE m.chat_id = c.id ORDER BY m.mes_index DESC LIMIT 1), '') AS last_preview,
                        c.metadata_json
                 FROM chats c WHERE c.group_id = ?1 ORDER BY c.updated_at DESC",
            )?;
            let rows = stmt.query_map(params![group_id], |row| {
                let preview: String = row.get(6)?;
                let short_preview: String = preview.chars().take(120).collect();
                let meta_raw: String = row.get(7)?;
                let header = serde_json::from_str::<ChatHeader>(&meta_raw).unwrap_or_default();
                Ok(StoredChatSummary {
                    id: row.get(0)?,
                    character_id: row.get(1)?,
                    title: row.get(2)?,
                    created_at: row.get(3)?,
                    updated_at: row.get(4)?,
                    message_count: row.get(5)?,
                    last_message_preview: short_preview,
                    parent_chat_id: header
                        .chat_metadata
                        .get("parent_chat_id")
                        .and_then(Value::as_str)
                        .map(ToString::to_string),
                    branch_from_mes_index: header
                        .chat_metadata
                        .get("branch_from_mes_index")
                        .and_then(Value::as_i64),
                })
            })?;
            let mut out = Vec::new();
            for r in rows {
                out.push(r?);
            }
            Ok(out)
        })
    }

    pub fn create_group_chat(
        &self,
        group_id: &str,
        user_name: &str,
    ) -> StorageResult<StoredChatDetail> {
        let group = self
            .get_group(group_id)?
            .ok_or_else(|| StorageError::NotFound(format!("group {group_id}")))?;
        let now = Utc::now().timestamp();
        let chat_id = uuid::Uuid::new_v4().to_string();

        let mut header = ChatHeader {
            user_name: user_name.to_string(),
            character_name: group.name.clone(),
            create_date: Some(Utc::now().to_rfc3339()),
            ..Default::default()
        };
        header
            .chat_metadata
            .insert("group_id".to_string(), Value::String(group.id.clone()));
        let metadata_json = serde_json::to_string(&header)?;
        let title = format!(
            "{} - {}",
            group.name,
            chrono::Local::now().format("%m-%d %H:%M")
        );

        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO chats (id, character_id, group_id, title, metadata_json, created_at, updated_at)
                 VALUES (?1, NULL, ?2, ?3, ?4, ?5, ?6)",
                params![&chat_id, &group.id, &title, &metadata_json, now, now],
            )?;
            Ok(())
        })?;

        // Optionally insert the first non-muted member's greeting as opening turn.
        if let Some(first_member_id) = group.members.iter().find(|m| !group.muted.contains(m))
            && let Some(ch) = self.get_character(first_member_id)?
            && !ch.card.data.first_mes.trim().is_empty()
        {
            self.append_message(
                &chat_id,
                "assistant",
                &ch.name,
                &ch.card.data.first_mes,
                None,
            )?;
        }

        self.get_chat(&chat_id)?
            .ok_or_else(|| StorageError::NotFound(format!("chat {chat_id}")))
    }

    pub fn get_chat_summary(&self, chat_id: &str) -> StorageResult<ChatSummaryData> {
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
            let summary = header
                .chat_metadata
                .get("summary")
                .and_then(|v| serde_json::from_value::<ChatSummaryData>(v.clone()).ok())
                .unwrap_or_default();
            Ok(summary)
        })
    }

    pub fn set_chat_summary(
        &self,
        chat_id: &str,
        summary: ChatSummaryData,
    ) -> StorageResult<ChatSummaryData> {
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
                .insert("summary".to_string(), serde_json::to_value(&summary)?);
            let next_raw = serde_json::to_string(&header)?;
            conn.execute(
                "UPDATE chats SET metadata_json = ?1, updated_at = ?2 WHERE id = ?3",
                params![&next_raw, now, chat_id],
            )?;
            Ok(summary)
        })
    }
}
