use axum::Json;
use axum::body::Body;
use axum::extract::{Multipart, Path, Query, State};
use axum::response::Response;
use http::{HeaderValue, StatusCode, header};
use serde::Deserialize;

use rst_assets::png_chunks::{generate_placeholder_png, generate_thumbnail_png};
use rst_assets::{
    CharacterCard, CharxAssetFile, export_charx_bytes, is_zip_bytes, parse_charx_bytes,
};
use rst_storage::{StoredCharacter, StoredCharacterSummary};

use crate::AppState;
use crate::routes::{ApiResult, api_err, internal_err};

pub async fn list_characters(
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<StoredCharacterSummary>>> {
    let storage = state.storage.clone();
    let list = tokio::task::spawn_blocking(move || storage.list_characters())
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(list))
}

#[derive(Debug, Deserialize)]
pub struct CreateCharacterPayload {
    pub card: CharacterCard,
    #[serde(default)]
    pub is_favorite: Option<bool>,
}

pub async fn create_character(
    State(state): State<AppState>,
    Json(payload): Json<CreateCharacterPayload>,
) -> ApiResult<Json<StoredCharacter>> {
    let paths = state.paths.clone();
    let storage = state.storage.clone();
    let saved = tokio::task::spawn_blocking(move || -> Result<StoredCharacter, String> {
        paths.ensure_dirs().map_err(|e| e.to_string())?;
        let id = uuid::Uuid::new_v4().to_string();
        let avatar_file = format!("{id}.png");
        let placeholder = generate_placeholder_png(256).map_err(|e| e.to_string())?;
        let embedded = payload
            .card
            .to_png_bytes(&placeholder)
            .map_err(|e| e.to_string())?;
        std::fs::write(paths.avatars_dir().join(&avatar_file), &embedded)
            .map_err(|e| e.to_string())?;
        std::fs::write(paths.thumbnails_dir().join(&avatar_file), &placeholder)
            .map_err(|e| e.to_string())?;
        storage
            .upsert_character(Some(id), &payload.card, &avatar_file, payload.is_favorite)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(internal_err)?
    .map_err(|m| api_err(StatusCode::BAD_REQUEST, m))?;

    Ok(Json(saved))
}

/// Imports a SillyTavern `.png` (chara/ccv3) or `.json` character card via multipart form upload.
pub async fn import_character(
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> ApiResult<Json<StoredCharacter>> {
    let mut file_name = String::new();
    let mut file_bytes: Option<Vec<u8>> = None;

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| api_err(StatusCode::BAD_REQUEST, format!("multipart error: {e}")))?
    {
        if let Some(name) = field.file_name() {
            file_name = name.to_string();
        }
        let data = field
            .bytes()
            .await
            .map_err(|e| api_err(StatusCode::BAD_REQUEST, format!("read field failed: {e}")))?;
        if !data.is_empty() {
            file_bytes = Some(data.to_vec());
            break;
        }
    }

    let bytes = file_bytes.ok_or_else(|| {
        api_err(
            StatusCode::BAD_REQUEST,
            "no file uploaded in multipart body",
        )
    })?;

    let paths = state.paths.clone();
    let storage = state.storage.clone();
    let saved = tokio::task::spawn_blocking(move || -> Result<StoredCharacter, String> {
        paths.ensure_dirs().map_err(|e| e.to_string())?;
        let is_png = bytes.len() >= 8 && &bytes[..8] == b"\x89PNG\r\n\x1a\n";
        let is_charx = is_zip_bytes(&bytes) || file_name.to_ascii_lowercase().ends_with(".charx");
        let mut extracted_gallery: Vec<CharxAssetFile> = Vec::new();

        let (card, png_bytes, thumb_bytes) = if is_charx {
            let parsed = parse_charx_bytes(&bytes).map_err(|e| e.to_string())?;
            extracted_gallery = parsed.assets;
            let raw_img = match parsed.avatar_png {
                Some(img) => img,
                None => generate_placeholder_png(256).map_err(|e| e.to_string())?,
            };
            let thumb = generate_thumbnail_png(&raw_img, 256)
                .or_else(|_| generate_placeholder_png(256))
                .map_err(|e| e.to_string())?;
            let embedded = parsed
                .card
                .to_png_bytes(&thumb)
                .unwrap_or_else(|_| raw_img.clone());
            (parsed.card, embedded, thumb)
        } else if is_png {
            let card = CharacterCard::from_png_bytes(&bytes).map_err(|e| e.to_string())?;
            let thumb = generate_thumbnail_png(&bytes, 256)
                .or_else(|_| generate_placeholder_png(256))
                .map_err(|e| e.to_string())?;
            (card, bytes, thumb)
        } else {
            let card = CharacterCard::from_json_bytes(&bytes).map_err(|e| e.to_string())?;
            let placeholder = generate_placeholder_png(256).map_err(|e| e.to_string())?;
            let embedded = card.to_png_bytes(&placeholder).map_err(|e| e.to_string())?;
            (card, embedded, placeholder)
        };

        let mut card = card;
        if card.data.name.trim().is_empty() && !file_name.is_empty() {
            let stem = std::path::Path::new(&file_name)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("Imported Character");
            card.data.name = stem.to_string();
        }

        let id = uuid::Uuid::new_v4().to_string();
        let avatar_file = format!("{id}.png");
        std::fs::write(paths.avatars_dir().join(&avatar_file), &png_bytes)
            .map_err(|e| e.to_string())?;
        std::fs::write(paths.thumbnails_dir().join(&avatar_file), &thumb_bytes)
            .map_err(|e| e.to_string())?;

        if !extracted_gallery.is_empty() {
            let char_gallery = paths.gallery_dir().join(&id);
            let _ = std::fs::create_dir_all(&char_gallery);
            for (idx, asset) in extracted_gallery.iter().enumerate() {
                let leaf = std::path::Path::new(&asset.path)
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("asset.bin");
                let safe_leaf: String = leaf
                    .chars()
                    .map(|c| {
                        if c.is_alphanumeric() || c == '.' || c == '-' || c == '_' {
                            c
                        } else {
                            '_'
                        }
                    })
                    .collect();
                let target_name = format!("{idx:02}_{safe_leaf}");
                let _ = std::fs::write(char_gallery.join(target_name), &asset.bytes);
            }
        }

        storage
            .upsert_character(Some(id), &card, &avatar_file, None)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(internal_err)?
    .map_err(|m| api_err(StatusCode::BAD_REQUEST, m))?;

    Ok(Json(saved))
}

pub async fn get_character(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<StoredCharacter>> {
    let storage = state.storage.clone();
    let item = tokio::task::spawn_blocking(move || storage.get_character(&id))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?
        .ok_or_else(|| api_err(StatusCode::NOT_FOUND, "character not found"))?;
    Ok(Json(item))
}

#[derive(Debug, Deserialize)]
pub struct UpdateCharacterPayload {
    pub card: Option<CharacterCard>,
    pub is_favorite: Option<bool>,
}

pub async fn update_character(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(payload): Json<UpdateCharacterPayload>,
) -> ApiResult<Json<StoredCharacter>> {
    let storage = state.storage.clone();
    let updated =
        tokio::task::spawn_blocking(move || -> Result<Option<StoredCharacter>, String> {
            let Some(existing) = storage.get_character(&id).map_err(|e| e.to_string())? else {
                return Ok(None);
            };
            if let Some(card) = payload.card {
                let saved = storage
                    .upsert_character(Some(id), &card, &existing.avatar_file, payload.is_favorite)
                    .map_err(|e| e.to_string())?;
                Ok(Some(saved))
            } else if let Some(fav) = payload.is_favorite {
                storage
                    .set_character_favorite(&id, fav)
                    .map_err(|e| e.to_string())?;
                storage.get_character(&id).map_err(|e| e.to_string())
            } else {
                Ok(Some(existing))
            }
        })
        .await
        .map_err(internal_err)?
        .map_err(|m| api_err(StatusCode::BAD_REQUEST, m))?
        .ok_or_else(|| api_err(StatusCode::NOT_FOUND, "character not found"))?;

    Ok(Json(updated))
}

pub async fn delete_character(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<serde_json::Value>> {
    let storage = state.storage.clone();
    let paths = state.paths.clone();
    let deleted = tokio::task::spawn_blocking(move || -> rst_storage::StorageResult<bool> {
        if let Some(existing) = storage.get_character(&id)?
            && !existing.avatar_file.is_empty()
        {
            let _ = std::fs::remove_file(paths.avatars_dir().join(&existing.avatar_file));
            let _ = std::fs::remove_file(paths.thumbnails_dir().join(&existing.avatar_file));
        }
        storage.delete_character(&id)
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;

    Ok(Json(serde_json::json!({ "deleted": deleted })))
}

#[derive(Debug, Deserialize)]
pub struct ExportQuery {
    #[serde(default = "default_png")]
    pub format: String,
}

fn default_png() -> String {
    "png".to_string()
}

pub async fn export_character(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<ExportQuery>,
) -> ApiResult<Response> {
    let storage = state.storage.clone();
    let paths = state.paths.clone();
    let format = query.format.to_ascii_lowercase();

    let (bytes, content_type, filename) =
        tokio::task::spawn_blocking(move || -> Result<(Vec<u8>, &'static str, String), String> {
            let ch = storage
                .get_character(&id)
                .map_err(|e| e.to_string())?
                .ok_or_else(|| "character not found".to_string())?;

            let safe_name: String = ch
                .name
                .chars()
                .map(|c| {
                    if c.is_alphanumeric() || c == '-' || c == '_' {
                        c
                    } else {
                        '_'
                    }
                })
                .collect();

            if format == "json" {
                let val = ch.card.to_json_value_compat().map_err(|e| e.to_string())?;
                let out = serde_json::to_vec_pretty(&val).map_err(|e| e.to_string())?;
                Ok((
                    out,
                    "application/json; charset=utf-8",
                    format!("{safe_name}.json"),
                ))
            } else if format == "charx" {
                let avatar_path = paths.avatars_dir().join(&ch.avatar_file);
                let avatar_bytes = if !ch.avatar_file.is_empty() && avatar_path.is_file() {
                    std::fs::read(&avatar_path).ok()
                } else {
                    None
                };
                let mut extras = Vec::new();
                let char_gallery = paths.gallery_dir().join(&ch.id);
                if let Ok(entries) = std::fs::read_dir(&char_gallery) {
                    for entry in entries.flatten() {
                        if entry.metadata().map(|m| m.is_file()).unwrap_or(false)
                            && let Ok(data) = std::fs::read(entry.path())
                        {
                            let fname = entry.file_name().to_string_lossy().into_owned();
                            extras.push(CharxAssetFile {
                                path: format!("assets/gallery/{fname}"),
                                bytes: data,
                            });
                        }
                    }
                }
                let zip_out = export_charx_bytes(&ch.card, avatar_bytes.as_deref(), &extras)
                    .map_err(|e| e.to_string())?;
                Ok((zip_out, "application/zip", format!("{safe_name}.charx")))
            } else {
                let avatar_path = paths.avatars_dir().join(&ch.avatar_file);
                let base_png = if !ch.avatar_file.is_empty() && avatar_path.is_file() {
                    std::fs::read(&avatar_path).map_err(|e| e.to_string())?
                } else {
                    generate_placeholder_png(256).map_err(|e| e.to_string())?
                };
                let png = ch.card.to_png_bytes(&base_png).map_err(|e| e.to_string())?;
                Ok((png, "image/png", format!("{safe_name}.png")))
            }
        })
        .await
        .map_err(internal_err)?
        .map_err(|m| api_err(StatusCode::NOT_FOUND, m))?;

    let mut resp = Response::new(Body::from(bytes));
    *resp.status_mut() = StatusCode::OK;
    resp.headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
    if let Ok(cd) = HeaderValue::from_str(&format!("attachment; filename=\"{filename}\"")) {
        resp.headers_mut().insert(header::CONTENT_DISPOSITION, cd);
    }
    Ok(resp)
}

pub async fn serve_avatar(
    State(state): State<AppState>,
    Path(filename): Path<String>,
) -> ApiResult<Response> {
    serve_image_from(state.paths.avatars_dir(), &filename).await
}

pub async fn serve_thumbnail(
    State(state): State<AppState>,
    Path(filename): Path<String>,
) -> ApiResult<Response> {
    serve_image_from(state.paths.thumbnails_dir(), &filename).await
}

async fn serve_image_from(dir: std::path::PathBuf, filename: &str) -> ApiResult<Response> {
    if filename.contains("..") || filename.contains('/') || filename.contains('\\') {
        return Err(api_err(StatusCode::BAD_REQUEST, "invalid filename"));
    }
    let full = dir.join(filename);
    let bytes = tokio::fs::read(&full)
        .await
        .map_err(|_| api_err(StatusCode::NOT_FOUND, "image not found"))?;
    let mut resp = Response::new(Body::from(bytes));
    *resp.status_mut() = StatusCode::OK;
    resp.headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static("image/png"));
    Ok(resp)
}
