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
    /// `openai` | `a1111` | `comfyui` | `gemini` | `pollinations`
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
    #[serde(default)]
    pub cfg_scale: Option<f64>,
    #[serde(default)]
    pub seed: Option<i64>,
    #[serde(default)]
    pub sampler_name: Option<String>,
    #[serde(default)]
    pub scheduler: Option<String>,
    /// Optional custom ComfyUI API-format workflow JSON (supports `%prompt%` placeholders OR auto-detection).
    #[serde(default)]
    pub comfy_workflow_json: Option<String>,
    /// Timeout in seconds for generation polling / API wait (default 300s for large models like MOSS/Flux).
    #[serde(default = "default_img_timeout_secs")]
    pub timeout_secs: u64,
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
fn default_img_timeout_secs() -> u64 {
    300
}
fn default_gallery_folder() -> String {
    "general".to_string()
}

fn resolve_seed(seed: Option<i64>) -> i64 {
    match seed {
        Some(s) if s >= 0 => s,
        _ => (chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0) & 0x7fff_ffff)
            .max(1),
    }
}

fn substitute_comfy_placeholders(
    val: &mut Value,
    prompt: &str,
    neg: &str,
    width: u32,
    height: u32,
    steps: u32,
    cfg: f64,
    seed: i64,
    model: &str,
    sampler: &str,
    scheduler: &str,
    replaced_prompt: &mut bool,
    replaced_neg: &mut bool,
) {
    match val {
        Value::String(s) => {
            let trimmed = s.trim();
            if trimmed == "%width%" {
                *val = json!(width);
                return;
            }
            if trimmed == "%height%" {
                *val = json!(height);
                return;
            }
            if trimmed == "%steps%" {
                *val = json!(steps);
                return;
            }
            if trimmed == "%seed%" {
                *val = json!(seed);
                return;
            }
            if trimmed == "%cfg%" || trimmed == "%cfg_scale%" {
                *val = json!(cfg);
                return;
            }
            if s.contains("%prompt%") {
                *replaced_prompt = true;
                *s = s.replace("%prompt%", prompt);
            }
            if s.contains("%negative_prompt%") {
                *replaced_neg = true;
                *s = s.replace("%negative_prompt%", neg);
            }
            if s.contains("%model%") && !model.is_empty() {
                *s = s.replace("%model%", model);
            }
            if s.contains("%sampler%") && !sampler.is_empty() {
                *s = s.replace("%sampler%", sampler);
            }
            if s.contains("%scheduler%") && !scheduler.is_empty() {
                *s = s.replace("%scheduler%", scheduler);
            }
            if s.contains("%width%") {
                *s = s.replace("%width%", &width.to_string());
            }
            if s.contains("%height%") {
                *s = s.replace("%height%", &height.to_string());
            }
            if s.contains("%steps%") {
                *s = s.replace("%steps%", &steps.to_string());
            }
            if s.contains("%seed%") {
                *s = s.replace("%seed%", &seed.to_string());
            }
            if s.contains("%cfg%") || s.contains("%cfg_scale%") {
                *s = s
                    .replace("%cfg_scale%", &cfg.to_string())
                    .replace("%cfg%", &cfg.to_string());
            }
        }
        Value::Array(arr) => {
            for item in arr {
                substitute_comfy_placeholders(
                    item,
                    prompt,
                    neg,
                    width,
                    height,
                    steps,
                    cfg,
                    seed,
                    model,
                    sampler,
                    scheduler,
                    replaced_prompt,
                    replaced_neg,
                );
            }
        }
        Value::Object(map) => {
            for (_, v) in map.iter_mut() {
                substitute_comfy_placeholders(
                    v,
                    prompt,
                    neg,
                    width,
                    height,
                    steps,
                    cfg,
                    seed,
                    model,
                    sampler,
                    scheduler,
                    replaced_prompt,
                    replaced_neg,
                );
            }
        }
        _ => {}
    }
}

fn linked_node_id(input_val: Option<&Value>) -> Option<String> {
    let arr = input_val?.as_array()?;
    let first = arr.first()?;
    if let Some(s) = first.as_str() {
        Some(s.to_string())
    } else {
        first.as_i64().map(|n| n.to_string())
    }
}

/// Builds a ComfyUI `/prompt` submission body from either a custom API-format workflow JSON
/// (supporting both SillyTavern `%prompt%` placeholders AND automatic node detection for raw
/// ComfyUI exports like MOSS / Flux / SDXL / SD3.5) or the built-in SD1.5 default workflow.
pub(crate) fn build_comfy_prompt_body(payload: &ImageGeneratePayload) -> Result<Value, String> {
    let seed = resolve_seed(payload.seed);
    let cfg = payload.cfg_scale.unwrap_or(7.0);
    let sampler = payload.sampler_name.as_deref().unwrap_or("").trim();
    let scheduler = payload.scheduler.as_deref().unwrap_or("").trim();

    if let Some(raw_wf) = payload
        .comfy_workflow_json
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let parsed: Value = serde_json::from_str(raw_wf)
            .map_err(|e| format!("Invalid ComfyUI workflow JSON: {e}"))?;
        let mut graph = if let Some(inner) = parsed.get("prompt").filter(|v| v.is_object()) {
            inner.clone()
        } else if parsed.is_object() {
            parsed
        } else {
            return Err("ComfyUI workflow JSON must be an API-format node object".to_string());
        };

        let mut replaced_prompt = false;
        let mut replaced_neg = false;
        substitute_comfy_placeholders(
            &mut graph,
            &payload.prompt,
            &payload.negative_prompt,
            payload.width,
            payload.height,
            payload.steps,
            cfg,
            seed,
            payload.model.trim(),
            sampler,
            scheduler,
            &mut replaced_prompt,
            &mut replaced_neg,
        );

        // Auto-detect sampler/prompt/latent nodes when pasting a raw ComfyUI API JSON without `%prompt%` tokens
        if let Some(nodes) = graph.as_object_mut() {
            let mut pos_id: Option<String> = None;
            let mut neg_id: Option<String> = None;
            let mut latent_id: Option<String> = None;
            let mut sampler_id: Option<String> = None;

            for (nid, node) in nodes.iter() {
                let ct = node["class_type"].as_str().unwrap_or("");
                if matches!(
                    ct,
                    "KSampler" | "KSamplerAdvanced" | "SamplerCustom" | "SamplerCustomAdvanced"
                ) {
                    sampler_id = Some(nid.clone());
                    let inputs = &node["inputs"];
                    pos_id = linked_node_id(inputs.get("positive"));
                    neg_id = linked_node_id(inputs.get("negative"));
                    latent_id = linked_node_id(inputs.get("latent_image"));
                    break;
                }
            }

            if let Some(ref sid) = sampler_id
                && let Some(inputs) = nodes.get_mut(sid).and_then(|n| n["inputs"].as_object_mut())
            {
                if inputs.contains_key("seed") {
                    inputs.insert("seed".to_string(), json!(seed));
                } else if inputs.contains_key("noise_seed") {
                    inputs.insert("noise_seed".to_string(), json!(seed));
                }
                if payload.steps > 0 && inputs.contains_key("steps") {
                    inputs.insert("steps".to_string(), json!(payload.steps));
                }
                if let Some(explicit_cfg) = payload.cfg_scale
                    && inputs.contains_key("cfg")
                {
                    inputs.insert("cfg".to_string(), json!(explicit_cfg));
                }
                if !sampler.is_empty() && inputs.contains_key("sampler_name") {
                    inputs.insert("sampler_name".to_string(), json!(sampler));
                }
                if !scheduler.is_empty() && inputs.contains_key("scheduler") {
                    inputs.insert("scheduler".to_string(), json!(scheduler));
                }
            }

            if !replaced_prompt
                && !payload.prompt.trim().is_empty()
                && let Some(ref pid) = pos_id
                && let Some(inputs) = nodes.get_mut(pid).and_then(|n| n["inputs"].as_object_mut())
            {
                if inputs.contains_key("text") {
                    inputs.insert("text".to_string(), json!(payload.prompt));
                } else if inputs.contains_key("prompt") {
                    inputs.insert("prompt".to_string(), json!(payload.prompt));
                }
            }

            if !replaced_neg
                && !payload.negative_prompt.trim().is_empty()
                && let Some(ref nid) = neg_id
                && let Some(inputs) = nodes.get_mut(nid).and_then(|n| n["inputs"].as_object_mut())
            {
                if inputs.contains_key("text") {
                    inputs.insert("text".to_string(), json!(payload.negative_prompt));
                } else if inputs.contains_key("prompt") {
                    inputs.insert("prompt".to_string(), json!(payload.negative_prompt));
                }
            }

            if let Some(ref lid) = latent_id
                && let Some(inputs) = nodes.get_mut(lid).and_then(|n| n["inputs"].as_object_mut())
            {
                if payload.width > 0 && inputs.contains_key("width") {
                    inputs.insert("width".to_string(), json!(payload.width));
                }
                if payload.height > 0 && inputs.contains_key("height") {
                    inputs.insert("height".to_string(), json!(payload.height));
                }
            }
        }

        return Ok(json!({
            "client_id": "rust-sillytavern",
            "prompt": graph
        }));
    }

    let ckpt = if payload.model.trim().is_empty() {
        "v1-5-pruned-emaonly.safetensors"
    } else {
        payload.model.trim()
    };
    Ok(json!({
        "client_id": "rust-sillytavern",
        "prompt": {
            "3": {
                "class_type": "KSampler",
                "inputs": {
                    "seed": seed,
                    "steps": payload.steps,
                    "cfg": cfg,
                    "sampler_name": if sampler.is_empty() { "euler" } else { sampler },
                    "scheduler": if scheduler.is_empty() { "normal" } else { scheduler },
                    "denoise": 1,
                    "model": ["4", 0],
                    "positive": ["6", 0],
                    "negative": ["7", 0],
                    "latent_image": ["5", 0]
                }
            },
            "4": { "class_type": "CheckpointLoaderSimple", "inputs": { "ckpt_name": ckpt } },
            "5": { "class_type": "EmptyLatentImage", "inputs": { "width": payload.width, "height": payload.height, "batch_size": 1 } },
            "6": { "class_type": "CLIPTextEncode", "inputs": { "text": payload.prompt, "clip": ["4", 1] } },
            "7": { "class_type": "CLIPTextEncode", "inputs": { "text": payload.negative_prompt, "clip": ["4", 1] } },
            "8": { "class_type": "VAEDecode", "inputs": { "samples": ["3", 0], "vae": ["4", 2] } },
            "9": { "class_type": "SaveImage", "inputs": { "filename_prefix": "RST", "images": ["8", 0] } }
        }
    }))
}

fn extract_comfy_first_output_image(hist_entry: &Value) -> Option<(String, String, String)> {
    let outputs = hist_entry.get("outputs")?.as_object()?;
    for (_node_id, node_out) in outputs {
        if let Some(imgs) = node_out.get("images").and_then(Value::as_array)
            && let Some(first) = imgs.first()
            && let Some(fname) = first.get("filename").and_then(Value::as_str)
            && !fname.is_empty()
        {
            let sub = first
                .get("subfolder")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let img_type = first
                .get("type")
                .and_then(Value::as_str)
                .unwrap_or("output")
                .to_string();
            return Some((fname.to_string(), sub, img_type));
        }
    }
    None
}

fn url_encode_query_value(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for b in raw.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn build_long_image_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    let secs = timeout_secs.clamp(15, 900);
    reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(15))
        .timeout(std::time::Duration::from_secs(secs))
        .build()
        .map_err(|e| e.to_string())
}

fn resolve_image_secret(state: &AppState, payload_secret: Option<&str>, fallback_id: &str) -> String {
    if let Some(sid) = payload_secret.map(str::trim).filter(|s| !s.is_empty())
        && let Some(val) = state.secrets.get(sid)
        && !val.trim().is_empty()
    {
        return val.trim().to_string();
    }
    if let Some(val) = state.secrets.get("image_api_key")
        && !val.trim().is_empty()
    {
        return val.trim().to_string();
    }
    state
        .secrets
        .get(fallback_id)
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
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
    let timeout_secs = payload.timeout_secs.clamp(15, 900);
    let client = build_long_image_client(timeout_secs).map_err(internal_err)?;
    let img_bytes: Vec<u8> = match payload.provider.as_str() {
        "a1111" => {
            let base = if payload.base_url.trim().is_empty() {
                "http://127.0.0.1:7860"
            } else {
                payload.base_url.trim().trim_end_matches('/')
            };
            let url = if base.ends_with("/sdapi/v1/txt2img") {
                base.to_string()
            } else {
                format!("{base}/sdapi/v1/txt2img")
            };
            let mut body = json!({
                "prompt": payload.prompt,
                "negative_prompt": payload.negative_prompt,
                "width": payload.width,
                "height": payload.height,
                "steps": payload.steps,
                "cfg_scale": payload.cfg_scale.unwrap_or(7.0),
                "seed": payload.seed.unwrap_or(-1),
            });
            if let Some(ref s) = payload.sampler_name
                && !s.trim().is_empty()
            {
                body["sampler_name"] = json!(s.trim());
            }
            if !payload.model.trim().is_empty() {
                body["override_settings"] = json!({ "sd_model_checkpoint": payload.model.trim() });
            }
            let api_key = resolve_image_secret(&state, payload.secret_id.as_deref(), "");
            let mut req = client.post(url).json(&body);
            if !api_key.is_empty() {
                req = req.bearer_auth(&api_key);
            }
            let resp = req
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
            let clean_b64 = b64.split(',').next_back().unwrap_or(b64);
            base64::engine::general_purpose::STANDARD
                .decode(clean_b64)
                .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?
        }
        "comfyui" => {
            let base = if payload.base_url.trim().is_empty() {
                "http://127.0.0.1:8188"
            } else {
                payload.base_url.trim().trim_end_matches('/')
            };
            let workflow = build_comfy_prompt_body(&payload)
                .map_err(|m| api_err(StatusCode::BAD_REQUEST, m))?;
            let resp = client
                .post(format!("{base}/prompt"))
                .json(&workflow)
                .send()
                .await
                .map_err(|e| api_err(StatusCode::BAD_GATEWAY, format!("ComfyUI submit failed: {e}")))?;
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

            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(timeout_secs);
            let mut found_img = None;
            while std::time::Instant::now() < deadline {
                tokio::time::sleep(std::time::Duration::from_millis(1200)).await;
                let Ok(hist_resp) = client
                    .get(format!("{base}/history/{prompt_id}"))
                    .send()
                    .await
                else {
                    continue;
                };
                let Ok(hist) = hist_resp.json::<Value>().await else {
                    continue;
                };
                let entry = &hist[prompt_id];
                if entry.is_null() {
                    continue;
                }
                if entry["status"]["status_str"].as_str() == Some("error") {
                    let detail = entry["status"]["messages"].to_string();
                    return Err(api_err(
                        StatusCode::BAD_GATEWAY,
                        format!("ComfyUI execution error: {detail}"),
                    ));
                }
                if let Some((fname, sub, img_type)) = extract_comfy_first_output_image(entry) {
                    let view_url = format!(
                        "{base}/view?filename={}&subfolder={}&type={}",
                        url_encode_query_value(&fname),
                        url_encode_query_value(&sub),
                        url_encode_query_value(&img_type),
                    );
                    let img_resp = client.get(&view_url).send().await.map_err(|e| {
                        api_err(StatusCode::BAD_GATEWAY, format!("ComfyUI /view failed: {e}"))
                    })?;
                    if !img_resp.status().is_success() {
                        return Err(api_err(
                            StatusCode::BAD_GATEWAY,
                            format!("ComfyUI /view HTTP {}", img_resp.status()),
                        ));
                    }
                    let bytes = img_resp
                        .bytes()
                        .await
                        .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
                    found_img = Some(bytes.to_vec());
                    break;
                }
            }
            found_img.ok_or_else(|| {
                api_err(
                    StatusCode::GATEWAY_TIMEOUT,
                    format!("ComfyUI timed out after {timeout_secs}s (prompt_id={prompt_id})"),
                )
            })?
        }
        "gemini" => {
            let base = if payload.base_url.trim().is_empty() {
                "https://generativelanguage.googleapis.com/v1beta"
            } else {
                payload.base_url.trim().trim_end_matches('/')
            };
            let api_key = resolve_image_secret(&state, payload.secret_id.as_deref(), "gemini_api_key");
            let model = if payload.model.trim().is_empty() {
                "gemini-2.5-flash-image-preview"
            } else {
                payload.model.trim()
            };
            let url = format!("{base}/models/{model}:generateContent?key={api_key}");
            let body = json!({
                "contents": [{ "role": "user", "parts": [{ "text": payload.prompt }] }],
                "generationConfig": { "responseModalities": ["TEXT", "IMAGE"] }
            });
            let resp = client
                .post(url)
                .json(&body)
                .send()
                .await
                .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
            if !resp.status().is_success() {
                return Err(api_err(
                    StatusCode::BAD_GATEWAY,
                    format!(
                        "Gemini Image HTTP {}: {}",
                        resp.status(),
                        resp.text().await.unwrap_or_default()
                    ),
                ));
            }
            let val: Value = resp
                .json()
                .await
                .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
            let mut b64_found: Option<&str> = None;
            if let Some(parts) = val["candidates"][0]["content"]["parts"].as_array() {
                for part in parts {
                    if let Some(d) = part["inlineData"]["data"]
                        .as_str()
                        .or_else(|| part["inline_data"]["data"].as_str())
                    {
                        b64_found = Some(d);
                        break;
                    }
                }
            }
            let b64 = b64_found.ok_or_else(|| {
                api_err(
                    StatusCode::BAD_GATEWAY,
                    "Gemini response contained no inline image data",
                )
            })?;
            base64::engine::general_purpose::STANDARD
                .decode(b64)
                .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?
        }
        "pollinations" => {
            let base = if payload.base_url.trim().is_empty() {
                "https://image.pollinations.ai/prompt"
            } else {
                payload.base_url.trim().trim_end_matches('/')
            };
            let seed = resolve_seed(payload.seed);
            let model_q = if payload.model.trim().is_empty() {
                "flux".to_string()
            } else {
                url_encode_query_value(payload.model.trim())
            };
            let url = format!(
                "{base}/{}?width={}&height={}&seed={}&model={}&nologo=true",
                url_encode_query_value(&payload.prompt),
                payload.width,
                payload.height,
                seed,
                model_q,
            );
            let resp = client
                .get(url)
                .send()
                .await
                .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
            if !resp.status().is_success() {
                return Err(api_err(
                    StatusCode::BAD_GATEWAY,
                    format!("Pollinations HTTP {}", resp.status()),
                ));
            }
            resp.bytes()
                .await
                .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?
                .to_vec()
        }
        _ => {
            let base = if payload.base_url.trim().is_empty() {
                "https://api.openai.com/v1"
            } else {
                payload.base_url.trim().trim_end_matches('/')
            };
            let url = if base.ends_with("/images/generations") {
                base.to_string()
            } else if base.ends_with("/v1") {
                format!("{base}/images/generations")
            } else {
                format!("{base}/v1/images/generations")
            };
            let api_key =
                resolve_image_secret(&state, payload.secret_id.as_deref(), "openai_api_key");
            let model = if payload.model.trim().is_empty() {
                "dall-e-3"
            } else {
                payload.model.trim()
            };
            let mut body = json!({
                "model": model,
                "prompt": payload.prompt,
                "n": 1,
                "size": format!("{}x{}", payload.width, payload.height),
                "response_format": "b64_json"
            });
            if !payload.negative_prompt.trim().is_empty() {
                body["negative_prompt"] = json!(payload.negative_prompt);
            }
            if payload.steps > 0 {
                body["steps"] = json!(payload.steps);
            }
            if let Some(cfg) = payload.cfg_scale {
                body["cfg_scale"] = json!(cfg);
            }
            if let Some(s) = payload.seed
                && s >= 0
            {
                body["seed"] = json!(s);
            }
            let mut req = client.post(url).json(&body);
            if !api_key.is_empty() {
                req = req.bearer_auth(&api_key);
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
            if let Some(b64) = val["data"][0]["b64_json"]
                .as_str()
                .or_else(|| val["images"][0].as_str())
            {
                let clean_b64 = b64.split(',').next_back().unwrap_or(b64);
                base64::engine::general_purpose::STANDARD
                    .decode(clean_b64)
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
        "bytes": img_bytes.len(),
        "provider": payload.provider,
        "prompt": payload.prompt
    })))
}

#[derive(Debug, Deserialize)]
pub struct ImageTestPayload {
    #[serde(default = "default_img_provider")]
    pub provider: String,
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub secret_id: Option<String>,
}

pub async fn test_image_connection(
    State(state): State<AppState>,
    Json(payload): Json<ImageTestPayload>,
) -> ApiResult<Json<Value>> {
    let started = std::time::Instant::now();
    let client = build_long_image_client(20).map_err(internal_err)?;
    match payload.provider.as_str() {
        "comfyui" => {
            let base = if payload.base_url.trim().is_empty() {
                "http://127.0.0.1:8188"
            } else {
                payload.base_url.trim().trim_end_matches('/')
            };
            let resp = client.get(format!("{base}/system_stats")).send().await;
            match resp {
                Ok(r) if r.status().is_success() => {
                    let stats: Value = r.json().await.unwrap_or_default();
                    let gpu = stats["devices"][0]["name"]
                        .as_str()
                        .unwrap_or("ComfyUI Ready");
                    let ver = stats["system"]["comfyui_version"].as_str().unwrap_or("");
                    Ok(Json(json!({
                        "ok": true,
                        "latency_ms": started.elapsed().as_millis(),
                        "message": format!("ComfyUI {} · {}", ver, gpu).trim().to_string(),
                    })))
                }
                Ok(r) => Ok(Json(json!({
                    "ok": false,
                    "latency_ms": started.elapsed().as_millis(),
                    "message": format!("ComfyUI HTTP {}", r.status()),
                }))),
                Err(e) => Ok(Json(json!({
                    "ok": false,
                    "latency_ms": started.elapsed().as_millis(),
                    "message": format!("无法连接 ComfyUI ({base}): {e}"),
                }))),
            }
        }
        "a1111" => {
            let base = if payload.base_url.trim().is_empty() {
                "http://127.0.0.1:7860"
            } else {
                payload.base_url.trim().trim_end_matches('/')
            };
            let resp = client.get(format!("{base}/sdapi/v1/sd-models")).send().await;
            match resp {
                Ok(r) if r.status().is_success() => {
                    let models: Value = r.json().await.unwrap_or_default();
                    let count = models.as_array().map(|a| a.len()).unwrap_or(0);
                    Ok(Json(json!({
                        "ok": true,
                        "latency_ms": started.elapsed().as_millis(),
                        "message": format!("A1111 WebUI Ready ({count} models)"),
                    })))
                }
                Ok(r) => Ok(Json(json!({
                    "ok": false,
                    "latency_ms": started.elapsed().as_millis(),
                    "message": format!("A1111 HTTP {}", r.status()),
                }))),
                Err(e) => Ok(Json(json!({
                    "ok": false,
                    "latency_ms": started.elapsed().as_millis(),
                    "message": format!("无法连接 A1111 ({base}): {e}"),
                }))),
            }
        }
        "pollinations" => Ok(Json(json!({
            "ok": true,
            "latency_ms": started.elapsed().as_millis(),
            "message": "Pollinations 无需密钥，可直接生图",
        }))),
        "gemini" => {
            let key = resolve_image_secret(&state, payload.secret_id.as_deref(), "gemini_api_key");
            Ok(Json(json!({
                "ok": !key.is_empty(),
                "latency_ms": started.elapsed().as_millis(),
                "message": if key.is_empty() { "请先在下方或 API 连接里保存 Gemini / Image API Key" } else { "Gemini API Key 已配置" },
            })))
        }
        _ => {
            let base = if payload.base_url.trim().is_empty() {
                "https://api.openai.com/v1"
            } else {
                payload.base_url.trim().trim_end_matches('/')
            };
            let root = base.trim_end_matches("/images/generations");
            let models_url = if root.ends_with("/v1") {
                format!("{root}/models")
            } else {
                format!("{root}/v1/models")
            };
            let api_key =
                resolve_image_secret(&state, payload.secret_id.as_deref(), "openai_api_key");
            let mut req = client.get(&models_url);
            if !api_key.is_empty() {
                req = req.bearer_auth(&api_key);
            }
            match req.send().await {
                Ok(r) if r.status().is_success() => {
                    let body: Value = r.json().await.unwrap_or_default();
                    let count = body["data"].as_array().map(|a| a.len()).unwrap_or(0);
                    Ok(Json(json!({
                        "ok": true,
                        "latency_ms": started.elapsed().as_millis(),
                        "message": format!("OpenAI Image API Ready ({count} models)"),
                    })))
                }
                Ok(r) => Ok(Json(json!({
                    "ok": false,
                    "latency_ms": started.elapsed().as_millis(),
                    "message": format!("API HTTP {} ({models_url})", r.status()),
                }))),
                Err(e) => Ok(Json(json!({
                    "ok": false,
                    "latency_ms": started.elapsed().as_millis(),
                    "message": format!("无法连接生图 API ({models_url}): {e}"),
                }))),
            }
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct ImageModelsPayload {
    #[serde(default = "default_img_provider")]
    pub provider: String,
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub secret_id: Option<String>,
    #[serde(default)]
    pub api_key_override: Option<String>,
}

fn is_likely_image_model(id: &str) -> bool {
    let l = id.to_ascii_lowercase();
    [
        "image",
        "dall",
        "banana",
        "flux",
        "imagen",
        "sdxl",
        "sd3",
        "stable-diffusion",
        "midjourney",
        "ideogram",
        "recraft",
        "kolors",
        "moss",
        "cogview",
        "wanx",
        "seedream",
    ]
    .iter()
    .any(|kw| l.contains(kw))
}

pub async fn list_image_models(
    State(state): State<AppState>,
    Json(payload): Json<ImageModelsPayload>,
) -> ApiResult<Json<Value>> {
    let client = build_long_image_client(20).map_err(internal_err)?;
    let override_key = payload
        .api_key_override
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let mut models: Vec<String> = Vec::new();
    let source: String;

    match payload.provider.as_str() {
        "pollinations" => {
            source = "pollinations".to_string();
            models = vec![
                "flux".to_string(),
                "flux-realism".to_string(),
                "turbo".to_string(),
            ];
        }
        "comfyui" => {
            let base = if payload.base_url.trim().is_empty() {
                "http://127.0.0.1:8188"
            } else {
                payload.base_url.trim().trim_end_matches('/')
            };
            source = format!("{base}/object_info/CheckpointLoaderSimple");
            let resp = client
                .get(&source)
                .send()
                .await
                .map_err(|e| api_err(StatusCode::BAD_GATEWAY, format!("无法连接 ComfyUI: {e}")))?;
            if !resp.status().is_success() {
                return Err(api_err(
                    StatusCode::BAD_GATEWAY,
                    format!("ComfyUI HTTP {}", resp.status()),
                ));
            }
            let val: Value = resp.json().await.unwrap_or_default();
            if let Some(arr) = val["CheckpointLoaderSimple"]["input"]["required"]["ckpt_name"][0]
                .as_array()
            {
                for item in arr {
                    if let Some(name) = item.as_str()
                        && !name.trim().is_empty()
                    {
                        models.push(name.trim().to_string());
                    }
                }
            }
        }
        "a1111" => {
            let base = if payload.base_url.trim().is_empty() {
                "http://127.0.0.1:7860"
            } else {
                payload.base_url.trim().trim_end_matches('/')
            };
            source = format!("{base}/sdapi/v1/sd-models");
            let resp = client
                .get(&source)
                .send()
                .await
                .map_err(|e| api_err(StatusCode::BAD_GATEWAY, format!("无法连接 WebUI: {e}")))?;
            if !resp.status().is_success() {
                return Err(api_err(
                    StatusCode::BAD_GATEWAY,
                    format!("WebUI HTTP {}", resp.status()),
                ));
            }
            let val: Value = resp.json().await.unwrap_or_default();
            if let Some(arr) = val.as_array() {
                for item in arr {
                    if let Some(name) = item["title"]
                        .as_str()
                        .or_else(|| item["model_name"].as_str())
                        && !name.trim().is_empty()
                    {
                        models.push(name.trim().to_string());
                    }
                }
            }
        }
        "gemini" => {
            let base = if payload.base_url.trim().is_empty() {
                "https://generativelanguage.googleapis.com/v1beta"
            } else {
                payload.base_url.trim().trim_end_matches('/')
            };
            let api_key = override_key.map(ToString::to_string).unwrap_or_else(|| {
                resolve_image_secret(&state, payload.secret_id.as_deref(), "gemini_api_key")
            });
            if api_key.is_empty() {
                return Err(api_err(
                    StatusCode::BAD_REQUEST,
                    "请先输入或保存 Gemini / 专用生图 API Key",
                ));
            }
            let url = format!("{base}/models?key={api_key}");
            source = format!("{base}/models");
            let resp = client
                .get(&url)
                .send()
                .await
                .map_err(|e| api_err(StatusCode::BAD_GATEWAY, format!("拉取 Gemini 模型失败: {e}")))?;
            if !resp.status().is_success() {
                return Err(api_err(
                    StatusCode::BAD_GATEWAY,
                    format!(
                        "Gemini HTTP {}: {}",
                        resp.status(),
                        resp.text().await.unwrap_or_default()
                    ),
                ));
            }
            let val: Value = resp.json().await.unwrap_or_default();
            if let Some(arr) = val["models"].as_array() {
                for item in arr {
                    if let Some(name) = item["name"].as_str() {
                        let clean = name.trim().trim_start_matches("models/");
                        if !clean.is_empty() {
                            models.push(clean.to_string());
                        }
                    }
                }
            }
        }
        _ => {
            let base = if payload.base_url.trim().is_empty() {
                "https://api.openai.com/v1"
            } else {
                payload.base_url.trim().trim_end_matches('/')
            };
            let root = base.trim_end_matches("/images/generations");
            let models_url = if root.ends_with("/v1") {
                format!("{root}/models")
            } else {
                format!("{root}/v1/models")
            };
            source = models_url.clone();
            let api_key = override_key.map(ToString::to_string).unwrap_or_else(|| {
                resolve_image_secret(&state, payload.secret_id.as_deref(), "openai_api_key")
            });
            let mut req = client.get(&models_url);
            if !api_key.is_empty() {
                req = req.bearer_auth(&api_key);
            }
            let resp = req
                .send()
                .await
                .map_err(|e| api_err(StatusCode::BAD_GATEWAY, format!("拉取生图模型列表失败 ({models_url}): {e}")))?;
            if !resp.status().is_success() {
                return Err(api_err(
                    StatusCode::BAD_GATEWAY,
                    format!(
                        "拉取生图模型失败 HTTP {}: {}",
                        resp.status(),
                        resp.text().await.unwrap_or_default()
                    ),
                ));
            }
            let val: Value = resp.json().await.unwrap_or_default();
            if let Some(arr) = val["data"].as_array() {
                for item in arr {
                    if let Some(id) = item["id"].as_str()
                        && !id.trim().is_empty()
                    {
                        models.push(id.trim().to_string());
                    }
                }
            }
        }
    }

    // Deduplicate and sort image-specific models to the top while keeping all models selectable
    let mut seen = std::collections::HashSet::new();
    models.retain(|m| seen.insert(m.clone()));
    models.sort_by(|a, b| {
        let a_img = is_likely_image_model(a);
        let b_img = is_likely_image_model(b);
        b_img
            .cmp(&a_img)
            .then_with(|| a.to_ascii_lowercase().cmp(&b.to_ascii_lowercase()))
    });

    Ok(Json(json!({
        "models": models,
        "count": models.len(),
        "source": source,
    })))
}

/// Legacy SillyTavern `/api/sd/comfy/ping` & `/api/sd/comfy/generate` & `/api/sd/txt2img` proxies
/// for third-party JS image extensions.
pub async fn legacy_sd_comfy_ping(Json(payload): Json<Value>) -> ApiResult<Json<Value>> {
    let base = payload["url"]
        .as_str()
        .unwrap_or("http://127.0.0.1:8188")
        .trim()
        .trim_end_matches('/');
    let client = build_long_image_client(15).map_err(internal_err)?;
    let resp = client
        .get(format!("{base}/system_stats"))
        .send()
        .await
        .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
    if !resp.status().is_success() {
        return Err(api_err(
            StatusCode::BAD_GATEWAY,
            format!("ComfyUI HTTP {}", resp.status()),
        ));
    }
    let val: Value = resp.json().await.unwrap_or_else(|_| json!({ "ok": true }));
    Ok(Json(val))
}

pub async fn legacy_sd_comfy_generate(
    State(state): State<AppState>,
    Json(payload): Json<Value>,
) -> ApiResult<Json<Value>> {
    let url = payload["url"]
        .as_str()
        .unwrap_or("http://127.0.0.1:8188")
        .to_string();
    let wf = payload
        .get("prompt")
        .and_then(|v| {
            if v.is_string() {
                v.as_str().map(ToString::to_string)
            } else {
                serde_json::to_string(v).ok()
            }
        })
        .ok_or_else(|| api_err(StatusCode::BAD_REQUEST, "missing prompt workflow"))?;
    let gen_payload = ImageGeneratePayload {
        provider: "comfyui".to_string(),
        base_url: url,
        model: String::new(),
        prompt: String::new(),
        negative_prompt: String::new(),
        width: 0,
        height: 0,
        steps: 0,
        cfg_scale: None,
        seed: None,
        sampler_name: None,
        scheduler: None,
        comfy_workflow_json: Some(wf),
        timeout_secs: 300,
        folder: "sd_ext".to_string(),
        secret_id: None,
    };
    let Json(res) = generate_image(State(state.clone()), Json(gen_payload)).await?;
    let folder = res["folder"].as_str().unwrap_or("sd_ext");
    let filename = res["filename"].as_str().unwrap_or("");
    let file_path = state.paths.gallery_dir().join(folder).join(filename);
    let bytes = tokio::fs::read(file_path).await.map_err(internal_err)?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(Json(json!({
        "data": b64,
        "url": res["url"],
        "filename": filename,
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn comfy_auto_detects_moss_unet_workflow_without_placeholders() {
        let moss_wf = r#"{
            "1": { "class_type": "UNETLoader", "inputs": { "unet_name": "moss_image_sft_int8_convrot.safetensors" } },
            "2": { "class_type": "CLIPLoader", "inputs": { "clip_name": "qwen3.5_9b_w4a8_gptq.safetensors", "type": "moss_image" } },
            "3": { "class_type": "VAELoader", "inputs": { "vae_name": "flux2-vae_small.safetensors" } },
            "4": { "class_type": "CLIPTextEncode", "inputs": { "text": "old positive", "clip": ["2", 0] } },
            "5": { "class_type": "CLIPTextEncode", "inputs": { "text": "old negative", "clip": ["2", 0] } },
            "6": { "class_type": "EmptyFlux2LatentImage", "inputs": { "width": 1152, "height": 2048, "batch_size": 1 } },
            "7": { "class_type": "KSampler", "inputs": { "model": ["1", 0], "seed": 123, "steps": 25, "cfg": 2.5, "sampler_name": "er_sde", "scheduler": "simple", "positive": ["4", 0], "negative": ["5", 0], "latent_image": ["6", 0], "denoise": 1.0 } },
            "8": { "class_type": "VAEDecode", "inputs": { "samples": ["7", 0], "vae": ["3", 0] } },
            "19": { "class_type": "SaveImage", "inputs": { "images": ["8", 0], "filename_prefix": "moss_test" } }
        }"#;

        let payload = ImageGeneratePayload {
            provider: "comfyui".into(),
            base_url: "http://127.0.0.1:8188".into(),
            model: String::new(),
            prompt: "anime sunset harbor".into(),
            negative_prompt: "blurry, lowres".into(),
            width: 896,
            height: 1152,
            steps: 18,
            cfg_scale: Some(2.8),
            seed: Some(424242),
            sampler_name: None,
            scheduler: None,
            comfy_workflow_json: Some(moss_wf.into()),
            timeout_secs: 300,
            folder: "test".into(),
            secret_id: None,
        };

        let body = build_comfy_prompt_body(&payload).expect("moss workflow builds");
        let p = &body["prompt"];
        assert_eq!(p["4"]["inputs"]["text"], "anime sunset harbor");
        assert_eq!(p["5"]["inputs"]["text"], "blurry, lowres");
        assert_eq!(p["6"]["inputs"]["width"], 896);
        assert_eq!(p["6"]["inputs"]["height"], 1152);
        assert_eq!(p["7"]["inputs"]["steps"], 18);
        assert_eq!(p["7"]["inputs"]["cfg"], 2.8);
        assert_eq!(p["7"]["inputs"]["seed"], 424242);
        assert_eq!(p["7"]["inputs"]["sampler_name"], "er_sde");

        let fake_hist = json!({
            "outputs": {
                "19": { "images": [{ "filename": "moss_0001.png", "subfolder": "sub", "type": "output" }] }
            }
        });
        assert_eq!(
            extract_comfy_first_output_image(&fake_hist),
            Some(("moss_0001.png".into(), "sub".into(), "output".into()))
        );
    }

    #[test]
    fn comfy_replaces_explicit_placeholders_with_typed_numbers() {
        let wf = r#"{
            "4": { "class_type": "CLIPTextEncode", "inputs": { "text": "masterpiece, %prompt%" } },
            "6": { "class_type": "EmptyFlux2LatentImage", "inputs": { "width": "%width%", "height": "%height%" } },
            "7": { "class_type": "KSampler", "inputs": { "seed": "%seed%", "steps": "%steps%", "cfg": "%cfg%", "positive": ["4", 0], "latent_image": ["6", 0] } }
        }"#;
        let payload = ImageGeneratePayload {
            provider: "comfyui".into(),
            base_url: String::new(),
            model: String::new(),
            prompt: "starry night".into(),
            negative_prompt: String::new(),
            width: 768,
            height: 1024,
            steps: 20,
            cfg_scale: Some(3.0),
            seed: Some(99),
            sampler_name: None,
            scheduler: None,
            comfy_workflow_json: Some(wf.into()),
            timeout_secs: 180,
            folder: "general".into(),
            secret_id: None,
        };
        let body = build_comfy_prompt_body(&payload).expect("placeholder workflow builds");
        assert_eq!(body["prompt"]["4"]["inputs"]["text"], "masterpiece, starry night");
        assert_eq!(body["prompt"]["6"]["inputs"]["width"], 768);
        assert_eq!(body["prompt"]["6"]["inputs"]["height"], 1024);
        assert_eq!(body["prompt"]["7"]["inputs"]["seed"], 99);
        assert_eq!(body["prompt"]["7"]["inputs"]["steps"], 20);
        assert_eq!(body["prompt"]["7"]["inputs"]["cfg"], 3.0);
    }
}
