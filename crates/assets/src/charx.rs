use std::io::{Cursor, Read, Write};

use zip::write::SimpleFileOptions;

use crate::character::CharacterCard;
use crate::error::{AssetError, AssetResult};

/// Embedded binary asset inside a `.charx` (Character Card v3 ZIP) archive.
#[derive(Debug, Clone)]
pub struct CharxAssetFile {
    pub path: String,
    pub bytes: Vec<u8>,
}

/// Parsed `.charx` bundle containing the lossless `CharacterCard` + optional avatar & extra assets.
#[derive(Debug, Clone)]
pub struct ParsedCharx {
    pub card: CharacterCard,
    pub avatar_png: Option<Vec<u8>>,
    pub assets: Vec<CharxAssetFile>,
}

/// Returns `true` if `bytes` start with ZIP local file header magic (`PK\x03\x04`).
pub fn is_zip_bytes(bytes: &[u8]) -> bool {
    bytes.len() >= 4 && bytes[0..4] == [0x50, 0x4B, 0x03, 0x04]
}

/// Parses a `.charx` ZIP package (CharaCard v3 container with `card.json` + embedded `assets/`).
pub fn parse_charx_bytes(zip_bytes: &[u8]) -> AssetResult<ParsedCharx> {
    let cursor = Cursor::new(zip_bytes);
    let mut archive = zip::ZipArchive::new(cursor)
        .map_err(|e| AssetError::InvalidFormat(format!("invalid charx zip: {e}")))?;

    let mut card_json_str: Option<String> = None;
    let mut avatar_png: Option<Vec<u8>> = None;
    let mut assets = Vec::new();

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| AssetError::InvalidFormat(format!("charx entry error: {e}")))?;
        if entry.is_dir() {
            continue;
        }
        let raw_name = entry.name().replace('\\', "/");
        if raw_name.contains("..") || raw_name.starts_with('/') {
            continue;
        }
        let mut buf = Vec::new();
        entry
            .read_to_end(&mut buf)
            .map_err(|e| AssetError::InvalidFormat(format!("charx read error: {e}")))?;

        let lower = raw_name.to_ascii_lowercase();
        if lower == "card.json" || lower.ends_with("/card.json") {
            card_json_str = Some(String::from_utf8_lossy(&buf).into_owned());
        } else {
            if avatar_png.is_none()
                && (lower.contains("icon") || lower.contains("main") || lower.contains("avatar"))
                && (lower.ends_with(".png") || lower.ends_with(".webp") || lower.ends_with(".jpg"))
            {
                avatar_png = Some(buf.clone());
            }
            assets.push(CharxAssetFile {
                path: raw_name,
                bytes: buf,
            });
        }
    }

    let raw_card = card_json_str
        .ok_or_else(|| AssetError::InvalidFormat("charx archive missing card.json".to_string()))?;
    let card = CharacterCard::from_json_bytes(raw_card.as_bytes())?;

    // Fallback: if no explicitly named icon asset was found, pick first PNG/JPG/WebP asset as avatar
    if avatar_png.is_none() {
        for asset in &assets {
            let lower = asset.path.to_ascii_lowercase();
            if lower.ends_with(".png")
                || lower.ends_with(".webp")
                || lower.ends_with(".jpg")
                || lower.ends_with(".jpeg")
            {
                avatar_png = Some(asset.bytes.clone());
                break;
            }
        }
    }

    Ok(ParsedCharx {
        card,
        avatar_png,
        assets,
    })
}

/// Packages a `CharacterCard` and optional avatar + gallery assets into a standard `.charx` ZIP.
pub fn export_charx_bytes(
    card: &CharacterCard,
    avatar_png: Option<&[u8]>,
    extra_assets: &[CharxAssetFile],
) -> AssetResult<Vec<u8>> {
    let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let opts = SimpleFileOptions::default();

    let mut export_card = card.clone();
    if export_card.spec.is_empty() {
        export_card.spec = "chara_card_v3".to_string();
        export_card.spec_version = "3.0".to_string();
    }
    let card_json = serde_json::to_string_pretty(&export_card)?;

    writer
        .start_file("card.json", opts)
        .map_err(|e| AssetError::InvalidFormat(format!("charx write error: {e}")))?;
    writer
        .write_all(card_json.as_bytes())
        .map_err(|e| AssetError::InvalidFormat(format!("charx write error: {e}")))?;

    if let Some(png) = avatar_png
        && !png.is_empty()
    {
        writer
            .start_file("assets/icon/images/main.png", opts)
            .map_err(|e| AssetError::InvalidFormat(format!("charx write error: {e}")))?;
        writer
            .write_all(png)
            .map_err(|e| AssetError::InvalidFormat(format!("charx write error: {e}")))?;
    }

    for asset in extra_assets {
        let safe_path = asset
            .path
            .replace('\\', "/")
            .trim_start_matches('/')
            .to_string();
        if safe_path.is_empty() || safe_path.contains("..") {
            continue;
        }
        writer
            .start_file(safe_path, opts)
            .map_err(|e| AssetError::InvalidFormat(format!("charx write error: {e}")))?;
        writer
            .write_all(&asset.bytes)
            .map_err(|e| AssetError::InvalidFormat(format!("charx write error: {e}")))?;
    }

    let cursor = writer
        .finish()
        .map_err(|e| AssetError::InvalidFormat(format!("charx finish error: {e}")))?;
    Ok(cursor.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn charx_roundtrip_preserves_card_and_assets() {
        let mut card = CharacterCard::new_v2("Lyra");
        card.spec = "chara_card_v3".into();
        card.spec_version = "3.0".into();
        card.data.description = "Astronomer from the star tower".into();

        let fake_png = vec![0x89, b'P', b'N', b'G', 1, 2, 3, 4];
        let extra = vec![CharxAssetFile {
            path: "assets/emotion/images/joy.png".into(),
            bytes: vec![9, 8, 7],
        }];

        let zip_bytes = export_charx_bytes(&card, Some(&fake_png), &extra).expect("export charx");
        assert!(is_zip_bytes(&zip_bytes));

        let parsed = parse_charx_bytes(&zip_bytes).expect("parse charx");
        assert_eq!(parsed.card.data.name, "Lyra");
        assert_eq!(
            parsed.card.data.description,
            "Astronomer from the star tower"
        );
        assert_eq!(parsed.avatar_png.as_deref(), Some(fake_png.as_slice()));
        assert_eq!(parsed.assets.len(), 2);
    }
}
