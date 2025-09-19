import React, { useState, useCallback, useEffect, useRef } from 'react';
import { useDropzone } from 'react-dropzone';
import {
  Table, 
  TableBody, 
  TableCell, 
  TableHead, 
  TableHeader, 
  TableRow 
} from '@/components/ui/table';
import {
  Card, CardContent, CardHeader, CardTitle, CardDescription
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import {
  Dialog, 
  DialogContent, 
  DialogDescription, 
  DialogFooter, 
  DialogHeader, 
  DialogTitle 
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Upload, Image, Clock, CheckCircle, XCircle, AlertCircle, Folder, Eye, Pause, Play,
  Loader2, FileText, Copy, ExternalLink, Trash2, RefreshCw, Download, Maximize2
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAppStore, useWatchFolderStore, useQueueStore } from '@/stores/appStore';
import { processImageBatch, ImageRecord } from '@/services/imageProcessor';
import { useTauriFilesystem, useWatchFolderEvents, useDebouncedScan } from '@/hooks/useTauriEvents';
import { invoke } from '@tauri-apps/api/tauri';
import { open } from '@tauri-apps/api/shell';

interface QueueItem {
  id: string;
  filename: string;
  thumbnail: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  progress: number;
  eta: string;
  originalPath?: string;
  source?: 'drag-drop' | 'watch-folder' | 'manual';
  importTimestamp?: Date;
}

interface RecentImport extends QueueItem {
  source: 'drag-drop' | 'watch-folder' | 'manual';
}

interface MainPanelProps {
  className?: string;
  onFilesDropped?: (files: File[]) => void;
  queue: QueueItem[];
  onCaptionChange?: (caption: string) => void;
  selectedItem?: QueueItem | null;
}

export function MainPanel({
  className,
  onFilesDropped,
  queue = [],
  onCaptionChange,
  selectedItem = null,
}: MainPanelProps) {
  const [dragActive, setDragActive] = useState(false);
  const [processingFiles, setProcessingFiles] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showWatchFolderDialog, setShowWatchFolderDialog] = useState(false);
  const [isSelectingFolder, setIsSelectingFolder] = useState(false);
  const [selectedImageIds, setSelectedImageIds] = useState<string[]>([]);
  const [showPreviewDialog, setShowPreviewDialog] = useState(false);
  const [previewImage, setPreviewImage] = useState<QueueItem | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; item: QueueItem } | null>(null);
  
  const tableRef = useRef<HTMLTableElement>(null);
  const { 
    addImagesToQueue, 
    removeImagesFromQueue,
    clearQueue,
    prioritizeImages,
    updateImageStatus
  } = useQueueStore();
  
  const {
    watchFolderPath,
    isWatchFolderActive,
    setWatchFolderPath,
    toggleWatchFolder,
    recentWatchImports,
    resetRecentWatchImports
  } = useWatchFolderStore();

  const {
    selectWatchFolder,
    scanWatchFolder,
    validateFolderPermissions,
    generateThumbnail,
    getImageMetadata,
    isLoading: tauriLoading,
    error: tauriError,
    setError: setTauriError
  } = useTauriFilesystem();

  const {
    watchEvents,
    isListening,
    eventCount
  } = useWatchFolderEvents();

  useDebouncedScan(watchFolderPath, isWatchFolderActive, 5000);

  const MAX_FILE_SIZE_MB = 50;

  useEffect(() => {
    if (tauriError) {
      setErrorMessage(tauriError);
      setTauriError(null);
    }
  }, [tauriError, setTauriError]);

  // Recent imports (last 10)
  const recentImports = queue.slice(-10).map(item => ({
    ...item,
    source: item.source || 'manual'
  })) as RecentImport[];

  // Process dropped files
  const processFiles = async (acceptedFiles: File[]) => {
    if (acceptedFiles.length === 0) return;

    setProcessingFiles(true);
    setErrorMessage(null);

    try {
      const records = await processImageBatch(acceptedFiles, undefined, (processed, total) => {
        console.log(`Processed ${processed}/${total} images`);
      });

      if (records.length > 0) {
        const imageRecords = records.map(record => ({
          ...record,
          eta: '00:00',
          source: 'drag-drop' as const
        }));
        addImagesToQueue(imageRecords);
        if (onFilesDropped) {
          onFilesDropped(acceptedFiles);
        }
        resetRecentWatchImports();
      }
    } catch (error) {
      console.error('Batch processing failed:', error);
      setErrorMessage(`Failed to process images: ${(error as Error).message}`);
    } finally {
      setProcessingFiles(false);
    }
  };

  const onDrop = useCallback((acceptedFiles: File[]) => {
    setDragActive(false);
    processFiles(acceptedFiles);
  }, [processFiles]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      'image/*': ['.jpeg', '.jpg', '.png', '.webp', '.gif', '.bmp', '.tiff']
    },
    multiple: true,
    maxSize: MAX_FILE_SIZE_MB * 1024 * 1024,
    noClick: true,
    noKeyboard: true
  });

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    processFiles(files);
    e.target.value = '';
  };

  // Context menu handlers
  const handleContextMenu = useCallback((e: React.MouseEvent, item: QueueItem) => {
    e.preventDefault();
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      item
    });
  }, []);

  const handleCloseContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  const handlePreviewImage = useCallback(async (item: QueueItem) => {
    setPreviewImage(item);
    setShowPreviewDialog(true);
  }, []);

  const handleCopyPath = useCallback(async (path: string) => {
    try {
      await invoke('plugin:clipboard | write_text', { contents: path });
      // Show toast notification
      console.log('Path copied to clipboard:', path);
    } catch (error) {
      console.error('Failed to copy path:', error);
    }
    handleCloseContextMenu();
  }, [handleCloseContextMenu]);

  const handleRemoveImage = useCallback((id: string) => {
    removeImagesFromQueue([id]);
    setSelectedImageIds(prev => prev.filter(sid => sid !== id));
    handleCloseContextMenu();
  }, [removeImagesFromQueue, handleCloseContextMenu]);

  const handleRetryImage = useCallback(async (item: QueueItem) => {
    if (item.status === 'failed' && item.originalPath) {
      try {
        setErrorMessage(null);
        const metadata = await getImageMetadata(item.originalPath);
        const thumbnailPath = await generateThumbnail(item.originalPath, { max_width: 150, max_height: 150 });
        
        const updatedRecord: ImageRecord = {
          ...item,
          status: 'pending',
          progress: 0,
          error: undefined,
          metadata,
          thumbnail: thumbnailPath
        };
        
        updateImageStatus(item.id, 'pending', 0);
        addImagesToQueue([updatedRecord]); // Re-add to trigger processing
      } catch (error) {
        console.error('Retry failed:', error);
        setErrorMessage(`Retry failed: ${(error as Error).message}`);
      }
    }
    handleCloseContextMenu();
  }, [getImageMetadata, generateThumbnail, updateImageStatus, addImagesToQueue, handleCloseContextMenu]);

  const handleSetAsWatchFolder = useCallback(async (path: string) => {
    try {
      await setWatchFolderPath(path);
      await selectWatchFolder(); // This will validate and start watching
      console.log('Set watch folder from image path:', path);
    } catch (error) {
      console.error('Failed to set watch folder:', error);
    }
    handleCloseContextMenu();
  }, [setWatchFolderPath, selectWatchFolder, handleCloseContextMenu]);

  const handleExportImage = useCallback((item: QueueItem) => {
    // Placeholder for export functionality
    console.log('Export image:', item.filename);
    handleCloseContextMenu();
  }, [handleCloseContextMenu]);

  // Watch folder handlers
  const handleSelectWatchFolder = async () => {
    setIsSelectingFolder(true);
    setErrorMessage(null);
    
    try {
      const path = await selectWatchFolder();
      if (path) {
        const hasPermissions = await validateFolderPermissions(path);
        if (!hasPermissions) {
          setErrorMessage('Insufficient permissions for the selected folder.');
          return;
        }
        
        await startWatchFolder(path);
        setWatchFolderPath(path);
      }
    } catch (error) {
      console.error('Folder selection failed:', error);
    } finally {
      setIsSelectingFolder(false);
    }
  };

  const handleToggleWatchFolder = async () => {
    if (!watchFolderPath) {
      handleSelectWatchFolder();
      return;
    }

    if (isWatchFolderActive) {
      try {
        await stopWatchFolder(watchFolderPath);
      } catch (error) {
        console.warn('Failed to stop watching:', error);
      }
    } else {
      try {
        await startWatchFolder(watchFolderPath);
      } catch (error) {
        console.error('Failed to start watching:', error);
        setErrorMessage(`Failed to start monitoring: ${(error as Error).message}`);
        return;
      }
    }
    
    toggleWatchFolder();
  };

  const handleManualScan = async () => {
    if (!watchFolderPath) return;
    
    setErrorMessage(null);
    try {
      await scanWatchFolder(watchFolderPath, 3);
    } catch (error) {
      console.error('Manual scan failed:', error);
      setErrorMessage(`Scan failed: ${(error as Error).message}`);
    }
  };

  const handleClearRecentImports = () => {
    resetRecentWatchImports();
  };

  // Batch actions
  const handleSelectAll = () => setSelectedImageIds(queue.map(item => item.id));
  const handleClearSelection = () => setSelectedImageIds([]);
  const handleRemoveSelected = () => {
    if (selectedImageIds.length > 0) {
      removeImagesFromQueue(selectedImageIds);
      setSelectedImageIds([]);
    }
  };
  const handlePrioritizeSelected = () => {
    if (selectedImageIds.length > 0) {
      prioritizeImages(selectedImageIds);
    }
  };
  const handleRetryFailed = () => {
    const failedIds = queue
      .filter(item => item.status === 'failed' && item.originalPath)
      .map(item => item.id);
    if (failedIds.length > 0) {
      failedIds.forEach(id => handleRetryImage(queue.find(item => item.id === id)!));
    }
  };
  const handleExportSelected = () => {
    if (selectedImageIds.length > 0) {
      selectedImageIds.forEach(id => {
        const item = queue.find(q => q.id === id);
        if (item) handleExportImage(item);
      });
    }
  };

  const handleToggleSelection = (id: string) => {
    setSelectedImageIds(prev => 
      prev.includes(id) ? prev.filter(sid => sid !== id) : [...prev, id]
    );
  };

  const getSourceIcon = (source?: string) => {
    switch (source) {
      case 'drag-drop': return <Upload className="w-2 h-2" />;
      case 'watch-folder': return <Folder className="w-2 h-2" />;
      case 'manual': return <FileText className="w-2 h-2" />;
      default: return null;
    }
  };

  const getStatusWithSourceBadge = (item: QueueItem) => {
    const icon = getSourceIcon(item.source);
    const baseBadge = getStatusBadge(item.status);
    
    return (
      <div className="flex items-center gap-1">
        {baseBadge}
        {icon && (
          <Badge variant="outline" className="h-4 w-4 p-0 text-xs">
            {icon}
          </Badge>
        )}
      </div>
    );
  };

  const getStatusBadge = (status: QueueItem['status']) => {
    const className = cn(
      'flex items-center gap-1',
      status === 'completed' && 'bg-green-500 hover:bg-green-500',
      status === 'failed' && 'bg-destructive hover:bg-destructive'
    );
    
    const icons = {
      pending: Clock,
      processing: <Loader2 className="w-3 h-3 animate-spin" />,
      completed: CheckCircle,
      failed: XCircle
    };
    
    const Icon = icons[status];
    
    return (
      <Badge className={className}>
        {Icon && <Icon className="w-3 h-3" />}
        <span className="capitalize">{status}</span>
      </Badge>
    );
  };

  const getWatchFolderStatus = () => {
    if (!watchFolderPath) {
      return <Badge variant="secondary" className="flex items-center gap-1">
        <Folder className="w-3 h-3" /> No folder
      </Badge>;
    }
    
    if (tauriLoading) {
      return <Badge variant="secondary" className="flex items-center gap-1">
        <Loader2 className="w-3 h-3 animate-spin" /> Loading...
      </Badge>;
    }
    
    if (!isWatchFolderActive) {
      return <Badge variant="outline" className="flex items-center gap-1">
        <Pause className="w-3 h-3" /> Paused
      </Badge>;
    }
    
    return <Badge variant="default" className="flex items-center gap-1">
      <Play className="w-3 h-3" /> Active
      {isListening && <Eye className="w-3 h-3 ml-1" title="Events listening" />}
    </Badge>;
  };

  const truncatePath = (path: string, maxLength = 50) => {
    if (path.length <= maxLength) return path;
    return '...' + path.slice(-maxLength);
  };

  const placeholderQueue: QueueItem[] = [
    {
      id: '1',
      filename: 'landscape.jpg',
      thumbnail: 'https://via.placeholder.com/80x60?text=IMG',
      status: 'processing',
      progress: 65,
      eta: '0:34',
      source: 'drag-drop'
    },
    {
      id: '2',
      filename: 'portrait.png',
      thumbnail: 'https://via.placeholder.com/80x60?text=IMG',
      status: 'pending',
      progress: 0,
      eta: '00:00',
      source: 'watch-folder'
    },
    {
      id: '3',
      filename: 'screenshot.webp',
      thumbnail: 'https://via.placeholder.com/80x60?text=IMG',
      status: 'completed',
      progress: 100,
      eta: '00:00',
      source: 'manual'
    }
  ];

  const displayQueue = queue.length > 0 ? queue : placeholderQueue;
  const hasSelection = selectedImageIds.length > 0;
  const selectedCount = selectedImageIds.filter(id => 
    displayQueue.some(item => item.id === id)
  ).length;
  const failedCount = displayQueue.filter(item => item.status === 'failed').length;
  const completedCount = displayQueue.filter(item => item.status === 'completed').length;

  return (
    <div className={cn("space-y-6", className)}>
      {/* Error Message */}
      {errorMessage && (
        <div className="flex items-center gap-2 p-4 bg-destructive/10 border border-destructive/30 rounded-lg">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span className="text-sm text-destructive flex-1">{errorMessage}</span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setErrorMessage(null)}
            className="h-6 w-6 p-0 ml-auto"
          >
            <XCircle className="h-3 w-3" />
          </Button>
        </div>
      )}

      {/* Processing Status */}
      {(processingFiles || tauriLoading) && (
        <div className="flex items-center gap-2 p-3 bg-primary/10 border border-primary/20 rounded-lg">
          <Loader2 className={`w-4 h-4 ${processingFiles || tauriLoading ? 'animate-spin' : ''}`} />
          <span className="text-sm text-primary">
            {processingFiles ? `Processing ${displayQueue.length} image(s)...` : 'Loading...'}
          </span>
        </div>
      )}

      {/* Recent Imports */}
      {recentImports.length > 0 && (
        <Card className="backdrop-blur-md bg-white/10 border-white/20 rounded-xl border">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-lg">Recent Imports</CardTitle>
                <CardDescription>Last 10 images added to queue</CardDescription>
              </div>
              <Badge variant="outline" className="text-xs">
                {recentImports.length} items
              </Badge>
            </div>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {recentImports.map((item) => (
                <div key={item.id} className="flex items-center gap-3 p-3 rounded-lg hover:bg-accent/20">
                  <div className="flex-shrink-0">
                    <img
                      src={item.thumbnail}
                      alt={item.filename}
                      className="w-12 h-9 rounded object-cover"
                      onError={(e) => {
                        e.currentTarget.src = 'https://via.placeholder.com/48x36?text=' + 
                          item.filename.split('.')[0].substring(0, 3).toUpperCase();
                      }}
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate" title={item.filename}>
                      {item.filename}
                    </p>
                    <p className="text-xs text-muted-foreground truncate" title={item.originalPath || item.filename}>
                      {truncatePath(item.originalPath || item.filename, 40)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    {getStatusBadge(item.status)}
                    <Badge variant="outline" className="h-5 w-5 p-0">
                      {getSourceIcon(item.source)}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {item.importTimestamp ? new Date(item.importTimestamp).toLocaleTimeString() : ''}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Drag & Drop Zone */}
      <Card className="backdrop-blur-md bg-white/10 border-white/20 rounded-xl border">
        <CardHeader className="pb-4">
          <CardTitle className="flex items-center gap-2 text-xl">
            <Upload className="w-5 h-5" />
            Drop Images Here
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            Drag files or click to browse. Supports JPEG, PNG, WebP, GIF, BMP, TIFF (max 50MB)
          </p>
        </CardHeader>
        <CardContent>
          <div
            {...getRootProps()}
            className={cn(
              "relative border-2 border-dashed rounded-lg p-8 text-center cursor-pointer transition-all duration-200",
              isDragActive || dragActive
                ? "border-blue-500 bg-blue-500/10 scale-105 ring-2 ring-blue-500/20" 
                : "border-border hover:border-accent hover:bg-accent/10"
            )}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
          >
            <input {...getInputProps()} />
            <Upload className="mx-auto h-12 w-12 text-muted-foreground mb-4" />
            <p className="text-lg font-medium mb-2 text-foreground">
              {isDragActive ? 'Drop your images here...' : 'Drag and drop or click to browse'}
            </p>
            <p className="text-sm text-muted-foreground mb-4">
              Multiple files supported • Auto-processing enabled
            </p>
            <label
              htmlFor="file-upload"
              className="inline-flex items-center px-4 py-2 border border-border rounded-lg text-sm font-medium cursor-pointer hover:bg-accent transition-colors"
            >
              <FileText className="w-4 h-4 mr-2" />
              Choose Files
            </label>
            <input
              type="file"
              multiple
              accept="image/*"
              className="hidden"
              id="file-upload"
              onChange={handleFileInputChange}
            />
          </div>
        </CardContent>
      </Card>

      {/* Watch Folder Controls */}
      <Card className="backdrop-blur-md bg-white/10 border-white/20 rounded-xl border">
        <CardHeader className="pb-4">
          <CardTitle className="flex items-center gap-2 text-xl">
            <Folder className="w-5 h-5" />
            Watch Folder Monitoring
          </CardTitle>
          <CardDescription>
            Automatically detect new images in monitored folders and add to queue
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-start gap-4">
            <div className="flex-1 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">Status</span>
                {getWatchFolderStatus()}
              </div>
              {watchFolderPath && (
                <div className="space-y-1">
                  <p className="text-xs font-medium">Path</p>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="truncate" title={watchFolderPath}>
                      {truncatePath(watchFolderPath, 60)}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-5 w-5 p-0"
                      onClick={() => handleCopyPath(watchFolderPath)}
                      title="Copy path"
                    >
                      <Copy className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
              )}
              <div className="flex items-center gap-4 text-xs text-muted-foreground pt-2 border-t">
                <div className="flex items-center gap-1">
                  <Eye className="w-3 h-3" />
                  <span>Events: {eventCount}</span>
                </div>
                <div className="flex items-center gap-1">
                  {recentWatchImports > 0 && (
                    <>
                      <span className="text-green-600">+{recentWatchImports}</span>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-4 w-4 p-0 ml-1"
                        onClick={handleClearRecentImports}
                        title="Clear count"
                      >
                        <XCircle className="h-2 w-2" />
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 self-end">
              <Switch 
                checked={isWatchFolderActive && !!watchFolderPath}
                onCheckedChange={handleToggleWatchFolder}
                disabled={tauriLoading || isSelectingFolder}
              />
              <Button 
                variant={watchFolderPath ? "outline" : "secondary"}
                onClick={handleSelectWatchFolder}
                size="sm"
                disabled={isSelectingFolder}
              >
                {isSelectingFolder ? (
                  <Loader2 className="w-3 h-3 mr-2 animate-spin" />
                ) : null}
                {watchFolderPath ? 'Change' : 'Select'} Folder
              </Button>
              {watchFolderPath && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleManualScan}
                  disabled={tauriLoading}
                >
                  {tauriLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Scan'}
                </Button>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Recent Activity Log */}
      {watchEvents.length > 0 && (
        <Card className="backdrop-blur-md bg-white/10 border-white/20 rounded-xl border">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg flex items-center gap-2">
              Recent Activity
              <Badge variant="outline" className="text-xs">
                {watchEvents.length} events
              </Badge>
            </CardTitle>
            <CardDescription>Live file system events from monitored folder</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="max-h-48 overflow-y-auto">
              {watchEvents.slice(-8).reverse().map((event, index) => (
                <div key={index} className="flex items-center gap-3 p-3 text-sm border-b last:border-b-0 hover:bg-accent/20">
                  <div className={cn(
                    "w-2 h-2 rounded-full flex-shrink-0",
                    event.is_image ? "bg-green-500" : "bg-gray-400"
                  )} />
                  <div className="flex-1 min-w-0">
                    <p className="font-medium truncate" title={event.filename}>
                      {event.filename}
                    </p>
                    <p className="text-xs text-muted-foreground truncate" title={event.path}>
                      {truncatePath(event.path, 40)}
                    </p>
                  </div>
                  <Badge variant="outline" className="text-xs px-2 py-0.5 h-auto whitespace-nowrap">
                    {event.event_type}
                  </Badge>
                  <span className="text-xs text-muted-foreground whitespace-nowrap ml-auto">
                    {new Date(event.timestamp * 1000).toLocaleTimeString([], { 
                      hour: '2-digit', 
                      minute: '2-digit' 
                    })}
                  </span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Queue Table */}
      <Card className="backdrop-blur-md bg-white/10 border-white/20 rounded-xl border">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <div className="space-y-1">
              <CardTitle className="text-xl">Processing Queue</CardTitle>
              <p className="text-sm text-muted-foreground">
                {displayQueue.length} total • {completedCount} completed • {failedCount} failed
                {hasSelection && (
                  <span className="ml-2">• <span className="font-medium">{selectedCount}</span> selected</span>
                )}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {hasSelection && selectedCount > 0 && (
                <>
                  <Button 
                    variant="destructive" 
                    size="sm"
                    onClick={handleRemoveSelected}
                    className="h-8"
                  >
                    <Trash2 className="w-3 h-3 mr-1" />
                    Remove ({selectedCount})
                  </Button>
                  <Button 
                    variant="default" 
                    size="sm"
                    onClick={handlePrioritizeSelected}
                    className="h-8"
                  >
                    <Maximize2 className="w-3 h-3 mr-1" />
                    Prioritize
                  </Button>
                  <Button 
                    variant="outline" 
                    size="sm"
                    onClick={handleExportSelected}
                    className="h-8"
                  >
                    <Download className="w-3 h-3 mr-1" />
                    Export
                  </Button>
                </>
              )}
              {failedCount > 0 && (
                <Button 
                  variant="outline" 
                  size="sm"
                  onClick={handleRetryFailed}
                  className="h-8"
                >
                  <RefreshCw className="w-3 h-3 mr-1" />
                  Retry Failed ({failedCount})
                </Button>
              )}
              <Button 
                variant="outline" 
                size="sm"
                onClick={handleSelectAll}
                className="h-8"
              >
                Select All
              </Button>
              <Button 
                variant="ghost" 
                size="sm"
                onClick={clearQueue}
                className="h-8"
              >
                Clear All
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <Table ref={tableRef}>
            <TableHeader>
              <TableRow className="hover:bg-accent/30">
                <TableHead className="w-12">
                  <input
                    type="checkbox"
                    checked={selectedCount === displayQueue.length && displayQueue.length > 0}
                    onChange={displayQueue.length > 0 ? handleSelectAll : undefined}
                    className="rounded"
                  />
                </TableHead>
                <TableHead className="w-16">Preview</TableHead>
                <TableHead className="font-medium">Filename</TableHead>
                <TableHead className="w-32 text-right">Status</TableHead>
                <TableHead className="w-24 text-right">Progress</TableHead>
                <TableHead className="w-16 text-right">ETA</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {displayQueue.map((item) => {
                const isSelected = selectedImageIds.includes(item.id);
                return (
                  <TableRow 
                    key={item.id} 
                    className={cn(
                      "hover:bg-accent/30 relative",
                      isSelected && "bg-accent/20"
                    )}
                    onContextMenu={(e) => handleContextMenu(e, item)}
                  >
                    <TableCell>
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => handleToggleSelection(item.id)}
                        className="rounded"
                      />
                    </TableCell>
                    <TableCell>
                      <div className="w-16 h-12 rounded overflow-hidden bg-muted relative">
                        <img
                          src={item.thumbnail}
                          alt={item.filename}
                          className="w-full h-full object-cover"
                          onError={(e) => {
                            e.currentTarget.src = 'https://via.placeholder.com/80x60?text=' + 
                              item.filename.split('.')[0].substring(0, 3).toUpperCase();
                          }}
                        />
                        {getSourceIcon(item.source)}
                      </div>
                    </TableCell>
                    <TableCell className="font-medium">
                      <div className="max-w-xs truncate" title={item.filename}>
                        {item.filename}
                      </div>
                      {item.originalPath && item.originalPath !== item.filename && (
                        <p className="text-xs text-muted-foreground truncate max-w-xs" title={item.originalPath}>
                          {truncatePath(item.originalPath, 40)}
                        </p>
                      )}
                      {item.importTimestamp && (
                        <p className="text-xs text-muted-foreground">
                          {new Date(item.importTimestamp).toLocaleString()}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {getStatusWithSourceBadge(item)}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="w-24">
                        <Progress value={item.progress} className="h-2 bg-muted" />
                        <span className="text-xs text-muted-foreground block mt-1">
                          {item.progress}%
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right text-sm text-muted-foreground">
                      {item.eta}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          
          {/* No items message */}
          {displayQueue.length === 0 && !processingFiles && (
            <div className="text-center py-12">
              <Image className="mx-auto h-12 w-12 text-muted-foreground mb-4" />
              <h3 className="text-lg font-medium mb-2 text-muted-foreground">No images in queue</h3>
              <p className="text-sm text-muted-foreground mb-6 max-w-md mx-auto">
                Drop files above or enable watch folder monitoring to automatically import new images
              </p>
              <div className="flex justify-center gap-3 flex-wrap">
                <Button variant="outline" onClick={handleSelectWatchFolder} className="gap-2">
                  <Folder className="w-4 h-4" />
                  Enable Watch Folder
                </Button>
                <label htmlFor="file-upload" className="cursor-pointer">
                  <Button variant="default" className="gap-2">
                    <Upload className="w-4 h-4" />
                    Add Images
                  </Button>
                </label>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Context Menu */}
      {contextMenu && (
        <DropdownMenu open={true} onOpenChange={handleCloseContextMenu} modal={false}>
          <DropdownMenuContent 
            className="w-56"
            sideOffset={4}
            style={{ 
              position: 'fixed', 
              left: contextMenu.x, 
              top: contextMenu.y 
            }}
          >
            <DropdownMenuLabel className="flex items-center gap-2">
              <img
                src={contextMenu.item.thumbnail}
                alt={contextMenu.item.filename}
                className="w-8 h-6 rounded object-cover"
                onError={(e) => {
                  e.currentTarget.src = 'https://via.placeholder.com/32x24?text=IMG';
                }}
              />
              <div className="truncate">
                <p className="text-sm font-medium truncate" title={contextMenu.item.filename}>
                  {contextMenu.item.filename}
                </p>
                <p className="text-xs text-muted-foreground truncate">
                  {truncatePath(contextMenu.item.originalPath || contextMenu.item.filename, 30)}
                </p>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            
            <DropdownMenuItem onClick={() => handlePreviewImage(contextMenu.item)}>
              <Image className="w-4 h-4 mr-2" />
              Preview Image
            </DropdownMenuItem>
            
            <DropdownMenuItem onClick={() => handleCopyPath(contextMenu.item.originalPath || contextMenu.item.filename)}>
              <Copy className="w-4 h-4 mr-2" />
              Copy Path
            </DropdownMenuItem>
            
            {contextMenu.item.status === 'failed' && (
              <DropdownMenuItem onClick={() => handleRetryImage(contextMenu.item)}>
                <RefreshCw className="w-4 h-4 mr-2" />
                Retry Processing
              </DropdownMenuItem>
            )}
            
            <DropdownMenuItem onClick={() => handleSetAsWatchFolder(contextMenu.item.originalPath || '')}>
              <Folder className="w-4 h-4 mr-2" />
              Set as Watch Folder
            </DropdownMenuItem>
            
            <DropdownMenuItem onClick={() => handleExportImage(contextMenu.item)}>
              <Download className="w-4 h-4 mr-2" />
              Export Caption
            </DropdownMenuItem>
            
            <DropdownMenuSeparator />
            
            <DropdownMenuItem 
              className="text-destructive focus:text-destructive"
              onClick={() => handleRemoveImage(contextMenu.item.id)}
            >
              <Trash2 className="w-4 h-4 mr-2" />
              Remove from Queue
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {/* Preview Dialog */}
      {showPreviewDialog && previewImage && (
        <Dialog open={showPreviewDialog} onOpenChange={setShowPreviewDialog}>
          <DialogContent className="max-w-4xl max-h-[90vh] flex flex-col">
            <DialogHeader className="flex flex-row items-center gap-3 pb-4 -mt-6">
              <DialogTitle className="flex-1">{previewImage.filename}</DialogTitle>
              <div className="flex items-center gap-2">
                {getStatusWithSourceBadge(previewImage)}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleExportImage(previewImage)}
                >
                  <Download className="w-3 h-3 mr-1" />
                  Export
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => open(previewImage.originalPath || '')}
                >
                  <ExternalLink className="w-3 h-3" />
                </Button>
              </div>
            </DialogHeader>
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="flex-1 overflow-auto mb-4">
                <img
                  src={previewImage.thumbnail}
                  alt={previewImage.filename}
                  className="w-full h-auto max-h-[70vh] object-contain mx-auto rounded-lg"
                  onError={(e) => {
                    e.currentTarget.src = 'https://via.placeholder.com/600x400?text=' + 
                      previewImage.filename.split('.')[0].substring(0, 8).toUpperCase();
                  }}
                />
              </div>
              <div className="space-y-3 pb-6">
                {previewImage.metadata && Object.keys(previewImage.metadata).length > 0 && (
                  <div>
                    <h4 className="font-medium mb-2 text-sm">Image Info</h4>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      {previewImage.dimensions && (
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Dimensions</span>
                          <span>{previewImage.dimensions.width} × {previewImage.dimensions.height}</span>
                        </div>
                      )}
                      {previewImage.metadata.fileSize && (
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Size</span>
                          <span>{(previewImage.metadata.fileSize / 1024 / 1024).toFixed(1)} MB</span>
                        </div>
                      )}
                      {previewImage.metadata.camera && (
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Camera</span>
                          <span>{previewImage.metadata.camera}</span>
                        </div>
                      )}
                      {previewImage.metadata.date && (
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Date</span>
                          <span>{new Date(previewImage.metadata.date).toLocaleDateString()}</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}
                <div>
                  <label className="text-sm font-medium mb-2 block">Generated Caption</label>
                  <Textarea
                    placeholder="Caption will appear here..."
                    className="min-h-[100px] resize-none"
                    defaultValue="This is a preview. The AI will generate a detailed caption based on image analysis and your selected preset."
                    onChange={(e) => onCaptionChange?.(e.target.value)}
                  />
                </div>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* Caption Editor for Selected Item */}
      {selectedItem && !showPreviewDialog && (
        <Card className="backdrop-blur-md bg-white/10 border-white/20 rounded-xl border">
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <CardTitle className="text-xl flex items-center gap-2">
                <Image className="w-5 h-5" />
                Caption Editor
              </CardTitle>
              <Badge variant="outline" className="text-xs">
                {selectedItem.filename}
              </Badge>
              {getSourceIcon(selectedItem.source)}
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <label className="text-sm font-medium mb-2 block">Generated Caption</label>
              <Textarea
                placeholder="AI-generated caption will appear here..."
                className="min-h-[120px] resize-none"
                defaultValue="Caption generation in progress or placeholder text based on image analysis..."
                onChange={(e) => onCaptionChange?.(e.target.value)}
              />
            </div>
            <div className="flex items-end gap-4">
              <div className="flex-1 space-y-2">
                <label className="text-sm font-medium block">Export Settings</label>
                <div className="grid grid-cols-2 gap-4">
                  <Input
                    placeholder="export-filename"
                    defaultValue={`${selectedItem.filename.split('.')[0]}-caption`}
                    className="max-w-md"
                  />
                  <Input
                    placeholder="output-format"
                    defaultValue="srt"
                    className="max-w-sm"
                  />
                </div>
                {selectedItem.metadata && (
                  <div className="text-xs text-muted-foreground space-y-1 pt-2 border-t">
                    <div className="flex justify-between">
                      <span>Size</span>
                      <span>{selectedItem.fileSize ? (selectedItem.fileSize / 1024 / 1024).toFixed(1) + ' MB' : 'Unknown'}</span>
                    </div>
                    {selectedItem.dimensions && (
                      <div className="flex justify-between">
                        <span>Dimensions</span>
                        <span>{selectedItem.dimensions.width} × {selectedItem.dimensions.height}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
              <div className="flex space-x-2">
                <Button variant="outline" size="sm">
                  <FileText className="w-3 h-3 mr-1" />
                  Save Draft
                </Button>
                <Button size="sm" className="bg-gradient-to-r from-blue-500 to-purple-600 hover:from-blue-600 hover:to-purple-700">
                  <Download className="w-3 h-3 mr-1" />
                  Export Caption
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}