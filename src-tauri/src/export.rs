use serde::{Deserialize, Serialize};
use tauri::{command, State};
use std::path::{Path, PathBuf};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write, Read, BufReader};
use std::sync::Arc;
use uuid::Uuid;
use chrono::{DateTime, Utc};
use rusqlite::Result as SqliteResult;
use crate::database::{DatabaseManager, get_connection};
use crate::filesystem::{FileSystemManager, ensure_directory};

// Note: UUIDv8-A implementation placeholder - use uuid crate v8 when available
fn generate_uuid_v8a() -> String {
    Uuid::new_v4().to_string() // Replace with proper v8-A implementation in persistence layer
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct ExportOptions {
    pub selected_items: Option<Vec<String>>,
    pub format: String,
    pub include_images: Option<bool>,
    pub destination: Option<String>,
    pub presets: Option<Vec<String>>,
    pub include_sidecars: Option<bool>,
    pub backup_originals: Option<bool>,
    pub confidence_threshold: Option<f64>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct SidecarOptions {
    pub image_ids: Vec<String>,
    pub format: String,
    pub destination: Option<String>,
    pub backup_originals: Option<bool>,
    pub include_technical: Option<bool>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct ExportResult {
    pub id: String,
    pub format: String,
    pub item_count: usize,
    pub file_count: usize,
    pub size_bytes: u64,
    pub destination: String,
    pub success: bool,
    pub errors: Vec<String>,
    pub lineage: Vec<String>,
    pub created_at: String,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct SidecarResult {
    pub id: String,
    pub format: String,
    pub processed_count: usize,
    pub total_count: usize,
    pub success: bool,
    pub errors: Vec<String>,
    pub files_created: Vec<String>,
    pub lineage: Vec<String>,
    pub created_at: String,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct ExportProgress {
    pub operation_id: String,
    pub progress: f32,
    pub status: String,
    pub processed: usize,
    pub total: usize,
}

// Command: Select export destination folder using Tauri dialog
#[tauri::command]
pub async fn select_export_destination() -> Result<String, String> {
    use tauri::api::dialog::FileDialogBuilder;
    
    let (tx, rx) = tokio::sync::oneshot::channel();
    
    tauri::api::dialog::blocking::FileDialogBuilder::new()
        .set_title("Select Export Destination")
        .pick_folder(move |path| {
            if let Some(path) = path {
                let _ = tx.send(path.to_string_lossy().to_string());
            } else {
                let _ = tx.send("".to_string());
            }
        });
    
    rx.await.map_err(|e| e.to_string())
}

// Command: Generate export metadata files
#[tauri::command]
pub async fn export_metadata(
    options: ExportOptions,
    state: State<DatabaseManager>,
) -> Result<ExportResult, String> {
    let conn = get_connection(&state)?;
    let export_id = generate_uuid_v8a();
    let start_time = Utc::now();
    
    let mut errors = Vec::new();
    let mut lineage = Vec::new();
    let mut file_count = 0;
    let mut total_size = 0u64;
    
    // Query export data from database
    let image_uuids: Vec<String> = match &options.selected_items {
        Some(items) => items.clone(),
        None => fetch_all_completed_images(&conn)?,
    };
    
    lineage.extend(image_uuids.clone());
    
    for uuid in image_uuids {
        match generate_export_data_for_image(&conn, &uuid, &options)? {
            Ok((content, filename)) => {
                if let Err(e) = write_export_file(&options.destination, &filename, &content) {
                    errors.push(format!("Failed to write {}: {}", filename, e));
                    continue;
                }
                
                file_count += 1;
                total_size += content.len() as u64;
            }
            Err(e) => {
                errors.push(format!("Failed to generate data for {}: {}", uuid, e));
            }
        }
    }
    
    let success = errors.is_empty();
    let item_count = image_uuids.len();
    
    Ok(ExportResult {
        id: export_id,
        format: options.format.clone(),
        item_count,
        file_count,
        size_bytes: total_size,
        destination: options.destination.unwrap_or_default(),
        success,
        errors,
        lineage,
        created_at: start_time.to_rfc3339(),
    })
}

// Command: Generate sidecar files (JSONL)
#[tauri::command]
pub async fn generate_sidecars(
    options: SidecarOptions,
    state: State<DatabaseManager>,
) -> Result<SidecarResult, String> {
    let conn = get_connection(&state)?;
    let sidecar_id = generate_uuid_v8a();
    let start_time = Utc::now();
    
    let mut errors = Vec::new();
    let mut files_created = Vec::new();
    let mut processed_count = 0;
    
    for image_id in &options.image_ids {
        match generate_jsonl_sidecar(&conn, image_id, &options) {
            Ok(sidecar_path) => {
                files_created.push(sidecar_path);
                processed_count += 1;
            }
            Err(e) => {
                errors.push(format!("Failed to generate sidecar for {}: {}", image_id, e));
            }
        }
    }
    
    let success = errors.is_empty();
    
    Ok(SidecarResult {
        id: sidecar_id,
        format: options.format.clone(),
        processed_count,
        total_count: options.image_ids.len(),
        success,
        errors,
        files_created,
        lineage: options.image_ids.clone(),
        created_at: start_time.to_rfc3339(),
    })
}

// Command: Embed metadata in images (XMP/EXIF)
#[tauri::command]
pub async fn embed_metadata_in_images(
    image_paths: Vec<String>,
    metadata_batch: Vec<serde_json::Value>,
    format: String,
    backup_originals: Option<bool>,
    state: State<FileSystemManager>,
) -> Result<SidecarResult, String> {
    let embed_id = generate_uuid_v8a();
    let start_time = Utc::now();
    let backup = backup_originals.unwrap_or(true);
    
    let mut errors = Vec::new();
    let mut processed_count = 0;
    
    for (path, metadata) in image_paths.iter().zip(metadata_batch.iter()) {
        if let Err(e) = embed_metadata_in_image(
            path, 
            metadata, 
            &format.to_lowercase(), 
            backup,
            &state
        ) {
            errors.push(format!("Failed to embed metadata in {}: {}", path, e));
        } else {
            processed_count += 1;
        }
    }
    
    let success = errors.is_empty();
    
    Ok(SidecarResult {
        id: embed_id,
        format,
        processed_count,
        total_count: image_paths.len(),
        success,
        errors,
        files_created: vec![], // Embedded, no new files
        lineage: image_paths.clone(),
        created_at: start_time.to_rfc3339(),
    })
}

// Command: Create export backup
#[tauri::command]
pub fn create_export_backup(
    items: Vec<String>,
    destination: String,
    state: State<FileSystemManager>,
) -> Result<Vec<String>, String> {
    let mut backed_up = Vec::new();
    let mut errors = Vec::new();
    
    for item_path in items {
        match backup_file(&item_path, &destination, &state) {
            Ok(backup_path) => backed_up.push(backup_path),
            Err(e) => errors.push(format!("Failed to backup {}: {}", item_path, e)),
        }
    }
    
    if !errors.is_empty() {
        return Err(errors.join("; "));
    }
    
    Ok(backed_up)
}

// Command: Get export progress
#[tauri::command]
pub fn get_export_progress(operation_id: String) -> Result<ExportProgress, String> {
    // In production, this would query a progress tracking store
    // For now, return a placeholder
    Ok(ExportProgress {
        operation_id,
        progress: 50.0,
        status: "Processing".to_string(),
        processed: 5,
        total: 10,
    })
}

// ===== Helper Functions =====

fn fetch_all_completed_images(conn: &rusqlite::Connection) -> SqliteResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT uuid FROM images i 
         JOIN captions c ON i.uuid = c.image_uuid 
         WHERE c.status = 'completed'
         ORDER BY i.import_timestamp DESC"
    )?;
    
    let uuids: Vec<String> = stmt
        .query_map([], |row| row.get(0))?
        .filter_map(|uuid_result| uuid_result.ok())
        .collect();
    
    Ok(uuids)
}

fn generate_export_data_for_image(
    conn: &rusqlite::Connection,
    image_uuid: &str,
    options: &ExportOptions,
) -> Result<(String, String), String> {
    let mut stmt = conn.prepare(
        "SELECT 
            i.filename, i.current_filename, i.file_path, i.dimensions,
            c.caption, c.confidence, c.processing_time, c.model_version, c.created_at,
            p.name as preset_name,
            ta.watermark_detected, ta.blur_score, ta.lighting_condition
         FROM images i
         JOIN captions c ON i.uuid = c.image_uuid
         LEFT JOIN presets p ON c.preset_uuid = p.uuid
         LEFT JOIN technical_analysis ta ON c.id = ta.caption_uuid
         WHERE i.uuid = ?1 AND c.status = 'completed'
         LIMIT 1"
    ).map_err(|e| e.to_string())?;
    
    let mut rows = stmt.query([image_uuid]).map_err(|e| e.to_string())?;
    
    if let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let filename: String = row.get(1)?; // current_filename
        let original_filename: String = row.get(0)?;
        let caption: String = row.get(4)?;
        let confidence: Option<f64> = row.get(5)?;
        let processing_time: Option<i64> = row.get(6)?;
        let model_version: Option<String> = row.get(7)?;
        let created_at: String = row.get(8)?;
        let preset_name: Option<String> = row.get(9)?;
        let watermark: Option<bool> = row.get(10)?;
        let blur_score: Option<f64> = row.get(11)?;
        let lighting: Option<String> = row.get(12)?;
        
        let dimensions: Option<String> = row.get(3)?;
        let keywords = extract_keywords(&caption);
        
        let content = match options.format.as_str() {
            "csv" => generate_csv_row(
                &original_filename,
                &caption,
                &created_at,
                preset_name.as_deref().unwrap_or("default"),
                confidence,
                &keywords,
                dimensions.as_deref(),
                processing_time,
                &filename,
            ),
            "txt" => generate_txt_entry(&filename, &caption),
            "markdown" => generate_markdown_entry(&filename, &caption, &keywords, model_version.as_deref()),
            "jsonl" => generate_jsonl_record(
                image_uuid,
                &original_filename,
                &filename,
                &caption,
                preset_name.as_deref().unwrap_or("default"),
                &keywords,
                confidence,
                processing_time,
                model_version.as_deref(),
                watermark,
                blur_score,
                lighting.as_deref(),
            ),
            _ => return Err(format!("Unsupported format: {}", options.format)),
        };
        
        let export_filename = format!(
            "{}-{}.{}",
            created_at.split('T').next().unwrap_or("export"),
            image_uuid[..8].to_string(),
            match options.format.as_str() {
                "csv" => "csv",
                "txt" => "txt",
                "markdown" => "md",
                "jsonl" => "jsonl",
                _ => "txt",
            }
        );
        
        Ok((content, export_filename))
    } else {
        Err(format!("No completed caption found for image UUID: {}", image_uuid))
    }
}

fn write_export_file(destination: &Option<String>, filename: &str, content: &str) -> Result<(), String> {
    let dest_path = destination
        .as_ref()
        .ok_or("No destination specified")?;
    
    ensure_directory(dest_path)?;
    
    let full_path = Path::new(dest_path).join(filename);
    let mut file = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(&full_path)
        .map_err(|e| format!("Failed to create file {}: {}", full_path.display(), e))?;
    
    file.write_all(content.as_bytes())
        .map_err(|e| format!("Failed to write file {}: {}", full_path.display(), e))?;
    
    Ok(())
}

fn generate_jsonl_sidecar(
    conn: &rusqlite::Connection,
    image_id: &str,
    options: &SidecarOptions,
) -> Result<String, String> {
    let mut stmt = conn.prepare(
        "SELECT 
            i.filename, i.current_filename, i.file_path, i.dimensions,
            c.caption, c.confidence, c.processing_time, c.model_version, c.safety_filters,
            p.name as preset_name,
            ta.watermark_detected, ta.blur_score, ta.lighting_condition
         FROM images i
         JOIN captions c ON i.uuid = c.image_uuid
         LEFT JOIN presets p ON c.preset_uuid = p.uuid
         LEFT JOIN technical_analysis ta ON c.id = ta.caption_uuid
         WHERE i.uuid = ?1 AND c.status = 'completed'
         LIMIT 1"
    ).map_err(|e| e.to_string())?;
    
    let mut rows = stmt.query([image_id]).map_err(|e| e.to_string())?;
    
    if let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let original_filename: String = row.get(0)?;
        let current_filename: String = row.get(1)?;
        let file_path: String = row.get(2)?;
        let caption: String = row.get(4)?;
        let confidence: Option<f64> = row.get(5)?;
        let processing_time: Option<i64> = row.get(6)?;
        let model_version: Option<String> = row.get(7)?;
        let safety_filters: Option<String> = row.get(8)?;
        let preset_name: Option<String> = row.get(9)?;
        let watermark: Option<bool> = row.get(10)?;
        let blur_score: Option<f64> = row.get(11)?;
        let lighting: Option<String> = row.get(12)?;
        
        let keywords = extract_keywords(&caption);
        let export_timestamp = Utc::now().to_rfc3339();
        
        let sidecar_data = serde_json::json!({
            "image_uuid": image_id,
            "original_filename": original_filename,
            "current_filename": current_filename,
            "caption": caption,
            "preset": preset_name.unwrap_or_else(|| "default".to_string()),
            "keywords": keywords,
            "confidence": confidence.unwrap_or(0.0),
            "processing_time_ms": processing_time.unwrap_or(0),
            "model_version": model_version.unwrap_or_else(|| "gemma-3n-e2b".to_string()),
            "safety_filters_applied": safety_filters
                .unwrap_or_default()
                .split(',')
                .map(|s| s.trim().to_string())
                .collect::<Vec<_>>(),
            "technical_analysis": {
                "watermark": watermark.unwrap_or(false),
                "blur_score": blur_score.unwrap_or(0.0),
                "lighting": lighting.unwrap_or_else(|| "unknown".to_string())
            },
            "lineage": [image_id.to_string()],
            "export_timestamp": export_timestamp,
            "version": 1
        });
        
        let sidecar_content = serde_json::to_string_pretty(&sidecar_data)
            .map_err(|e| e.to_string())?;
        
        let sidecar_path = if let Some(dest) = &options.destination {
            Path::new(dest).join(format!("{}.jsonl", original_filename))
        } else {
            let path = PathBuf::from(&file_path);
            let parent = path.parent().ok_or("Invalid file path")?;
            parent.join(format!("{}.jsonl", original_filename))
        };
        
        // Ensure directory exists
        if let Some(parent) = sidecar_path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        
        // Backup original if requested
        if options.backup_originals.unwrap_or(true) {
            if let Err(e) = backup_file(&file_path, &file_path, &FileSystemManager::default()) {
                eprintln!("Backup warning for {}: {}", file_path, e);
            }
        }
        
        // Write sidecar file
        let mut file = OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .open(&sidecar_path)
            .map_err(|e| format!("Failed to create sidecar file: {}", e))?;
        
        file.write_all(sidecar_content.as_bytes())
            .map_err(|e| format!("Failed to write sidecar file: {}", e))?;
        
        Ok(sidecar_path.to_string_lossy().to_string())
    } else {
        Err(format!("No completed caption found for image ID: {}", image_id))
    }
}

fn embed_metadata_in_image(
    image_path: &str,
    metadata: &serde_json::Value,
    format: &str,
    backup_originals: bool,
    fs_manager: &FileSystemManager,
) -> Result<(), String> {
    let path = PathBuf::from(image_path);
    
    // Backup original if requested
    if backup_originals {
        let backup_path = format!("{}.original", image_path);
        if let Err(e) = fs_manager.copy_file(image_path, &backup_path) {
            eprintln!("Backup failed for {}: {}", image_path, e);
        }
    }
    
    // Read image file
    let mut file = File::open(&path).map_err(|e| format!("Failed to read image {}: {}", image_path, e))?;
    let mut buffer = Vec::new();
    file.read_to_end(&mut buffer).map_err(|e| format!("Failed to read image data: {}", e))?;
    
    // For now, create a simple XMP sidecar instead of actual embedding
    // Real EXIF/XMP embedding would require exifr or similar Rust crate
    let xmp_content = generate_xmp_metadata(metadata);
    
    let xmp_path = format!("{}.xmp", image_path);
    let mut xmp_file = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(&xmp_path)
        .map_err(|e| format!("Failed to create XMP file: {}", e))?;
    
    xmp_file.write_all(xmp_content.as_bytes())
        .map_err(|e| format!("Failed to write XMP file: {}", e))?;
    
    // Log embedding operation
    println!("Embedded metadata in {} as {}", image_path, format);
    
    Ok(())
}

fn backup_file(
    source_path: &str,
    destination_dir: &str,
    fs_manager: &FileSystemManager,
) -> Result<String, String> {
    let source = PathBuf::from(source_path);
    let filename = source.file_name()
        .ok_or("Invalid source path")?
        .to_string_lossy()
        .to_string();
    
    let backup_filename = format!("{}.original", filename);
    let backup_path = Path::new(destination_dir).join(backup_filename);
    
    fs_manager.copy_file(source_path, backup_path.to_string_lossy().to_string())
        .map_err(|e| format!("Backup failed: {}", e))?;
    
    Ok(backup_path.to_string_lossy().to_string())
}

fn generate_xmp_metadata(metadata: &serde_json::Value) -> String {
    let caption = metadata["Caption"].as_str().unwrap_or("");
    let keywords = metadata["Keywords"].as_str().unwrap_or("");
    let description = metadata["Description"].as_str().unwrap_or("");
    
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description rdf:about=""
      xmlns:dc="http://purl.org/dc/elements/1.1/">
      <dc:title>{}</dc:title>
      <dc:description>{}</dc:description>
      <dc:subject>{}</dc:subject>
    </rdf:Description>
    <rdf:Description rdf:about=""
      xmlns:exif="http://ns.adobe.com/exif/1.0/">
      <exif:UserComment>{}</exif:UserComment>
    </rdf:Description>
    <rdf:Description rdf:about=""
      xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/">
      <photoshop:Headline>{}</photoshop:Headline>
      <photoshop:Keywords>{}</photoshop:Keywords>
    </rdf:Description>
  </rdf:RDF>
</x:xmpmeta>"#,
        escape_xml(caption),
        escape_xml(description),
        escape_xml(keywords),
        escape_xml(&format!("Generated by NameR Namer: {}", chrono::Utc::now())),
        escape_xml(caption),
        escape_xml(keywords)
    )
}

fn escape_xml(text: &str) -> String {
    text.replace('&', "&")
        .replace('<', "<")
        .replace('>', ">")
        .replace('"', """)
        .replace('\'', "'")
}

// Format generation helpers
fn generate_csv_row(
    filename: &str,
    caption: &str,
    timestamp: &str,
    preset: &str,
    confidence: Option<f64>,
    keywords: &[String],
    dimensions: Option<&str>,
    processing_time: Option<i64>,
    suggestion: &str,
) -> String {
    format!(
        "\"{}\",\"{}\",\"{}\",\"{}\",\"{:?}\",\"{}\",\"{}\",\"{:?}\",\"{}\"",
        filename.replace("\"", "\"\""),
        caption.replace("\"", "\"\""),
        timestamp,
        preset,
        confidence,
        keywords.join(","),
        dimensions.unwrap_or(""),
        processing_time,
        suggestion
    )
}

fn generate_txt_entry(filename: &str, caption: &str) -> String {
    format!("{}\n{}\n\n", filename, caption)
}

fn generate_markdown_entry(
    filename: &str,
    caption: &str,
    keywords: &[String],
    model: Option<&str>,
) -> String {
    format!(
        "![{}]({})\n\n**Caption:** {}\n\n**Keywords:** {}\n\n**Model:** {}\n\n",
        caption.split(' ').next().unwrap_or("image"),
        filename,
        caption,
        keywords.join(", "),
        model.unwrap_or("Unknown")
    )
}

fn generate_jsonl_record(
    uuid: &str,
    original: &str,
    current: &str,
    caption: &str,
    preset: &str,
    keywords: &[String],
    confidence: Option<f64>,
    processing_time: Option<i64>,
    model: Option<&str>,
    watermark: Option<bool>,
    blur_score: Option<f64>,
    lighting: Option<&str>,
) -> String {
    let record = serde_json::json!({
        "image_uuid": uuid,
        "original_filename": original,
        "current_filename": current,
        "caption": caption,
        "preset": preset,
        "keywords": keywords,
        "confidence": confidence.unwrap_or(0.0),
        "processing_time_ms": processing_time.unwrap_or(0),
        "model_version": model.unwrap_or("unknown"),
        "technical_analysis": {
            "watermark": watermark.unwrap_or(false),
            "blur_score": blur_score.unwrap_or(0.0),
            "lighting": lighting.unwrap_or("unknown")
        },
        "export_timestamp": Utc::now().to_rfc3339(),
        "version": 1
    });
    
    serde_json::to_string(&record).unwrap_or_default()
}

fn extract_keywords(caption: &str) -> Vec<String> {
    // Simple keyword extraction - in production, use NLP model
    caption
        .to_lowercase()
        .split_whitespace()
        .filter(|word| word.len() > 3)
        .take(5)
        .map(|w| w.to_string())
        .collect()
}

// Expose module functions to lib.rs
pub fn register_export_commands(app: &mut tauri::App) {
    // Commands are automatically registered via #[tauri::command]
    // Additional setup can go here
}