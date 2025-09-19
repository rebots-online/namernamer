use tracing::{Level, event, info, warn, error, debug, trace, instrument, info_span};
use tracing_subscriber::{
    fmt::{self, format::JsonFields, writer::MakeWriter, Layer},
    prelude::*,
    EnvFilter,
};
use std::io::Write;
use chrono::{DateTime, Utc};
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct LogEntry {
    pub timestamp: DateTime<Utc>,
    pub level: String,
    pub target: String,
    pub message: String,
    pub span: Option<String>,
    pub fields: Option<serde_json::Value>,
    pub error: Option<String>,
}

pub struct Logger {
    log_level: Level,
}

impl Logger {
    pub fn new() -> Self {
        Self {
            log_level: Level::INFO,
        }
    }

    pub fn init(&self) -> Result<(), Box<dyn std::error::Error>> {
        // Set up tracing subscriber with JSON formatting
        let env_filter = EnvFilter::try_from_default_env()
            .unwrap_or_else(|_| EnvFilter::new("info"));

        let fmt_layer = fmt::layer()
            .with_writer(MakeWriter::new(std::io::stdout))
            .with_ansi(false)
            .json()
            .with_current_time(true);

        tracing_subscriber::registry()
            .with(env_filter)
            .with(fmt_layer)
            .init();

        info!("Logger initialized with JSON formatting");
        Ok(())
    }

    #[instrument(skip_all, fields(
        operation = std::any::type_name::<T>(),
        duration_ms = tracing::field::Empty,
    ))]
    pub fn log_operation<T, F, R>(&self, operation: &str, f: F) -> Result<R, Box<dyn std::error::Error>>
    where
        F: FnOnce() -> Result<R, Box<dyn std::error::Error>>,
    {
        let start = std::time::Instant::now();
        let span = info_span!("operation", operation = %operation);
        let _enter = span.enter();

        match f() {
            Ok(result) => {
                let duration = start.elapsed().as_millis();
                span.record("duration_ms", duration);
                info!(duration_ms = duration, "Operation completed successfully");
                Ok(result)
            }
            Err(e) => {
                let duration = start.elapsed().as_millis();
                span.record("duration_ms", duration);
                error!(duration_ms = duration, error = %e, "Operation failed");
                Err(e)
            }
        }
    }

    pub fn log_database_query(&self, query: &str, params: &[&str], duration: std::time::Duration) -> LogEntry {
        let entry = LogEntry {
            timestamp: Utc::now(),
            level: "INFO".to_string(),
            target: "database".to_string(),
            message: format!("Executed query: {}", query),
            span: Some("database_query".to_string()),
            fields: Some(serde_json::json!({
                "query": query,
                "param_count": params.len(),
                "duration_ms": duration.as_millis()
            })),
            error: None,
        };

        info!(
            target: "database",
            query = %query,
            params = params.len(),
            duration_ms = duration.as_millis(),
            "Database query executed"
        );

        entry
    }

    pub fn log_queue_operation(&self, operation: &str, queue_id: &str, success: bool, duration: std::time::Duration) {
        if success {
            info!(
                target: "queue",
                operation = %operation,
                queue_id = %queue_id,
                duration_ms = duration.as_millis(),
                "Queue operation completed"
            );
        } else {
            warn!(
                target: "queue",
                operation = %operation,
                queue_id = %queue_id,
                duration_ms = duration.as_millis(),
                "Queue operation failed"
            );
        }
    }

    pub fn log_error(&self, error: &dyn std::error::Error, context: &str) {
        error!(
            target: "error",
            error = %error,
            context = %context,
            "Application error occurred"
        );
        
        // Log to error table if database available
        // This would be implemented in the database service
    }

    pub fn log_performance_metric(&self, metric: &str, value: f64, unit: &str) {
        info!(
            target: "metrics",
            metric = %metric,
            value = value,
            unit = %unit,
            "Performance metric recorded"
        );
    }

    pub fn log_worker_stats(&self, worker_id: &str, task_id: &str, duration: std::time::Duration, success: bool) {
        let level = if success { "info" } else { "warn" };
        let target = if success { "worker" } else { "worker_error" };
        
        event!(
            tracing::Level::from_str(level).unwrap(),
            target: target,
            worker_id = %worker_id,
            task_id = %task_id,
            duration_ms = duration.as_millis(),
            "Worker task completed"
        );
    }
}

// Global logger instance
pub static LOGGER: std::sync::OnceLock<Logger> = std::sync::OnceLock::new();

pub fn get_logger() -> &'static Logger {
    LOGGER.get_or_init(|| Logger::new())
}

// Macro for instrumented database operations
#[macro_export]
macro_rules! db_operation {
    ($logger:expr, $operation:expr, $body:expr) => {
        {
            use std::time::Instant;
            let start = Instant::now();
            let result = $body;
            let duration = start.elapsed();
            
            match &result {
                Ok(_) => {
                    $logger.log_database_query(
                        stringify!($body).to_string().as_str(),
                        &[],
                        duration
                    );
                }
                Err(e) => {
                    $logger.log_error(e.as_ref(), stringify!($operation));
                }
            }
            
            result
        }
    };
}

// Macro for queue operations
#[macro_export]
macro_rules! queue_operation {
    ($logger:expr, $operation:expr, $queue_id:expr, $body:expr) => {
        {
            use std::time::Instant;
            let start = Instant::now();
            let result = $body;
            let duration = start.elapsed();
            
            match &result {
                Ok(_) => {
                    $logger.log_queue_operation(stringify!($operation), $queue_id, true, duration);
                }
                Err(e) => {
                    $logger.log_queue_operation(stringify!($operation), $queue_id, false, duration);
                    $logger.log_error(e.as_ref(), stringify!($operation));
                }
            }
            
            result
        }
    };
}

// Performance monitoring macros
#[macro_export]
macro_rules! measure_performance {
    ($logger:expr, $metric:expr, $body:expr) => {
        {
            use std::time::Instant;
            let start = Instant::now();
            let result = $body;
            let duration = start.elapsed().as_millis() as f64;
            
            $logger.log_performance_metric($metric, duration, "ms");
            
            result
        }
    };
}