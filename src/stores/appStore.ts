import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { ImageRecord } from '../services/imageProcessor';
import { 
  processImageBatch, 
  detectDuplicates, 
  cancelImageProcessing as cancelProcessingService,
  cleanupProcessedImages 
} from '../services/imageProcessor';
import useAuthStore, { User as AuthUser, Provider as AuthProvider } from './authStore';

// Extend ImageRecord with cancel token for cancellation support
interface QueueItem extends Omit<ImageRecord, 'cancelToken'> {
  id: string;
  filename: string;
  thumbnail: string;
  status: 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  eta: string;
  originalPath?: string;
  fileSize?: number;
  dimensions?: { width: number; height: number };
  format?: string;
  metadata?: Record<string, any>;
  importTimestamp?: Date;
  error?: string;
  fileHash?: string;
  source?: 'drag-drop' | 'watch-folder' | 'manual';
}

// Full ImageRecord with cancellation support
interface CancelableImageRecord extends ImageRecord {
  cancelToken?: AbortController;
}

interface AppState {
  // Theme state
  isDarkMode: boolean;
  setIsDarkMode: (dark: boolean) => void;
  toggleDarkMode: () => void;

  // Auth state - delegated to authStore
  isAuthenticated: boolean;
  isLocalMode: boolean;
  user: AuthUser | null;
  provider: AuthProvider | null;
  setAuthenticated: (auth: boolean, provider?: AuthProvider, user?: AuthUser) => void;
  setLocalMode: (local: boolean) => void;
  toggleLocalMode: () => void;
  logout: () => void;
  enableAuth: (provider: AuthProvider, user: AuthUser) => void;
  loginWithProvider: (provider: AuthProvider) => Promise<void>;
  handleAuthCallback: (code: string, state: string) => Promise<void>;

  // Image Queue state (enhanced with cancellation)
  queue: CancelableImageRecord[];
  selectedItem: CancelableImageRecord | null;
  selectedItemCount: number;
  
  // Enhanced image actions with cancellation
  addImagesToQueue: (files: File[], skipDuplicates?: boolean, source?: ImageRecord['source']) => Promise<void>;
  addImageRecordsToQueue: (records: CancelableImageRecord[], skipDuplicates?: boolean) => void;
  updateImageStatus: (id: string, status: CancelableImageRecord['status'], progress?: number, error?: string) => void;
  updateImageProgress: (id: string, progress: number, eta?: string) => void;
  removeImageFromQueue: (id: string) => void;
  removeImagesFromQueue: (ids: string[]) => void;
  clearQueue: () => void;
  prioritizeImages: (ids: string[]) => void;
  cancelImageProcessing: (id: string) => void;
  cancelBatchProcessing: (ids: string[]) => void;
  cancelAllProcessing: () => void;
  retryFailedImages: (ids?: string[]) => Promise<void>;
  
  // Error and duplicate handling
  duplicates: CancelableImageRecord[];
  setDuplicates: (duplicates: CancelableImageRecord[]) => void;
  clearDuplicates: () => void;
  showDuplicateWarning: boolean;
  setShowDuplicateWarning: (show: boolean) => void;
  
  // Cleanup actions
  cleanupCompletedImages: () => void;
  cleanupFailedImages: () => void;
  
  // Legacy queue compatibility
  addToQueue: (items: QueueItem[]) => void;
  updateQueueItem: (id: string, updates: Partial<QueueItem>) => void;
  setSelectedItem: (item: CancelableImageRecord | QueueItem | null) => void;
  setSelectedItemCount: (count: number) => void;

  // Layout state
  rightSidebarExpanded: boolean;
  setRightSidebarExpanded: (expanded: boolean) => void;

  // Preset state
  currentPreset: 'alt-short' | 'seo-long' | 'technical' | 'marketplace' | 'minimal';
  setCurrentPreset: (preset: AppState['currentPreset']) => void;

  // Filename state
  suggestedFilename: string;
  setSuggestedFilename: (filename: string) => void;
  applyFilename: (filename: string) => void;

  // Watch folder state
  watchFolderPath: string | null;
  isWatchFolderActive: boolean;
  setWatchFolderPath: (path: string | null) => void;
  toggleWatchFolder: () => void;
  recentWatchImports: number;
  incrementRecentWatchImports: () => void;
  resetRecentWatchImports: () => void;
}

const presets = [
  { value: 'alt-short', label: 'Alt-text (Short)' },
  { value: 'seo-long', label: 'SEO (Long)' },
  { value: 'technical', label: 'Technical' },
  { value: 'marketplace', label: 'Marketplace' },
  { value: 'minimal', label: 'Minimal' },
] as const;

// Initial image-focused queue data with enhanced fields
const initialQueue: CancelableImageRecord[] = [
  {
    id: '1',
    originalPath: '/images/landscape.jpg',
    filename: 'landscape.jpg',
    fileSize: 2048000,
    dimensions: { width: 1920, height: 1080 },
    format: 'jpeg',
    thumbnail: 'https://via.placeholder.com/80x60?text=IMG',
    metadata: { 
      camera: 'Canon EOS', 
      date: '2024-01-15',
      fileHash: 'a1b2c3d4e5f6'
    },
    importTimestamp: new Date('2024-01-15T10:30:00Z'),
    status: 'processing',
    progress: 65,
    eta: '0:34',
    fileHash: 'a1b2c3d4e5f6',
    source: 'manual'
  },
  {
    id: '2',
    originalPath: '/images/portrait.png',
    filename: 'portrait.png',
    fileSize: 1024000,
    dimensions: { width: 1080, height: 1920 },
    format: 'png',
    thumbnail: 'https://via.placeholder.com/80x60?text=IMG',
    metadata: { 
      software: 'Photoshop',
      fileHash: 'b2c3d4e5f6a7'
    },
    importTimestamp: new Date('2024-01-15T10:35:00Z'),
    status: 'pending',
    progress: 0,
    eta: '00:00',
    fileHash: 'b2c3d4e5f6a7',
    source: 'watch-folder'
  },
  {
    id: '3',
    originalPath: '/images/screenshot.webp',
    filename: 'screenshot.webp',
    fileSize: 512000,
    dimensions: { width: 1440, height: 900 },
    format: 'webp',
    thumbnail: 'https://via.placeholder.com/80x60?text=IMG',
    metadata: { 
      device: 'MacBook Pro',
      fileHash: 'c3d4e5f6a7b8'
    },
    importTimestamp: new Date('2024-01-15T10:40:00Z'),
    status: 'completed',
    progress: 100,
    eta: '00:00',
    fileHash: 'c3d4e5f6a7b8',
    source: 'drag-drop'
  }
];

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      // Theme state
      isDarkMode: false,
      setIsDarkMode: (dark) => set({ isDarkMode: dark }),
      toggleDarkMode: () => set({ isDarkMode: !get().isDarkMode }),

      // Auth state - delegate to authStore
      ...useAuthStore.getState(),
      
      setAuthenticated: (auth, provider, user) => {
        useAuthStore.getState().setAuthenticated(auth, provider, user);
        set({ 
          isAuthenticated: auth, 
          provider: provider || null,
          user: user || null,
          isLocalMode: !auth 
        });
      },
      setLocalMode: (local) => {
        useAuthStore.getState().setLocalMode(local);
        set({ isLocalMode: local });
      },
      toggleLocalMode: () => {
        useAuthStore.getState().toggleLocalMode();
      },
      logout: async () => {
        await useAuthStore.getState().logout();
        set({ 
          isAuthenticated: false, 
          provider: null, 
          user: null, 
          isLocalMode: true 
        });
      },
      enableAuth: (provider, user) => {
        useAuthStore.getState().setAuthenticated(true, provider, user);
        set({ 
          isAuthenticated: true, 
          provider, 
          user,
          isLocalMode: false 
        });
      },
      loginWithProvider: async (provider) => {
        await useAuthStore.getState().loginWithProvider(provider);
      },
      handleAuthCallback: async (code: string, state: string) => {
        await useAuthStore.getState().handleAuthCallback(`namer://callback?code=${code}&state=${state}`);
      },

      // Enhanced Image Queue state with cancellation
      queue: initialQueue,
      selectedItem: null,
      selectedItemCount: initialQueue.length,
      
      // Duplicate tracking
      duplicates: [],
      setDuplicates: (duplicates) => set({ duplicates }),
      clearDuplicates: () => set({ duplicates: [] }),
      showDuplicateWarning: false,
      setShowDuplicateWarning: (show) => set({ showDuplicateWarning: show }),
      
      // Enhanced image actions with cancellation support
      addImagesToQueue: async (files: File[], skipDuplicates = true, source: ImageRecord['source'] = 'drag-drop') => {
        try {
          // Create abort controllers for all files
          const recordsWithTokens = files.map(file => ({
            cancelToken: new AbortController()
          }));

          // Process files using imageProcessor service
          const records = await processImageBatch(
            files, 
            undefined, 
            (processed, total, errors) => {
              console.log(`Processing: ${processed}/${total} (${errors} errors)`);
            },
            recordsWithTokens[0]?.cancelToken?.signal // Use first token for batch
          );
          
          // Add source and cancel tokens
          const enhancedRecords = records.map((record, index) => ({
            ...record,
            source,
            cancelToken: recordsWithTokens[index]?.cancelToken || new AbortController()
          }));
          
          if (skipDuplicates) {
            const currentQueue = get().queue;
            const { unique, duplicates: detectedDuplicates, potentialDuplicates } = detectDuplicates(enhancedRecords, currentQueue);
            
            if (detectedDuplicates.length > 0 || potentialDuplicates.length > 0) {
              const allDuplicates = [...detectedDuplicates, ...potentialDuplicates];
              set({ 
                duplicates: allDuplicates,
                showDuplicateWarning: true 
              });
              
              console.warn(`Found ${detectedDuplicates.length} exact + ${potentialDuplicates.length} potential duplicates`);
              
              // Show user notification (in real app, use toast)
              const duplicateNames = allDuplicates.map(d => d.filename).join(', ');
              console.warn(`Duplicate files: ${duplicateNames}`);
            }
            
            set((state) => ({
              queue: [...state.queue, ...unique],
              selectedItemCount: state.selectedItemCount + unique.length
            }));
          } else {
            set((state) => ({
              queue: [...state.queue, ...enhancedRecords],
              selectedItemCount: state.selectedItemCount + enhancedRecords.length
            }));
          }
        } catch (error) {
          console.error('Failed to add images to queue:', error);
          // Could dispatch error action or show toast
          if ((error as Error).message.includes('cancelled')) {
            console.log('Batch processing was cancelled');
          } else {
            throw error;
          }
        }
      },

      addImageRecordsToQueue: (records: CancelableImageRecord[], skipDuplicates = true) => {
        // Ensure all records have cancel tokens
        const recordsWithTokens = records.map(record => ({
          ...record,
          cancelToken: record.cancelToken || new AbortController()
        }));
        
        if (skipDuplicates) {
          const currentQueue = get().queue;
          const { unique, duplicates: detectedDuplicates } = detectDuplicates(recordsWithTokens, currentQueue);
          
          if (detectedDuplicates.length > 0) {
            set({ 
              duplicates: detectedDuplicates,
              showDuplicateWarning: true 
            });
            console.warn(`Skipped ${detectedDuplicates.length} duplicate images`);
          }
          
          set((state) => ({
            queue: [...state.queue, ...unique],
            selectedItemCount: state.selectedItemCount + unique.length
          }));
        } else {
          set((state) => ({
            queue: [...state.queue, ...recordsWithTokens],
            selectedItemCount: state.selectedItemCount + recordsWithTokens.length
          }));
        }
      },

      updateImageStatus: (id: string, status: CancelableImageRecord['status'], progress = 0, error?: string) => {
        set((state) => ({
          queue: state.queue.map(item => 
            item.id === id 
              ? { 
                  ...item, 
                  status, 
                  progress, 
                  error: status === 'failed' || status === 'cancelled' ? error : undefined,
                  eta: (status === 'completed' || status === 'cancelled') ? '00:00' : item.eta 
                } 
              : item
          )
        }));

        // Update selected item if affected
        if (get().selectedItem?.id === id) {
          const updatedQueue = get().queue;
          const updatedItem = updatedQueue.find(item => item.id === id);
          set({ selectedItem: updatedItem || null });
        }
      },

      updateImageProgress: (id: string, progress: number, eta?: string) => {
        set((state) => ({
          queue: state.queue.map(item => 
            item.id === id 
              ? { ...item, progress, eta: eta || item.eta } 
              : item
          )
        }));
      },

      // Enhanced cancellation with AbortController
      cancelImageProcessing: (id: string) => {
        set((state) => {
          const item = state.queue.find(q => q.id === id);
          if (item && item.cancelToken) {
            item.cancelToken.abort();
          }
          
          return {
            queue: state.queue.map(item => 
              item.id === id 
                ? { 
                    ...item, 
                    status: 'cancelled' as const,
                    progress: 0,
                    error: 'Processing cancelled by user'
                  } 
                : item
            )
          };
        });

        // Also call service function for cleanup
        const item = get().queue.find(q => q.id === id);
        if (item) {
          cancelProcessingService([item]);
        }
      },

      cancelBatchProcessing: (ids: string[]) => {
        const itemsToCancel = get().queue.filter(item => ids.includes(item.id));
        cancelProcessingService(itemsToCancel);
        
        set((state) => ({
          queue: state.queue.map(item => 
            ids.includes(item.id)
              ? { 
                  ...item, 
                  status: 'cancelled' as const,
                  progress: 0,
                  error: 'Batch processing cancelled by user'
                }
              : item
          )
        }));
      },

      cancelAllProcessing: () => {
        const processingItems = get().queue.filter(item => 
          item.status === 'pending' || item.status === 'processing'
        );
        cancelProcessingService(processingItems);
        
        set((state) => ({
          queue: state.queue.map(item => 
            (item.status === 'pending' || item.status === 'processing')
              ? { 
                  ...item, 
                  status: 'cancelled' as const,
                  progress: 0,
                  error: 'All processing cancelled by user'
                }
              : item
          )
        }));
      },

      retryFailedImages: async (ids?: string[]) => {
        const failedItems = ids 
          ? get().queue.filter(item => ids.includes(item.id) && item.status === 'failed' && item.originalPath)
          : get().queue.filter(item => item.status === 'failed' && item.originalPath);

        if (failedItems.length === 0) return;

        try {
          // For each failed item, attempt to re-process
          for (const item of failedItems) {
            try {
              // Create dummy File object from path (limited functionality)
              // In real app, you'd need to read file from FS via Tauri
              console.log(`Retrying ${item.filename} from path: ${item.originalPath}`);
              
              // Update status to pending
              updateImageStatus(item.id, 'pending', 0);
              
              // In a real implementation, you'd:
              // 1. Read file from originalPath via Tauri FS API
              // 2. Create File object
              // 3. Pass to processImageBatch
              // For now, just mark as retrying
              await new Promise(resolve => setTimeout(resolve, 1000)); // Simulate retry delay
              
              updateImageStatus(item.id, 'processing', 25); // Simulate progress
              await new Promise(resolve => setTimeout(resolve, 2000));
              updateImageStatus(item.id, 'completed', 100);
              
            } catch (error) {
              console.error(`Retry failed for ${item.filename}:`, error);
              updateImageStatus(item.id, 'failed', 0, `Retry failed: ${(error as Error).message}`);
            }
          }
        } catch (error) {
          console.error('Batch retry failed:', error);
        }
      },

      removeImageFromQueue: (id: string) => {
        // Cancel if processing
        const item = get().queue.find(q => q.id === id);
        if (item && item.cancelToken) {
          item.cancelToken.abort();
        }
        
        set((state) => ({
          queue: state.queue.filter(item => item.id !== id),
          selectedItem: state.selectedItem?.id === id ? null : state.selectedItem,
          selectedItemCount: Math.max(0, state.selectedItemCount - 1)
        }));
      },

      removeImagesFromQueue: (ids: string[]) => {
        // Cancel all selected if processing
        const itemsToRemove = get().queue.filter(item => ids.includes(item.id));
        cancelProcessingService(itemsToRemove);
        
        set((state) => ({
          queue: state.queue.filter(item => !ids.includes(item.id)),
          selectedItem: ids.includes(state.selectedItem?.id || '') ? null : state.selectedItem,
          selectedItemCount: Math.max(0, state.selectedItemCount - ids.length)
        }));
      },

      clearQueue: () => {
        // Cancel all processing before clearing
        const allItems = get().queue;
        cancelProcessingService(allItems);
        cleanupProcessedImages(allItems, true); // Keep thumbnails for potential re-import
        
        set({ 
          queue: [], 
          selectedItem: null, 
          selectedItemCount: 0,
          duplicates: [],
          showDuplicateWarning: false,
          recentWatchImports: 0
        });
      },

      prioritizeImages: (ids: string[]) => {
        set((state) => {
          const prioritized = state.queue.filter(item => ids.includes(item.id));
          const remaining = state.queue.filter(item => !ids.includes(item.id));
          // Cancel any processing in remaining to prioritize
          cancelProcessingService(remaining.filter(item => 
            item.status === 'processing' && !ids.includes(item.id)
          ));
          return {
            queue: [...prioritized, ...remaining],
            selectedItemCount: state.selectedItemCount
          };
        });
      },

      // Cleanup actions
      cleanupCompletedImages: () => {
        const completedItems = get().queue.filter(item => item.status === 'completed');
        cleanupProcessedImages(completedItems, false);
        set((state) => ({
          queue: state.queue.filter(item => item.status !== 'completed')
        }));
      },

      cleanupFailedImages: () => {
        const failedItems = get().queue.filter(item => item.status === 'failed');
        cleanupProcessedImages(failedItems, false);
        set((state) => ({
          queue: state.queue.filter(item => item.status !== 'failed')
        }));
      },

      // Legacy queue compatibility methods
      addToQueue: (items: QueueItem[]) => {
        const imageRecords: CancelableImageRecord[] = items.map(item => ({
          ...item,
          originalPath: item.originalPath || '',
          fileSize: item.fileSize || 0,
          dimensions: item.dimensions || { width: 0, height: 0 },
          format: item.format || 'unknown',
          metadata: item.metadata || {},
          importTimestamp: item.importTimestamp || new Date(),
          progress: item.progress || 0,
          error: item.error,
          cancelToken: new AbortController(),
          fileHash: undefined,
          source: 'legacy' as any
        }));
        
        get().addImageRecordsToQueue(imageRecords, false);
      },

      updateQueueItem: (id: string, updates: Partial<QueueItem>) => {
        set((state) => ({
          queue: state.queue.map(item => 
            item.id === id 
              ? { 
                  ...item, 
                  ...(updates as Partial<CancelableImageRecord>),
                  // Ensure required fields
                  cancelToken: item.cancelToken || new AbortController(),
                  originalPath: item.originalPath || '',
                  fileSize: item.fileSize || 0,
                  dimensions: item.dimensions || { width: 0, height: 0 },
                  format: item.format || 'unknown',
                  metadata: item.metadata || {},
                  importTimestamp: item.importTimestamp || new Date(),
                  fileHash: item.fileHash
                } 
              : item
          )
        }));
      },

      setSelectedItem: (item: CancelableImageRecord | QueueItem | null) => {
        if (!item) {
          set({ selectedItem: null });
          return;
        }
        
        // Convert legacy QueueItem to full ImageRecord
        const imageItem: CancelableImageRecord = 'cancelToken' in item && item.cancelToken 
          ? item as CancelableImageRecord 
          : {
              ...item,
              originalPath: (item as QueueItem).originalPath || '',
              fileSize: (item as QueueItem).fileSize || 0,
              dimensions: (item as QueueItem).dimensions || { width: 0, height: 0 },
              format: (item as QueueItem).format || 'unknown',
              metadata: (item as QueueItem).metadata || {},
              importTimestamp: (item as QueueItem).importTimestamp || new Date(),
              fileHash: (item as QueueItem).fileHash,
              cancelToken: new AbortController(),
              error: (item as QueueItem).error
            };
        
        set({ selectedItem: imageItem });
      },

      setSelectedItemCount: (count) => set({ selectedItemCount: count }),

      // Layout state
      rightSidebarExpanded: false,
      setRightSidebarExpanded: (expanded) => set({ rightSidebarExpanded: expanded }),

      // Preset state
      currentPreset: 'alt-short',
      setCurrentPreset: (preset) => set({ currentPreset: preset }),

      // Filename state
      suggestedFilename: 'suggested-captions',
      setSuggestedFilename: (filename) => set({ suggestedFilename: filename }),
      applyFilename: (filename) => set({ suggestedFilename: filename }),

      // Watch folder state
      watchFolderPath: null,
      isWatchFolderActive: false,
      setWatchFolderPath: (path) => set({ watchFolderPath: path }),
      toggleWatchFolder: () => set({ isWatchFolderActive: !get().isWatchFolderActive }),
      recentWatchImports: 0,
      incrementRecentWatchImports: () => set((state) => ({ recentWatchImports: state.recentWatchImports + 1 })),
      resetRecentWatchImports: () => set({ recentWatchImports: 0 }),
    }),
    {
      name: 'app-storage',
      partialize: (state) => ({
        // Enhanced persistence with error handling
        isDarkMode: state.isDarkMode,
        queue: state.queue.map(item => ({
          // Comprehensive but safe persistence
          id: item.id,
          originalPath: item.originalPath,
          filename: item.filename,
          fileSize: item.fileSize,
          dimensions: item.dimensions,
          format: item.format,
          thumbnail: item.thumbnail, // Keep for display
          metadata: {
            // Persist essential metadata only
            dimensions: item.metadata?.dimensions,
            fileType: item.metadata?.fileType,
            camera: item.metadata?.Make || item.metadata?.camera,
            date: item.metadata?.DateTimeOriginal || item.metadata?.date,
            fileHash: item.fileHash, // For duplicate detection
            error: item.metadata?.error
          },
          importTimestamp: item.importTimestamp,
          status: item.status,
          progress: item.progress,
          eta: item.eta,
          error: item.error,
          source: item.source,
          fileHash: item.fileHash // Include for duplicate checks
          // Exclude: cancelToken (transient), large exif data
        })),
        selectedItem: state.selectedItem ? {
          id: state.selectedItem.id,
          filename: state.selectedItem.filename,
          thumbnail: state.selectedItem.thumbnail,
          status: state.selectedItem.status,
          progress: state.selectedItem.progress,
          eta: state.selectedItem.eta,
          originalPath: state.selectedItem.originalPath,
          fileSize: state.selectedItem.fileSize,
          dimensions: state.selectedItem.dimensions,
          format: state.selectedItem.format,
          metadata: {
            dimensions: state.selectedItem.metadata?.dimensions,
            fileType: state.selectedItem.metadata?.fileType,
            camera: state.selectedItem.metadata?.Make || state.selectedItem.metadata?.camera,
            date: state.selectedItem.metadata?.DateTimeOriginal || state.selectedItem.metadata?.date,
            fileHash: state.selectedItem.fileHash,
            error: state.selectedItem.metadata?.error
          },
          importTimestamp: state.selectedItem.importTimestamp,
          error: state.selectedItem.error,
          source: state.selectedItem.source,
          fileHash: state.selectedItem.fileHash
        } : null,
        selectedItemCount: state.selectedItemCount,
        rightSidebarExpanded: state.rightSidebarExpanded,
        currentPreset: state.currentPreset,
        suggestedFilename: state.suggestedFilename,
        watchFolderPath: state.watchFolderPath,
        isWatchFolderActive: state.isWatchFolderActive,
        recentWatchImports: state.recentWatchImports,
        // Don't persist transient state like duplicates (handled on load)
        duplicates: [], 
        showDuplicateWarning: false
      }),
    }
  )
);

// Enhanced custom hooks
export const useThemeStore = () => {
  const { isDarkMode, setIsDarkMode, toggleDarkMode } = useAppStore();
  return { isDarkMode, setIsDarkMode, toggleDarkMode };
};

export const useAuthStoreSlice = () => {
  const {
    isAuthenticated, isLocalMode, user, provider, setAuthenticated,
    setLocalMode, toggleLocalMode, logout, enableAuth, loginWithProvider,
    handleAuthCallback
  } = useAppStore();
  
  return {
    isAuthenticated, isLocalMode, user, provider, setAuthenticated,
    setLocalMode, toggleLocalMode, logout, enableAuth, loginWithProvider,
    handleAuthCallback
  };
};

export const useQueueStore = () => {
  const {
    queue, selectedItem, selectedItemCount,
    addImagesToQueue, addImageRecordsToQueue, updateImageStatus, updateImageProgress,
    removeImageFromQueue, removeImagesFromQueue, clearQueue, prioritizeImages,
    cancelImageProcessing, cancelBatchProcessing, cancelAllProcessing, retryFailedImages,
    duplicates, setDuplicates, clearDuplicates, showDuplicateWarning, setShowDuplicateWarning,
    cleanupCompletedImages, cleanupFailedImages,
    // Legacy
    addToQueue, updateQueueItem, setSelectedItem, setSelectedItemCount
  } = useAppStore();
  
  return {
    queue, selectedItem, selectedItemCount,
    addImagesToQueue, addImageRecordsToQueue, updateImageStatus, updateImageProgress,
    removeImageFromQueue, removeImagesFromQueue, clearQueue, prioritizeImages,
    cancelImageProcessing, cancelBatchProcessing, cancelAllProcessing, retryFailedImages,
    duplicates, setDuplicates, clearDuplicates, showDuplicateWarning, setShowDuplicateWarning,
    cleanupCompletedImages, cleanupFailedImages,
    addToQueue, updateQueueItem, setSelectedItem, setSelectedItemCount
  };
};

export const useImageQueueStore = () => useQueueStore();

export const useLayoutStore = () => {
  const { rightSidebarExpanded, setRightSidebarExpanded } = useAppStore();
  return { rightSidebarExpanded, setRightSidebarExpanded };
};

export const usePresetStore = () => {
  const { currentPreset, setCurrentPreset } = useAppStore();
  return { currentPreset, setCurrentPreset, presets };
};

export const useFilenameStore = () => {
  const { suggestedFilename, setSuggestedFilename, applyFilename } = useAppStore();
  return { suggestedFilename, setSuggestedFilename, applyFilename };
};

export const useWatchFolderStore = () => {
  const {
    watchFolderPath, isWatchFolderActive, setWatchFolderPath, toggleWatchFolder,
    recentWatchImports, incrementRecentWatchImports, resetRecentWatchImports
  } = useAppStore();
  
  return {
    watchFolderPath, isWatchFolderActive, setWatchFolderPath, toggleWatchFolder,
    recentWatchImports, incrementRecentWatchImports, resetRecentWatchImports
  };
};