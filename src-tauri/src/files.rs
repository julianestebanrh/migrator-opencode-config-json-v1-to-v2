use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

pub const MAX_BYTES: usize = 5 * 1024 * 1024;

fn config_extension(path: &Path) -> bool {
    path.is_absolute()
        && path
            .extension()
            .and_then(|s| s.to_str())
            .is_some_and(|s| s.eq_ignore_ascii_case("json") || s.eq_ignore_ascii_case("jsonc"))
}

pub fn is_config(path: &Path) -> bool {
    config_extension(path)
        && fs::metadata(path).is_ok_and(|m| m.is_file() && m.len() <= MAX_BYTES as u64)
}

pub fn read_config(path: &Path) -> Result<String, String> {
    if !config_extension(path) {
        return Err("Only absolute .json and .jsonc file paths can be opened.".into());
    }
    // Reject pipes and devices before opening, then verify the opened handle too.
    let before = fs::metadata(path).map_err(|e| e.to_string())?;
    if !before.is_file() {
        return Err("That path is not a file.".into());
    }
    if before.len() > MAX_BYTES as u64 {
        return Err("The file is larger than 5 MB, which is not an OpenCode config.".into());
    }
    let file = fs::File::open(path).map_err(|e| e.to_string())?;
    let metadata = file.metadata().map_err(|e| e.to_string())?;
    if !metadata.is_file() {
        return Err("That path is not a file.".into());
    }
    if metadata.len() > MAX_BYTES as u64 {
        return Err("The file is larger than 5 MB, which is not an OpenCode config.".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > MAX_BYTES {
        return Err("The file is larger than 5 MB, which is not an OpenCode config.".into());
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

pub fn suggest_path(source: Option<&str>, home: Option<&Path>) -> Option<PathBuf> {
    match source {
        Some(source) => {
            let path = Path::new(source);
            if !config_extension(path) {
                return None;
            }
            let stem = path.file_stem()?.to_string_lossy();
            let stem = stem.strip_suffix(".v2").unwrap_or(&stem);
            Some(path.with_file_name(format!(
                "{}.v2.{}",
                stem,
                path.extension()?.to_string_lossy()
            )))
        }
        None => home.map(|dir| dir.join("opencode.v2.jsonc")),
    }
}

/// A backup is created exclusively, so repeated saves never overwrite previous backups.
pub fn write_with_backup(target: &Path, content: &str) -> Result<Option<PathBuf>, String> {
    if !config_extension(target) {
        return Err("Choose an absolute .json or .jsonc destination.".into());
    }
    let parent = target.parent().ok_or("Invalid destination.")?;
    let metadata = match fs::symlink_metadata(target) {
        Ok(m) if m.file_type().is_symlink() || !m.is_file() => {
            return Err("The destination must be a regular file.".into())
        }
        Ok(m) => Some(m),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(e.to_string()),
    };
    let mut tmp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    tmp.write_all(content.as_bytes())
        .and_then(|_| tmp.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    let mut backup = None;
    if metadata.is_some() {
        for index in 0..10000 {
            let suffix = if index == 0 {
                ".v1.bak".to_owned()
            } else {
                format!(".v1.{index}.bak")
            };
            let mut name = target.as_os_str().to_os_string();
            name.push(suffix);
            let path = PathBuf::from(name);
            let mut opts = fs::OpenOptions::new();
            opts.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                opts.mode(0o600);
            }
            match opts.open(&path) {
                Ok(mut dest) => {
                    let result = fs::File::open(target)
                        .and_then(|mut src| std::io::copy(&mut src, &mut dest))
                        .and_then(|_| dest.sync_all());
                    if let Err(e) = result {
                        drop(dest);
                        let _ = fs::remove_file(&path);
                        return Err(e.to_string());
                    }
                    backup = Some(path);
                    break;
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(e.to_string()),
            }
        }
        if backup.is_none() {
            return Err("No unused backup name is available.".into());
        }
    }
    if metadata.is_some() {
        tmp.persist(target).map_err(|e| e.to_string())?;
    } else {
        // Never overwrite a file created after the initial existence check.
        tmp.persist_noclobber(target).map_err(|e| e.to_string())?;
    }
    Ok(backup)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_config_files_with_a_size_limit() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.jsonc");
        fs::write(&path, "{}").unwrap();
        assert_eq!(read_config(&path).unwrap(), "{}");
        assert!(read_config(&dir.path().join("bad.txt")).is_err());
        fs::write(&path, vec![b'x'; MAX_BYTES + 1]).unwrap();
        assert!(read_config(&path).is_err());
    }

    #[test]
    fn rejects_non_regular_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("directory.json");
        fs::create_dir(&path).unwrap();
        assert_eq!(read_config(&path).unwrap_err(), "That path is not a file.");
    }

    #[test]
    fn saves_without_overwriting_backups() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.json");
        assert!(write_with_backup(&path, "first").unwrap().is_none());
        let first = write_with_backup(&path, "second").unwrap().unwrap();
        let second = write_with_backup(&path, "third").unwrap().unwrap();
        assert_ne!(first, second);
        assert_eq!(fs::read_to_string(first).unwrap(), "first");
        assert_eq!(fs::read_to_string(second).unwrap(), "second");
        assert_eq!(fs::read_to_string(path).unwrap(), "third");
    }

    #[test]
    fn suggests_a_sibling_without_duplicate_suffix() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("opencode.v2.jsonc");
        assert_eq!(suggest_path(path.to_str(), None), Some(path));
        assert!(suggest_path(Some("relative.json"), None).is_none());
    }
}
