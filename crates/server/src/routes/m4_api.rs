use axum::Json;
use axum::body::Body;
use axum::extract::{Multipart, Path, Query, State};
use axum::response::Response;
use base64::Engine as _;
use http::{HeaderValue, StatusCode, header};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use rst_llm::{LlmChunk, fetch_embedding, stream_chat_completion};
use rst_prompt::{ImageAttachment, PromptMessage, PromptRole};
use rst_storage::{
    ChatStatsReport, DataMaidCleanResult, DataMaidReport, LocalUserRecord, VectorChunkInput,
    VectorCollectionSummary, VectorSearchHit, chunk_text, embed_text_local,
};

use crate::AppState;
use crate::routes::generate::{LlmConnectionInput, resolve_llm_config_public};
use crate::routes::{ApiResult, api_err, internal_err};

// =============================================================================
// M4-1: Vectors / RAG Store
// =============================================================================

pub async fn list_vector_collections(
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<VectorCollectionSummary>>> {
    let storage = state.storage.clone();
    let list = tokio::task::spawn_blocking(move || storage.list_vector_collections())
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(list))
}

#[derive(Debug, Deserialize)]
pub struct EmbeddingSourceConfig {
    /// `local` (built-in offline CJK/Latin embedder) or `openai` (remote `/embeddings`)
    #[serde(default = "default_local_mode")]
    pub mode: String,
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub secret_id: Option<String>,
}

fn default_local_mode() -> String {
    "local".to_string()
}

async fn compute_embedding(
    state: &AppState,
    cfg: Option<&EmbeddingSourceConfig>,
    text: &str,
) -> Result<Vec<f32>, String> {
    if let Some(c) = cfg
        && c.mode == "openai"
        && !c.base_url.trim().is_empty()
    {
        let sid = c.secret_id.as_deref().unwrap_or("openai_api_key");
        let api_key = state.secrets.get(sid).unwrap_or_default();
        return fetch_embedding(&c.base_url, &api_key, &c.model, text)
            .await
            .map_err(|e| e.to_string());
    }
    Ok(embed_text_local(text))
}

#[derive(Debug, Deserialize, Default)]
pub struct IndexOptionsPayload {
    #[serde(default)]
    pub embedding: Option<EmbeddingSourceConfig>,
    #[serde(default = "default_chunk_size")]
    pub chunk_size: usize,
    #[serde(default = "default_overlap")]
    pub overlap: usize,
}

fn default_chunk_size() -> usize {
    400
}
fn default_overlap() -> usize {
    60
}

pub async fn index_chat_vectors(
    State(state): State<AppState>,
    Path(chat_id): Path<String>,
    payload: Option<Json<IndexOptionsPayload>>,
) -> ApiResult<Json<Value>> {
    let opts = payload.map(|p| p.0).unwrap_or_default();
    let storage = state.storage.clone();
    let cid_read = chat_id.clone();
    let chat = tokio::task::spawn_blocking(move || storage.get_chat(&cid_read))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?
        .ok_or_else(|| api_err(StatusCode::NOT_FOUND, "chat not found"))?;

    let mut inputs = Vec::new();
    for msg in &chat.messages {
        if msg.is_hidden || msg.content.trim().is_empty() {
            continue;
        }
        let line = format!("{}: {}", msg.name, msg.content);
        for (idx, piece) in chunk_text(&line, opts.chunk_size, opts.overlap)
            .into_iter()
            .enumerate()
        {
            let emb = compute_embedding(&state, opts.embedding.as_ref(), &piece)
                .await
                .map_err(|m| api_err(StatusCode::BAD_GATEWAY, m))?;
            inputs.push(VectorChunkInput {
                source_id: format!("mes:{}", msg.mes_index),
                chunk_index: idx as i64,
                content: piece,
                embedding: emb,
                metadata: json!({ "chat_id": chat_id, "mes_index": msg.mes_index, "name": msg.name }),
            });
        }
    }

    let collection = format!("chat:{chat_id}");
    let storage = state.storage.clone();
    let col_save = collection.clone();
    let count =
        tokio::task::spawn_blocking(move || storage.replace_vector_collection(&col_save, &inputs))
            .await
            .map_err(internal_err)?
            .map_err(internal_err)?;

    Ok(Json(
        json!({ "collection": collection, "indexed_chunks": count }),
    ))
}

pub async fn index_worldbook_vectors(
    State(state): State<AppState>,
    Path(wb_id): Path<String>,
    payload: Option<Json<IndexOptionsPayload>>,
) -> ApiResult<Json<Value>> {
    let opts = payload.map(|p| p.0).unwrap_or_default();
    let storage = state.storage.clone();
    let wid_read = wb_id.clone();
    let wb = tokio::task::spawn_blocking(move || storage.get_worldbook(&wid_read))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?
        .ok_or_else(|| api_err(StatusCode::NOT_FOUND, "worldbook not found"))?;

    let mut inputs = Vec::new();
    for entry in wb.worldbook.entries.values() {
        if entry.disable || entry.content.trim().is_empty() {
            continue;
        }
        let text = format!(
            "[{} | {}]\n{}",
            entry.comment,
            entry.key.join(", "),
            entry.content
        );
        for (idx, piece) in chunk_text(&text, opts.chunk_size, opts.overlap)
            .into_iter()
            .enumerate()
        {
            let emb = compute_embedding(&state, opts.embedding.as_ref(), &piece)
                .await
                .map_err(|m| api_err(StatusCode::BAD_GATEWAY, m))?;
            inputs.push(VectorChunkInput {
                source_id: format!("uid:{}", entry.uid),
                chunk_index: idx as i64,
                content: piece,
                embedding: emb,
                metadata: json!({ "worldbook_id": wb_id, "uid": entry.uid, "comment": entry.comment }),
            });
        }
    }

    let collection = format!("worldbook:{wb_id}");
    let storage = state.storage.clone();
    let col_save = collection.clone();
    let count =
        tokio::task::spawn_blocking(move || storage.replace_vector_collection(&col_save, &inputs))
            .await
            .map_err(internal_err)?
            .map_err(internal_err)?;

    Ok(Json(
        json!({ "collection": collection, "indexed_chunks": count }),
    ))
}

#[derive(Debug, Deserialize)]
pub struct IndexTextPayload {
    #[serde(default = "default_databank")]
    pub collection: String,
    #[serde(default)]
    pub source_name: String,
    pub text: String,
    #[serde(default)]
    pub replace: bool,
    #[serde(default = "default_chunk_size")]
    pub chunk_size: usize,
    #[serde(default = "default_overlap")]
    pub overlap: usize,
    #[serde(default)]
    pub embedding: Option<EmbeddingSourceConfig>,
}

fn default_databank() -> String {
    "databank".to_string()
}

pub async fn index_text_vectors(
    State(state): State<AppState>,
    Json(payload): Json<IndexTextPayload>,
) -> ApiResult<Json<Value>> {
    let source_name = if payload.source_name.trim().is_empty() {
        "note".to_string()
    } else {
        payload.source_name.trim().to_string()
    };
    let mut inputs = Vec::new();
    for (idx, piece) in chunk_text(&payload.text, payload.chunk_size, payload.overlap)
        .into_iter()
        .enumerate()
    {
        let emb = compute_embedding(&state, payload.embedding.as_ref(), &piece)
            .await
            .map_err(|m| api_err(StatusCode::BAD_GATEWAY, m))?;
        inputs.push(VectorChunkInput {
            source_id: source_name.clone(),
            chunk_index: idx as i64,
            content: piece,
            embedding: emb,
            metadata: json!({ "source": source_name }),
        });
    }

    let storage = state.storage.clone();
    let col = payload.collection.clone();
    let replace = payload.replace;
    let count = tokio::task::spawn_blocking(move || {
        if replace {
            storage.replace_vector_collection(&col, &inputs)
        } else {
            storage.append_vector_chunks(&col, &inputs)
        }
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;

    Ok(Json(
        json!({ "collection": payload.collection, "indexed_chunks": count }),
    ))
}

#[derive(Debug, Deserialize)]
pub struct QueryVectorsPayload {
    pub query: String,
    #[serde(default)]
    pub collections: Vec<String>,
    #[serde(default = "default_top_k")]
    pub top_k: usize,
    #[serde(default = "default_min_score")]
    pub min_score: f32,
    #[serde(default)]
    pub embedding: Option<EmbeddingSourceConfig>,
}

fn default_top_k() -> usize {
    5
}
fn default_min_score() -> f32 {
    0.1
}

pub async fn query_vectors_api(
    State(state): State<AppState>,
    Json(payload): Json<QueryVectorsPayload>,
) -> ApiResult<Json<Vec<VectorSearchHit>>> {
    let q_emb = compute_embedding(&state, payload.embedding.as_ref(), &payload.query)
        .await
        .map_err(|m| api_err(StatusCode::BAD_GATEWAY, m))?;
    let storage = state.storage.clone();
    let hits = tokio::task::spawn_blocking(move || {
        storage.query_vectors(
            &payload.collections,
            &q_emb,
            payload.top_k,
            payload.min_score,
        )
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;
    Ok(Json(hits))
}

pub async fn delete_vector_collection_api(
    State(state): State<AppState>,
    Path(collection): Path<String>,
) -> ApiResult<Json<Value>> {
    let storage = state.storage.clone();
    let deleted =
        tokio::task::spawn_blocking(move || storage.delete_vector_collection(&collection))
            .await
            .map_err(internal_err)?
            .map_err(internal_err)?;
    Ok(Json(json!({ "deleted_chunks": deleted })))
}

// =============================================================================
// M4-2: Translate + TTS + STT
// =============================================================================

#[derive(Debug, Deserialize)]
pub struct TranslatePayload {
    pub text: String,
    #[serde(default = "default_target_lang")]
    pub target_lang: String,
    /// `llm` (uses active LLM) or `libretranslate` (uses `endpoint_url`)
    #[serde(default = "default_translate_provider")]
    pub provider: String,
    #[serde(default)]
    pub endpoint_url: String,
    #[serde(default)]
    pub llm: Option<LlmConnectionInput>,
}

fn default_target_lang() -> String {
    "Simplified Chinese".to_string()
}
fn default_translate_provider() -> String {
    "llm".to_string()
}

pub async fn translate_text(
    State(state): State<AppState>,
    Json(payload): Json<TranslatePayload>,
) -> ApiResult<Json<Value>> {
    if payload.text.trim().is_empty() {
        return Ok(Json(json!({ "translated": "" })));
    }

    if payload.provider == "libretranslate" && !payload.endpoint_url.trim().is_empty() {
        let client = rst_llm::build_http_client(None, None).map_err(internal_err)?;
        let resp = client
            .post(payload.endpoint_url.trim())
            .json(&json!({
                "q": payload.text,
                "source": "auto",
                "target": payload.target_lang,
                "format": "text"
            }))
            .send()
            .await
            .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
        let val: Value = resp
            .json()
            .await
            .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
        let out = val["translatedText"].as_str().unwrap_or_default();
        return Ok(Json(json!({ "translated": out })));
    }

    let llm_input = payload.llm.ok_or_else(|| {
        api_err(
            StatusCode::BAD_REQUEST,
            "llm configuration is required for LLM translation",
        )
    })?;
    let mut cfg = resolve_llm_config_public(&state, &llm_input);
    cfg.temperature = Some(0.2);
    let wire = vec![
        PromptMessage {
            role: PromptRole::System,
            content: format!(
                "You are a professional literary translator. Translate the user's text faithfully into {}. Output ONLY the translated text without explanations or quotes.",
                payload.target_lang
            ),
            name: None,
            images: Vec::new(),
        },
        PromptMessage {
            role: PromptRole::User,
            content: payload.text,
            name: None,
            images: Vec::new(),
        },
    ];
    let mut rx = stream_chat_completion(cfg, wire)
        .await
        .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
    let mut out = String::new();
    while let Some(chunk) = rx.recv().await {
        match chunk {
            Ok(LlmChunk::TextDelta(t)) => out.push_str(&t),
            Ok(LlmChunk::Done { .. }) => break,
            Ok(_) => {}
            Err(err) => return Err(api_err(StatusCode::BAD_GATEWAY, err.to_string())),
        }
    }
    Ok(Json(json!({ "translated": out.trim() })))
}

#[derive(Debug, Deserialize)]
pub struct TtsSpeakPayload {
    pub text: String,
    #[serde(default = "default_tts_base")]
    pub base_url: String,
    #[serde(default = "default_tts_model")]
    pub model: String,
    #[serde(default = "default_tts_voice")]
    pub voice: String,
    #[serde(default)]
    pub secret_id: Option<String>,
    #[serde(default)]
    pub speed: Option<f32>,
}

fn default_tts_base() -> String {
    "https://api.openai.com/v1".to_string()
}
fn default_tts_model() -> String {
    "tts-1".to_string()
}
fn default_tts_voice() -> String {
    "alloy".to_string()
}

pub async fn tts_speak(
    State(state): State<AppState>,
    Json(payload): Json<TtsSpeakPayload>,
) -> ApiResult<Response> {
    let base = payload.base_url.trim().trim_end_matches('/');
    let url = if base.ends_with("/audio/speech") {
        base.to_string()
    } else {
        format!("{base}/audio/speech")
    };
    let secret_id = payload.secret_id.as_deref().unwrap_or("openai_api_key");
    let api_key = state.secrets.get(secret_id).unwrap_or_default();

    let client = rst_llm::build_http_client(None, None).map_err(internal_err)?;
    let mut req = client.post(&url).json(&json!({
        "model": payload.model,
        "input": payload.text,
        "voice": payload.voice,
        "speed": payload.speed.unwrap_or(1.0),
        "response_format": "mp3"
    }));
    if !api_key.trim().is_empty() {
        req = req.bearer_auth(api_key.trim());
    }
    let upstream = req
        .send()
        .await
        .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
    if !upstream.status().is_success() {
        let code = upstream.status().as_u16();
        let body = upstream.text().await.unwrap_or_default();
        return Err(api_err(
            StatusCode::BAD_GATEWAY,
            format!("TTS HTTP {code}: {body}"),
        ));
    }
    let content_type = upstream
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("audio/mpeg")
        .to_string();
    let bytes = upstream
        .bytes()
        .await
        .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;

    let mut resp = Response::new(Body::from(bytes));
    *resp.status_mut() = StatusCode::OK;
    if let Ok(hv) = HeaderValue::from_str(&content_type) {
        resp.headers_mut().insert(header::CONTENT_TYPE, hv);
    }
    Ok(resp)
}

pub async fn stt_transcribe(
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> ApiResult<Json<Value>> {
    let mut base_url = "https://api.openai.com/v1".to_string();
    let mut model = "whisper-1".to_string();
    let mut file_name = "audio.webm".to_string();
    let mut audio_bytes: Option<Vec<u8>> = None;

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| api_err(StatusCode::BAD_REQUEST, e.to_string()))?
    {
        let name = field.name().unwrap_or("").to_string();
        match name.as_str() {
            "base_url" => {
                if let Ok(t) = field.text().await
                    && !t.trim().is_empty()
                {
                    base_url = t;
                }
            }
            "model" => {
                if let Ok(t) = field.text().await
                    && !t.trim().is_empty()
                {
                    model = t;
                }
            }
            _ => {
                if let Some(fnm) = field.file_name() {
                    file_name = fnm.to_string();
                }
                if let Ok(b) = field.bytes().await
                    && !b.is_empty()
                {
                    audio_bytes = Some(b.to_vec());
                }
            }
        }
    }

    let bytes =
        audio_bytes.ok_or_else(|| api_err(StatusCode::BAD_REQUEST, "no audio file uploaded"))?;
    let api_key = state.secrets.get("openai_api_key").unwrap_or_default();
    let url = format!(
        "{}/audio/transcriptions",
        base_url.trim().trim_end_matches('/')
    );

    let part = reqwest::multipart::Part::bytes(bytes).file_name(file_name);
    let form = reqwest::multipart::Form::new()
        .text("model", model)
        .part("file", part);

    let client = rst_llm::build_http_client(None, None).map_err(internal_err)?;
    let mut req = client.post(&url).multipart(form);
    if !api_key.trim().is_empty() {
        req = req.bearer_auth(api_key.trim());
    }
    let upstream = req
        .send()
        .await
        .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
    if !upstream.status().is_success() {
        let code = upstream.status().as_u16();
        let body = upstream.text().await.unwrap_or_default();
        return Err(api_err(
            StatusCode::BAD_GATEWAY,
            format!("STT HTTP {code}: {body}"),
        ));
    }
    let val: Value = upstream
        .json()
        .await
        .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
    Ok(Json(
        json!({ "text": val["text"].as_str().unwrap_or_default() }),
    ))
}

// =============================================================================
// M4-3: Image Generation (OpenAI / A1111 WebUI / ComfyUI) + Captioning + Gallery
// =============================================================================

#[derive(Debug, Deserialize)]
pub struct ImageGeneratePayload {
    /// `openai` | `a1111` | `comfyui`
    #[serde(default = "default_img_provider")]
    pub provider: String,
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub model: String,
    pub prompt: String,
    #[serde(default)]
    pub negative_prompt: String,
    #[serde(default = "default_img_dim")]
    pub width: u32,
    #[serde(default = "default_img_dim")]
    pub height: u32,
    #[serde(default = "default_steps")]
    pub steps: u32,
    #[serde(default = "default_gallery_folder")]
    pub folder: String,
    #[serde(default)]
    pub secret_id: Option<String>,
}

fn default_img_provider() -> String {
    "openai".to_string()
}
fn default_img_dim() -> u32 {
    1024
}
fn default_steps() -> u32 {
    24
}
fn default_gallery_folder() -> String {
    "general".to_string()
}

fn sanitize_segment(raw: &str, fallback: &str) -> String {
    let clean: String = raw
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .take(48)
        .collect();
    if clean.is_empty() {
        fallback.to_string()
    } else {
        clean
    }
}

pub async fn generate_image(
    State(state): State<AppState>,
    Json(payload): Json<ImageGeneratePayload>,
) -> ApiResult<Json<Value>> {
    let client = rst_llm::build_http_client(None, None).map_err(internal_err)?;
    let img_bytes: Vec<u8> = match payload.provider.as_str() {
        "a1111" => {
            let base = if payload.base_url.trim().is_empty() {
                "http://127.0.0.1:7860"
            } else {
                payload.base_url.trim().trim_end_matches('/')
            };
            let resp = client
                .post(format!("{base}/sdapi/v1/txt2img"))
                .json(&json!({
                    "prompt": payload.prompt,
                    "negative_prompt": payload.negative_prompt,
                    "width": payload.width,
                    "height": payload.height,
                    "steps": payload.steps,
                }))
                .send()
                .await
                .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
            if !resp.status().is_success() {
                return Err(api_err(
                    StatusCode::BAD_GATEWAY,
                    format!(
                        "A1111 HTTP {}: {}",
                        resp.status(),
                        resp.text().await.unwrap_or_default()
                    ),
                ));
            }
            let val: Value = resp
                .json()
                .await
                .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
            let b64 = val["images"][0]
                .as_str()
                .ok_or_else(|| api_err(StatusCode::BAD_GATEWAY, "A1111 returned no images"))?;
            base64::engine::general_purpose::STANDARD
                .decode(b64)
                .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?
        }
        "comfyui" => {
            let base = if payload.base_url.trim().is_empty() {
                "http://127.0.0.1:8188"
            } else {
                payload.base_url.trim().trim_end_matches('/')
            };
            let ckpt = if payload.model.trim().is_empty() {
                "v1-5-pruned-emaonly.safetensors"
            } else {
                payload.model.trim()
            };
            let workflow = json!({
                "prompt": {
                    "3": { "class_type": "KSampler", "inputs": { "seed": chrono::Utc::now().timestamp() & 0x7fff_ffff, "steps": payload.steps, "cfg": 7, "sampler_name": "euler", "scheduler": "normal", "denoise": 1, "model": ["4", 0], "positive": ["6", 0], "negative": ["7", 0], "latent_image": ["5", 0] } },
                    "4": { "class_type": "CheckpointLoaderSimple", "inputs": { "ckpt_name": ckpt } },
                    "5": { "class_type": "EmptyLatentImage", "inputs": { "width": payload.width, "height": payload.height, "batch_size": 1 } },
                    "6": { "class_type": "CLIPTextEncode", "inputs": { "text": payload.prompt, "clip": ["4", 1] } },
                    "7": { "class_type": "CLIPTextEncode", "inputs": { "text": payload.negative_prompt, "clip": ["4", 1] } },
                    "8": { "class_type": "VAEDecode", "inputs": { "samples": ["3", 0], "vae": ["4", 2] } },
                    "9": { "class_type": "SaveImage", "inputs": { "filename_prefix": "RST", "images": ["8", 0] } }
                }
            });
            let resp = client
                .post(format!("{base}/prompt"))
                .json(&workflow)
                .send()
                .await
                .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
            if !resp.status().is_success() {
                return Err(api_err(
                    StatusCode::BAD_GATEWAY,
                    format!(
                        "ComfyUI HTTP {}: {}",
                        resp.status(),
                        resp.text().await.unwrap_or_default()
                    ),
                ));
            }
            let queued: Value = resp
                .json()
                .await
                .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
            let prompt_id = queued["prompt_id"]
                .as_str()
                .ok_or_else(|| api_err(StatusCode::BAD_GATEWAY, "ComfyUI missing prompt_id"))?;
            let mut found_img = None;
            for _ in 0..45 {
                tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                if let Ok(hist_resp) = client
                    .get(format!("{base}/history/{prompt_id}"))
                    .send()
                    .await
                    && let Ok(hist) = hist_resp.json::<Value>().await
                    && let Some(imgs) = hist[prompt_id]["outputs"]["9"]["images"].as_array()
                    && let Some(first) = imgs.first()
                {
                    let fname = first["filename"].as_str().unwrap_or("");
                    let sub = first["subfolder"].as_str().unwrap_or("");
                    let view_url =
                        format!("{base}/view?filename={fname}&subfolder={sub}&type=output");
                    if let Ok(img_resp) = client.get(&view_url).send().await
                        && let Ok(b) = img_resp.bytes().await
                    {
                        found_img = Some(b.to_vec());
                        break;
                    }
                }
            }
            found_img.ok_or_else(|| api_err(StatusCode::GATEWAY_TIMEOUT, "ComfyUI timed out"))?
        }
        _ => {
            let base = if payload.base_url.trim().is_empty() {
                "https://api.openai.com/v1"
            } else {
                payload.base_url.trim().trim_end_matches('/')
            };
            let sid = payload.secret_id.as_deref().unwrap_or("openai_api_key");
            let api_key = state.secrets.get(sid).unwrap_or_default();
            let model = if payload.model.trim().is_empty() {
                "dall-e-3"
            } else {
                payload.model.trim()
            };
            let mut req = client
                .post(format!("{base}/images/generations"))
                .json(&json!({
                    "model": model,
                    "prompt": payload.prompt,
                    "size": format!("{}x{}", payload.width, payload.height),
                    "response_format": "b64_json"
                }));
            if !api_key.trim().is_empty() {
                req = req.bearer_auth(api_key.trim());
            }
            let resp = req
                .send()
                .await
                .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
            if !resp.status().is_success() {
                return Err(api_err(
                    StatusCode::BAD_GATEWAY,
                    format!(
                        "Image API HTTP {}: {}",
                        resp.status(),
                        resp.text().await.unwrap_or_default()
                    ),
                ));
            }
            let val: Value = resp
                .json()
                .await
                .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
            if let Some(b64) = val["data"][0]["b64_json"].as_str() {
                base64::engine::general_purpose::STANDARD
                    .decode(b64)
                    .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?
            } else if let Some(img_url) = val["data"][0]["url"].as_str() {
                client
                    .get(img_url)
                    .send()
                    .await
                    .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?
                    .bytes()
                    .await
                    .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?
                    .to_vec()
            } else {
                return Err(api_err(
                    StatusCode::BAD_GATEWAY,
                    "Image API returned no image data",
                ));
            }
        }
    };

    let folder = sanitize_segment(&payload.folder, "general");
    let filename = format!("gen_{}.png", chrono::Utc::now().timestamp_millis());
    let dir = state.paths.gallery_dir().join(&folder);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(internal_err)?;
    tokio::fs::write(dir.join(&filename), &img_bytes)
        .await
        .map_err(internal_err)?;

    Ok(Json(json!({
        "folder": folder,
        "filename": filename,
        "url": format!("/api/gallery/file/{folder}/{filename}"),
        "prompt": payload.prompt
    })))
}

#[derive(Debug, Deserialize)]
pub struct CaptionImagePayload {
    pub image: ImageAttachment,
    pub llm: LlmConnectionInput,
    #[serde(default)]
    pub prompt: Option<String>,
}

pub async fn caption_image(
    State(state): State<AppState>,
    Json(payload): Json<CaptionImagePayload>,
) -> ApiResult<Json<Value>> {
    let mut cfg = resolve_llm_config_public(&state, &payload.llm);
    cfg.max_tokens = Some(256);
    let instruction = payload.prompt.unwrap_or_else(|| {
        "Describe this image concisely in vivid detail suitable for roleplay scene context."
            .to_string()
    });
    let wire = vec![PromptMessage {
        role: PromptRole::User,
        content: instruction,
        name: None,
        images: vec![payload.image],
    }];
    let mut rx = stream_chat_completion(cfg, wire)
        .await
        .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
    let mut out = String::new();
    while let Some(chunk) = rx.recv().await {
        match chunk {
            Ok(LlmChunk::TextDelta(t)) => out.push_str(&t),
            Ok(LlmChunk::Done { .. }) => break,
            Ok(_) => {}
            Err(err) => return Err(api_err(StatusCode::BAD_GATEWAY, err.to_string())),
        }
    }
    Ok(Json(json!({ "caption": out.trim() })))
}

#[derive(Debug, Serialize)]
pub struct GalleryItem {
    pub folder: String,
    pub filename: String,
    pub url: String,
    pub size: u64,
}

#[derive(Debug, Deserialize)]
pub struct GalleryQuery {
    #[serde(default)]
    pub folder: Option<String>,
}

pub async fn list_gallery(
    State(state): State<AppState>,
    Query(query): Query<GalleryQuery>,
) -> ApiResult<Json<Vec<GalleryItem>>> {
    let root = state.paths.gallery_dir();
    let folder_filter = query.folder.map(|f| sanitize_segment(&f, "general"));
    let items = tokio::task::spawn_blocking(move || -> std::io::Result<Vec<GalleryItem>> {
        std::fs::create_dir_all(&root)?;
        let mut out = Vec::new();
        for entry in std::fs::read_dir(&root)? {
            let entry = entry?;
            if !entry.metadata()?.is_dir() {
                continue;
            }
            let folder = entry.file_name().to_string_lossy().into_owned();
            if let Some(ref want) = folder_filter
                && &folder != want
            {
                continue;
            }
            for file in std::fs::read_dir(entry.path())? {
                let file = file?;
                let meta = file.metadata()?;
                if meta.is_file() {
                    let filename = file.file_name().to_string_lossy().into_owned();
                    out.push(GalleryItem {
                        url: format!("/api/gallery/file/{folder}/{filename}"),
                        folder: folder.clone(),
                        filename,
                        size: meta.len(),
                    });
                }
            }
        }
        out.sort_by(|a, b| b.filename.cmp(&a.filename));
        Ok(out)
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;
    Ok(Json(items))
}

pub async fn upload_gallery(
    State(state): State<AppState>,
    Query(query): Query<GalleryQuery>,
    mut multipart: Multipart,
) -> ApiResult<Json<GalleryItem>> {
    let folder = sanitize_segment(query.folder.as_deref().unwrap_or("general"), "general");
    let mut file_name = format!("asset_{}.png", chrono::Utc::now().timestamp_millis());
    let mut data_bytes: Option<Vec<u8>> = None;

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| api_err(StatusCode::BAD_REQUEST, e.to_string()))?
    {
        if let Some(fnm) = field.file_name() {
            file_name = fnm
                .chars()
                .map(|c| {
                    if c.is_alphanumeric() || c == '.' || c == '-' || c == '_' {
                        c
                    } else {
                        '_'
                    }
                })
                .collect();
        }
        let b = field
            .bytes()
            .await
            .map_err(|e| api_err(StatusCode::BAD_REQUEST, e.to_string()))?;
        if !b.is_empty() {
            data_bytes = Some(b.to_vec());
            break;
        }
    }

    let bytes = data_bytes.ok_or_else(|| api_err(StatusCode::BAD_REQUEST, "no file uploaded"))?;
    let dir = state.paths.gallery_dir().join(&folder);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(internal_err)?;
    tokio::fs::write(dir.join(&file_name), &bytes)
        .await
        .map_err(internal_err)?;

    Ok(Json(GalleryItem {
        url: format!("/api/gallery/file/{folder}/{file_name}"),
        folder,
        filename: file_name,
        size: bytes.len() as u64,
    }))
}

pub async fn serve_gallery_file(
    State(state): State<AppState>,
    Path((folder, filename)): Path<(String, String)>,
) -> ApiResult<Response> {
    if folder.contains("..")
        || filename.contains("..")
        || filename.contains('/')
        || filename.contains('\\')
    {
        return Err(api_err(StatusCode::BAD_REQUEST, "invalid path"));
    }
    let full = state.paths.gallery_dir().join(&folder).join(&filename);
    let bytes = tokio::fs::read(&full)
        .await
        .map_err(|_| api_err(StatusCode::NOT_FOUND, "gallery file not found"))?;
    let lower = filename.to_ascii_lowercase();
    let mime = if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else {
        "image/png"
    };
    let mut resp = Response::new(Body::from(bytes));
    *resp.status_mut() = StatusCode::OK;
    resp.headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
    Ok(resp)
}

pub async fn delete_gallery_file(
    State(state): State<AppState>,
    Path((folder, filename)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    if folder.contains("..")
        || filename.contains("..")
        || filename.contains('/')
        || filename.contains('\\')
    {
        return Err(api_err(StatusCode::BAD_REQUEST, "invalid path"));
    }
    let deleted = tokio::fs::remove_file(state.paths.gallery_dir().join(&folder).join(&filename))
        .await
        .is_ok();
    Ok(Json(json!({ "deleted": deleted })))
}

// =============================================================================
// M4-4: Expressions (Sprites) + Emotion Classifier + Stats
// =============================================================================

#[derive(Debug, Serialize)]
pub struct SpriteEntry {
    pub emotion: String,
    pub filename: String,
    pub url: String,
}

pub async fn list_sprites(
    State(state): State<AppState>,
    Path(char_id): Path<String>,
) -> ApiResult<Json<Vec<SpriteEntry>>> {
    let safe_char = sanitize_segment(&char_id, "default");
    let dir = state.paths.sprites_dir().join(&safe_char);
    let list = tokio::task::spawn_blocking(move || -> std::io::Result<Vec<SpriteEntry>> {
        if !dir.is_dir() {
            return Ok(Vec::new());
        }
        let mut out = Vec::new();
        for entry in std::fs::read_dir(&dir)? {
            let entry = entry?;
            if entry.metadata()?.is_file() {
                let filename = entry.file_name().to_string_lossy().into_owned();
                let emotion = std::path::Path::new(&filename)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("neutral")
                    .to_string();
                out.push(SpriteEntry {
                    url: format!("/api/sprites/file/{safe_char}/{filename}"),
                    emotion,
                    filename,
                });
            }
        }
        out.sort_by(|a, b| a.emotion.cmp(&b.emotion));
        Ok(out)
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;
    Ok(Json(list))
}

pub async fn upload_sprite(
    State(state): State<AppState>,
    Path((char_id, emotion)): Path<(String, String)>,
    mut multipart: Multipart,
) -> ApiResult<Json<SpriteEntry>> {
    let safe_char = sanitize_segment(&char_id, "default");
    let safe_emo = sanitize_segment(&emotion.to_ascii_lowercase(), "neutral");
    let mut ext = "png".to_string();
    let mut bytes: Option<Vec<u8>> = None;

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| api_err(StatusCode::BAD_REQUEST, e.to_string()))?
    {
        if let Some(fnm) = field.file_name()
            && let Some(e) = std::path::Path::new(fnm)
                .extension()
                .and_then(|s| s.to_str())
        {
            ext = sanitize_segment(&e.to_ascii_lowercase(), "png");
        }
        let b = field
            .bytes()
            .await
            .map_err(|e| api_err(StatusCode::BAD_REQUEST, e.to_string()))?;
        if !b.is_empty() {
            bytes = Some(b.to_vec());
            break;
        }
    }

    let data = bytes.ok_or_else(|| api_err(StatusCode::BAD_REQUEST, "no sprite uploaded"))?;
    let dir = state.paths.sprites_dir().join(&safe_char);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(internal_err)?;
    let filename = format!("{safe_emo}.{ext}");
    tokio::fs::write(dir.join(&filename), &data)
        .await
        .map_err(internal_err)?;

    Ok(Json(SpriteEntry {
        url: format!("/api/sprites/file/{safe_char}/{filename}"),
        emotion: safe_emo,
        filename,
    }))
}

pub async fn serve_sprite(
    State(state): State<AppState>,
    Path((char_id, filename)): Path<(String, String)>,
) -> ApiResult<Response> {
    if char_id.contains("..")
        || filename.contains("..")
        || filename.contains('/')
        || filename.contains('\\')
    {
        return Err(api_err(StatusCode::BAD_REQUEST, "invalid sprite path"));
    }
    let full = state.paths.sprites_dir().join(&char_id).join(&filename);
    let bytes = tokio::fs::read(&full)
        .await
        .map_err(|_| api_err(StatusCode::NOT_FOUND, "sprite not found"))?;
    let lower = filename.to_ascii_lowercase();
    let mime = if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else {
        "image/png"
    };
    let mut resp = Response::new(Body::from(bytes));
    *resp.status_mut() = StatusCode::OK;
    resp.headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
    Ok(resp)
}

pub async fn delete_sprite(
    State(state): State<AppState>,
    Path((char_id, filename)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    if char_id.contains("..")
        || filename.contains("..")
        || filename.contains('/')
        || filename.contains('\\')
    {
        return Err(api_err(StatusCode::BAD_REQUEST, "invalid sprite path"));
    }
    let deleted = tokio::fs::remove_file(state.paths.sprites_dir().join(&char_id).join(&filename))
        .await
        .is_ok();
    Ok(Json(json!({ "deleted": deleted })))
}

#[derive(Debug, Deserialize)]
pub struct ClassifyExpressionPayload {
    pub text: String,
}

/// Fast, offline CJK+English emotion classifier mapping text to standard ST sprite emotions.
pub async fn classify_expression(
    Json(payload): Json<ClassifyExpressionPayload>,
) -> ApiResult<Json<Value>> {
    let lower = payload.text.to_lowercase();
    let rules: &[(&str, &[&str])] = &[
        (
            "joy",
            &[
                "开心", "高兴", "微笑", "笑了", "哈哈", "愉快", "笑", "happy", "smile", "laugh",
                "grin", "cheer",
            ],
        ),
        (
            "love",
            &[
                "喜欢",
                "爱",
                "脸红",
                "害羞",
                "温柔",
                "心跳",
                "blush",
                "love",
                "affection",
                "shy",
                "darling",
            ],
        ),
        (
            "anger",
            &[
                "生气", "愤怒", "怒", "烦", "讨厌", "可恶", "哼", "angry", "furious", "rage",
                "glare", "annoy",
            ],
        ),
        (
            "sadness",
            &[
                "难过", "伤心", "哭", "泪", "遗憾", "抱歉", "叹气", "sad", "cry", "tear", "sorry",
                "sigh",
            ],
        ),
        (
            "surprise",
            &[
                "惊讶",
                "吃惊",
                "震惊",
                "居然",
                "什么？！",
                "surprised",
                "shock",
                "gasp",
                "whoa",
                "what?!",
            ],
        ),
        (
            "fear",
            &[
                "害怕", "恐惧", "颤抖", "紧张", "不敢", "scared", "afraid", "fear", "tremble",
                "nervous",
            ],
        ),
    ];

    let mut best_emo = "neutral";
    let mut best_hits = 0usize;
    for (emo, keywords) in rules {
        let hits = keywords.iter().filter(|kw| lower.contains(**kw)).count();
        if hits > best_hits {
            best_hits = hits;
            best_emo = emo;
        }
    }

    Ok(Json(
        json!({ "emotion": best_emo, "confidence": if best_hits > 0 { 0.85 } else { 0.5 } }),
    ))
}

pub async fn get_global_stats(State(state): State<AppState>) -> ApiResult<Json<ChatStatsReport>> {
    let storage = state.storage.clone();
    let report = tokio::task::spawn_blocking(move || storage.compute_stats(None))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(report))
}

pub async fn get_chat_stats(
    State(state): State<AppState>,
    Path(chat_id): Path<String>,
) -> ApiResult<Json<ChatStatsReport>> {
    let storage = state.storage.clone();
    let report = tokio::task::spawn_blocking(move || storage.compute_stats(Some(&chat_id)))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(report))
}

// =============================================================================
// M4-5: Data Maid & Multi-User Accounts
// =============================================================================

pub async fn scan_data_maid(State(state): State<AppState>) -> ApiResult<Json<DataMaidReport>> {
    let storage = state.storage.clone();
    let paths = state.paths.clone();
    let report = tokio::task::spawn_blocking(move || storage.scan_data_maid(&paths))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(report))
}

#[derive(Debug, Deserialize)]
pub struct CleanDataMaidPayload {
    #[serde(default)]
    pub clean_thumbnails: bool,
    #[serde(default)]
    pub clean_avatars: bool,
    #[serde(default)]
    pub clean_old_backups: bool,
    #[serde(default)]
    pub vacuum_db: bool,
}

pub async fn clean_data_maid(
    State(state): State<AppState>,
    Json(payload): Json<CleanDataMaidPayload>,
) -> ApiResult<Json<DataMaidCleanResult>> {
    let storage = state.storage.clone();
    let paths = state.paths.clone();
    let res = tokio::task::spawn_blocking(move || {
        storage.clean_data_maid(
            &paths,
            payload.clean_thumbnails,
            payload.clean_avatars,
            payload.clean_old_backups,
            payload.vacuum_db,
        )
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;
    Ok(Json(res))
}

pub async fn list_users(State(state): State<AppState>) -> ApiResult<Json<Vec<LocalUserRecord>>> {
    let storage = state.storage.clone();
    let list = tokio::task::spawn_blocking(move || storage.list_users())
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(list))
}

#[derive(Debug, Deserialize)]
pub struct CreateUserPayload {
    pub handle: String,
    #[serde(default)]
    pub display_name: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub is_admin: bool,
}

pub async fn create_user(
    State(state): State<AppState>,
    Json(payload): Json<CreateUserPayload>,
) -> ApiResult<Json<LocalUserRecord>> {
    if payload.handle.trim().is_empty() {
        return Err(api_err(StatusCode::BAD_REQUEST, "handle must not be empty"));
    }
    let storage = state.storage.clone();
    let created = tokio::task::spawn_blocking(move || {
        storage.create_user(
            &payload.handle,
            &payload.display_name,
            &payload.password,
            payload.is_admin,
        )
    })
    .await
    .map_err(internal_err)?
    .map_err(|e| api_err(StatusCode::BAD_REQUEST, e.to_string()))?;
    Ok(Json(created))
}

pub async fn delete_user(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let storage = state.storage.clone();
    let deleted = tokio::task::spawn_blocking(move || storage.delete_user(&id))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(json!({ "deleted": deleted })))
}
