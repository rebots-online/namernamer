
import { invoke } from '@tauri-apps/api/tauri';
import { listen } from '@tauri-apps/api/event';
import { v4 as uuidv4 } from 'uuid';
import { AppStore } from '../stores/appStore';

// Types matching the Rust database schema
export interface ImageRecord {
  id: string; // UUIDv8-A
  original_path: string;
  filename: string;
  original_filename?: string; // Added for filename tracking
  current_filename?: string; // Added for filename tracking
  file_size?: number;
  dimensions?: string; // JSON: {width: number, height: number}
  format?: string;
  thumbnail_path?: string;
  metadata?: string; // JSON
  import_timestamp?: number;
  status: 'pending' | 'queued' | 'processing' | 'completed' | 'failed' | 'paused';
  progress: number;
  error?: string;
  created_at: string;
  updated_at: string;
}

export interface FilenameSuggestion {
  id: string; // UUIDv8-A
  imageId: string; // References images.id
  strategy: 'date-description' | 'slug-keywords' | 'minimal' | 'custom';
  suggestedName: string; // Without extension
  confidence?: number; // 0-1 based on keyword strength
  keywords?: string; // JSON array
  length: number; // Character count
  validity: 'valid' | 'too-long' | 'invalid-chars'; // Filesystem validation
  generatedAt: string; // ISO timestamp
  applied: boolean;
  appliedAt?: string; // ISO timestamp
  lineage?: string; // JSON :DERIVED_FROM chain
}

export interface QueueItem {
  id: string;
  image_id: string;
  position: number;
  priority: number;
  assigned_worker?: string;
  status: 'pending' | 'processing' | 'completed' | 'failed' | 'retrying' | 'paused';
  queued_at: number;
  started_at?: number;
  completed_at?: number;
  duration_ms?: number;
  attempts?: number;
}

export interface CaptionRecord {
  id: string; // UUIDv8-A derived from image
  image_id: string;
  preset: string; // 'alt-text', 'seo', 'technical', etc.
  caption: string;
  confidence?: number;
  processing_time_ms?: number;
  model_version?: string;
  generated_at: number;
  lineage?: string; // JSON array of UUIDs
}

export interface Preset {
  id: number;
  name: string;
  description?: string;
  prompt_template?: string;
  max_length?: number;
  temperature: number;
  is_default: boolean;
  created_at: string;
}

export interface Setting {
  key: string;
  value: string;
  updated_at: string;
}

export interface QueueStatus {
  queue_length: number;
  active_workers: number;
  total_enqueued: number;
  total_completed: number;
  total_failed: number;
  average_processing_time: number;
  is_paused: boolean;
  workers: WorkerStats[];
}

export interface WorkerStats {
  worker_id: string;
  status: 'idle' | 'busy' | 'paused';
  current_task?: string;
  tasks_completed: number;
  total_duration: number;
  last_active: number;
}

// Database Service Class
export class DatabaseService {
  private store: AppStore;
  private eventListeners: (() => void)[] = [];
  private isInitialized = false;

  constructor(store: AppStore) {
    this.store = store;
  }

  // Initialize database connection and sync
  async initialize(): Promise<void> {
    if (this.isInitialized) return;

    try {
      // Initialize backend database
      await invoke('init_database');

      // Sync initial data
      await this.syncAllData();

      // Set up real-time event listeners
      await this.setupEventListeners();

      this.isInitialized = true;
      console.log('Database service initialized and synced');
    } catch (error) {
      console.error('Failed to initialize database service:', error);
      throw error;
    }
  }

  // Sync all data from backend to frontend
  private async syncAllData(): Promise<void> {
    try {
      // Sync images
      const images = await this.getAllImages();
      this.store.setImages(images);

      // Sync queue status
      const queueStatus