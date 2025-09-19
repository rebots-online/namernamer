import { useEffect, useState, useCallback } from 'react';
import { invoke, listen } from '@tauri-apps/api/tauri';
import { ListenHandle } from '@tauri-apps/api/event';
import { useAppStore } from '@/stores/appStore';
import { ImageRecord } from '@/services/imageProcessor';
import { WatchEvent } from '@/types/watch'; // Will create this type

// Type for watch events from Rust
export interface WatchEvent {
  event_type: 'Created' | 'Modified' | 'Removed' | 'Renamed';
  path: string;
  filename: string;
  is_image: boolean;
  timestamp: number;
}

// Custom hook for Tauri filesystem commands
export const useTauriFilesystem = () => {
  const addImagesToQueue = useAppStore((state) => state.addImagesToQueue);
  const updateImageStatus = useAppStore((state) => state.updateImageStatus);
  const incrementRecentWatchImports = useAppStore((state) => state.incrementRecentWatchImports);
  const setWatchFolderPath = useAppStore((state) => state.setWatchFolderPath);
  
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Select watch folder using Tauri dialog
  const selectWatchFolder = useCallback(async (): Promise<string | null> => {
    setIsLoading(true);
    setError(null);
    
    try {
      const path = await invoke<string>('select_watch_folder');
      if (path) {
        await setWatchFolderPath(path);
      }
      return path;
    } catch (err) {
      const errorMsg = err as Error;
      setError(`Failed to select folder: ${errorMsg.message}`);
      console.error('Select watch folder error:', errorMsg);
      return null;
    } finally {
      setIsLoading(false);
    }
  }, [setWatchFolderPath]);

  // Scan watch folder
  const scanWatchFolder = useCallback(async (path: string, maxDepth = 5): Promise<void> => {
    setIsLoading(true);
    setError(null);
    
    try {
      const result = await invoke<any>('scan_watch_folder', { path, maxDepth });
      
      if (result.valid_images && result.valid_images.length > 0) {
        // Process valid images - would need to get full metadata for each
        console.log(`Found ${result.valid_images.length} images in ${path}`);
        
        // For now, just log - full implementation would create ImageRecords
        // and call addImagesToQueue(result.valid_images.map(img => createImageRecord(img)))
        
        incrementRecentWatchImports();
      }
      
      if (result.errors && result.errors.length > 0) {
        console.warn('Scan errors:', result.errors);
      }
    } catch (err) {
      const errorMsg = err as Error;
      setError(`Failed to scan folder: ${errorMsg.message}`);
      console.error('Scan watch folder error:', errorMsg);
    } finally {
      setIsLoading(false);
    }
  }, [incrementRecentWatchImports]);

  // Get image metadata
  const getImageMetadata = useCallback(async (path: string): Promise<any> => {
    try {
      return await invoke<any>('get_image_metadata', { path });
    } catch (err) {
      const errorMsg = err as Error;
      setError(`Failed to get metadata: ${errorMsg.message}`);
      throw errorMsg;
    }
  }, []);

  // Generate thumbnail
  const generateThumbnail = useCallback(async (path: string, options?: any): Promise<string> => {
    try {
      return await invoke<string>('generate_thumbnail', { path, options });
    } catch (err) {
      const errorMsg = err as Error;
      setError(`Failed to generate thumbnail: ${errorMsg.message}`);
      throw errorMsg;
    }
  }, []);

  // Start file watching
  const startWatchFolder = useCallback(async (path: string): Promise<string> => {
    try {
      const watchId = await invoke<string>('start_watch_folder', { path });
      console.log(`Started watching folder: ${path} (ID: ${watchId})`);
      return watchId;
    } catch (err) {
      const errorMsg = err as Error;
      setError(`Failed to start watching: ${errorMsg.message}`);
      throw errorMsg;
    }
  }, []);

  // Stop file watching
  const stopWatchFolder = useCallback(async (watchId: string): Promise<void> => {
    try {
      await invoke<void>('stop_watch_folder', { watchId });
      console.log(`Stopped watching folder ID: ${watchId}`);
    } catch (err) {
      const errorMsg = err as Error;
      console.warn(`Failed to stop watching: ${errorMsg.message}`);
    }
  }, []);

  // Validate folder permissions
  const validateFolderPermissions = useCallback(async (path: string): Promise<boolean> => {
    try {
      return await invoke<boolean>('validate_folder_permissions', { path });
    } catch (err) {
      console.warn('Permission validation failed:', err);
      return false;
    }
  }, []);

  // Get supported formats
  const getSupportedFormats = useCallback(async (): Promise<string[]> => {
    try {
      return await invoke<string[]>('get_supported_formats');
    } catch (err) {
      console.warn('Failed to get supported formats:', err);
      return ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'tiff'];
    }
  }, []);

  return {
    // Commands
    selectWatchFolder,
    scanWatchFolder,
    getImageMetadata,
    generateThumbnail,
    startWatchFolder,
    stopWatchFolder,
    validateFolderPermissions,
    getSupportedFormats,
    
    // State
    isLoading,
    error,
    setError,
  };
};

// Custom hook for listening to Tauri watch folder events
export const useWatchFolderEvents = () => {
  const addImagesToQueue = useAppStore((state) => state.addImagesToQueue);
  const incrementRecentWatchImports = useAppStore((state) => state.incrementRecentWatchImports);
  const updateImageStatus = useAppStore((state) => state.updateImageStatus);
  
  const [watchEvents, setWatchEvents] = useState<WatchEvent[]>([]);
  const [isListening, setIsListening] = useState(false);
  let unlisten: ListenHandle | null = null;

  useEffect(() => {
    let mounted = true;

    const startListening = async () => {
      try {
        unlisten = await listen<WatchEvent>('watch-folder-event', (event) => {
          if (!mounted) return;
          
          const watchEvent = event.payload;
          console.log('Watch folder event:', watchEvent);
          
          setWatchEvents(prev => [...prev, watchEvent].slice(-10)); // Keep last 10 events
          
          // Handle image events
          if (watchEvent.is_image && watchEvent.event_type === 'Created') {
            handleNewImage(watchEvent);
          }
        });
        
        setIsListening(true);
      } catch (error) {
        console.error('Failed to listen for watch events:', error);
      }
    };

    const handleNewImage = async (event: WatchEvent) => {
      try {
        const fullPath = `${event.path}/${event.filename}`;
        
        // Get metadata for the new image
        const metadata = await invoke<any>('get_image_metadata', { path: fullPath });
        
        if (metadata) {
          // Create ImageRecord from metadata
          const record: ImageRecord = {
            id: uuidv8.generate(), // Use proper UUIDv8-A
            originalPath: fullPath,
            filename: event.filename,
            fileSize: metadata.file_size,
            dimensions: metadata.dimensions || { width: 0, height: 0 },
            format: metadata.format,
            thumbnail: '', // Generate thumbnail asynchronously
            metadata: metadata.exif || {},
            importTimestamp: new Date(),
            status: 'pending',
            progress: 0,
            error: undefined
          };
          
          // Add to queue
          addImagesToQueue([record]);
          incrementRecentWatchImports();
          
          // Generate thumbnail in background
          generateThumbnail(fullPath, { max_width: 150, max_height: 150 })
            .then(thumbPath => {
              // Update record with thumbnail
              updateImageStatus(record.id, record.status, record.progress, record.error);
              // Would need to update the record with thumbnail path
              console.log('Thumbnail generated:', thumbPath);
            })
            .catch(err => {
              console.error('Thumbnail generation failed:', err);
              updateImageStatus(record.id, 'failed', 0, 'Thumbnail generation failed');
            });
        }
      } catch (error) {
        console.error('Failed to process new image:', error);
        // Could add failed record to queue with error status
      }
    };

    startListening();

    return () => {
      mounted = false;
      if (unlisten) {
        unlisten.then(unsub => unsub());
      }
    };
  }, [addImagesToQueue, incrementRecentWatchImports, updateImageStatus]);

  return {
    watchEvents,
    isListening,
    eventCount: watchEvents.length,
  };
};

// Debounced scanning hook
export const useDebouncedScan = (path: string | null, enabled: boolean, delay: number = 5000) => {
  const { scanWatchFolder } = useTauriFilesystem();
  const incrementRecentWatchImports = useAppStore((state) => state.incrementRecentWatchImports);
  
  useEffect(() => {
    if (!path || !enabled) return;

    const interval = setInterval(async () => {
      try {
        await scanWatchFolder(path);
        // Note: actual image processing would happen in the scan result handler
        incrementRecentWatchImports();
      } catch (error) {
        console.error('Debounced scan failed:', error);
      }
    }, delay);

    return () => clearInterval(interval);
  }, [path, enabled, delay, scanWatchFolder, incrementRecentWatchImports]);
};

// TypeScript declaration for Tauri commands (add to types/tauri.ts or similar)
declare global {
  interface Window {
    __TAURI_INVOKE__: {
      select_watch_folder: { path: string };
      scan_watch_folder: { path: string; maxDepth?: number };
      get_image_metadata: { path: string };
      generate_thumbnail: { path: string; options?: any };
      start_watch_folder: { path: string };
      stop_watch_folder: { watchId: string };
      validate_folder_permissions: { path: string };
      get_supported_formats: {};
    };
  }
}

export default {
  useTauriFilesystem,
  useWatchFolderEvents,
  useDebouncedScan,
};