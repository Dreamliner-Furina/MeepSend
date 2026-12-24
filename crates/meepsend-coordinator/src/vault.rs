// SPDX-License-Identifier: GPL-2.0-only
//! Isolated meeting-session file vault with safe path sanitization and one-click burn-after-meeting purge.

use crate::types::{BoardFile, FileCategory, Protocol};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PurgeSummary {
    pub removed_files: usize,
    pub freed_bytes: u64,
    pub next_session_id: String,
}

#[derive(Debug, Clone)]
pub struct SessionVault {
    root_dir: PathBuf,
    session_id: String,
    files: Vec<BoardFile>,
    auto_purge_minutes: u32,
}

impl SessionVault {
    pub fn new(root_dir: PathBuf, session_id: String) -> io::Result<Self> {
        let session_dir = root_dir.join(&session_id);
        fs::create_dir_all(&session_dir)?;
        Ok(Self {
            root_dir,
            session_id,
            files: Vec::new(),
            auto_purge_minutes: 60,
        })
    }

    pub fn session_id(&self) -> &str {
        &self.session_id
    }

    pub fn session_dir(&self) -> PathBuf {
        self.root_dir.join(&self.session_id)
    }

    pub fn auto_purge_minutes(&self) -> u32 {
        self.auto_purge_minutes
    }

    pub fn set_auto_purge_minutes(&mut self, minutes: u32) {
        self.auto_purge_minutes = minutes.clamp(5, 480);
    }

    pub fn files(&self) -> &[BoardFile] {
        &self.files
    }

    /// Sanitizes an untrusted filename coming from a mobile device to block path traversal
    /// and reserved Windows filename hazards.
    pub fn sanitize_filename(raw: &str) -> String {
        let leaf = raw
            .rsplit(['/', '\\'])
            .next()
            .unwrap_or("unnamed_file")
            .trim();
        let cleaned: String = leaf
            .chars()
            .map(|c| match c {
                '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
                c if c.is_control() => '_',
                other => other,
            })
            .collect();
        let trimmed = cleaned.trim_matches(['.', ' ']);
        if trimmed.is_empty() {
            "unnamed_file".to_owned()
        } else {
            trimmed.to_owned()
        }
    }

    pub fn register_received_file(
        &mut self,
        id: String,
        raw_name: &str,
        size_bytes: u64,
        sender_name: String,
        protocol: Protocol,
        received_at_ms: u64,
    ) -> BoardFile {
        let safe_name = Self::sanitize_filename(raw_name);
        let target_path = self.session_dir().join(&safe_name);
        let file = BoardFile {
            id,
            category: FileCategory::from_filename(&safe_name),
            name: safe_name,
            local_path: target_path.to_string_lossy().into_owned(),
            size_bytes,
            sender_name,
            protocol,
            received_at_ms,
        };
        self.files.insert(0, file.clone());
        file
    }

    /// Permanently removes all files in the current meeting session and rotates to a fresh session directory.
    pub fn purge_and_rotate(&mut self, next_session_id: String) -> io::Result<PurgeSummary> {
        let dir = self.session_dir();
        let (removed_files, freed_bytes) = Self::remove_dir_contents(&dir)?;
        self.files.clear();
        self.session_id = next_session_id.clone();
        fs::create_dir_all(self.session_dir())?;
        Ok(PurgeSummary {
            removed_files,
            freed_bytes,
            next_session_id,
        })
    }

    fn remove_dir_contents(dir: &Path) -> io::Result<(usize, u64)> {
        if !dir.exists() {
            return Ok((0, 0));
        }
        let mut count = 0usize;
        let mut bytes = 0u64;
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let path = entry.path();
            if path.is_file() {
                if let Ok(meta) = entry.metadata() {
                    bytes += meta.len();
                }
                fs::remove_file(&path)?;
                count += 1;
            } else if path.is_dir() {
                let (c, b) = Self::remove_dir_contents(&path)?;
                fs::remove_dir(&path)?;
                count += c;
                bytes += b;
            }
        }
        let _ = fs::remove_dir(dir);
        Ok((count, bytes))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_path_traversal_and_windows_chars() {
        assert_eq!(
            SessionVault::sanitize_filename("../../Windows/System32/evil:*.pptx"),
            "evil__.pptx"
        );
        assert_eq!(SessionVault::sanitize_filename("   ...  "), "unnamed_file");
    }

    #[test]
    fn purges_session_files_completely() {
        let root = std::env::temp_dir().join("meepsend_vault_test");
        let _ = fs::remove_dir_all(&root);
        let mut vault = SessionVault::new(root.clone(), "sess-1".to_owned()).unwrap();
        let file = vault.register_received_file(
            "f1".to_owned(),
            "Deck.pptx",
            11,
            "Alice iPhone".to_owned(),
            Protocol::AirDrop,
            100,
        );
        fs::write(&file.local_path, b"hello-board").unwrap();
        assert!(Path::new(&file.local_path).exists());

        let summary = vault.purge_and_rotate("sess-2".to_owned()).unwrap();
        assert_eq!(summary.removed_files, 1);
        assert_eq!(summary.freed_bytes, 11);
        assert!(!Path::new(&file.local_path).exists());
        assert!(vault.files().is_empty());

        let _ = fs::remove_dir_all(&root);
    }
}
