use chrono::Utc;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use rst_assets::{
    CharacterCard, ChatCompletionPreset, ChatHeader, ChatMessageLine, ParsedChat, PersonaRecord,
    Worldbook,
};

use crate::Storage;
use crate::error::{StorageError, StorageResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredCharacterSummary {
    pub id: String,
    pub name: String,
    pub avatar_file: String,
    pub spec_version: String,
    pub is_favorite: bool,
    pub tags: Vec<String>,
    pub creator: String,
    #[serde(default)]
    pub description_preview: String,
    #[serde(default)]
    pub has_creator_notes: bool,
    #[serde(default)]
    pub has_embedded_lorebook: bool,
    #[serde(default)]
    pub embedded_lorebook_entries: usize,
    #[serde(default)]
    pub linked_world: Option<String>,
    #[serde(default)]
    pub extra_worlds: Vec<String>,
    #[serde(default)]
    pub alternate_greetings_count: usize,
    #[serde(default)]
    pub linked_persona_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredCharacter {
    pub id: String,
    pub name: String,
    pub avatar_file: String,
    pub spec_version: String,
    pub is_favorite: bool,
    pub tags: Vec<String>,
    pub card: CharacterCard,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredWorldbookSummary {
    pub id: String,
    pub name: String,
    pub entry_count: usize,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredWorldbook {
    pub id: String,
    pub name: String,
    pub worldbook: Worldbook,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredPresetSummary {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub prompt_count: usize,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredPreset {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub preset: ChatCompletionPreset,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredChatSummary {
    pub id: String,
    pub character_id: Option<String>,
    pub title: String,
    pub message_count: i64,
    pub last_message_preview: String,
    pub parent_chat_id: Option<String>,
    pub branch_from_mes_index: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredMessage {
    pub id: i64,
    pub chat_id: String,
    pub mes_index: i64,
    pub role: String,
    pub name: String,
    pub content: String,
    pub reasoning: Option<String>,
    pub is_hidden: bool,
    pub swipes: Vec<String>,
    pub swipe_id: usize,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredChatDetail {
    pub id: String,
    pub character_id: Option<String>,
    pub title: String,
    pub header: ChatHeader,
    pub messages: Vec<StoredMessage>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchHit {
    pub chat_id: String,
    pub message_id: i64,
    pub mes_index: i64,
    pub name: String,
    pub snippet: String,
}

impl Storage {
    // -------------------------------------------------------------------------
    // Settings
    // -------------------------------------------------------------------------

    pub fn get_setting(&self, key: &str) -> StorageResult<Option<Value>> {
        self.with_conn(|conn| {
            let raw: Option<String> = conn
                .query_row(
                    "SELECT value_json FROM settings WHERE key = ?1",
                    params![key],
                    |row| row.get(0),
                )
                .optional()?;
            match raw {
                Some(s) => Ok(Some(serde_json::from_str(&s)?)),
                None => Ok(None),
            }
        })
    }

    pub fn set_setting(&self, key: &str, value: &Value) -> StorageResult<()> {
        let now = Utc::now().timestamp();
        let json = serde_json::to_string(value)?;
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO settings (key, value_json, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
                params![key, json, now],
            )?;
            Ok(())
        })
    }

    pub fn get_all_settings(&self) -> StorageResult<Map<String, Value>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare("SELECT key, value_json FROM settings ORDER BY key")?;
            let rows = stmt.query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?;
            let mut out = Map::new();
            for row in rows {
                let (k, raw) = row?;
                if let Ok(val) = serde_json::from_str::<Value>(&raw) {
                    out.insert(k, val);
                }
            }
            Ok(out)
        })
    }

    // -------------------------------------------------------------------------
    // Characters
    // -------------------------------------------------------------------------

    pub fn list_characters(&self) -> StorageResult<Vec<StoredCharacterSummary>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, name, avatar_file, spec_version, is_favorite, tags_json, raw_json, created_at, updated_at
                 FROM characters ORDER BY is_favorite DESC, updated_at DESC, name COLLATE NOCASE ASC",
            )?;
            let rows = stmt.query_map([], |row| {
                let tags_raw: String = row.get(5)?;
                let raw_json: String = row.get(6)?;
                let tags: Vec<String> = serde_json::from_str(&tags_raw).unwrap_or_default();
                let parsed_card = serde_json::from_str::<CharacterCard>(&raw_json).ok();
                let (
                    creator,
                    description_preview,
                    has_creator_notes,
                    has_embedded_lorebook,
                    embedded_lorebook_entries,
                    linked_world,
                    extra_worlds,
                    alternate_greetings_count,
                    linked_persona_id,
                ) = if let Some(c) = parsed_card {
                    let preview_src = if !c.data.description.trim().is_empty() {
                        c.data.description.trim()
                    } else if !c.data.creator_notes.trim().is_empty() {
                        c.data.creator_notes.trim()
                    } else {
                        c.data.scenario.trim()
                    };
                    let description_preview: String = preview_src
                        .replace(['\r', '\n'], " ")
                        .split_whitespace()
                        .collect::<Vec<_>>()
                        .join(" ")
                        .chars()
                        .take(140)
                        .collect();
                    let has_creator_notes = !c.data.creator_notes.trim().is_empty();
                    let embedded_lorebook_entries = c
                        .data
                        .character_book
                        .as_ref()
                        .and_then(|b| b.get("entries"))
                        .map(|e| {
                            if let Some(arr) = e.as_array() {
                                arr.len()
                            } else if let Some(obj) = e.as_object() {
                                obj.len()
                            } else {
                                0
                            }
                        })
                        .unwrap_or(0);
                    let has_embedded_lorebook =
                        c.data.character_book.is_some() && embedded_lorebook_entries > 0;
                    let linked_world = c
                        .data
                        .extensions
                        .get("world")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(ToString::to_string);
                    let extra_worlds = c
                        .data
                        .extensions
                        .get("extra_worlds")
                        .and_then(Value::as_array)
                        .map(|arr| {
                            arr.iter()
                                .filter_map(Value::as_str)
                                .map(str::trim)
                                .filter(|s| !s.is_empty())
                                .map(ToString::to_string)
                                .collect::<Vec<_>>()
                        })
                        .unwrap_or_default();
                    let alternate_greetings_count = c
                        .data
                        .alternate_greetings
                        .iter()
                        .filter(|g| !g.trim().is_empty())
                        .count();
                    let linked_persona_id = c
                        .data
                        .extensions
                        .get("rst_linked_persona_id")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(ToString::to_string);
                    (
                        c.data.creator,
                        description_preview,
                        has_creator_notes,
                        has_embedded_lorebook,
                        embedded_lorebook_entries,
                        linked_world,
                        extra_worlds,
                        alternate_greetings_count,
                        linked_persona_id,
                    )
                } else {
                    (
                        String::new(),
                        String::new(),
                        false,
                        false,
                        0,
                        None,
                        Vec::new(),
                        0,
                        None,
                    )
                };
                Ok(StoredCharacterSummary {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    avatar_file: row.get(2)?,
                    spec_version: row.get(3)?,
                    is_favorite: row.get::<_, i64>(4)? != 0,
                    tags,
                    creator,
                    description_preview,
                    has_creator_notes,
                    has_embedded_lorebook,
                    embedded_lorebook_entries,
                    linked_world,
                    extra_worlds,
                    alternate_greetings_count,
                    linked_persona_id,
                    created_at: row.get(7)?,
                    updated_at: row.get(8)?,
                })
            })?;
            let mut out = Vec::new();
            for item in rows {
                out.push(item?);
            }
            Ok(out)
        })
    }

    pub fn get_character(&self, id: &str) -> StorageResult<Option<StoredCharacter>> {
        self.with_conn(|conn| {
            let row = conn
                .query_row(
                    "SELECT id, name, avatar_file, spec_version, is_favorite, tags_json, raw_json, created_at, updated_at
                     FROM characters WHERE id = ?1",
                    params![id],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, String>(2)?,
                            row.get::<_, String>(3)?,
                            row.get::<_, i64>(4)? != 0,
                            row.get::<_, String>(5)?,
                            row.get::<_, String>(6)?,
                            row.get::<_, i64>(7)?,
                            row.get::<_, i64>(8)?,
                        ))
                    },
                )
                .optional()?;

            let Some((id, name, avatar_file, spec_version, is_favorite, tags_raw, raw_json, created_at, updated_at)) = row else {
                return Ok(None);
            };
            let tags: Vec<String> = serde_json::from_str(&tags_raw).unwrap_or_default();
            let card: CharacterCard = serde_json::from_str(&raw_json)?;
            Ok(Some(StoredCharacter {
                id,
                name,
                avatar_file,
                spec_version,
                is_favorite,
                tags,
                card,
                created_at,
                updated_at,
            }))
        })
    }

    pub fn upsert_character(
        &self,
        id: Option<String>,
        card: &CharacterCard,
        avatar_file: &str,
        is_favorite: Option<bool>,
    ) -> StorageResult<StoredCharacter> {
        let id = id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let now = Utc::now().timestamp();
        let name = if card.data.name.trim().is_empty() {
            "Unnamed Character".to_string()
        } else {
            card.data.name.clone()
        };
        let spec_version = card.detected_spec().as_str().to_string();
        let tags_json = serde_json::to_string(&card.data.tags)?;
        let raw_json = serde_json::to_string(card)?;

        self.with_conn(|conn| {
            let existing: Option<(i64, i64, String)> = conn
                .query_row(
                    "SELECT created_at, is_favorite, avatar_file FROM characters WHERE id = ?1",
                    params![&id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .optional()?;

            let (created_at, fav_int, final_avatar) = match existing {
                Some((c_at, old_fav, old_avatar)) => (
                    c_at,
                    is_favorite.map(i64::from).unwrap_or(old_fav),
                    if avatar_file.is_empty() {
                        old_avatar
                    } else {
                        avatar_file.to_string()
                    },
                ),
                None => (
                    now,
                    is_favorite.map(i64::from).unwrap_or(0),
                    avatar_file.to_string(),
                ),
            };

            conn.execute(
                "INSERT INTO characters (id, name, avatar_file, spec_version, is_favorite, tags_json, raw_json, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                 ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    avatar_file = excluded.avatar_file,
                    spec_version = excluded.spec_version,
                    is_favorite = excluded.is_favorite,
                    tags_json = excluded.tags_json,
                    raw_json = excluded.raw_json,
                    updated_at = excluded.updated_at",
                params![
                    &id,
                    &name,
                    &final_avatar,
                    &spec_version,
                    fav_int,
                    &tags_json,
                    &raw_json,
                    created_at,
                    now
                ],
            )?;

            Ok(StoredCharacter {
                id,
                name,
                avatar_file: final_avatar,
                spec_version,
                is_favorite: fav_int != 0,
                tags: card.data.tags.clone(),
                card: card.clone(),
                created_at,
                updated_at: now,
            })
        })
    }

    pub fn set_character_favorite(&self, id: &str, is_favorite: bool) -> StorageResult<bool> {
        let now = Utc::now().timestamp();
        self.with_conn(|conn| {
            let changed = conn.execute(
                "UPDATE characters SET is_favorite = ?1, updated_at = ?2 WHERE id = ?3",
                params![i64::from(is_favorite), now, id],
            )?;
            Ok(changed > 0)
        })
    }

    pub fn delete_character(&self, id: &str) -> StorageResult<bool> {
        self.with_conn(|conn| {
            let changed = conn.execute("DELETE FROM characters WHERE id = ?1", params![id])?;
            Ok(changed > 0)
        })
    }

    // -------------------------------------------------------------------------
    // Worldbooks
    // -------------------------------------------------------------------------

    pub fn list_worldbooks(&self) -> StorageResult<Vec<StoredWorldbookSummary>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, name, raw_json, created_at, updated_at
                 FROM worldbooks ORDER BY updated_at DESC, name COLLATE NOCASE ASC",
            )?;
            let rows = stmt.query_map([], |row| {
                let raw: String = row.get(2)?;
                let entry_count = serde_json::from_str::<Worldbook>(&raw)
                    .map(|w| w.entries.len())
                    .unwrap_or(0);
                Ok(StoredWorldbookSummary {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    entry_count,
                    created_at: row.get(3)?,
                    updated_at: row.get(4)?,
                })
            })?;
            let mut out = Vec::new();
            for item in rows {
                out.push(item?);
            }
            Ok(out)
        })
    }

    pub fn get_worldbook(&self, id: &str) -> StorageResult<Option<StoredWorldbook>> {
        self.with_conn(|conn| {
            let row = conn
                .query_row(
                    "SELECT id, name, raw_json, created_at, updated_at FROM worldbooks WHERE id = ?1",
                    params![id],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, String>(2)?,
                            row.get::<_, i64>(3)?,
                            row.get::<_, i64>(4)?,
                        ))
                    },
                )
                .optional()?;

            let Some((id, name, raw_json, created_at, updated_at)) = row else {
                return Ok(None);
            };
            let worldbook: Worldbook = serde_json::from_str(&raw_json)?;
            Ok(Some(StoredWorldbook {
                id,
                name,
                worldbook,
                created_at,
                updated_at,
            }))
        })
    }

    pub fn upsert_worldbook(
        &self,
        id: Option<String>,
        name: &str,
        worldbook: &Worldbook,
    ) -> StorageResult<StoredWorldbook> {
        let id = id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let now = Utc::now().timestamp();
        let display_name = if !name.trim().is_empty() {
            name.trim().to_string()
        } else if !worldbook.name.trim().is_empty() {
            worldbook.name.trim().to_string()
        } else {
            "Untitled Worldbook".to_string()
        };
        let raw_json = serde_json::to_string(worldbook)?;

        self.with_conn(|conn| {
            let created_at: i64 = conn
                .query_row(
                    "SELECT created_at FROM worldbooks WHERE id = ?1",
                    params![&id],
                    |row| row.get(0),
                )
                .optional()?
                .unwrap_or(now);

            conn.execute(
                "INSERT INTO worldbooks (id, name, raw_json, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    raw_json = excluded.raw_json,
                    updated_at = excluded.updated_at",
                params![&id, &display_name, &raw_json, created_at, now],
            )?;

            Ok(StoredWorldbook {
                id,
                name: display_name,
                worldbook: worldbook.clone(),
                created_at,
                updated_at: now,
            })
        })
    }

    pub fn get_worldbook_by_name(&self, name: &str) -> StorageResult<Option<StoredWorldbook>> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Ok(None);
        }
        self.with_conn(|conn| {
            let row = conn
                .query_row(
                    "SELECT id, name, raw_json, created_at, updated_at
                     FROM worldbooks
                     WHERE LOWER(TRIM(name)) = LOWER(?1)
                     ORDER BY updated_at DESC LIMIT 1",
                    params![trimmed],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, String>(2)?,
                            row.get::<_, i64>(3)?,
                            row.get::<_, i64>(4)?,
                        ))
                    },
                )
                .optional()?;

            let Some((id, name, raw_json, created_at, updated_at)) = row else {
                return Ok(None);
            };
            let worldbook: Worldbook = serde_json::from_str(&raw_json)?;
            Ok(Some(StoredWorldbook {
                id,
                name,
                worldbook,
                created_at,
                updated_at,
            }))
        })
    }

    pub fn delete_worldbook(&self, id: &str) -> StorageResult<bool> {
        self.with_conn(|conn| {
            let changed = conn.execute("DELETE FROM worldbooks WHERE id = ?1", params![id])?;
            Ok(changed > 0)
        })
    }

    // -------------------------------------------------------------------------
    // Presets
    // -------------------------------------------------------------------------

    pub fn list_presets(&self) -> StorageResult<Vec<StoredPresetSummary>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, name, kind, raw_json, created_at, updated_at
                 FROM presets ORDER BY updated_at DESC, name COLLATE NOCASE ASC",
            )?;
            let rows = stmt.query_map([], |row| {
                let raw: String = row.get(3)?;
                let prompt_count = serde_json::from_str::<ChatCompletionPreset>(&raw)
                    .map(|p| p.prompts.len())
                    .unwrap_or(0);
                Ok(StoredPresetSummary {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    kind: row.get(2)?,
                    prompt_count,
                    created_at: row.get(4)?,
                    updated_at: row.get(5)?,
                })
            })?;
            let mut out = Vec::new();
            for item in rows {
                out.push(item?);
            }
            Ok(out)
        })
    }

    pub fn get_preset(&self, id: &str) -> StorageResult<Option<StoredPreset>> {
        self.with_conn(|conn| {
            let row = conn
                .query_row(
                    "SELECT id, name, kind, raw_json, created_at, updated_at FROM presets WHERE id = ?1",
                    params![id],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, String>(2)?,
                            row.get::<_, String>(3)?,
                            row.get::<_, i64>(4)?,
                            row.get::<_, i64>(5)?,
                        ))
                    },
                )
                .optional()?;

            let Some((id, name, kind, raw_json, created_at, updated_at)) = row else {
                return Ok(None);
            };
            let preset: ChatCompletionPreset = serde_json::from_str(&raw_json)?;
            Ok(Some(StoredPreset {
                id,
                name,
                kind,
                preset,
                created_at,
                updated_at,
            }))
        })
    }

    pub fn upsert_preset(
        &self,
        id: Option<String>,
        name: &str,
        kind: &str,
        preset: &ChatCompletionPreset,
    ) -> StorageResult<StoredPreset> {
        let id = id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let now = Utc::now().timestamp();
        let display_name = if name.trim().is_empty() {
            "Untitled Preset".to_string()
        } else {
            name.trim().to_string()
        };
        let raw_json = serde_json::to_string(preset)?;

        self.with_conn(|conn| {
            let created_at: i64 = conn
                .query_row(
                    "SELECT created_at FROM presets WHERE id = ?1",
                    params![&id],
                    |row| row.get(0),
                )
                .optional()?
                .unwrap_or(now);

            conn.execute(
                "INSERT INTO presets (id, name, kind, raw_json, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    kind = excluded.kind,
                    raw_json = excluded.raw_json,
                    updated_at = excluded.updated_at",
                params![&id, &display_name, kind, &raw_json, created_at, now],
            )?;

            Ok(StoredPreset {
                id,
                name: display_name,
                kind: kind.to_string(),
                preset: preset.clone(),
                created_at,
                updated_at: now,
            })
        })
    }

    pub fn delete_preset(&self, id: &str) -> StorageResult<bool> {
        self.with_conn(|conn| {
            let changed = conn.execute("DELETE FROM presets WHERE id = ?1", params![id])?;
            Ok(changed > 0)
        })
    }

    // -------------------------------------------------------------------------
    // Personas
    // -------------------------------------------------------------------------

    pub fn list_personas(&self) -> StorageResult<Vec<PersonaRecord>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, name, avatar_file, description, is_default, raw_json
                 FROM personas ORDER BY is_default DESC, updated_at DESC, name COLLATE NOCASE ASC",
            )?;
            let rows = stmt.query_map([], |row| {
                let raw: String = row.get(5)?;
                let mut record = serde_json::from_str::<PersonaRecord>(&raw).unwrap_or_default();
                record.id = row.get(0)?;
                record.name = row.get(1)?;
                record.avatar_file = row.get(2)?;
                record.description = row.get(3)?;
                record.is_default = row.get::<_, i64>(4)? != 0;
                Ok(record)
            })?;
            let mut out = Vec::new();
            for item in rows {
                out.push(item?);
            }
            Ok(out)
        })
    }

    pub fn upsert_persona(&self, mut persona: PersonaRecord) -> StorageResult<PersonaRecord> {
        if persona.id.trim().is_empty() {
            persona.id = uuid::Uuid::new_v4().to_string();
        }
        if persona.name.trim().is_empty() {
            persona.name = "User".to_string();
        }
        let now = Utc::now().timestamp();
        let raw_json = serde_json::to_string(&persona)?;

        self.with_conn(|conn| {
            if persona.is_default {
                conn.execute("UPDATE personas SET is_default = 0", [])?;
            }
            let created_at: i64 = conn
                .query_row(
                    "SELECT created_at FROM personas WHERE id = ?1",
                    params![&persona.id],
                    |row| row.get(0),
                )
                .optional()?
                .unwrap_or(now);

            conn.execute(
                "INSERT INTO personas (id, name, avatar_file, description, is_default, raw_json, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    avatar_file = excluded.avatar_file,
                    description = excluded.description,
                    is_default = excluded.is_default,
                    raw_json = excluded.raw_json,
                    updated_at = excluded.updated_at",
                params![
                    &persona.id,
                    &persona.name,
                    &persona.avatar_file,
                    &persona.description,
                    i64::from(persona.is_default),
                    &raw_json,
                    created_at,
                    now
                ],
            )?;
            Ok(persona)
        })
    }

    pub fn delete_persona(&self, id: &str) -> StorageResult<bool> {
        self.with_conn(|conn| {
            let changed = conn.execute("DELETE FROM personas WHERE id = ?1", params![id])?;
            Ok(changed > 0)
        })
    }

    // -------------------------------------------------------------------------
    // Chats & Messages (with lossless JSONL import/export & FTS5 search)
    // -------------------------------------------------------------------------

    pub fn list_chats(&self, character_id: Option<&str>) -> StorageResult<Vec<StoredChatSummary>> {
        self.with_conn(|conn| {
            let sql = if character_id.is_some() {
                "SELECT c.id, c.character_id, c.title, c.created_at, c.updated_at,
                        (SELECT count(*) FROM messages m WHERE m.chat_id = c.id) AS msg_count,
                        COALESCE((SELECT content FROM messages m WHERE m.chat_id = c.id ORDER BY m.mes_index DESC LIMIT 1), '') AS last_preview,
                        c.metadata_json
                 FROM chats c WHERE c.character_id = ?1 ORDER BY c.updated_at DESC"
            } else {
                "SELECT c.id, c.character_id, c.title, c.created_at, c.updated_at,
                        (SELECT count(*) FROM messages m WHERE m.chat_id = c.id) AS msg_count,
                        COALESCE((SELECT content FROM messages m WHERE m.chat_id = c.id ORDER BY m.mes_index DESC LIMIT 1), '') AS last_preview,
                        c.metadata_json
                 FROM chats c ORDER BY c.updated_at DESC"
            };

            let mut stmt = conn.prepare(sql)?;
            let map_row = |row: &rusqlite::Row<'_>| -> rusqlite::Result<StoredChatSummary> {
                let preview: String = row.get(6)?;
                let short_preview: String = preview.chars().take(120).collect();
                let meta_raw: String = row.get(7)?;
                let header = serde_json::from_str::<ChatHeader>(&meta_raw).unwrap_or_default();
                let parent_chat_id = header
                    .chat_metadata
                    .get("parent_chat_id")
                    .and_then(Value::as_str)
                    .map(ToString::to_string);
                let branch_from_mes_index = header
                    .chat_metadata
                    .get("branch_from_mes_index")
                    .and_then(Value::as_i64);
                Ok(StoredChatSummary {
                    id: row.get(0)?,
                    character_id: row.get(1)?,
                    title: row.get(2)?,
                    created_at: row.get(3)?,
                    updated_at: row.get(4)?,
                    message_count: row.get(5)?,
                    last_message_preview: short_preview,
                    parent_chat_id,
                    branch_from_mes_index,
                })
            };

            let mut out = Vec::new();
            if let Some(cid) = character_id {
                let rows = stmt.query_map(params![cid], map_row)?;
                for r in rows {
                    out.push(r?);
                }
            } else {
                let rows = stmt.query_map([], map_row)?;
                for r in rows {
                    out.push(r?);
                }
            }
            Ok(out)
        })
    }

    pub fn create_chat(
        &self,
        character_id: Option<String>,
        title: &str,
        user_name: &str,
        character_name: &str,
        initial_greetings: Vec<String>,
    ) -> StorageResult<StoredChatDetail> {
        let now = Utc::now().timestamp();
        let chat_id = uuid::Uuid::new_v4().to_string();
        let header = ChatHeader {
            user_name: user_name.to_string(),
            character_name: character_name.to_string(),
            create_date: Some(Utc::now().to_rfc3339()),
            ..Default::default()
        };
        let metadata_json = serde_json::to_string(&header)?;

        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO chats (id, character_id, title, metadata_json, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![&chat_id, &character_id, title, &metadata_json, now, now],
            )?;

            if !initial_greetings.is_empty() {
                let first = initial_greetings[0].clone();
                let send_iso = Utc::now().to_rfc3339();
                let swipe_info: Vec<Value> = initial_greetings
                    .iter()
                    .map(|_| make_swipe_info_entry(Some(&send_iso), None))
                    .collect();
                let line = ChatMessageLine {
                    name: character_name.to_string(),
                    is_user: false,
                    is_system: false,
                    send_date: Some(Value::String(send_iso)),
                    mes: first.clone(),
                    swipes: Some(initial_greetings.clone()),
                    swipe_id: Some(0),
                    swipe_info: Some(swipe_info),
                    ..Default::default()
                };
                let swipes_json = serde_json::to_string(&initial_greetings)?;
                let extra_json = serde_json::to_string(&line)?;
                conn.execute(
                    "INSERT INTO messages (chat_id, mes_index, role, name, content, reasoning, is_hidden, swipes_json, swipe_id, extra_json, created_at, updated_at)
                     VALUES (?1, 0, 'assistant', ?2, ?3, NULL, 0, ?4, 0, ?5, ?6, ?7)",
                    params![&chat_id, character_name, &first, &swipes_json, &extra_json, now, now],
                )?;
            }
            Ok(())
        })?;

        self.get_chat(&chat_id)?
            .ok_or_else(|| StorageError::NotFound(format!("chat {chat_id}")))
    }

    /// Imports a parsed SillyTavern `.jsonl` chat atomically inside a single SQLite transaction.
    pub fn import_parsed_chat(
        &self,
        character_id: Option<String>,
        title: &str,
        parsed: &ParsedChat,
    ) -> StorageResult<StoredChatDetail> {
        let now = Utc::now().timestamp();
        let chat_id = uuid::Uuid::new_v4().to_string();
        let metadata_json = serde_json::to_string(&parsed.header)?;

        let mut guard = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = guard.transaction()?;
        tx.execute(
            "INSERT INTO chats (id, character_id, title, metadata_json, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![&chat_id, &character_id, title, &metadata_json, now, now],
        )?;

        {
            let mut stmt = tx.prepare(
                "INSERT INTO messages (chat_id, mes_index, role, name, content, reasoning, is_hidden, swipes_json, swipe_id, extra_json, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            )?;

            for (idx, msg) in parsed.messages.iter().enumerate() {
                let swipes = msg
                    .swipes
                    .clone()
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| vec![msg.mes.clone()]);
                let swipe_id = msg
                    .swipe_id
                    .unwrap_or(0)
                    .min(swipes.len().saturating_sub(1));
                let swipes_json = serde_json::to_string(&swipes)?;
                let extra_json = serde_json::to_string(msg)?;
                let reasoning = msg.reasoning_text();
                let is_hidden = i64::from(msg.is_system);

                stmt.execute(params![
                    &chat_id,
                    idx as i64,
                    msg.role_str(),
                    &msg.name,
                    &msg.mes,
                    reasoning,
                    is_hidden,
                    &swipes_json,
                    swipe_id as i64,
                    &extra_json,
                    now,
                    now
                ])?;
            }
        }
        tx.commit()?;
        drop(guard);

        self.get_chat(&chat_id)?
            .ok_or_else(|| StorageError::NotFound(format!("chat {chat_id}")))
    }

    /// Exports a stored chat back into a lossless `ParsedChat` ready for `.jsonl` serialization.
    pub fn export_parsed_chat(&self, chat_id: &str) -> StorageResult<Option<ParsedChat>> {
        self.with_conn(|conn| {
            let meta_raw: Option<String> = conn
                .query_row(
                    "SELECT metadata_json FROM chats WHERE id = ?1",
                    params![chat_id],
                    |row| row.get(0),
                )
                .optional()?;

            let Some(meta_raw) = meta_raw else {
                return Ok(None);
            };
            let header: ChatHeader = serde_json::from_str(&meta_raw).unwrap_or_default();

            let mut stmt = conn.prepare(
                "SELECT role, name, content, reasoning, is_hidden, swipes_json, swipe_id, extra_json
                 FROM messages WHERE chat_id = ?1 ORDER BY mes_index ASC",
            )?;
            let rows = stmt.query_map(params![chat_id], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, i64>(4)? != 0,
                    row.get::<_, String>(5)?,
                    row.get::<_, i64>(6)? as usize,
                    row.get::<_, String>(7)?,
                ))
            })?;

            let mut messages = Vec::new();
            for row in rows {
                let (role, name, content, reasoning, is_hidden, swipes_raw, swipe_id, extra_raw) =
                    row?;
                let mut line =
                    serde_json::from_str::<ChatMessageLine>(&extra_raw).unwrap_or_default();
                line.name = name;
                line.mes = content;
                line.is_user = role == "user";
                line.is_system = is_hidden || role == "system";
                let swipes: Vec<String> = serde_json::from_str(&swipes_raw).unwrap_or_default();
                if !swipes.is_empty() && (line.swipes.is_some() || swipes.len() > 1) {
                    line.swipes = Some(swipes);
                    line.swipe_id = Some(swipe_id);
                }
                if let Some(r) = reasoning.filter(|s| !s.is_empty()) {
                    line.extra.insert("reasoning".to_string(), Value::String(r));
                } else {
                    line.extra.remove("reasoning");
                }
                messages.push(line);
            }

            Ok(Some(ParsedChat { header, messages }))
        })
    }

    pub fn update_chat_metadata(
        &self,
        chat_id: &str,
        patch: Map<String, Value>,
    ) -> StorageResult<Option<StoredChatDetail>> {
        let now = Utc::now().timestamp();
        let found = self.with_conn(|conn| {
            let raw: Option<String> = conn
                .query_row(
                    "SELECT metadata_json FROM chats WHERE id = ?1",
                    params![chat_id],
                    |row| row.get(0),
                )
                .optional()?;
            let Some(meta_raw) = raw else {
                return Ok(false);
            };
            let mut header: ChatHeader = serde_json::from_str(&meta_raw).unwrap_or_default();
            for (k, v) in patch {
                if v.is_null() {
                    header.chat_metadata.remove(&k);
                } else {
                    header.chat_metadata.insert(k, v);
                }
            }
            let next_json = serde_json::to_string(&header)?;
            conn.execute(
                "UPDATE chats SET metadata_json = ?1, updated_at = ?2 WHERE id = ?3",
                params![next_json, now, chat_id],
            )?;
            Ok(true)
        })?;
        if !found {
            return Ok(None);
        }
        self.get_chat(chat_id)
    }

    pub fn get_chat(&self, chat_id: &str) -> StorageResult<Option<StoredChatDetail>> {
        self.with_conn(|conn| {
            let chat_row = conn
                .query_row(
                    "SELECT id, character_id, title, metadata_json, created_at, updated_at
                     FROM chats WHERE id = ?1",
                    params![chat_id],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, Option<String>>(1)?,
                            row.get::<_, String>(2)?,
                            row.get::<_, String>(3)?,
                            row.get::<_, i64>(4)?,
                            row.get::<_, i64>(5)?,
                        ))
                    },
                )
                .optional()?;

            let Some((id, character_id, title, metadata_raw, created_at, updated_at)) = chat_row else {
                return Ok(None);
            };
            let header: ChatHeader = serde_json::from_str(&metadata_raw).unwrap_or_default();

            let mut stmt = conn.prepare(
                "SELECT id, chat_id, mes_index, role, name, content, reasoning, is_hidden, swipes_json, swipe_id, created_at, updated_at
                 FROM messages WHERE chat_id = ?1 ORDER BY mes_index ASC",
            )?;
            let rows = stmt.query_map(params![&id], |row| {
                let swipes_raw: String = row.get(8)?;
                let content: String = row.get(5)?;
                let swipes: Vec<String> = serde_json::from_str(&swipes_raw)
                    .ok()
                    .filter(|v: &Vec<String>| !v.is_empty())
                    .unwrap_or_else(|| vec![content.clone()]);
                Ok(StoredMessage {
                    id: row.get(0)?,
                    chat_id: row.get(1)?,
                    mes_index: row.get(2)?,
                    role: row.get(3)?,
                    name: row.get(4)?,
                    content,
                    reasoning: row.get(6)?,
                    is_hidden: row.get::<_, i64>(7)? != 0,
                    swipes,
                    swipe_id: row.get::<_, i64>(9)? as usize,
                    created_at: row.get(10)?,
                    updated_at: row.get(11)?,
                })
            })?;

            let mut messages = Vec::new();
            for m in rows {
                messages.push(m?);
            }

            Ok(Some(StoredChatDetail {
                id,
                character_id,
                title,
                header,
                messages,
                created_at,
                updated_at,
            }))
        })
    }

    pub fn append_message(
        &self,
        chat_id: &str,
        role: &str,
        name: &str,
        content: &str,
        reasoning: Option<String>,
    ) -> StorageResult<StoredMessage> {
        let now = Utc::now().timestamp();
        self.with_conn(|conn| {
            let next_index: i64 = conn
                .query_row(
                    "SELECT COALESCE(MAX(mes_index) + 1, 0) FROM messages WHERE chat_id = ?1",
                    params![chat_id],
                    |row| row.get(0),
                )?;

            let reasoning = reasoning.filter(|s| !s.is_empty());
            let swipes = vec![content.to_string()];
            let swipes_json = serde_json::to_string(&swipes)?;
            let send_iso = Utc::now().to_rfc3339();
            let mut line = ChatMessageLine {
                name: name.to_string(),
                is_user: role == "user",
                is_system: role == "system",
                send_date: Some(Value::String(send_iso.clone())),
                mes: content.to_string(),
                swipes: Some(swipes.clone()),
                swipe_id: Some(0),
                swipe_info: Some(vec![make_swipe_info_entry(
                    Some(&send_iso),
                    reasoning.as_deref(),
                )]),
                ..Default::default()
            };
            if let Some(ref r) = reasoning {
                line.extra
                    .insert("reasoning".to_string(), Value::String(r.clone()));
            }
            let extra_json = serde_json::to_string(&line)?;

            conn.execute(
                "INSERT INTO messages (chat_id, mes_index, role, name, content, reasoning, is_hidden, swipes_json, swipe_id, extra_json, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, ?9, ?10, ?11)",
                params![
                    chat_id,
                    next_index,
                    role,
                    name,
                    content,
                    reasoning,
                    i64::from(role == "system"),
                    &swipes_json,
                    &extra_json,
                    now,
                    now
                ],
            )?;
            let id = conn.last_insert_rowid();
            conn.execute(
                "UPDATE chats SET updated_at = ?1 WHERE id = ?2",
                params![now, chat_id],
            )?;

            Ok(StoredMessage {
                id,
                chat_id: chat_id.to_string(),
                mes_index: next_index,
                role: role.to_string(),
                name: name.to_string(),
                content: content.to_string(),
                reasoning,
                is_hidden: role == "system",
                swipes,
                swipe_id: 0,
                created_at: now,
                updated_at: now,
            })
        })
    }

    pub fn update_message(
        &self,
        message_id: i64,
        content: Option<String>,
        mut reasoning: Option<Option<String>>,
        is_hidden: Option<bool>,
        swipe_id: Option<usize>,
        push_swipe: Option<String>,
    ) -> StorageResult<Option<StoredMessage>> {
        let now = Utc::now().timestamp();
        let now_iso = Utc::now().to_rfc3339();
        self.with_conn(|conn| {
            let row = conn
                .query_row(
                    "SELECT chat_id, mes_index, role, name, content, reasoning, is_hidden, swipes_json, swipe_id, extra_json, created_at
                     FROM messages WHERE id = ?1",
                    params![message_id],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, i64>(1)?,
                            row.get::<_, String>(2)?,
                            row.get::<_, String>(3)?,
                            row.get::<_, String>(4)?,
                            row.get::<_, Option<String>>(5)?,
                            row.get::<_, i64>(6)? != 0,
                            row.get::<_, String>(7)?,
                            row.get::<_, i64>(8)? as usize,
                            row.get::<_, String>(9)?,
                            row.get::<_, i64>(10)?,
                        ))
                    },
                )
                .optional()?;

            let Some((chat_id, mes_index, role, name, mut cur_content, mut cur_reasoning, mut cur_hidden, swipes_raw, mut cur_swipe_id, extra_raw, created_at)) = row else {
                return Ok(None);
            };

            let mut swipes: Vec<String> = serde_json::from_str(&swipes_raw)
                .ok()
                .filter(|v: &Vec<String>| !v.is_empty())
                .unwrap_or_else(|| vec![cur_content.clone()]);

            let mut line: ChatMessageLine =
                serde_json::from_str(&extra_raw).unwrap_or_default();
            let mut swipe_info = line.swipe_info.take().unwrap_or_default();
            let had_swipe_info = !swipe_info.is_empty();
            while swipe_info.len() < swipes.len() {
                swipe_info.push(make_swipe_info_entry(None, None));
            }
            if cur_swipe_id >= swipes.len() {
                cur_swipe_id = swipes.len().saturating_sub(1);
            }
            // Backfill active swipe's reasoning before mutating/switching so legacy rows
            // created prior to per-swipe `swipe_info` preserve their original reasoning cleanly.
            if (!had_swipe_info || get_swipe_info_reasoning(&swipe_info[cur_swipe_id]).is_none())
                && let Some(ref existing_r) = cur_reasoning
                && !existing_r.is_empty()
            {
                set_swipe_info_reasoning(&mut swipe_info[cur_swipe_id], Some(existing_r));
            }

            if let Some(new_swipe) = push_swipe {
                swipes.push(new_swipe.clone());
                cur_swipe_id = swipes.len() - 1;
                cur_content = new_swipe;
                // A newly pushed swipe owns its own reasoning slot and never inherits the prior swipe's reasoning.
                cur_reasoning = reasoning
                    .take()
                    .flatten()
                    .filter(|s| !s.is_empty());
                swipe_info.push(make_swipe_info_entry(
                    Some(&now_iso),
                    cur_reasoning.as_deref(),
                ));
            } else if let Some(target_idx) = swipe_id
                && target_idx < swipes.len()
            {
                cur_swipe_id = target_idx;
                cur_content = swipes[target_idx].clone();
                // Restore the exact reasoning stored for the target swipe (None if that swipe had none).
                cur_reasoning = get_swipe_info_reasoning(&swipe_info[target_idx]);
            }

            if let Some(new_content) = content {
                cur_content = new_content.clone();
                if cur_swipe_id < swipes.len() {
                    swipes[cur_swipe_id] = new_content;
                } else {
                    swipes.push(new_content);
                    swipe_info.push(make_swipe_info_entry(
                        Some(&now_iso),
                        cur_reasoning.as_deref(),
                    ));
                    cur_swipe_id = swipes.len() - 1;
                }
            }

            if let Some(new_reasoning) = reasoning {
                cur_reasoning = new_reasoning.filter(|s| !s.is_empty());
                while swipe_info.len() <= cur_swipe_id {
                    swipe_info.push(make_swipe_info_entry(None, None));
                }
                set_swipe_info_reasoning(
                    &mut swipe_info[cur_swipe_id],
                    cur_reasoning.as_deref(),
                );
            }
            if let Some(new_hidden) = is_hidden {
                cur_hidden = new_hidden;
            }

            line.name = name.clone();
            line.mes = cur_content.clone();
            line.is_user = role == "user";
            line.is_system = cur_hidden || role == "system";
            line.swipes = Some(swipes.clone());
            line.swipe_id = Some(cur_swipe_id);
            line.swipe_info = Some(swipe_info);
            if let Some(ref r) = cur_reasoning {
                line.extra
                    .insert("reasoning".to_string(), Value::String(r.clone()));
            } else {
                line.extra.remove("reasoning");
            }

            let swipes_json = serde_json::to_string(&swipes)?;
            let extra_json = serde_json::to_string(&line)?;
            conn.execute(
                "UPDATE messages SET content = ?1, reasoning = ?2, is_hidden = ?3, swipes_json = ?4, swipe_id = ?5, extra_json = ?6, updated_at = ?7 WHERE id = ?8",
                params![
                    &cur_content,
                    &cur_reasoning,
                    i64::from(cur_hidden),
                    &swipes_json,
                    cur_swipe_id as i64,
                    &extra_json,
                    now,
                    message_id
                ],
            )?;
            conn.execute(
                "UPDATE chats SET updated_at = ?1 WHERE id = ?2",
                params![now, &chat_id],
            )?;

            Ok(Some(StoredMessage {
                id: message_id,
                chat_id,
                mes_index,
                role,
                name,
                content: cur_content,
                reasoning: cur_reasoning,
                is_hidden: cur_hidden,
                swipes,
                swipe_id: cur_swipe_id,
                created_at,
                updated_at: now,
            }))
        })
    }

    pub fn delete_message(&self, message_id: i64) -> StorageResult<bool> {
        self.with_conn(|conn| {
            let changed =
                conn.execute("DELETE FROM messages WHERE id = ?1", params![message_id])?;
            Ok(changed > 0)
        })
    }

    pub fn delete_chat(&self, chat_id: &str) -> StorageResult<bool> {
        self.with_conn(|conn| {
            let changed = conn.execute("DELETE FROM chats WHERE id = ?1", params![chat_id])?;
            Ok(changed > 0)
        })
    }

    pub fn search_messages_fts(&self, query: &str, limit: usize) -> StorageResult<Vec<SearchHit>> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        let escaped = format!("\"{}\"", trimmed.replace('"', "\"\""));
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT m.chat_id, m.id, m.mes_index, m.name,
                        snippet(messages_fts, 0, '[', ']', '...', 18) AS snip
                 FROM messages_fts
                 JOIN messages m ON m.id = messages_fts.rowid
                 WHERE messages_fts MATCH ?1
                 ORDER BY rank LIMIT ?2",
            )?;
            let rows = stmt.query_map(params![escaped, limit as i64], |row| {
                Ok(SearchHit {
                    chat_id: row.get(0)?,
                    message_id: row.get(1)?,
                    mes_index: row.get(2)?,
                    name: row.get(3)?,
                    snippet: row.get(4)?,
                })
            })?;
            let mut out = Vec::new();
            for r in rows {
                out.push(r?);
            }
            Ok(out)
        })
    }
}

fn make_swipe_info_entry(send_date: Option<&str>, reasoning: Option<&str>) -> Value {
    let mut extra = Map::new();
    if let Some(r) = reasoning.filter(|s| !s.is_empty()) {
        extra.insert("reasoning".to_string(), Value::String(r.to_string()));
    }
    let mut obj = Map::new();
    if let Some(d) = send_date {
        obj.insert("send_date".to_string(), Value::String(d.to_string()));
    }
    obj.insert("extra".to_string(), Value::Object(extra));
    Value::Object(obj)
}

fn get_swipe_info_reasoning(entry: &Value) -> Option<String> {
    entry
        .get("extra")
        .and_then(|e| e.get("reasoning"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

fn set_swipe_info_reasoning(entry: &mut Value, reasoning: Option<&str>) {
    if !entry.is_object() {
        *entry = serde_json::json!({ "extra": {} });
    }
    if let Some(obj) = entry.as_object_mut() {
        if !obj.get("extra").is_some_and(Value::is_object) {
            obj.insert("extra".to_string(), Value::Object(Map::new()));
        }
        if let Some(extra) = obj.get_mut("extra").and_then(Value::as_object_mut) {
            match reasoning.filter(|s| !s.is_empty()) {
                Some(r) => {
                    extra.insert("reasoning".to_string(), Value::String(r.to_string()));
                }
                None => {
                    extra.remove("reasoning");
                }
            }
        }
    }
}
