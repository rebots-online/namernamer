#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
pub mod export;

mod auth;
mod filesystem;
mod database;
mod queue_manager;
mod logger;

use auth::{AuthState, initiate_sso_login, handle_sso_callback, get_user_profile, logout};
use filesystem::{
    select_watch_folder, 
    scan_watch_folder, 
    get_image_metadata, 
    generate_thumbnail, 
    start_watch_folder, 
    stop_watch_folder, 
    validate_folder_permissions, 
    get_supported_formats,
    FileSystemManager
};
use export::{
    select_export_destination,
    export_metadata,
    generate_sidecars,
    embed_metadata_in_images,
    create_export_backup,
    get_export_progress
};
use database::{Database, run_migrations};
use queue_manager::{QueueManager, QueueStatusInfo};
use logger::{get_logger, LogEntry};
use serde_json::{json, Value};
use std::sync::Arc;
use thiserror::Error;
use tauri::State;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("Database error: {0}")]
    Database(#[from] rusqlite::Error),
    #[error("Queue manager error: {0}")]
    QueueManager(String),
    #[error("Serialization error: {0}")]
    Serialization(#[from] serde_json::Error),
    #[error("Logger initialization error: {0}")]
    Logger(String),
    #[error("Other error: {0}")]
    Other(String),
}

#[derive(Clone)]
struct AppState {
    pub db: Arc<Database>,
    pub queue_manager: Arc<QueueManager>,
    pub logger: Arc<logger::Logger>,
    pub fs_manager: Arc<FileSystemManager>,
}

fn init_app_state() -> Result<AppState, AppError> {
    let logger = Arc::new(logger::Logger::new());
    logger.init().map_err(|e| AppError::Logger(e.to_string()))?;
    
    let logger_clone = Arc::clone(&logger);
    let _guard = logger_clone.log_operation("initialize_database", || {
        let db = Arc::new(Database::new()?);
        db.init_schema()?;
        run_migrations(&db)?;
        Ok(db)
    })?;
    
    let db = _guard?;
    let queue_manager = Arc::new(QueueManager::new(Arc::clone(&db))?);
    let fs_manager = Arc::new(FileSystemManager::new());
    
    info!("Application state initialized successfully");
    
    Ok(AppState { 
        db, 
        queue_manager,
        logger,
        fs_manager,
    })
}

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

// Database Commands
#[tauri::command]
fn init_database(state: State<AppState>) -> Result<(), String> {
    // Database is already initialized in AppState
    // This command can be used for additional initialization or reset
    state.db.init_schema()
        .map_err(|e| format!("Database initialization failed: {}", e))?;
    Ok(())
}

#[tauri::command]
fn add_to_queue(
    state: State<AppState>, 
    image_ids: Vec<String>, 
    priority: Option<i32>
) -> Result<Vec<String>, String> {
    let logger = Arc::clone(&state.logger);
    let queue_manager = Arc::clone(&state.queue_manager);
    
    let result = logger.log_operation("add_to_queue", || {
        queue_manager.add_to_queue(image_ids, priority)
    });
    
    result.map_err(|e| format!("Failed to add to queue: {}", e))
}

#[tauri::command]
fn get_queue_status(state: State<AppState>) -> Result<QueueStatusInfo, String> {
    Ok(state.queue_manager.get_queue_status())
}

#[tauri::command]
fn update_image_progress(
    state: State<AppState>, 
    image_id: String, 
    progress: f32, 
    status: String
) -> Result<(), String> {
    let logger = Arc::clone(&state.logger);
    let queue_manager = Arc::clone(&state.queue_manager);
    
    let result = logger.log_operation("update_image_progress", || {
        queue_manager.update_progress(&image_id, progress, &status)
    });
    
    result.map_err(|e| format!("Failed to update progress: {}", e))
}

#[tauri::command]
fn get_pending_images(state: State<AppState>, limit: usize) -> Result<Vec<Value>, String> {
    let logger = Arc::clone(&state.logger);
    let queue_manager = Arc::clone(&state.queue_manager);
    
    let items = logger.log_operation("get_pending_images", || {
        queue_manager.get_pending_items(limit)
    })?;
    
    let result = items.into_iter()
        .map(|item| {
            json!({
                "id": item.id,
                "image_id": item.image_id,
                "position": item.position,
                "priority": item.priority,
                "filename": "", // Would need to join with images table
                "status": format!("{:?}", item.status)
            })
        })
        .collect();
    
    Ok(result)
}

#[tauri::command]
fn complete_processing(
    state: State<AppState>, 
    image_id: String, 
    caption_data: Value
) -> Result<(), String> {
    let logger = Arc::clone(&state.logger);
    let queue_manager = Arc::clone(&state.queue_manager);
    
    let result = logger.log_operation("complete_processing", || {
        queue_manager.complete_processing(&image_id, &caption_data)
    });
    
    result.map_err(|e| format!("Failed to complete processing: {}", e))
}

#[tauri::command]
fn pause_queue(state: State<AppState>) -> Result<(), String> {
    let logger = Arc::clone(&state.logger);
    let queue_manager = Arc::clone(&state.queue_manager);
    
    let result = logger.log_operation("pause_queue", || {
        queue_manager.pause_queue()
    });
    
    result.map_err(|e| format!("Failed to pause queue: {}", e))
}

#[tauri::command]
fn resume_queue(state: State<AppState>) -> Result<(), String> {
    let logger = Arc::clone(&state.logger);
    let queue_manager = Arc::clone(&state.queue_manager);
    
    let result = logger.log_operation("resume_queue", || {
        queue_manager.resume_queue()
    });
    
    result.map_err(|e| format!("Failed to resume queue: {}", e))
}

// Filename Suggestions Commands
#[tauri::command]
fn get_filename_suggestions_by_image_id(state: State<AppState>, image_id: String) -> Result<Vec<Value>, String> {
    let logger = Arc::clone(&state.logger);
    let conn = &state.db.conn();
    
    let result = logger.log_operation("get_filename_suggestions_by_image_id", || {
        let mut stmt = conn.prepare(
            "SELECT id, image_id, strategy, suggested_name, confidence, keywords, length, 
                    validity, generated_at, applied, applied_at, lineage
             FROM filename_suggestions 
             WHERE image_id = ?1
             ORDER BY generated_at DESC"
        )?;
        
        let suggestions = stmt.query_map([&image_id], |row| {
            Ok(json!({
                "id": row.get::<_, String>(0)?,
                "image_id": row.get::<_, String>(1)?,
                "strategy": row.get::<_, String>(2)?,
                "suggested_name": row.get::<_, String>(3)?,
                "confidence": row.get::<_, Option<f64>>(4)?.map(|v| v as f64),
                "keywords": row.get::<_, Option<String>>(5)?,
                "length": row.get::<_, i32>(6)?,
                "validity": row.get::<_, String>(7)?,
                "generated_at": row.get::<_, String>(8)?,
                "applied": row.get::<_, bool>(9)?,
                "applied_at": row.get::<_, Option<String>>(10)?,
                "lineage": row.get::<_, Option<String>>(11)?,
            }))
        })?;
        
        let mut result = Vec::new();
        for suggestion in suggestions {
            result.push(suggestion?);
        }
        
        Ok(result)
    });
    
    result.map_err(|e| format!("Failed to get filename suggestions for image {}: {}", image_id, e))
}

#[tauri::command]
fn add_filename_suggestion(
    state: State<AppState>, 
    id: String,
    image_id: String,
    strategy: String,
    suggested_name: String,
    confidence: Option<f64>,
    keywords: Option<String>,
    length: i32,
    validity: String,
    lineage: Option<String>
) -> Result<(), String> {
    let logger = Arc::clone(&state.logger);
    let conn = &state.db.conn();
    
    let result = logger.log_operation("add_filename_suggestion", || {
        conn.execute(
            "INSERT INTO filename_suggestions 
             (id, image_id, strategy, suggested_name, confidence, keywords, length, validity, 
              generated_at, applied, lineage)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                &id,
                &image_id,
                &strategy,
                &suggested_name,
                &confidence.map(|v| v as f64),
                &keywords,
                &length,
                &validity,
                &chrono::Utc::now().to_rfc3339(),
                false, // applied
                &lineage,
            ],
        )?;
        
        // Emit event for real-time update
        let payload = json!({
            "id": id,
            "image_id": image_id,
            "strategy": strategy,
            "suggested_name": suggested_name,
            "confidence": confidence,
            "keywords": keywords,
            "length": length,
            "validity": validity,
            "generated_at": chrono::Utc::now().to_rfc3339(),
            "applied": false,
            "lineage": lineage,
        });
        
        tauri::async_runtime::spawn(async move {
            if let Err(e) = tauri::api::process::Command::new_sidecar("event-emitter")
                .args(&["emit", "filename-suggestion-updated", &payload.to_string()])
                .spawn() {
                eprintln!("Failed to emit filename-suggestion-updated event: {}", e);
            }
        });
        
        Ok(())
    });
    
    result.map_err(|e| format!("Failed to add filename suggestion: {}", e))
}

#[tauri::command]
fn update_filename_suggestion_applied(
    state: State<AppState>, 
    id: String, 
    applied: bool, 
    applied_at: Option<String>
) -> Result<(), String> {
    let logger = Arc::clone(&state.logger);
    let conn = &state.db.conn();
    
    let result = logger.log_operation("update_filename_suggestion_applied", || {
        let timestamp = if applied && applied_at.is_none() {
            Some(chrono::Utc::now().to_rfc3339())
        } else {
            applied_at
        };
        
        conn.execute(
            "UPDATE filename_suggestions 
             SET applied = ?1, applied_at = ?2, updated_at = ?3
             WHERE id = ?4",
            params![
                applied,
                &timestamp,
                &chrono::Utc::now().to_rfc3339(),
                &id,
            ],
        )?;
        
        // Emit event for real-time update
        let payload = json!({
            "id": id,
            "applied": applied,
            "applied_at": timestamp,
        });
        
        tauri::async_runtime::spawn(async move {
            if let Err(e) = tauri::api::process::Command::new_sidecar("event-emitter")
                .args(&["emit", "filename-suggestion-updated", &payload.to_string()])
                .spawn() {
                eprintln!("Failed to emit filename-suggestion-updated event: {}", e);
            }
        });
        
        Ok(())
    });
    
    result.map_err(|e| format!("Failed to update filename suggestion applied status: {}", e))
}

#[tauri::command]
fn get_all_filename_suggestions(state: State<AppState>) -> Result<Vec<Value>, String> {
    let logger = Arc::clone(&state.logger);
    let conn = &state.db.conn();
    
    let result = logger.log_operation("get_all_filename_suggestions", || {
        let mut stmt = conn.prepare(
            "SELECT id, image_id, strategy, suggested_name, confidence, keywords, length, 
                    validity, generated_at, applied, applied_at, lineage
             FROM filename_suggestions 
             ORDER BY generated_at DESC"
        )?;
        
        let suggestions = stmt.query_map([], |row| {
            Ok(json!({
                "id": row.get::<_, String>(0)?,
                "image_id": row.get::<_, String>(1)?,
                "strategy": row.get::<_, String>(2)?,
                "suggested_name": row.get::<_, String>(3)?,
                "confidence": row.get::<_, Option<f64>>(4)?.map(|v| v as f64),
                "keywords": row.get::<_, Option<String>>(5)?,
                "length": row.get::<_, i32>(6)?,
                "validity": row.get::<_, String>(7)?,
                "generated_at": row.get::<_, String>(8)?,
                "applied": row.get::<_, bool>(9)?,
                "applied_at": row.get::<_, Option<String>>(10)?,
                "lineage": row.get::<_, Option<String>>(11)?,
            }))
        })?;
        
        let mut result = Vec::new();
        for suggestion in suggestions {
            result.push(suggestion?);
        }
        
        Ok(result)
    });
    
    result.map_err(|e| format!("Failed to get all filename suggestions: {}", e))
}

// Additional database commands
#[tauri::command]
fn get_image_by_id(state: State<AppState>, id: String) -> Result<Value, String> {
    let logger = Arc::clone(&state.logger);
    let conn = &state.db.conn();
    
    let result = logger.log_operation("get_image_by_id", || {
        let mut stmt = conn.prepare(
            "SELECT id, original_path, filename, original_filename, current_filename, file_size, dimensions, 
                    format, thumbnail_path, metadata, status, progress, error,
                    import_timestamp, created_at, updated_at
             FROM images WHERE id = ?1"
        )?;
        
        let mut rows = stmt.query_map([&id], |row| {
            Ok(json!({
                "id": row.get::<_, String>(0)?,
                "original_path": row.get::<_, String>(1)?,
                "filename": row.get::<_, String>(2)?,
                "original_filename": row.get::<_, Option<String>>(3)?,
                "current_filename": row.get::<_, Option<String>>(4)?,
                "file_size": row.get::<_, Option<i64>>(5)?.map(|v| v as i64),
                "dimensions": row.get::<_, Option<String>>(6)?,
                "format": row.get::<_, Option<String>>(7)?,
                "thumbnail_path": row.get::<_, Option<String>>(8)?,
                "metadata": row.get::<_, Option<String>>(9)?,
                "status": row.get::<_, String>(10)?,
                "progress": row.get::<_, i32>(11)?,
                "error": row.get::<_, Option<String>>(12)?,
                "import_timestamp": row.get::<_, Option<i64>>(13)?.map(|t| t as u64),
                "created_at": row.get::<_, i64>(14)?.to_string(),
                "updated_at": row.get::<_, i64>(15)?.to_string(),
            }))
        })?;
        
        if let Some(row) = rows.next() {
            row
        } else {
            Err(rusqlite::Error::QueryResultCollationFailed(
                "Image not found".to_string().into()
            ))
        }
    });
    
    result.map_err(|e| format!("Failed to get image {}: {}", id, e))
}

#[tauri::command]
fn get_all_images(state: State<AppState>) -> Result<Vec<Value>, String> {
    let logger = Arc::clone(&state.logger);
    let conn = &state.db.conn();
    
    let result = logger.log_operation("get_all_images", || {
        let mut stmt = conn.prepare(
            "SELECT id, filename, original_filename, current_filename, status, progress, import_timestamp, created_at 
             FROM images 
             ORDER BY import_timestamp DESC"
        )?;
        
        let images = stmt.query_map([], |row| {
            Ok(json!({
                "id": row.get::<_, String>(0)?,
                "filename": row.get::<_, String>(1)?,
                "original_filename": row.get::<_, Option<String>>(2)?,
                "current_filename": row.get::<_, Option<String>>(3)?,
                "status": row.get::<_, String>(4)?,
                "progress": row.get::<_, i32>(5)?,
                "import_timestamp": row.get::<_, Option<i64>>(6)?.map(|t| t as u64),
                "created_at": row.get::<_, i64>(7)?.to_string(),
            }))
        })?;
        
        let mut result = Vec::new();
        for image in images {
            result.push(image?);
        }
        
        Ok(result)
    });
    
    result.map_err(|e| format!("Failed to get all images: {}", e))
}

#[tauri::command]
fn get_presets(state: State<AppState>) -> Result<Vec<Value>, String> {
    let logger = Arc::clone(&state.logger);
    let conn = &state.db.conn();
    
    let result = logger.log_operation("get_presets", || {
        let mut stmt = conn.prepare(
            "SELECT id, name, description, prompt_template, max_length, 
                    temperature, is_default, created_at 
             FROM presets 
             ORDER BY is_default DESC, created_at ASC"
        )?;
        
        let presets = stmt.query_map([], |row| {
            Ok(json!({
                "id": row.get::<_, i32>(0)?,
                "name": row.get::<_, String>(1)?,
                "description": row.get::<_, Option<String>>(2)?,
                "prompt_template": row.get::<_, Option<String>>(3)?,
                "max_length": row.get::<_, Option<i32>>(4)?.unwrap_or(125),
                "temperature": row.get::<_, f64>(5)?,
                "is_default": row.get::<_, bool>(6)?,
                "created_at": row.get::<_, i64>(7)?.to_string(),
            }))
        })?;
        
        let mut result = Vec::new();
        for preset in presets {
            result.push(preset?);
        }
        
        Ok(result)
    });
    
    result.map_err(|e| format!("Failed to get presets: {}", e))
}

// Export Commands
#[tauri::command]
fn select_export_destination() -> Result<String, String> {
    export::select_export_destination()
}

#[tauri::command]
fn export_metadata(
    options: export::ExportOptions,
    state: State<AppState>,
) -> Result<export::ExportResult, String> {
    export::export_metadata(options, state).map_err(|e| e.to_string())
}

#[tauri::command]
fn generate_sidecars(
    options: export::SidecarOptions,
    state: State<AppState>,
) -> Result<export::SidecarResult, String> {
    export::generate_sidecars(options, state).map_err(|e| e.to_string())
}

#[tauri::command]
fn embed_metadata_in_images(
    image_paths: Vec<String>,
    metadata_batch: Vec<serde_json::Value>,
    format: String,
    backup_originals: Option<bool>,
    state: State<AppState>,
) -> Result<export::SidecarResult, String> {
    export::embed_metadata_in_images(
        image_paths,
        metadata_batch,
        format,
        backup_originals,
        &state
    ).map_err(|e| e.to_string())
}

#[tauri::command]
fn create_export_backup(
    items: Vec<String>,
    destination: String,
    state: State<AppState>,
) -> Result<Vec<String>, String> {
    export::create_export_backup(items, destination, &state)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn get_export_progress(operation_id: String) -> Result<export::ExportProgress, String> {
    export::get_export_progress(operation_id).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_settings(state: State<AppState>) -> Result<Vec<Value>, String> {
    let logger = Arc::clone(&state.logger);
    let conn = &state.db.conn();
    
    let result = logger.log_operation("get_settings", || {
        let mut stmt = conn.prepare(
            "SELECT key, value, updated_at FROM settings ORDER BY updated_at DESC"
        )?;
        
        let settings = stmt.query_map([], |row| {
            Ok(json!({
                "key": row.get::<_, String>(0)?,
                "value": row.get::<_, String>(1)?,
                "updated_at": row.get::<_, i64>(2)?.to_string(),
            }))
        })?;
        
        let mut result = Vec::new();
        for setting in settings {
            result.push(setting?);
        }
        
        Ok(result)
    });
    
    result.map_err(|e| format!("Failed to get settings: {}", e))
}

#[tauri::command]
fn set_setting(state: State<AppState>, key: String, value: String) -> Result<(), String> {
    let logger = Arc::clone(&state.logger);
    let conn = &state.db.conn();
    
    let result = logger.log_operation("set_setting", || {
        conn.execute(
            "INSERT OR REPLACE INTO settings (key, value, updated_at) 
             VALUES (?1, ?2, ?3)",
            [
                &key,
                &value, 
                &database::Database::current_timestamp().to_string()
            ],
        )
    });
    
    result.map_err(|e| format!("Failed to set setting: {}", e))?;
    Ok(())
}

// Performance metrics command
#[tauri::command]
fn get_performance_metrics(state: State<AppState>) -> Result<Value, String> {
    let logger = Arc::clone(&state.logger);
    let queue_status = state.queue_manager.get_queue_status();
    
    let metrics = json!({
        "queue": {
            "length": queue_status.queue_length,
            "throughput": queue_status.total_completed as f64 / (queue_status.total_enqueued as f64 + 1.0),
            "failure_rate": queue_status.total_failed as f64 / (queue_status.total_completed as f64 + queue_status.total_failed as f64 + 1.0),
            "avg_processing_time": queue_status.average_processing_time,
            "active_workers": queue_status.active_workers,
        },
        "database": {
            "connection_status": "active",
            "last_vacuum": "manual", // Would track actual vacuum times
            "query_cache_size": 0, // Would implement query caching
        },
        "system": {
            "memory_usage": 0, // Would use sysinfo crate
            "cpu_usage": 0.0,
            "uptime": 0,
        },
        "timestamp": chrono::Utc::now().to_rfc3339(),
    });
    
    logger.log_performance_metric("get_performance_metrics", 0.0, "metrics");
    
    Ok(metrics)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    match init_app_state() {
        Ok(app_state) => {
            tauri::Builder::default()
                .plugin(tauri_plugin_opener::init())
                .manage(AuthState::new())
                .manage(app_state)
                .invoke_handler(tauri::generate_handler![
                    greet, 
                    // Auth commands
                    initiate_sso_login, 
                    handle_sso_callback, 
                    get_user_profile, 
                    logout,
                    // Filesystem commands
                    select_watch_folder,
                    scan_watch_folder,
                    get_image_metadata,
                    generate_thumbnail,
                    start_watch_folder,
                    stop_watch_folder,
                    validate_folder_permissions,
                    get_supported_formats,
                    // Database and Queue commands
                    init_database,
                    add_to_queue,
                    get_queue_status,
                    update_image_progress,
                    get_pending_images,
                    complete_processing,
                    pause_queue,
                    resume_queue,
                    // Filename suggestions commands
                    get_filename_suggestions_by_image_id,
                    add_filename_suggestion,
                    update_filename_suggestion_applied,
                    get_all_filename_suggestions,
                    // Additional database commands
                    get_image_by_id,
                    get_all_images,
                    get_presets,
                    get_settings,
                    set_setting,
                    // Performance monitoring
                    get_performance_metrics
                ])
                .run(tauri::generate_context!())
                .expect("error while running tauri application");
        }
        Err(e) => {
            eprintln!("Failed to initialize app state: {}", e);
            std::process::exit(1);
        }
    }
}