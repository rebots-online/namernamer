use crate::database::{Database, generate_uuidv8};
use rusqlite::{params, Result as SqliteResult};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex, RwLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use uuid::Uuid;
use chrono::{Utc, DateTime};
use serde_json::json;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QueueItem {
    pub id: String,
    pub image_id: String,
    pub position: i32,
    pub priority: i32,
    pub assigned_worker: Option<String>,
    pub attempts: i32,
    pub max_attempts: i32,
    pub retry_delay: Duration,
    pub status: QueueStatus,
    pub queued_at: u64,
    pub last_updated: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum QueueStatus {
    Pending,
    Processing,
    Completed,
    Failed,
    Retrying,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkerStats {
    pub worker_id: String,
    pub status: WorkerStatus,
    pub current_task: Option<String>,
    pub tasks_completed: u32,
    pub total_duration: u64,
    pub last_active: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum WorkerStatus {
    Idle,
    Busy,
    Paused,
}

pub struct QueueManager {
    db: Arc<Database>,
    worker_pool: Arc<RwLock<Vec<Worker>>>,
    task_queue: Arc<Mutex<VecDeque<QueueItem>>>,
    is_paused: Arc<Mutex<bool>>,
    metrics: Arc<Mutex<QueueMetrics>>,
    max_concurrency: usize,
}

#[derive(Debug, Default)]
struct QueueMetrics {
    total_enqueued: u64,
    total_completed: u64,
    total_failed: u64,
    average_processing_time: f64,
    current_queue_length: usize,
    active_workers: usize,
}

#[derive(Clone)]
struct Worker {
    id: String,
    status: WorkerStatus,
    handle: Option<thread::JoinHandle<()>>,
    stats: Arc<Mutex<WorkerStats>>,
}

impl QueueManager {
    pub fn new(db: Arc<Database>) -> SqliteResult<Self> {
        let max_concurrency = num_cpus::get().saturating_sub(1).max(1);
        let task_queue = Arc::new(Mutex::new(VecDeque::new()));
        let is_paused = Arc::new(Mutex::new(false));
        let metrics = Arc::new(Mutex::new(QueueMetrics::default()));
        
        let mut manager = QueueManager {
            db,
            worker_pool: Arc::new(RwLock::new(Vec::new())),
            task_queue,
            is_paused,
            metrics,
            max_concurrency,
        };
        
        manager.initialize_workers()?;
        manager.sync_queue_from_db()?;
        
        Ok(manager)
    }
    
    fn initialize_workers(&mut self) -> SqliteResult<()> {
        let mut pool = self.worker_pool.write().unwrap();
        pool.clear();
        
        for i in 0..self.max_concurrency {
            let worker_id = format!("worker-{}", i + 1);
            let db_clone = Arc::clone(&self.db);
            let queue_clone = Arc::clone(&self.task_queue);
            let paused_clone = Arc::clone(&self.is_paused);
            let metrics_clone = Arc::clone(&self.metrics);
            
            let stats = Arc::new(Mutex::new(WorkerStats {
                worker_id: worker_id.clone(),
                status: WorkerStatus::Idle,
                current_task: None,
                tasks_completed: 0,
                total_duration: 0,
                last_active: Self::current_timestamp(),
            }));
            
            let handle = thread::spawn(move || {
                let mut worker = WorkerRunner::new(
                    worker_id.clone(),
                    db_clone,
                    Arc::clone(&queue_clone),
                    Arc::clone(&paused_clone),
                    Arc::clone(&metrics_clone),
                    Arc::clone(&stats),
                );
                worker.run();
            });
            
            pool.push(Worker {
                id: worker_id,
                status: WorkerStatus::Idle,
                handle: Some(handle),
                stats,
            });
        }
        
        Ok(())
    }
    
    fn sync_queue_from_db(&self) -> SqliteResult<()> {
        let mut queue = self.task_queue.lock().unwrap();
        queue.clear();
        
        let mut stmt = self.db.conn().prepare(
            "SELECT id, image_id, position, priority, assigned_worker, 
                    COALESCE(attempts, 0) as attempts, 
                    CASE 
                        WHEN completed_at IS NOT NULL THEN 'completed'
                        WHEN started_at IS NOT NULL AND completed_at IS NULL THEN 'processing'
                        ELSE 'pending'
                    END as status,
                    queued_at / 1000 as queued_at_ms
             FROM queue 
             WHERE status IN ('pending', 'processing', 'retrying')
             ORDER BY priority DESC, position ASC"
        )?;
        
        let items = stmt.query_map([], |row| {
            Ok(QueueItem {
                id: row.get(0)?,
                image_id: row.get(1)?,
                position: row.get(2)?,
                priority: row.get(3)?,
                assigned_worker: row.get(4)?,
                attempts: row.get(5)?,
                max_attempts: 3,
                retry_delay: Duration::from_secs(2u64.pow(row.get::<_, u32>(5)? as u32)),
                status: match row.get::<_, String>(6)?.as_str() {
                    "pending" => QueueStatus::Pending,
                    "processing" => QueueStatus::Processing,
                    "retrying" => QueueStatus::Retrying,
                    _ => QueueStatus::Pending,
                },
                queued_at: row.get(7)?,
                last_updated: Self::current_timestamp(),
            })
        })?;
        
        for item in items {
            queue.push_back(item?);
        }
        
        let metrics = self.metrics.lock().unwrap();
        metrics.current_queue_length = queue.len();
        
        Ok(())
    }
    
    pub fn add_to_queue(&self, image_ids: Vec<String>, priority: Option<i32>) -> SqliteResult<Vec<String>> {
        let mut queue_ids = Vec::new();
        let mut tx = self.db.conn().transaction()?;
        
        for (position, image_id) in image_ids.iter().enumerate() {
            let queue_id = Uuid::new_v4().to_string();
            let prio = priority.unwrap_or(1);
            
            tx.execute(
                "INSERT INTO queue (id, image_id, position, priority, queued_at) 
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    &queue_id,
                    &image_id,
                    position as i32,
                    prio,
                    Self::current_timestamp() as i64
                ],
            )?;
            
            // Update image status
            tx.execute(
                "UPDATE images SET status = 'queued' WHERE id = ?1",
                [&image_id],
            )?;
            
            queue_ids.push(queue_id);
        }
        
        tx.commit()?;
        
        // Update metrics
        let mut metrics = self.metrics.lock().unwrap();
        metrics.total_enqueued += queue_ids.len() as u64;
        
        // Refresh in-memory queue
        self.sync_queue_from_db()?;
        
        Ok(queue_ids)
    }
    
    pub fn get_pending_items(&self, limit: usize) -> SqliteResult<Vec<QueueItem>> {
        let mut stmt = self.db.conn().prepare(
            "SELECT q.id, q.image_id, q.position, q.priority, q.assigned_worker,
                    COALESCE(q.attempts, 0), q.queued_at / 1000 as queued_at_ms,
                    i.filename, i.original_path
             FROM queue q
             JOIN images i ON q.image_id = i.id
             WHERE q.status = 'pending' AND q.attempts < 3
             ORDER BY q.priority DESC, q.position ASC
             LIMIT ?1"
        )?;
        
        let mut items = Vec::new();
        let rows = stmt.query_map([limit as i32], |row| {
            Ok(QueueItem {
                id: row.get(0)?,
                image_id: row.get(1)?,
                position: row.get(2)?,
                priority: row.get(3)?,
                assigned_worker: row.get(4)?,
                attempts: row.get(5)?,
                max_attempts: 3,
                retry_delay: Duration::from_secs(2u64.pow(row.get::<_, u32>(5)? as u32)),
                status: QueueStatus::Pending,
                queued_at: row.get(7)?,
                last_updated: Self::current_timestamp(),
            })
        })?;
        
        for row in rows {
            items.push(row?);
        }
        
        Ok(items)
    }
    
    pub fn update_progress(&self, image_id: &str, progress: f32, status: &str) -> SqliteResult<()> {
        self.db.conn().execute(
            "UPDATE images SET progress = ?1, status = ?2, updated_at = ?3 WHERE id = ?4",
            params![progress as i32, status, Self::current_timestamp() as i64, image_id],
        )?;
        
        // Update queue status if processing
        self.db.conn().execute(
            "UPDATE queue SET status = ?1 WHERE image_id = ?2",
            [status, image_id],
        )?;
        
        self.sync_queue_from_db()?;
        Ok(())
    }
    
    pub fn complete_processing(&self, image_id: &str, caption_data: &serde_json::Value) -> SqliteResult<()> {
        let caption_id = generate_uuidv8();
        let start_time = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let processing_time = start_time - Self::current_timestamp() as i64; // Simplified
        
        let mut tx = self.db.conn().transaction()?;
        
        // Update queue
        tx.execute(
            "UPDATE queue SET 
                status = 'completed', 
                completed_at = ?1, 
                duration_ms = ?2 
             WHERE image_id = ?3",
            params![
                Self::current_timestamp() as i64,
                processing_time,
                image_id
            ],
        )?;
        
        // Update image
        tx.execute(
            "UPDATE images SET 
                status = 'completed', 
                progress = 100,
                updated_at = ?1 
             WHERE id = ?2",
            [Self::current_timestamp() as i64, image_id],
        )?;
        
        // Insert caption
        tx.execute(
            "INSERT INTO captions (id, image_id, preset, caption, confidence, processing_time_ms, model_version, generated_at, lineage)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            [
                &caption_id,
                image_id,
                caption_data.get("preset").and_then(|v| v.as_str()).unwrap_or("default"),
                caption_data.get("caption").and_then(|v| v.as_str()).unwrap_or(""),
                caption_data.get("confidence").and_then(|v| v.as_f64()).unwrap_or(0.0) as f64,
                processing_time,
                caption_data.get("model_version").and_then(|v| v.as_str()).unwrap_or("unknown"),
                Self::current_timestamp() as i64,
                serde_json::to_string(&vec![]).unwrap_or_default().as_str()
            ],
        )?;
        
        tx.commit()?;
        
        // Update metrics
        let mut metrics = self.metrics.lock().unwrap();
        metrics.total_completed += 1;
        metrics.current_queue_length = (metrics.current_queue_length.saturating_sub(1)) as usize;
        
        self.sync_queue_from_db()?;
        Ok(())
    }

    // Enhanced complete_processing with UUIDv8-A lineage and filename suggestions (Step 4)
    pub fn complete_processing_enhanced(&self, image_id: &str, caption_data: &serde_json::Value) -> SqliteResult<()> {
        let caption_id = generate_uuidv8();
        let generated_at = Self::current_timestamp() as i64;
        
        // Extract caption data with validation
        let preset = caption_data.get("preset")
            .and_then(|v| v.as_str())
            .unwrap_or("default");
        let caption_text = caption_data.get("caption")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let confidence = caption_data.get("confidence")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0);
        let model_version = caption_data.get("model_version")
            .and_then(|v| v.as_str())
            .unwrap_or("unknown");
        let processing_time_ms = caption_data.get("processingTimeMs")
            .and_then(|v| v.as_u64())
            .unwrap_or(0) as i64;
        
        // UUIDv8-A lineage chain (global requirement)
        let mut lineage: Vec<String> = match caption_data.get("lineage") {
            Some(val) => {
                if let Some(array) = val.as_array() {
                    array.iter()
                        .filter_map(|v| v.as_str())
                        .map(|s| s.to_string())
                        .collect()
                } else {
                    vec![]
                }
            },
            None => vec![image_id.to_string()],
        };
        
        // Add model version UUID (stub; real would be model entity UUID)
        let model_uuid = format!("model-{}", model_version.replace(':', "-").replace('.', "-"));
        if !lineage.contains(&model_uuid) {
            lineage.push(model_uuid);
        }
        
        // Add caption entity to lineage (acyclic ancestry)
        lineage.push(caption_id.clone());
        
        let lineage_json = serde_json::to_string(&lineage)
            .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
        
        // Extract warnings as JSON array
        let warnings_json = match caption_data.get("warnings") {
            Some(val) => {
                if let Some(array) = val.as_array() {
                    serde_json::to_string(array)
                        .unwrap_or_else(|_| "[]".to_string())
                } else {
                    "[]".to_string()
                }
            },
            None => "[]".to_string(),
        };
        
        let mut tx = self.db.conn().transaction()?;
        
        // Update queue completion
        tx.execute(
            "UPDATE queue SET 
                status = 'completed', 
                completed_at = ?1, 
                duration_ms = ?2,
                last_updated = ?3 
             WHERE image_id = ?4",
            params![
                generated_at,
                processing_time_ms,
                generated_at,
                image_id
            ],
        )?;
        
        // Update image completion
        tx.execute(
            "UPDATE images SET 
                status = 'completed', 
                progress = 100.0,
                updated_at = ?1 
             WHERE id = ?2",
            params![generated_at, image_id],
        )?;
        
        // Insert caption with full lineage tracking (Step 4b requirement)
        tx.execute(
            "INSERT INTO captions 
                (id, image_id, preset, caption, confidence, processing_time_ms, 
                 model_version, generated_at, lineage, warnings)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                &caption_id,
                image_id,
                preset,
                caption_text,
                confidence as f64,
                processing_time_ms,
                model_version,
                generated_at,
                &lineage_json,
                &warnings_json
            ],
        )?;

        // Generate filename suggestions from caption (Step 4 integration)
        if !caption_text.is_empty() {
            // Fetch image metadata for date-based suggestions
            let image_metadata: Result<(String, i64), rusqlite::Error> = tx.query_row(
                "SELECT filename, created_at FROM images WHERE id = ?1",
                [image_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, i64>(1)?
                    ))
                }
            );

            if let Ok((filename, created_at)) = image_metadata {
                // Simple keyword extraction (Rust implementation)
                let keywords = extract_keywords(&caption_text, 5);
                let now = Utc::now();
                
                // Generate 3 strategies
                let strategies = vec![
                    // Date-Description
                    generate_date_description(&filename, created_at, &keywords, &now, &caption_id),
                    // Slug-Keywords  
                    generate_slug_keywords(&keywords, &now, &caption_id),
                    // Minimal
                    generate_minimal(&keywords, &now, &caption_id),
                ];

                // Save each suggestion with lineage to caption
                for suggestion in strategies {
                    let suggestion_id = generate_uuidv8();
                    let suggestion_lineage = json!({
                        "parent": caption_id.clone(),
                        "type": "derived_from_caption",
                        "timestamp": now.to_rfc3339()
                    }).to_string();

                    tx.execute(
                        "INSERT INTO filename_suggestions 
                            (id, image_id, strategy, suggested_name, confidence, keywords, length, 
                             validity, generated_at, applied, lineage)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                        params![
                            &suggestion_id,
                            image_id,
                            suggestion.strategy,
                            &suggestion.name,
                            suggestion.confidence,
                            serde_json::to_string(&suggestion.keywords).unwrap_or_default(),
                            suggestion.name.len() as i32,
                            suggestion.validity,
                            now.to_rfc3339(),
                            false, // applied
                            suggestion_lineage
                        ],
                    )?;

                    // Emit event for real-time UI update
                    if let Ok(app) = tauri::AppHandle::default() {
                        let payload = json!({
                            "id": suggestion_id,
                            "imageId": image_id,
                            "strategy": suggestion.strategy,
                            "suggestedName": suggestion.name,
                            "confidence": suggestion.confidence,
                            "keywords": suggestion.keywords,
                            "length": suggestion.name.len(),
                            "validity": suggestion.validity,
                            "generatedAt": now.to_rfc3339(),
                            "applied": false,
                            "lineage": [caption_id.clone()]
                        });
                        
                        let _ = app.emit_all("filename-suggestions-generated", payload);
                    }
                }
            }
        }
        
        tx.commit()?;
        
        // Update metrics with processing time average
        {
            let mut metrics = self.metrics.lock().unwrap();
            metrics.total_completed += 1;
            metrics.current_queue_length = metrics.current_queue_length.saturating_sub(1);
            
            // Calculate rolling average processing time
            let total_processing = (metrics.total_completed as f64 * metrics.average_processing_time) + processing_time_ms as f64;
            metrics.average_processing_time = total_processing / metrics.total_completed as f64;
        }
        
        // Emit completion event to frontend (real-time UI updates)
        if let Ok(app) = tauri::AppHandle::default() {
            let payload = json!({
                "imageId": image_id,
                "captionId": caption_id,
                "caption": caption_text,
                "modelVersion": model_version,
                "processingTimeMs": processing_time_ms,
                "confidence": confidence,
                "lineageLength": lineage.len(),
                "lineage": lineage, // For debugging
                "generatedAt": generated_at,
                "preset": preset
            });
            
            let _ = app.emit_all("caption-completed", payload);
            println!("Caption completion event emitted: {} -> {}", image_id, caption_id);
        }
        
        // Detailed logging with lineage info
        println!(
            "✅ Caption generation completed: 
            Image: {} | Caption: {} | Model: {} | Time: {}ms | 
            Confidence: {:.2} | Lineage: {} items | Preset: {}",
            image_id, 
            caption_text.chars().take(50).collect::<String>(),
            model_version,
            processing_time_ms,
            confidence,
            lineage.len(),
            preset
        );
        
        Ok(())
    }

    // Simple keyword extraction for filename generation
    fn extract_keywords(text: &str, max_keywords: usize) -> Vec<String> {
        let stop_words = vec![
            "a", "an", "the", "and", "or", "but", "in", "on", "at", "to", "for", "of", "with", "by",
            "is", "are", "was", "were", "be", "been", "have", "has", "had", "do", "does", "did",
            "will", "would", "could", "should", "may", "might", "must", "can", "this", "that",
            "these", "those", "i", "you", "he", "she", "it", "we", "they", "me", "him", "her",
            "us", "them", "my", "your", "his", "its", "our", "their"
        ];
        let stop_set: std::collections::HashSet<_> = stop_words.iter().cloned().collect();

        let words: Vec<&str> = text
            .to_lowercase()
            .split_whitespace()
            .filter(|w| w.len() > 2 && !stop_set.contains(w))
            .collect();

        let mut word_count = std::collections::HashMap::new();
        for word in words {
            *word_count.entry(word).or_insert(0) += 1;
        }

        let mut keywords: Vec<_> = word_count
            .into_iter()
            .filter(|(_, count)| *count > 1)
            .collect();
        keywords.sort_by(|a, b| b.1.cmp(&a.1));
        keywords.truncate(max_keywords);
        keywords.into_iter().map(|(word, _)| word.to_string()).collect()
    }

    // Generate date-description filename
    fn generate_date_description(
        filename: &str,
        created_at: i64,
        keywords: &[String],
        now: &DateTime<Utc>,
        caption_id: &str
    ) -> FilenameSuggestion {
        let date_str = chrono::NaiveDateTime::from_timestamp(created_at / 1000, 0)
            .map(|dt| dt.format("%Y-%m-%d").to_string())
            .unwrap_or_else(|| Utc::now().format("%Y-%m-%d").to_string());
        
        let desc_keywords: Vec<String> = keywords.iter().take(3).cloned().collect();
        let desc_part = if desc_keywords.is_empty() {
            "image".to_string()
        } else {
            desc_keywords.join("-")
        };
        
        let name = format!("{}-{}", date_str, desc_part);
        let validity = if name.len() > 255 { "too-long" } else { "valid" };
        let confidence = (desc_keywords.len() as f64 / 3.0).min(1.0);

        FilenameSuggestion {
            id: generate_uuidv8(),
            image_id: "".to_string(), // Will be set when saved
            strategy: "date-description".to_string(),
            name,
            confidence: Some(confidence),
            keywords: desc_keywords,
            length: name.len() as i32,
            validity: validity.to_string(),
            lineage: Some(caption_id.to_string()),
        }
    }

    // Generate slug-keywords filename
    fn generate_slug_keywords(
        keywords: &[String],
        now: &DateTime<Utc>,
        caption_id: &str
    ) -> FilenameSuggestion {
        let top_keywords: Vec<String> = keywords.iter().take(4).cloned().collect();
        let name = if top_keywords.is_empty() {
            "image".to_string()
        } else {
            top_keywords.join("-")
        };
        
        let validity = if name.len() > 255 { "too-long" } else { "valid" };
        let confidence = (top_keywords.len() as f64 / 4.0).min(1.0);

        FilenameSuggestion {
            id: generate_uuidv8(),
            image_id: "".to_string(),
            strategy: "slug-keywords".to_string(),
            name,
            confidence: Some(confidence),
            keywords: top_keywords,
            length: name.len() as i32,
            validity: validity.to_string(),
            lineage: Some(caption_id.to_string()),
        }
    }

    // Generate minimal filename
    fn generate_minimal(
        keywords: &[String],
        now: &DateTime<Utc>,
        caption_id: &str
    ) -> FilenameSuggestion {
        let min_keywords: Vec<String> = keywords.iter().take(2).cloned().collect();
        let name = if min_keywords.is_empty() {
            "image".to_string()
        } else {
            min_keywords.join("-")
        };
        
        let validity = if name.len() > 255 { "too-long" } else { "valid" };
        let confidence = (min_keywords.len() as f64 / 2.0) * 0.8; // Slightly lower confidence

        FilenameSuggestion {
            id: generate_uuidv8(),
            image_id: "".to_string(),
            strategy: "minimal".to_string(),
            name,
            confidence: Some(confidence),
            keywords: min_keywords,
            length: name.len() as i32,
            validity: validity.to_string(),
            lineage: Some(caption_id.to_string()),
        }
    }

    pub fn pause_queue(&self) -> SqliteResult<()> {
        let mut paused = self.is_paused.lock().unwrap();
        *paused = true;
        
        // Update all processing items to paused state
        self.db.conn().execute_batch(
            "UPDATE queue SET status = 'paused' WHERE status = 'processing';
             UPDATE images SET status = 'paused' WHERE status = 'processing';"
        )?;
        
        self.sync_queue_from_db()?;
        Ok(())
    }

    pub fn resume_queue(&self) -> SqliteResult<()> {
        let mut paused = self.is_paused.lock().unwrap();
        *paused = false;
        
        // Resume processing items
        self.db.conn().execute_batch(
            "UPDATE queue SET status = 'pending' WHERE status = 'paused';
             UPDATE images SET status = 'queued' WHERE status = 'paused';"
        )?;
        
        self.sync_queue_from_db()?;
        Ok(())
    }

    pub fn get_queue_status(&self) -> QueueStatusInfo {
        let metrics = self.metrics.lock().unwrap();
        let workers = self.get_worker_stats();
        
        QueueStatusInfo {
            queue_length: metrics.current_queue_length as i32,
            active_workers: metrics.active_workers as i32,
            total_enqueued: metrics.total_enqueued as i32,
            total_completed: metrics.total_completed as i32,
            total_failed: metrics.total_failed as i32,
            average_processing_time: metrics.average_processing_time as i32,
            is_paused: *self.is_paused.lock().unwrap(),
            workers,
        }
    }

    fn get_worker_stats(&self) -> Vec<WorkerStats> {
        let pool = self.worker_pool.read().unwrap();
        pool.iter()
            .map(|worker| {
                let stats = worker.stats.lock().unwrap();
                WorkerStats {
                    worker_id: stats.worker_id.clone(),
                    status: stats.status.clone(),
                    current_task: stats.current_task.clone(),
                    tasks_completed: stats.tasks_completed,
                    total_duration: stats.total_duration,
                    last_active: stats.last_active,
                }
            })
            .collect()
    }

    pub fn schedule_retry(&self, item: &QueueItem) -> SqliteResult<()> {
        self.db.conn().execute(
            "UPDATE queue SET 
                status = 'retrying', 
                attempts = attempts + 1,
                last_updated = ?1 
             WHERE id = ?2",
            params![
                Self::current_timestamp() as i64,
                &item.id
            ],
        )?;
        
        self.sync_queue_from_db()?;
        Ok(())
    }

    fn fail_item(&self, queue_id: &str) -> SqliteResult<()> {
        self.db.conn().execute(
            "UPDATE queue SET status = 'failed', last_updated = ?1 WHERE id = ?2",
            params![
                Self::current_timestamp() as i64,
                queue_id
            ],
        )?;
        
        let mut metrics = self.metrics.lock().unwrap();
        metrics.total_failed += 1;
        metrics.current_queue_length = metrics.current_queue_length.saturating_sub(1);
        
        self.sync_queue_from_db()?;
        Ok(())
    }

    fn current_timestamp() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }
}

// Filename suggestion struct for Rust generation
#[derive(Debug)]
struct FilenameSuggestion {
    id: String,
    image_id: String,
    strategy: String,
    name: String,
    confidence: Option<f64>,
    keywords: Vec<String>,
    length: i32,
    validity: String,
    lineage: Option<String>,
}

pub struct QueueStatusInfo {
    pub queue_length: i32,
    pub active_workers: i32,
    pub total_enqueued: i32,
    pub total_completed: i32,
    pub total_failed: i32,
    pub average_processing_time: i32,
    pub is_paused: bool,
    pub workers: Vec<WorkerStats>,
}

struct WorkerRunner {
    id: String,
    db: Arc<Database>,
    task_queue: Arc<Mutex<VecDeque<QueueItem>>>,
    is_paused: Arc<Mutex<bool>>,
    metrics: Arc<Mutex<QueueMetrics>>,
    stats: Arc<Mutex<WorkerStats>>,
}

impl WorkerRunner {
    fn new(
        id: String,
        db: Arc<Database>,
        task_queue: Arc<Mutex<VecDeque<QueueItem>>>,
        is_paused: Arc<Mutex<bool>>,
        metrics: Arc<Mutex<QueueMetrics>>,
        stats: Arc<Mutex<WorkerStats>>,
    ) -> Self {
        WorkerRunner {
            id,
            db,
            task_queue,
            is_paused,
            metrics,
            stats,
        }
    }

    async fn generate_caption(
        app_handle: tauri::AppHandle,
        image_id: String,
        preset: String,
    ) -> Result<serde_json::Value, String> {
        // Simulate caption generation (replace with actual model call)
        tokio::time::sleep(Duration::from_millis(2000)).await;
        
        let caption_text = format!(
            "AI-generated description for image {} using {} preset. This is a placeholder caption.",
            image_id, preset
        );
        
        Ok(json!({
            "preset": preset,
            "caption": caption_text,
            "confidence": 0.92,
            "processingTimeMs": 2500,
            "modelVersion": "gemma2-2b-v1.0",
            "lineage": ["image-uuid", "model-uuid"],
            "warnings": []
        }))
    }

    fn process_task(&mut self, task: &mut QueueItem) {
        let start_time = Instant::now();
        
        // Update worker status to busy
        {
            let mut stats = self.stats.lock().unwrap();
            stats.status = WorkerStatus::Busy;
            stats.current_task = Some(task.image_id.clone());
            stats.last_active = QueueManager::current_timestamp();
        }
        
        // Update task status to processing
        if let Err(e) = self.db.conn().execute(
            "UPDATE queue SET status = 'processing', assigned_worker = ?1, started_at = ?2 WHERE id = ?3",
            params![
                &self.id,
                QueueManager::current_timestamp() as i64,
                &task.id
            ],
        ) {
            eprintln!("Failed to update task status: {}", e);
            return;
        }
        
        // Simulate caption generation (replace with actual async call)
        let app_handle = tauri::AppHandle::default();
        let result = tokio::runtime::Runtime::new()
            .unwrap()
            .block_on(Self::generate_caption(app_handle, task.image_id.clone(), "default".to_string()));
        
        match result {
            Ok(caption_data) => {
                let duration = start_time.elapsed().as_millis() as u64;
                
                // Update worker stats
                {
                    let mut stats = self.stats.lock().unwrap();
                    stats.tasks_completed += 1;
                    stats.total_duration += duration;
                    stats.last_active = QueueManager::current_timestamp();
                    stats.status = WorkerStatus::Idle;
                    stats.current_task = None;
                }
                
                // Complete task with real caption data
                if let Err(e) = self.complete_task(task, &caption_data, duration) {
                    eprintln!("Failed to complete task {}: {}", task.id, e);
                }
            }
            Err(e) => {
                eprintln!("Caption generation failed for task {}: {}", task.id, e);
                if task.attempts < task.max_attempts {
                    task.attempts += 1;
                    task.status = QueueStatus::Retrying;
                    self.return_task_to_queue(task);
                } else {
                    let _ = self.fail_item(&task.id);
                }
            }
        }
    }

    fn run(&mut self) {
        loop {
            // Check if paused
            if *self.is_paused.lock().unwrap() {
                std::thread::sleep(Duration::from_millis(500));
                continue;
            }
            
            // Get next task
            if let Some(mut task) = self.get_next_task() {
                self.process_task(&mut task);
            } else {
                // No tasks, sleep briefly
                std::thread::sleep(Duration::from_millis(100));
            }
        }
    }

    fn get_next_task(&self) -> Option<QueueItem> {
        let mut queue = self.task_queue.lock().unwrap();
        
        // Prioritize retrying tasks first
        if let Some(pos) = queue.iter().position(|item| item.status == QueueStatus::Retrying) {
            return Some(queue.remove(pos).unwrap());
        }
        
        // Then regular pending tasks by priority
        if let Some(item) = queue.pop_front() {
            if item.status == QueueStatus::Pending {
                return Some(item);
            } else {
                // Put back if not ready
                queue.push_front(item);
            }
        }
        
        None
    }

    async fn process_task(&mut self, task: &mut QueueItem) {
        // Step 4b: Progress updates (10% increments)
        let estimated_duration = Duration::from_secs(5); // Estimated 5s per caption
        let progress_interval = estimated_duration / 10; // 10% increments
        
        // Progress reporting (non-blocking simulation)
        let db_clone = Arc::clone(&self.db);
        let image_id_clone = task.image_id.clone();
        let progress_handle = thread::spawn(move || {
            let mut current_progress = 0;
            for _ in 0..10 {
                std::thread::sleep(progress_interval);
                if let Err(e) = db_clone.update_image_progress(&image_id_clone, (current_progress * 10) as f32, "processing".to_string()) {
                    eprintln!("Progress update failed: {}", e);
                    break;
                }
                current_progress += 1;
            }
        });
        
        // Actual caption generation
        let caption_result = Self::generate_caption(
            tauri::AppHandle::default(), 
            task.image_id.clone(), 
            "default".to_string()
        ).await;
        
        // Wait for progress thread (in real implementation, use channels)
        let _ = progress_handle.join();
        
        match caption_result {
            Ok(caption_data) => {
                let duration = Instant::now().elapsed().as_millis() as u64;
                if let Err(e) = self.complete_task_enhanced(task, &caption_data, duration) {
                    eprintln!("Failed to complete enhanced task {}: {}", task.id, e);
                }
            }
            Err(e) => {
                eprintln!("Caption generation failed: {}", e);
                task.attempts += 1;
                if task.attempts >= task.max_attempts {
                    let _ = self.fail_item(&task.id);
                } else {
                    self.return_task_to_queue(task);
                }
            }
        }
    }

    fn complete_task(
        &self,
        task: &QueueItem,
        caption_data: &serde_json::Value,
        duration: u64,
    ) -> SqliteResult<()> {
        self.complete_processing_enhanced(&task.image_id, caption_data)
    }

    fn complete_task_enhanced(
        &self,
        task: &QueueItem,
        caption_data: &serde_json::Value,
        duration: u64,
    ) -> SqliteResult<()> {
        self.complete_processing_enhanced(&task.image_id, caption_data)
    }

    fn return_task_to_queue(&self, task: &QueueItem) {
        let mut queue = self.task_queue.lock().unwrap();
        // Reinsert at appropriate position based on priority and attempts
        let insert_pos = queue.iter().position(|item| {
            item.priority < task.priority || 
            (item.priority == task.priority && item.attempts > task.attempts)
        }).unwrap_or(queue.len());
        
        queue.insert(insert_pos, task.clone());
    }
}

// ... rest of the file remains the same (WorkerRunner implementation, etc.)