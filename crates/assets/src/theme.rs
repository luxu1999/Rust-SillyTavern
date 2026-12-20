use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::error::AssetResult;

/// SillyTavern Theme JSON structure (compatible with community themes like `月亮浅眠`).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct ThemePreset {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub blur_strength: Option<f64>,
    #[serde(default)]
    pub main_text_color: Option<String>,
    #[serde(default)]
    pub italics_text_color: Option<String>,
    #[serde(default)]
    pub underline_text_color: Option<String>,
    #[serde(default)]
    pub quote_text_color: Option<String>,
    #[serde(default)]
    pub blur_tint_color: Option<String>,
    #[serde(default)]
    pub chat_tint_color: Option<String>,
    #[serde(default)]
    pub user_mes_blur_tint_color: Option<String>,
    #[serde(default)]
    pub bot_mes_blur_tint_color: Option<String>,
    #[serde(default)]
    pub shadow_color: Option<String>,
    #[serde(default)]
    pub shadow_width: Option<f64>,
    #[serde(default)]
    pub border_color: Option<String>,
    #[serde(default)]
    pub font_scale: Option<f64>,
    #[serde(default)]
    pub chat_width: Option<f64>,
    #[serde(default)]
    pub avatar_style: Option<u8>,
    #[serde(default)]
    pub chat_display: Option<u8>,
    #[serde(default, rename = "noShadows")]
    pub no_shadows: Option<bool>,
    #[serde(default, rename = "hideChatAvatars_enabled")]
    pub hide_chat_avatars_enabled: Option<bool>,
    #[serde(default)]
    pub custom_css: Option<String>,
    #[serde(flatten)]
    pub extra_fields: Map<String, Value>,
}

impl ThemePreset {
    pub fn from_json_str(raw: &str) -> AssetResult<Self> {
        Ok(serde_json::from_str(raw)?)
    }

    pub fn to_json_pretty(&self) -> AssetResult<String> {
        Ok(serde_json::to_string_pretty(self)?)
    }
}

#[cfg(test)]
mod tests {
    use super::ThemePreset;
    use std::path::Path;

    #[test]
    fn real_moon_theme_roundtrips_losslessly() {
        let p = Path::new(r"D:\GAME\Rust-SillyTavern\测试\月亮浅眠（前端布局测试）.json");
        if !p.is_file() {
            return;
        }
        let raw = std::fs::read_to_string(p).expect("read theme");
        let parsed = ThemePreset::from_json_str(&raw).expect("parse moon theme");
        assert_eq!(parsed.name, "月亮浅眠");
        assert!(
            parsed
                .custom_css
                .as_deref()
                .unwrap_or_default()
                .contains("#chat .mes")
        );
        let serialized = parsed.to_json_pretty().expect("serialize theme");
        let reparsed = ThemePreset::from_json_str(&serialized).expect("reparse theme");
        assert_eq!(parsed, reparsed);
    }
}
