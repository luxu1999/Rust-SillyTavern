use std::io::Cursor;

use image::imageops::FilterType;
use image::{ImageFormat, Rgba, RgbaImage};

use crate::error::{AssetError, AssetResult};

const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

#[derive(Debug, Clone)]
pub struct PngChunk {
    pub chunk_type: [u8; 4],
    pub data: Vec<u8>,
}

/// Parses raw PNG bytes into a sequence of validated chunks without decoding pixel data.
pub fn read_png_chunks(bytes: &[u8]) -> AssetResult<Vec<PngChunk>> {
    if bytes.len() < 8 || bytes[..8] != PNG_SIGNATURE {
        return Err(AssetError::InvalidPng("missing PNG magic header".into()));
    }

    let mut pos = 8usize;
    let mut chunks = Vec::new();
    while pos < bytes.len() {
        if pos + 12 > bytes.len() {
            return Err(AssetError::InvalidPng("truncated chunk header".into()));
        }
        let len = u32::from_be_bytes([bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]])
            as usize;
        let chunk_type = [
            bytes[pos + 4],
            bytes[pos + 5],
            bytes[pos + 6],
            bytes[pos + 7],
        ];
        pos += 8;

        if pos + len + 4 > bytes.len() {
            return Err(AssetError::InvalidPng("truncated chunk payload".into()));
        }
        let data = bytes[pos..pos + len].to_vec();
        pos += len + 4; // skip CRC32 (tolerates quirky legacy cards while rewriting clean CRCs on export)

        let is_iend = &chunk_type == b"IEND";
        chunks.push(PngChunk { chunk_type, data });
        if is_iend {
            break;
        }
    }

    Ok(chunks)
}

/// Extracts a `tEXt` or uncompressed `iTXt` chunk's text payload by case-insensitive keyword.
pub fn find_text_chunk(chunks: &[PngChunk], keyword: &str) -> Option<String> {
    for chunk in chunks {
        if &chunk.chunk_type == b"tEXt"
            && let Some(nul_pos) = chunk.data.iter().position(|&b| b == 0)
            && let Ok(key) = std::str::from_utf8(&chunk.data[..nul_pos])
            && key.eq_ignore_ascii_case(keyword)
        {
            return Some(String::from_utf8_lossy(&chunk.data[nul_pos + 1..]).into_owned());
        }

        if &chunk.chunk_type == b"iTXt"
            && let Some(nul_pos) = chunk.data.iter().position(|&b| b == 0)
            && let Ok(key) = std::str::from_utf8(&chunk.data[..nul_pos])
            && key.eq_ignore_ascii_case(keyword)
        {
            // iTXt layout: keyword\0 compression_flag(1) compression_method(1) lang\0 translated\0 text
            let rest = &chunk.data[nul_pos + 1..];
            if rest.len() >= 2 && rest[0] == 0 {
                let after_flags = &rest[2..];
                if let Some(lang_nul) = after_flags.iter().position(|&b| b == 0) {
                    let after_lang = &after_flags[lang_nul + 1..];
                    if let Some(trans_nul) = after_lang.iter().position(|&b| b == 0) {
                        let text_bytes = &after_lang[trans_nul + 1..];
                        return Some(String::from_utf8_lossy(text_bytes).into_owned());
                    }
                }
            }
        }
    }
    None
}

/// Replaces any existing chunks matching `keywords_to_replace` and inserts new `tEXt` chunks right before `IEND`.
pub fn rewrite_png_text_chunks(
    base_png: &[u8],
    keywords_to_replace: &[&str],
    new_entries: &[(&str, &str)],
) -> AssetResult<Vec<u8>> {
    let chunks = read_png_chunks(base_png)?;
    let mut out = Vec::with_capacity(base_png.len() + 4096);
    out.extend_from_slice(&PNG_SIGNATURE);

    let mut inserted = false;
    for chunk in chunks {
        if (&chunk.chunk_type == b"tEXt" || &chunk.chunk_type == b"iTXt")
            && let Some(nul_pos) = chunk.data.iter().position(|&b| b == 0)
            && let Ok(key) = std::str::from_utf8(&chunk.data[..nul_pos])
            && keywords_to_replace
                .iter()
                .any(|target| key.eq_ignore_ascii_case(target))
        {
            continue;
        }

        if &chunk.chunk_type == b"IEND" && !inserted {
            for (k, v) in new_entries {
                let mut payload = Vec::with_capacity(k.len() + 1 + v.len());
                payload.extend_from_slice(k.as_bytes());
                payload.push(0);
                payload.extend_from_slice(v.as_bytes());
                write_chunk(&mut out, *b"tEXt", &payload);
            }
            inserted = true;
        }

        write_chunk(&mut out, chunk.chunk_type, &chunk.data);
    }

    if !inserted {
        for (k, v) in new_entries {
            let mut payload = Vec::with_capacity(k.len() + 1 + v.len());
            payload.extend_from_slice(k.as_bytes());
            payload.push(0);
            payload.extend_from_slice(v.as_bytes());
            write_chunk(&mut out, *b"tEXt", &payload);
        }
        write_chunk(&mut out, *b"IEND", &[]);
    }

    Ok(out)
}

fn write_chunk(out: &mut Vec<u8>, chunk_type: [u8; 4], data: &[u8]) {
    let len = data.len() as u32;
    out.extend_from_slice(&len.to_be_bytes());
    out.extend_from_slice(&chunk_type);
    out.extend_from_slice(data);

    let mut hasher = crc32fast::Hasher::new();
    hasher.update(&chunk_type);
    hasher.update(data);
    let crc = hasher.finalize();
    out.extend_from_slice(&crc.to_be_bytes());
}

/// Generates a square-bounded PNG thumbnail from any supported image bytes (PNG/JPEG/WebP).
pub fn generate_thumbnail_png(image_bytes: &[u8], max_dim: u32) -> AssetResult<Vec<u8>> {
    let img = image::load_from_memory(image_bytes)?;
    let resized = img.resize(max_dim, max_dim, FilterType::Triangle);
    let mut buf = Cursor::new(Vec::new());
    resized.write_to(&mut buf, ImageFormat::Png)?;
    Ok(buf.into_inner())
}

/// Generates a clean dark-indigo placeholder PNG avatar for JSON-only character cards.
pub fn generate_placeholder_png(size: u32) -> AssetResult<Vec<u8>> {
    let size = size.clamp(32, 512);
    let mut img = RgbaImage::new(size, size);
    for (x, y, pixel) in img.enumerate_pixels_mut() {
        let fx = x as f32 / size as f32;
        let fy = y as f32 / size as f32;
        let r = (28.0 + fx * 36.0) as u8;
        let g = (35.0 + fy * 45.0) as u8;
        let b = (66.0 + (fx + fy) * 48.0) as u8;
        *pixel = Rgba([r, g, b, 255]);
    }
    let mut buf = Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(img).write_to(&mut buf, ImageFormat::Png)?;
    Ok(buf.into_inner())
}
