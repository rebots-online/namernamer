use rusqlite::{Connection, Result as SqliteResult, params, Statement};
use chrono::{DateTime, Utc};
use serde_json::json;
use std::path::PathBuf;
use tauri::api::path::app_data_dir;
use uuid::v8 as uuid_v8;

pub struct Database {
    pub conn: Connection,
}

impl Database {
    pub fn new() -> SqliteResult<Self> {
        let app_dir = app_data_dir(&*tauri::Env::default())
            .ok_or_else(|| rusqlite::Error::InvalidQuery)?;
        let db_path: PathBuf = [&app_dir, PathBuf::from("namernamer.db")].iter().collect();
        
        let conn = Connection::open(db_path)?;
        
        // Enable WAL mode for better concurrency
        conn.execute_batch("PRAGMA journal_mode=WAL;")?;
        conn.execute_batch("PRAGMA synchronous=NORMAL;")?;
        conn.execute_batch("PRAGMA foreign_keys=ON;")?;
        conn.execute_batch("PRAGMA wal_autocheckpoint=100;")?;
        
        Ok(Database { conn })
    }

    pub fn init_schema(&self) -> SqliteResult<()> {
        // Create schema_migrations table if it doesn't exist
        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS schema_migrations (
                version INTEGER PRIMARY KEY
            )",
            [],
        )?;

        // Create presets table if it doesn't exist
        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS presets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                description TEXT,
                prompt_template TEXT,
                max_length INTEGER DEFAULT 125,
                temperature REAL DEFAULT 0.7,
                model_preference TEXT DEFAULT 'auto',
                safety_level TEXT DEFAULT 'strict',
                post_processing TEXT, -- JSON rules
                is_active BOOLEAN DEFAULT TRUE,
                is_custom BOOLEAN DEFAULT FALSE,
                version INTEGER DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )",
            [],
        )?;

        // Create presets_usage table for analytics
        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS presets_usage (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                preset_id INTEGER NOT NULL,
                image_id TEXT NOT NULL,
                used_at TEXT NOT NULL,
                processing_time_ms INTEGER,
                quality_score REAL,
                FOREIGN KEY (preset_id) REFERENCES presets (id),
                FOREIGN KEY (image_id) REFERENCES images (id)
            )",
            [],
        )?;

        // Add indexes for fast queries
        self.conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_presets_name ON presets(name)",
            [],
        )?;
        self.conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_presets_model_preference ON presets(model_preference)",
            [],
        )?;
        self.conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_presets_active ON presets(is_active)",
            [],
        )?;
        self.conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_presets_usage_preset ON presets_usage(preset_id)",
            [],
        )?;

        // Add constraints/validation where possible
        self.conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_presets_name_unique ON presets(name) WHERE is_custom = 1",
            [],
        )?;

        Ok(())
    }

    pub fn current_timestamp() -> i64 {
        Utc::now().timestamp_millis()
    }

    pub fn run_migrations(&self) -> SqliteResult<()> {
        let current_version: i32 = self.conn
            .query_row(
                "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);

        if current_version < 1 {
            // Initial migration: Create core tables (already handled in init_schema)
            self.conn.execute(
                "INSERT INTO schema_migrations (version) VALUES (1)",
                [],
            )?;
        }

        if current_version < 2 {
            // Migration v2: Extend presets table and add presets_usage
            // Add new columns to presets (with defaults where possible)
            self.conn.execute_batch(
                "BEGIN TRANSACTION;
                ALTER TABLE presets ADD COLUMN prompt_template TEXT;
                ALTER TABLE presets ADD COLUMN max_length INTEGER DEFAULT 125;
                ALTER TABLE presets ADD COLUMN temperature REAL DEFAULT 0.7;
                ALTER TABLE presets ADD COLUMN model_preference TEXT DEFAULT 'auto';
                ALTER TABLE presets ADD COLUMN safety_level TEXT DEFAULT 'strict';
                ALTER TABLE presets ADD COLUMN post_processing TEXT;
                ALTER TABLE presets ADD COLUMN is_active BOOLEAN DEFAULT TRUE;
                ALTER TABLE presets ADD COLUMN is_custom BOOLEAN DEFAULT FALSE;
                ALTER TABLE presets ADD COLUMN version INTEGER DEFAULT 1;
                ALTER TABLE presets ADD COLUMN updated_at TEXT DEFAULT (datetime('now'));
                
                -- Create presets_usage table
                CREATE TABLE IF NOT EXISTS presets_usage (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    preset_id INTEGER NOT NULL,
                    image_id TEXT NOT NULL,
                    used_at TEXT NOT NULL,
                    processing_time_ms INTEGER,
                    quality_score REAL,
                    FOREIGN KEY (preset_id) REFERENCES presets (id),
                    FOREIGN KEY (image_id) REFERENCES images (id)
                );
                
                -- Add indexes
                CREATE INDEX IF NOT EXISTS idx_presets_name ON presets(name);
                CREATE INDEX IF NOT EXISTS idx_presets_model_preference ON presets(model_preference);
                CREATE INDEX IF NOT EXISTS idx_presets_active ON presets(is_active);
                CREATE INDEX IF NOT EXISTS idx_presets_usage_preset ON presets_usage(preset_id);
                CREATE UNIQUE INDEX IF NOT EXISTS idx_presets_name_unique ON presets(name) WHERE is_custom = 1;
                
                INSERT INTO schema_migrations (version) VALUES (2);
                COMMIT;",
            )?;
        }

        if current_version < 3 {
            // Migration v3: Add filename suggestions table and update images table
            self.conn.execute_batch(
                "BEGIN TRANSACTION;
                
                -- Add filename tracking columns to images table
                ALTER TABLE images ADD COLUMN original_filename TEXT;
                ALTER TABLE images ADD COLUMN current_filename TEXT;
                
                -- Create filename_suggestions table
                CREATE TABLE IF NOT EXISTS filename_suggestions (
                    id TEXT PRIMARY KEY,
                    image_id TEXT NOT NULL REFERENCES images(id) ON DELETE CASCADE,
                    strategy TEXT NOT NULL,
                    suggested_name TEXT NOT NULL,
                    confidence REAL,
                    keywords TEXT, -- JSON array
                    length INTEGER,
                    validity TEXT,
                    generated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    applied BOOLEAN DEFAULT FALSE,
                    applied_at DATETIME,
                    lineage TEXT, -- JSON :DERIVED_FROM chain
                    FOREIGN KEY (image_id) REFERENCES images(id) ON DELETE CASCADE
                );
                
                -- Add indexes for filename_suggestions
                CREATE INDEX IF NOT EXISTS idx_filename_suggestions_image_id ON filename_suggestions(image_id);
                CREATE INDEX IF NOT EXISTS idx_filename_suggestions_strategy ON filename_suggestions(strategy);
                CREATE INDEX IF NOT EXISTS idx_filename_suggestions_applied ON filename_suggestions(applied);
                CREATE INDEX IF NOT EXISTS idx_filename_suggestions_generated_at ON filename_suggestions(generated_at);
                CREATE INDEX IF NOT EXISTS idx_images_original_filename ON images(original_filename);
                CREATE INDEX IF NOT EXISTS idx_images_current_filename ON images(current_filename);
                
                -- Update existing images to populate original_filename if needed
                UPDATE images SET original_filename = filename WHERE original_filename IS NULL;
                
                INSERT INTO schema_migrations (version) VALUES (3);
                COMMIT;",
            )?;
        }

        // Add future migrations here
        // if current_version < 4 {
        //     // Migration v4: add new columns, etc.
        //     self.conn.execute_batch("ALTER TABLE ...")?;
        //     self.conn.execute("INSERT INTO schema_migrations (version) VALUES (4)", [])?;
        // }

        if current_version < 4 {
            // Migration v4: Add exports table and export templates support
            self.conn.execute_batch(
                "BEGIN TRANSACTION;
                
                -- Create exports table for tracking export operations
                CREATE TABLE IF NOT EXISTS exports (
                    id TEXT PRIMARY KEY, -- UUIDv8-A
                    operation_type TEXT NOT NULL, -- 'batch' | 'sidecar' | 'embed'
                    format TEXT NOT NULL,
                    item_count INTEGER,
                    file_count INTEGER,
                    size_bytes BIGINT,
                    destination TEXT,
                    success BOOLEAN,
                    errors TEXT, -- JSON array of error strings
                    user_id TEXT, -- If authenticated in future
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    lineage TEXT -- JSON array of source data UUIDs
                );
                
                -- Add indexes for exports table
                CREATE INDEX IF NOT EXISTS idx_exports_operation_type ON exports(operation_type);
                CREATE INDEX IF NOT EXISTS idx_exports_format ON exports(format);
                CREATE INDEX IF NOT EXISTS idx_exports_created_at ON exports(created_at);
                CREATE INDEX IF NOT EXISTS idx_exports_success ON exports(success);
                
                -- Extend settings table for export templates (if not exists)
                CREATE TABLE IF NOT EXISTS export_templates (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL UNIQUE,
                    template_data TEXT NOT NULL, -- JSON configuration
                    description TEXT,
                    is_default BOOLEAN DEFAULT FALSE,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
                );
                
                -- Add indexes for export templates
                CREATE INDEX IF NOT EXISTS idx_export_templates_name ON export_templates(name);
                CREATE INDEX IF NOT EXISTS idx_export_templates_default ON export_templates(is_default);
                
                -- Seed default export templates
                INSERT OR IGNORE INTO export_templates (name, template_data, description, is_default) VALUES
                ('Standard CSV', '{\"format\": \"csv\", \"columns\": [\"filename\", \"caption\", \"timestamp\", \"preset\", \"confidence\", \"keywords\", \"dimensions\", \"processing_time\", \"filename_suggestion\"], \"include_metadata\": true}', 'Standard CSV export with all essential fields', true),
                ('Gallery Markdown', '{\"format\": \"markdown\", \"group_by\": \"preset\", \"include_images\": true, \"thumbnail_size\": \"medium\"}', 'Markdown gallery format grouped by preset', false),
                ('Full JSONL Sidecars', '{\"format\": \"jsonl\", \"sidecars\": true, \"include_technical\": true, \"backup_originals\": true}', 'Complete JSONL sidecar files with technical analysis', true);
                
                -- Update updated_at for templates
                UPDATE export_templates SET updated_at = CURRENT_TIMESTAMP;
                
                INSERT INTO schema_migrations (version) VALUES (4);
                COMMIT;",
            )?;
        }

        Ok(())
    }

    // ===== EXPORT DATABASE METHODS =====

    /// Create a record of an export operation
    pub fn create_export_record(&self, export: &ExportRecord) -> SqliteResult<()> {
        self.conn.execute(
            "INSERT INTO exports 
             (id, operation_type, format, item_count, file_count, size_bytes, destination, 
              success, errors, lineage)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                &export.id,
                &export.operation_type,
                &export.format,
                export.item_count,
                export.file_count,
                export.size_bytes as i64,
                &export.destination,
                export.success,
                &serde_json::to_string(&export.errors)?,
                &serde_json::to_string(&export.lineage)?
            ],
        )?;
        
        Ok(())
    }

    /// Get recent export history
    pub fn get_export_history(&self, limit: Option<i64>) -> SqliteResult<Vec<ExportRecord>> {
        let limit_clause = limit.map_or_else(|| "LIMIT 50".to_string(), |l| format!("LIMIT {}", l));
        let mut stmt = self.conn.prepare(&format!(
            "SELECT id, operation_type, format, item_count, file_count, size_bytes, 
                    destination, success, errors, lineage, created_at
             FROM exports 
             ORDER BY created_at DESC {}", limit_clause
        ))?;
        
        let export_iter = stmt.query_map([], |row| {
            Ok(ExportRecord {
                id: row.get(0)?,
                operation_type: row.get(1)?,
                format: row.get(2)?,
                item_count: row.get(3)?,
                file_count: row.get(4)?,
                size_bytes: row.get::<_, i64>(5)? as u64,
                destination: row.get(6)?,
                success: row.get(7)?,
                errors: serde_json::from_str(&row.get::<_, String>(8)?)?,
                lineage: serde_json::from_str(&row.get::<_, String>(9)?)?,
                created_at: row.get(10)?,
            })
        })?;
        
        let mut exports = Vec::new();
        for export in export_iter {
            exports.push(export?);
        }
        
        Ok(exports)
    }

    /// Get export statistics (format popularity, success rates, etc.)
    pub fn get_export_statistics(&self) -> SqliteResult<ExportStats> {
        let mut stmt = self.conn.prepare(
            "SELECT 
                format,
                COUNT(*) as total,
                SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END) as successful,
                AVG(size_bytes) as avg_size,
                MAX(created_at) as last_used
             FROM exports 
             GROUP BY format 
             ORDER BY total DESC"
        )?;
        
        let stats_iter = stmt.query_map([], |row| {
            Ok(ExportFormatStats {
                format: row.get(0)?,
                total: row.get(1)?,
                successful: row.get(2)?,
                success_rate: if row.get::<_, i64>(1)? > 0 {
                    (row.get::<_, i64>(2)? as f64 / row.get::<_, i64>(1)? as f64) * 100.0
                } else { 0.0 },
                avg_size: row.get::<_, Option<i64>>(3)?.map(|s| s as u64).unwrap_or(0),
                last_used: row.get(4)?,
            })
        })?;
        
        let mut format_stats = Vec::new();
        for stat in stats_iter {
            format_stats.push(stat?);
        }
        
        // Overall statistics
        let overall = self.conn.query_row(
            "SELECT 
                COUNT(*) as total_exports,
                AVG(CASE WHEN success = 1 THEN 1.0 ELSE 0.0 END) * 100 as overall_success_rate,
                SUM(size_bytes) as total_size,
                COUNT(DISTINCT format) as unique_formats
             FROM exports",
            [],
            |row| Ok(OverallExportStats {
                total_exports: row.get(0)?,
                overall_success_rate: row.get(1)?,
                total_size: row.get::<_, Option<i64>>(2)?.map(|s| s as u64).unwrap_or(0),
                unique_formats: row.get(3)?,
            })
        )?;
        
        Ok(ExportStats {
            formats: format_stats,
            overall,
            last_export: self.conn.query_row(
                "SELECT MAX(created_at) FROM exports",
                [],
                |row| row.get::<_, Option<String>>(0)
            ).ok().flatten(),
        })
    }

    /// Get a specific export record for re-run
    pub fn get_export_record(&self, export_id: &str) -> SqliteResult<Option<ExportRecord>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, operation_type, format, item_count, file_count, size_bytes, 
                    destination, success, errors, lineage, created_at
             FROM exports WHERE id = ?1"
        )?;
        
        let mut rows = stmt.query([export_id])?;
        if let Some(row) = rows.next()? {
            Ok(Some(ExportRecord {
                id: row.get(0)?,
                operation_type: row.get(1)?,
                format: row.get(2)?,
                item_count: row.get(3)?,
                file_count: row.get(4)?,
                size_bytes: row.get::<_, i64>(5)? as u64,
                destination: row.get(6)?,
                success: row.get(7)?,
                errors: serde_json::from_str(&row.get::<_, String>(8)?)?,
                lineage: serde_json::from_str(&row.get::<_, String>(9)?)?,
                created_at: row.get(10)?,
            }))
        } else {
            Ok(None)
        }
    }

    /// Rerun an export operation (log as new record with same parameters)
    pub fn rerun_export(&self, original_id: &str, destination: Option<&str>) -> SqliteResult<String> {
        let original = self.get_export_record(original_id)?;
        
        let original = original.ok_or(rusqlite::Error::NotFound)?;
        
        let new_id = generate_export_uuid();
        let now = Utc::now().to_rfc3339();
        let new_destination = destination.unwrap_or(&original.destination);
        
        // Log rerun as new record
        self.conn.execute(
            "INSERT INTO exports 
             (id, operation_type, format, item_count, file_count, size_bytes, destination, 
              success, errors, lineage, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                &new_id,
                &original.operation_type,
                &original.format,
                original.item_count,
                original.file_count,
                original.size_bytes as i64,
                new_destination,
                false, // success pending
                "[]", // empty errors initially
                &serde_json::to_string(&original.lineage)?,
                now
            ],
        )?;
        
        Ok(new_id)
    }

    /// Save or update an export template
    pub fn save_export_template(&self, template: &ExportTemplate) -> SqliteResult<()> {
        self.conn.execute(
            "INSERT OR REPLACE INTO export_templates 
             (id, name, template_data, description, is_default, updated_at)
             VALUES ((SELECT id FROM export_templates WHERE name = ?1), ?1, ?2, ?3, ?4, ?5)",
            params![
                &template.name,
                &template.template_data,
                &template.description,
                template.is_default,
                Utc::now().to_rfc3339()
            ],
        )?;
        
        Ok(())
    }

    /// Get all export templates
    pub fn get_export_templates(&self) -> SqliteResult<Vec<ExportTemplate>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, template_data, description, is_default, created_at, updated_at
             FROM export_templates 
             ORDER BY is_default DESC, created_at ASC"
        )?;
        
        let template_iter = stmt.query_map([], |row| {
            Ok(ExportTemplate {
                id: row.get(0)?,
                name: row.get(1)?,
                template_data: row.get(2)?,
                description: row.get(3)?,
                is_default: row.get(4)?,
                created_at: row.get(5)?,
                updated_at: row.get(6)?,
            })
        })?;
        
        let mut templates = Vec::new();
        for template in template_iter {
            templates.push(template?);
        }
        
        Ok(templates)
    }

    /// Get export template by name
    pub fn get_export_template(&self, name: &str) -> SqliteResult<Option<ExportTemplate>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, template_data, description, is_default, created_at, updated_at
             FROM export_templates WHERE name = ?1"
        )?;
        
        let mut rows = stmt.query([name])?;
        if let Some(row) = rows.next()? {
            Ok(Some(ExportTemplate {
                id: row.get(0)?,
                name: row.get(1)?,
                template_data: row.get(2)?,
                description: row.get(3)?,
                is_default: row.get(4)?,
                created_at: row.get(5)?,
                updated_at: row.get(6)?,
            }))
        } else {
            Ok(None)
        }
    }

    /// Delete export template
    pub fn delete_export_template(&self, name: &str) -> SqliteResult<()> {
        self.conn.execute(
            "DELETE FROM export_templates WHERE name = ?1",
            [name],
        )?;
        
        Ok(())
    }
}

// ===== DATA STRUCTURES FOR EXPORTS =====

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ExportRecord {
    pub id: String, // UUIDv8-A
    pub operation_type: String, // 'batch' | 'sidecar' | 'embed'
    pub format: String,
    pub item_count: usize,
    pub file_count: usize,
    pub size_bytes: u64,
    pub destination: String,
    pub success: bool,
    pub errors: Vec<String>,
    pub lineage: Vec<String>, // :DERIVED_FROM source UUIDs
    pub created_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ExportTemplate {
    pub id: i32,
    pub name: String,
    pub template_data: String, // JSON string
    pub description: Option<String>,
    pub is_default: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ExportStats {
    pub formats: Vec<ExportFormatStats>,
    pub overall: OverallExportStats,
    pub last_export: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ExportFormatStats {
    pub format: String,
    pub total: i64,
    pub successful: i64,
    pub success_rate: f64,
    pub avg_size: u64,
    pub last_used: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct OverallExportStats {
    pub total_exports: i64,
    pub overall_success_rate: f64,
    pub total_size: u64,
    pub unique_formats: i64,
}

// Helper function to generate UUIDv8-A for export records
pub fn generate_export_uuid() -> String {
    let uuid = uuid_v8::new_v8();
    format!("export-{}", uuid.to_string())
}
        Ok(())
    }

    pub fn seed_default_presets(&self) -> SqliteResult<()> {
        let defaults = vec![
            // Alt-text short
            ("Alt-text short", "Concise accessibility description (max 125 chars)", 
             "Generate a concise alt-text description for accessibility. Focus on key visual elements and purpose. Keep under {{max_length}} characters. Image: {{image_description}}",
             125, 0.3, true),
            // SEO long
            ("SEO long", "Detailed search-optimized description (200-300 chars)",
             "Create a detailed, SEO-optimized description for web use. Include relevant keywords naturally, describe composition, lighting, and subject matter comprehensively. Length: {{max_length}} chars. Technical: {{technical_details}}. Image: {{image_description}}",
             300, 0.5, true),
            // Technical
            ("Technical", "Composition, lighting, artifacts analysis",
             "Provide technical analysis of the image. Describe composition using rule of thirds, golden ratio, leading lines. Analyze lighting (natural/artificial, direction, quality), color balance, potential artifacts (watermarks, compression, pixelation). Include dimensions: {{dimensions}}, format: {{format}}. Image: {{image_description}}",
             500, 0.2, true),
            // Marketplace
            ("Marketplace", "Professional e-commerce description",
             "Write a professional product description suitable for e-commerce marketplace. Highlight key visual features, suggest usage scenarios, emphasize quality and appeal. Keep engaging and persuasive. Length: {{max_length}}. Filename context: {{filename}}. Image: {{image_description}}",
             250, 0.4, true),
            // Minimal
            ("Minimal", "3-5 keywords for filename generation",
             "Extract 3-5 essential keywords from the image for filename generation. Focus on main subject, style, mood, key descriptors. No full sentences, just impactful keywords separated by underscores. Image: {{image_description}}",
             50, 0.1, true),
        ];

        let mut stmt = self.conn.prepare(
            "INSERT OR IGNORE INTO presets (name, description, prompt_template, max_length, temperature, is_default, is_custom, created_at, updated_at) 
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)"
        )?;

        let now = Utc::now().to_rfc3339();
        for (name, description, prompt, max_length, temperature, is_default) in defaults {
            stmt.execute(params![
                name,
                description,
                prompt,
                max_length,
                temperature,
                is_default,
                false, // is_custom
                now.clone(),
                now.clone()
            ])?;
        }

        // Update post_processing for defaults (basic safety for all)
        let default_post_processing = json!({
            "safety": {
                "level": "strict",
                "filters": ["profanity", "violence", "explicit"]
            },
            "technical": {
                "enabled": true,
                "checks": ["artifacts", "blur", "resolution"]
            },
            "style": {
                "grammar": true,
                "length_enforce": true
            }
        }).to_string();

        self.conn.execute(
            "UPDATE presets SET post_processing = ?1, model_preference = 'auto', safety_level = 'strict', version = 1 WHERE is_default = 1",
            [&default_post_processing],
        )?;

        Ok(())
    }
}

// Helper function to generate UUIDv8-A for custom presets
pub fn generate_preset_uuid() -> String {
    let uuid = uuid_v8::new_v8();
    format!("preset-{}", uuid.to_string())
}