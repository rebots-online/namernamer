use std::fs::{self, File, OpenOptions};
use std::io::{self, Write, Read};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, State};
use serde::{Deserialize, Serialize};
use thiserror::Error;
use uuid::v8 as uuid_v8;
use chrono::Utc;
use crate::logger::get_logger;

// Existing imports and code...

#[derive(Debug, Error)]
pub enum FilesystemError {
    #[error("IO error: {0}")]
    Io(#[from] io::Error),
    #[error("Path error: {0}")]
    Path(#[from] std::path::StripPrefixError),
    #[error("Invalid path: {0}")]
    InvalidPath(String),
    #[error("Permission denied: {0}")]
    PermissionDenied(String),
    #[error("File not found: {0}")]
    FileNotFound(String),
    #[error("Other error: {0}")]
    Other(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FilenamePreview {
    pub original_path: String,
    pub original_name: String,
    pub suggested_name: String,
    pub new_path: String,
    pub conflict: bool,
    pub conflict_suffix: Option<String>,
    pub is_valid: bool,
    pub validation_error: Option<String>,
    pub size: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FilenameChange {
    pub original_path: String,
    pub new_name: String,
    pub backup_path: Option<String>,
    pub create_backup: bool,
    pub overwrite: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RenameProgress {
    pub total: usize,
    pub completed: usize,
    pub current: String,
    pub status: String,
    pub error: Option<String>,
    pub percentage: f64,
}

// Filename validation constants
const MAX_PATH_LENGTH: usize = 260; // Windows limit
const MAX_FILENAME_LENGTH: usize = 255;
const INVALID_CHARS: &[char] = &['/', '\\', ':', '*', '?', '"', '<', '>', '|'];

fn validate_filename(name: &str) -> Result<(), FilesystemError> {
    if name.is_empty() {
        return Err(FilesystemError::InvalidPath("Filename cannot be empty".to_string()));
    }
    
    if name.len() > MAX_FILENAME_LENGTH {
        return Err(FilesystemError::InvalidPath(format!(
            "Filename too long: {} characters (max {})", 
            name.len(), 
            MAX_FILENAME_LENGTH
        )));
    }
    
    if name.chars().any(|c| INVALID_CHARS.contains(&c)) {
        return Err(FilesystemError::InvalidPath("Filename contains invalid characters".to_string()));
    }
    
    if name.starts_with('.') && name != ".gitignore" {
        return Err(FilesystemError::InvalidPath("Hidden files not allowed for renaming".to_string()));
    }
    
    Ok(())
}

fn get_unique_filename(path: &Path, base_name: &str, extension: &str) -> Result<PathBuf, FilesystemError> {
    let mut candidate = path.join(format!("{}.{}", base_name, extension));
    
    if !candidate.exists() {
        return Ok(candidate);
    }
    
    let mut counter = 1;
    let stem = Path::new(base_name);
    let ext = Path::new(extension);
    
    while candidate.exists() {
        let new_name = format!("{}-{}{}", 
            stem.to_string_lossy(), 
            counter, 
            ext.to_string_lossy()
        );
        candidate = path.join(new_name);
        counter += 1;
        
        if counter > 999 {
            return Err(FilesystemError::Other("Too many filename conflicts".to_string()));
        }
    }
    
    Ok(candidate)
}

fn create_backup(path: &Path) -> Result<PathBuf, FilesystemError> {
    if !path.exists() {
        return Err(FilesystemError::FileNotFound(format!("File not found: {:?}", path)));
    }
    
    let backup_name = format!(
        "{}.original.{}", 
        path.file_stem().unwrap_or_default().to_string_lossy(),
        Utc::now().format("%Y%m%d_%H%M%S")
    );
    
    let backup_path = path.with_file_name(backup_name);
    
    if backup_path.exists() {
        return get_unique_filename(
            backup_path.parent().unwrap_or(path.parent().unwrap_or(Path::new(""))),
            backup_path.file_stem().unwrap_or_default().to_string_lossy().as_ref(),
            backup_path.extension().unwrap_or_default().to_string_lossy().as_ref()
        );
    }
    
    fs::copy(path, &backup_path)
        .map_err(|e| FilesystemError::Io(e))?;
    
    Ok(backup_path)
}

#[tauri::command]
pub async fn check_file_existence(path: String) -> Result<bool, String> {
    let path = Path::new(&path);
    match path.exists() {
        true => {
            if path.is_file() {
                Ok(true)
            } else {
                Err(format!("Path exists but is not a file: {}", path.display()))
            }
        }
        false => Ok(false),
    }
}

#[tauri::command]
pub fn preview_filename_changes(
    changes: Vec<FilenameChange>,
    base_directory: String,
) -> Result<Vec<FilenamePreview>, String> {
    let base_path = Path::new(&base_directory);
    
    if !base_path.exists() || !base_path.is_dir() {
        return Err(format!("Base directory not found: {}", base_directory));
    }
    
    let mut previews = Vec::new();
    
    for change in changes {
        let original_path = Path::new(&change.original_path);
        let suggested_name = change.new_name.trim_end_matches(|c| c == '/' || c == '\\');
        
        if let Err(e) = validate_filename(&suggested_name) {
            previews.push(FilenamePreview {
                original_path: change.original_path.clone(),
                original_name: original_path.file_name()
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or_default(),
                suggested_name: suggested_name.to_string(),
                new_path: "".to_string(),
                conflict: false,
                conflict_suffix: None,
                is_valid: false,
                validation_error: Some(e.to_string()),
                size: None,
            });
            continue;
        }
        
        let new_filename = if let Some(ext) = original_path.extension() {
            format!("{}.{}", suggested_name, ext.to_string_lossy())
        } else {
            suggested_name.to_string()
        };
        
        let new_path = base_path.join(&new_filename);
        let conflict = new_path.exists();
        
        let conflict_suffix = if conflict {
            let stem = Path::new(&new_filename).file_stem().unwrap_or_default().to_string_lossy();
            let ext = Path::new(&new_filename).extension().map_or("", |e| {
                format!(".{}", e.to_string_lossy())
            });
            
            let mut counter = 1;
            let mut unique_name = format!("{}-{}{}", stem, counter, ext);
            let mut unique_path = base_path.join(&unique_name);
            
            while unique_path.exists() && counter < 1000 {
                counter += 1;
                unique_name = format!("{}-{}{}", stem, counter, ext);
                unique_path = base_path.join(&unique_name);
            }
            
            Some(format!("-{}", counter))
        } else {
            None
        };
        
        let size = if original_path.exists() && original_path.is_file() {
            fs::metadata(original_path)
                .ok()
                .map(|m| m.len())
        } else {
            None
        };
        
        previews.push(FilenamePreview {
            original_path: change.original_path.clone(),
            original_name: original_path.file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_default(),
            suggested_name: suggested_name.to_string(),
            new_path: new_path.to_string_lossy().to_string(),
            conflict,
            conflict_suffix,
            is_valid: true,
            validation_error: None,
            size,
        });
    }
    
    Ok(previews)
}

#[tauri::command]
pub async fn apply_filename_changes(
    app_handle: AppHandle,
    changes: Vec<FilenameChange>,
    base_directory: String,
    create_backups: bool,
    overwrite_conflicts: bool,
) -> Result<String, String> {
    let base_path = Path::new(&base_directory);
    let progress = Arc::new(Mutex::new(RenameProgress {
        total: changes.len(),
        completed: 0,
        current: "".to_string(),
        status: "starting".to_string(),
        error: None,
        percentage: 0.0,
    }));
    
    let progress_clone = Arc::clone(&progress);
    let operation_id = uuid_v8::new_v8().to_string();
    
    // Emit initial progress
    app_handle.emit_all(
        &format!("rename-progress-{}", operation_id),
        &*progress_clone.lock().unwrap()
    ).map_err(|e| e.to_string())?;
    
    let result = tokio::spawn(async move {
        let mut results = Vec::new();
        let mut errors = Vec::new();
        
        for (index, change) in changes.iter().enumerate() {
            let original_path = Path::new(&change.original_path);
            let suggested_name = change.new_name.trim_end_matches(|c| c == '/' || c == '\\');
            
            // Update progress
            {
                let mut prog = progress.lock().unwrap();
                prog.current = original_path.file_name()
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or_default();
                prog.status = "processing".to_string();
                prog.percentage = ((index as f64 + 1.0) / changes.len() as f64) * 100.0;
                
                let _ = app_handle.emit_all(
                    &format!("rename-progress-{}", operation_id),
                    &*prog
                );
            }
            
            match apply_single_rename(
                original_path,
                suggested_name,
                base_path,
                change.create_backup,
                overwrite_conflicts,
            ).await {
                Ok(result) => {
                    results.push(result);
                }
                Err(e) => {
                    errors.push(format!("{}: {}", original_path.display(), e));
                    
                    // Update error in progress
                    {
                        let mut prog = progress.lock().unwrap();
                        prog.error = Some(e.to_string());
                    }
                }
            }
        }
        
        // Final progress
        {
            let mut prog = progress.lock().unwrap();
            prog.status = if errors.is_empty() { "completed" } else { "completed_with_errors" };
            prog.percentage = 100.0;
            prog.current = "".to_string();
            
            let _ = app_handle.emit_all(
                &format!("rename-progress-{}", operation_id),
                &*prog
            );
        }
        
        if errors.is_empty() {
            Ok(format!("Successfully renamed {} files", results.len()))
        } else {
            Err(format!(
                "Completed with {} errors out of {} files\nErrors:\n{}", 
                errors.len(), 
                changes.len(), 
                errors.join("\n")
            ))
        }
    });
    
    result.await
        .map_err(|e| format!("Rename operation failed to complete: {}", e))?
        .map_err(|e| e.to_string())
}

async fn apply_single_rename(
    original_path: &Path,
    new_name: &str,
    base_path: &Path,
    create_backup: bool,
    overwrite: bool,
) -> Result<String, FilesystemError> {
    if !original_path.exists() {
        return Err(FilesystemError::FileNotFound(
            format!("Original file not found: {:?}", original_path)
        ));
    }
    
    if !original_path.is_file() {
        return Err(FilesystemError::InvalidPath(
            format!("Original path is not a file: {:?}", original_path)
        ));
    }
    
    validate_filename(new_name)?;
    
    let original_filename = original_path.file_name()
        .ok_or_else(|| FilesystemError::InvalidPath("Cannot get filename from path".to_string()))?
        .to_string_lossy()
        .to_string();
    
    let extension = original_path.extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    
    let new_filename = if new_name.ends_with(&extension) {
        new_name.to_string()
    } else {
        format!("{}{}", new_name, extension)
    };
    
    let new_path = base_path.join(&new_filename);
    
    // Check target conflicts
    if new_path.exists() {
        if !overwrite {
            // Find unique name
            let stem = Path::new(new_name).file_stem().unwrap_or_default().to_string_lossy();
            let ext = Path::new(&extension).file_stem().unwrap_or_default().to_string_lossy();
            
            let mut counter = 1;
            let mut unique_filename = format!("{}-{}{}", stem, counter, ext);
            let mut unique_path = base_path.join(&unique_filename);
            
            while unique_path.exists() && counter < 1000 {
                counter += 1;
                unique_filename = format!("{}-{}{}", stem, counter, ext);
                unique_path = base_path.join(&unique_filename);
            }
            
            if counter >= 1000 {
                return Err(FilesystemError::Other(
                    "Too many filename conflicts, cannot find unique name".to_string()
                ));
            }
            
            // Use unique path
            fs::rename(original_path, &unique_path)
                .map_err(|e| FilesystemError::Io(e))?;
            
            return Ok(format!(
                "Renamed to unique filename: {} -> {}", 
                original_filename, 
                unique_filename
            ));
        } else {
            // Overwrite existing
            if create_backup {
                let backup_path = create_backup(&new_path)?;
                fs::rename(original_path, &new_path)
                    .map_err(|e| FilesystemError::Io(e))?;
                
                return Ok(format!(
                    "Renamed with overwrite and backup: {} -> {} (backup: {})", 
                    original_filename, 
                    new_filename, 
                    backup_path.file_name().unwrap().to_string_lossy()
                ));
            } else {
                fs::remove_file(&new_path)
                    .map_err(|e| FilesystemError::Io(e))?;
                fs::rename(original_path, &new_path)
                    .map_err(|e| FilesystemError::Io(e))?;
                
                return Ok(format!(
                    "Renamed with overwrite: {} -> {}", 
                    original_filename, 
                    new_filename
                ));
            }
        }
    }
    
    // Normal rename
    if create_backup && original_path.exists() {
        let backup_path = create_backup(original_path)?;
        fs::rename(original_path, &new_path)
            .map_err(|e| FilesystemError::Io(e))?;
        
        Ok(format!(
            "Renamed with backup: {} -> {} (backup: {})", 
            original_filename, 
            new_filename, 
            backup_path.file_name().unwrap().to_string_lossy()
        ))
    } else {
        fs::rename(original_path, &new_path)
            .map_err(|e| FilesystemError::Io(e))?;
        
        Ok(format!("Renamed: {} -> {}", original_filename, new_filename))
    }
}

#[tauri::command]
pub fn backup_original_files(
    paths: Vec<String>,
    backup_directory: Option<String>,
) -> Result<Vec<String>, String> {
    let backup_dir = if let Some(dir) = backup_directory {
        PathBuf::from(dir)
    } else {
        // Default to same directory with .backup suffix
        std::env::current_dir()
            .map_err(|e| format!("Cannot get current directory: {}", e))?
            .join("filename_backups")
    };
    
    if !backup_dir.exists() {
        fs::create_dir_all(&backup_dir)
            .map_err(|e| format!("Cannot create backup directory: {}", e))?;
    }
    
    let mut backup_results = Vec::new();
    
    for path_str in paths {
        let path = Path::new(&path_str);
        
        if !path.exists() {
            backup_results.push(format!("SKIPPED: {} - File not found", path.display()));
            continue;
        }
        
        match create_backup(path) {
            Ok(backup_path) => {
                backup_results.push(format!(
                    "BACKUP CREATED: {} -> {}", 
                    path.display(), 
                    backup_path.display()
                ));
            }
            Err(e) => {
                backup_results.push(format!(
                    "BACKUP FAILED: {} - {}", 
                    path.display(), 
                    e
                ));
            }
        }
    }
    
    Ok(backup_results)
}

// Update existing exports to include new commands
// (Assuming existing pub use statements at bottom of file)

#[cfg(test)]
mod tests {
    use super::*;
    
    #[test]
    fn test_validate_filename() {
        assert!(validate_filename("valid-filename.jpg").is_ok());
        assert!(validate_filename("").is_err());
        assert!(validate_filename("file/with/slashes.jpg").is_err());
        assert!(validate_filename(&"a".repeat(256)).is_err());
    }
    
    #[test]
    fn test_get_unique_filename() {
        let temp_dir = std::env::temp_dir();
        let test_file = temp_dir.join("test-existing.txt");
        
        // Create test file
        File::create(&test_file).unwrap();
        
        let unique = get_unique_filename(
            &temp_dir, 
            "test-existing", 
            "txt"
        ).unwrap();
        
        assert_ne!(unique, test_file);
        assert!(unique.to_string_lossy().contains("test-existing-1.txt"));
        
        // Cleanup
        fs::remove_file(test_file).unwrap();
    }
}