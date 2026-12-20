use std::path::{Path, PathBuf};

use crate::error::{CoreError, CoreResult};

/// Cross-platform data directory layout (Windows `.exe` & future Android `.apk`).
/// Never hardcodes OS drive letters or backslashes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppPaths {
    data_root: PathBuf,
}

impl AppPaths {
    /// Creates an `AppPaths` anchored at `data_root`.
    pub fn new(data_root: impl Into<PathBuf>) -> Self {
        Self {
            data_root: data_root.into(),
        }
    }

    /// Resolves the default data root from `RST_DATA_DIR` env override or fallback directory.
    pub fn from_env_or(default_root: impl Into<PathBuf>) -> Self {
        if let Ok(env_dir) = std::env::var("RST_DATA_DIR") {
            let trimmed = env_dir.trim();
            if !trimmed.is_empty() {
                return Self::new(PathBuf::from(trimmed));
            }
        }
        Self::new(default_root)
    }

    pub fn data_root(&self) -> &Path {
        &self.data_root
    }

    pub fn database_file(&self) -> PathBuf {
        self.data_root.join("rust-sillytavern.db")
    }

    pub fn secrets_file(&self) -> PathBuf {
        self.data_root.join("secrets.json")
    }

    pub fn characters_dir(&self) -> PathBuf {
        self.data_root.join("characters")
    }

    pub fn avatars_dir(&self) -> PathBuf {
        self.data_root.join("avatars")
    }

    pub fn thumbnails_dir(&self) -> PathBuf {
        self.data_root.join("thumbnails")
    }

    pub fn worldinfo_dir(&self) -> PathBuf {
        self.data_root.join("worldinfo")
    }

    pub fn presets_dir(&self) -> PathBuf {
        self.data_root.join("presets")
    }

    pub fn backgrounds_dir(&self) -> PathBuf {
        self.data_root.join("backgrounds")
    }

    pub fn themes_dir(&self) -> PathBuf {
        self.data_root.join("themes")
    }

    pub fn backups_dir(&self) -> PathBuf {
        self.data_root.join("backups")
    }

    pub fn extensions_dir(&self) -> PathBuf {
        self.data_root.join("extensions")
    }

    pub fn third_party_extensions_dir(&self) -> PathBuf {
        self.extensions_dir().join("third-party")
    }

    pub fn gallery_dir(&self) -> PathBuf {
        self.data_root.join("gallery")
    }

    pub fn sprites_dir(&self) -> PathBuf {
        self.data_root.join("sprites")
    }

    pub fn users_dir(&self) -> PathBuf {
        self.data_root.join("users")
    }

    pub fn logs_dir(&self) -> PathBuf {
        self.data_root.join("logs")
    }

    /// Ensures all required runtime directories exist on disk.
    pub fn ensure_dirs(&self) -> CoreResult<()> {
        let dirs = [
            self.data_root.clone(),
            self.characters_dir(),
            self.avatars_dir(),
            self.thumbnails_dir(),
            self.worldinfo_dir(),
            self.presets_dir(),
            self.backgrounds_dir(),
            self.themes_dir(),
            self.backups_dir(),
            self.extensions_dir(),
            self.third_party_extensions_dir(),
            self.gallery_dir(),
            self.sprites_dir(),
            self.users_dir(),
            self.logs_dir(),
        ];

        for dir in dirs {
            std::fs::create_dir_all(&dir).map_err(|source| CoreError::Io {
                path: dir.display().to_string(),
                source,
            })?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::AppPaths;

    #[test]
    fn ensure_dirs_creates_full_hierarchy() {
        let base = std::env::temp_dir().join(format!("rst_paths_test_{}", uuid::Uuid::new_v4()));
        let paths = AppPaths::new(&base);
        paths.ensure_dirs().expect("should create data hierarchy");

        assert!(paths.data_root().is_dir());
        assert!(paths.characters_dir().is_dir());
        assert!(paths.worldinfo_dir().is_dir());
        assert!(paths.presets_dir().is_dir());
        assert!(paths.third_party_extensions_dir().is_dir());
        assert_eq!(paths.database_file(), base.join("rust-sillytavern.db"));

        let _ = std::fs::remove_dir_all(&base);
    }
}
