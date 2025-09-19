# CODR Checklist: Model Integration (2025-09-19)

**Task Theme:** Integrate Gemma Models via Ollama with Fallback Mechanism  
**Objective:** Implement core AI integration for multimodal caption generation using Gemma models through Ollama, with comprehensive fallback strategies for offline/local-first operation.  
**RM UUID:** [To be generated as UUIDv7 on first execution]  
**hKG Triple:** [Pending]  
**Status:** In Progress  

## Checklist Items

[-] Create CKL-model-integration-2025-09-19.md with full task checklist and mark as in progress

[ ] Step 1a: Create src/services/modelService.ts with Ollama client, interfaces, and basic model management functions (checkAvailability, pullModel, listModels, getInfo)

[ ] Step 1b: Implement Ollama API integration in modelService.ts with error handling, auto-detection (port 11434), and graceful fallback prompts

[ ] Step 2a: Create src/services/captionService.ts with CaptionRequest/Response interfaces and multimodal generation function using modelService

[ ] Step 2b: Add streaming support to caption generation and integrate preset prompts from database

[ ] Step 3a: Set up bundled model fallback - Add small Gemma 2B ONNX model assets and implement browser-based inference with ONNX Runtime Web

[ ] Step 3b: Implement seamless switch to bundled models if Ollama unavailable, using Tauri FS APIs for local files

[ ] Step 4a: Extend src-tauri/src/queue_manager.rs to integrate with captionService via Tauri commands

[ ] Step 4b: Add queue worker logic for model processing, progress updates (10% increments), error retry, and caption storage with lineage

[ ] Step 5: Implement hardware detection in modelService using Tauri commands (CPU/RAM/GPU) and dynamic model selection logic

[ ] Step 6a: Add content safety filters in captionService (PG-safe: block demographics, explicit content; post-processing for artifacts/composition/lighting)

[ ] Step 6b: Store filter warnings and results in captions table schema updates

[ ] Step 7: Enable parallel queue processing and prioritization (high-priority for user-selected images)

[ ] Step 8a: Update src/components/RightSidebar.tsx for model dropdown, status indicators, and preset compatibility

[ ] Step 8b: Add UI elements - Progress displays in queue, settings panel for model management, real-time caption streaming in editor

[ ] Step 9: Database schema updates - Add captions table, settings for model metadata, with UUIDv8-A and lineage fields

[ ] Step 10: Test full pipeline - Import image, queue processing, fallback scenarios (no Ollama, low hardware, offline), safety filters; run via tauri dev and browser_action if needed

[ ] Sync all changes to hKG (Postgres -> Neo4j -> Qdrant) with UUIDv8-A lineage for new entities

**Notes:**  
- Follow local-first principle: Bundled models must work offline without Ollama.  
- Ensure UUIDv8-A lineage for caption records.  
- Test fallback scenarios and content safety.  
- After completion: Mark all [x], run tests, update hKG with timestamp/note, delete RM.