# Export Metadata Implementation Checklist

[ ] Create export service with support for all required formats (CSV, TXT, Markdown, JSONL)
[ ] Implement sidecar generation for JSONL and XMP/EXIF embedding
[ ] Build export configuration UI in RightSidebar with format selection and options
[ ] Add Tauri commands for file operations, destination selection, and progress tracking
[ ] Integrate with database: Track export operations, store templates, maintain history
[ ] Implement advanced features: Conditional filtering, incremental exports, compression
[ ] Add comprehensive error handling, validation, and user feedback mechanisms
[ ] Test complete workflow: Process images → Generate captions → Export metadata → Verify output