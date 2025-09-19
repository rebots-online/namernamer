import { v8 as uuidv8 } from 'uuid';
import CryptoJS from 'crypto-js';
import EXIF from 'exifr';

export interface ImageRecord {
  id: string; // UUIDv8-A
  originalPath: string;
  filename: string;
  fileSize: number;
  dimensions: { width: number; height: number };
  format: string;
  thumbnail: string; // base64 data URL
  metadata: Record<string, any>;
  importTimestamp: Date;
  status: 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  error?: string;
  fileHash?: string; // MD5 hash for duplicate detection
  cancelToken?: AbortController; // For cancellation
  source?: 'drag-drop' | 'watch-folder' | 'manual'; // Import source
}

export interface ImageProcessingConfig {
  maxFileSizeMB: number;
  allowedFormats: string[];
  thumbnailSize: number;
  concurrentProcessingLimit: number;
  enableHashing: boolean; // Enable/disable duplicate detection
  hashAlgorithm: 'md5' | 'sha1' | 'sha256'; // Hash type
}

export const defaultConfig: ImageProcessingConfig = {
  maxFileSizeMB: 50,
  allowedFormats: ['jpeg', 'jpg', 'png', 'webp', 'gif', 'bmp', 'tiff'],
  thumbnailSize: 150,
  concurrentProcessingLimit: 5, // Reduced for better UX
  enableHashing: true,
  hashAlgorithm: 'md5'
};

/**
 * Async file hashing using crypto-js
 */
export const computeFileHash = async (file: File, algorithm: string = 'md5'): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const arrayBuffer = e.target?.result as ArrayBuffer;
        const wordArray = CryptoJS.lib.WordArray.create(arrayBuffer);
        let hash: string;
        
        switch (algorithm.toLowerCase()) {
          case 'sha1':
            hash = CryptoJS.SHA1(wordArray).toString();
            break;
          case 'sha256':
            hash = CryptoJS.SHA256(wordArray).toString();
            break;
          case 'md5':
          default:
            hash = CryptoJS.MD5(wordArray).toString();
            break;
        }
        
        resolve(hash);
      } catch (error) {
        reject(new Error(`Hash computation failed: ${(error as Error).message}`));
      }
    };
    reader.onerror = () => reject(new Error('FileReader error during hash computation'));
    reader.readAsArrayBuffer(file);
  });
};

/**
 * Validate image file header (magic bytes)
 */
export const validateImageHeader = (file: File): boolean => {
  const headerSignatures: Record<string, string[]> = {
    'image/jpeg': ['FFD8FF'], // JPEG
    'image/png': ['89504E47'], // PNG
    'image/webp': ['52494646', '57454250'], // RIFF WEBP
    'image/gif': ['47494638'], // GIF
    'image/bmp': ['424D'], // BMP
    'image/tiff': ['49492A00', '4D4D002A'] // TIFF (II or MM)
  };

  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const arrayBuffer = e.target?.result as ArrayBuffer;
        const uint8Array = new Uint8Array(arrayBuffer);
        const hexSignature = Array.from(uint8Array.slice(0, 4))
          .map(b => b.toString(16).padStart(2, '0').toUpperCase())
          .join('');

        const mimeType = file.type || 'unknown';
        const signatures = headerSignatures[mimeType] || [];
        
        const isValid = signatures.some(sig => hexSignature.startsWith(sig));
        resolve(isValid);
      } catch {
        resolve(false);
      }
    };
    reader.onerror = () => resolve(false);
    reader.readAsArrayBuffer(file.slice(0, 8)); // Read first 8 bytes
  });
};

/**
 * Enhanced image validation with multiple checks
 */
export const validateImageIntegrity = async (
  file: File, 
  config: ImageProcessingConfig = defaultConfig
): Promise<{ valid: boolean; errors: string[] }> => {
  const errors: string[] = [];
  
  // 1. File size check
  if (!isFileSizeValid(file, config.maxFileSizeMB)) {
    errors.push(`File size exceeds limit: ${(file.size / 1024 / 1024).toFixed(1)}MB > ${config.maxFileSizeMB}MB`);
  }
  
  // 2. Type validation
  if (!isValidImageType(file, config.allowedFormats)) {
    errors.push(`Unsupported file type: ${file.name}`);
  }
  
  // 3. Header validation
  if (!await validateImageHeader(file)) {
    errors.push('Invalid image file header (possible corruption)');
  }
  
  // 4. Canvas loading test
  try {
    await new Promise<void>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Image failed to load in canvas'));
      img.src = URL.createObjectURL(file);
      
      // Cleanup
      setTimeout(() => {
        URL.revokeObjectURL(img.src);
      }, 100);
    });
  } catch (error) {
    errors.push(`Image rendering failed: ${(error as Error).message}`);
  }
  
  // 5. Thumbnail generation test (basic)
  if (errors.length === 0) {
    try {
      await generateThumbnail(file, 64); // Small thumbnail for validation
    } catch (error) {
      errors.push(`Thumbnail generation failed: ${(error as Error).message}`);
    }
  }
  
  const valid = errors.length === 0;
  return { valid, errors };
};

/**
 * Validate if file is a supported image type
 */
export const isValidImageType = (file: File, allowedFormats?: string[]): boolean => {
  const formats = allowedFormats || defaultConfig.allowedFormats;
  const fileExtension = file.name.split('.').pop()?.toLowerCase();
  const mimeType = file.type.split('/')[1]?.toLowerCase() || '';
  
  return formats.includes(fileExtension || '') || 
         formats.includes(mimeType) ||
         file.type.startsWith('image/');
};

/**
 * Check file size against limit
 */
export const isFileSizeValid = (file: File, maxSizeMB?: number): boolean => {
  const maxSize = (maxSizeMB || defaultConfig.maxFileSizeMB) * 1024 * 1024;
  return file.size <= maxSize;
};

/**
 * Generate thumbnail using HTML Canvas with error handling
 */
export const generateThumbnail = async (
  file: File, 
  maxSize?: number,
  signal?: AbortSignal
): Promise<string> => {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Thumbnail generation cancelled'));
      return;
    }

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      reject(new Error('Canvas 2D context not supported'));
      return;
    }

    const img = new Image();
    
    const cleanup = () => {
      if (img.src) URL.revokeObjectURL(img.src);
    };

    img.onload = () => {
      try {
        if (signal?.aborted) {
          cleanup();
          reject(new Error('Thumbnail generation cancelled'));
          return;
        }

        let { width, height } = img;
        const size = maxSize || defaultConfig.thumbnailSize;

        // Maintain aspect ratio
        if (width > height) {
          if (width > size) {
            height = Math.round((height * size) / width);
            width = size;
          }
        } else {
          if (height > size) {
            width = Math.round((width * size) / height);
            height = size;
          }
        }

        canvas.width = width;
        canvas.height = height;
        
        // Clear canvas and draw
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        
        const thumbnailDataUrl = canvas.toDataURL('image/jpeg', 0.8);
        cleanup();
        resolve(thumbnailDataUrl);
      } catch (error) {
        cleanup();
        reject(error);
      }
    };

    img.onerror = (error) => {
      cleanup();
      reject(new Error(`Failed to load image ${file.name}: Network or corruption error`));
    };

    const objectUrl = URL.createObjectURL(file);
    img.src = objectUrl;

    // Cleanup on abort
    if (signal) {
      signal.addEventListener('abort', () => {
        cleanup();
        reject(new Error('Operation cancelled'));
      });
    }
  });
};

/**
 * Extract image metadata with enhanced error handling
 */
export const extractMetadata = async (
  file: File, 
  signal?: AbortSignal
): Promise<Record<string, any>> => {
  if (signal?.aborted) {
    throw new Error('Metadata extraction cancelled');
  }

  try {
    // Basic file info
    const baseMetadata: Record<string, any> = {
      fileType: file.type,
      lastModified: new Date(file.lastModified),
      fileHash: await computeFileHash(file, defaultConfig.hashAlgorithm),
      dimensions: { width: 0, height: 0 }
    };

    // Try EXIF parsing
    try {
      const exif = await EXIF.parse(file, {
        translateToHuman: false,
        noHidden: true,
        maxFileSize: defaultConfig.maxFileSizeMB * 1024 * 1024
      });

      // Extract dimensions from EXIF if available
      if (exif.PixelXDimension && exif.PixelYDimension) {
        baseMetadata.dimensions = {
          width: exif.PixelXDimension,
          height: exif.PixelYDimension
        };
      } else if (exif.ImageWidth && exif.ImageLength) {
        baseMetadata.dimensions = {
          width: exif.ImageWidth,
          height: exif.ImageLength
        };
      }

      return {
        ...baseMetadata,
        exif,
        fileHash: baseMetadata.fileHash
      };
    } catch (exifError) {
      console.warn(`EXIF extraction failed for ${file.name}:`, exifError);
      
      // Fallback: try to get dimensions via canvas
      try {
        const thumbnail = await generateThumbnail(file, 1); // 1px for dimension detection
        const img = new Image();
        img.src = thumbnail;
        
        await new Promise((resolve, reject) => {
          img.onload = () => {
            baseMetadata.dimensions = { width: img.width, height: img.height };
            resolve(null);
          };
          img.onerror = reject;
          img.src = thumbnail;
        });
      } catch (dimensionError) {
        console.warn(`Dimension extraction failed for ${file.name}:`, dimensionError);
      }

      return baseMetadata;
    }
  } catch (error) {
    console.error(`Metadata extraction completely failed for ${file.name}:`, error);
    return {
      fileType: file.type,
      lastModified: new Date(file.lastModified),
      fileHash: 'error',
      dimensions: { width: 0, height: 0 },
      error: (error as Error).message
    };
  }
};

/**
 * Generate UUIDv8-A for image record
 */
export const generateImageId = (): string => {
  return uuidv8(); // UUIDv8-A compliant
};

/**
 * Process a single file into ImageRecord with comprehensive validation
 */
export const processSingleImage = async (
  file: File, 
  config: ImageProcessingConfig = defaultConfig,
  signal?: AbortSignal
): Promise<ImageRecord> => {
  if (signal?.aborted) {
    throw new Error('Processing cancelled');
  }

  // Generate ID first (immutable)
  const id = generateImageId();
  const filename = file.name;
  const fileSize = file.size;
  const format = file.type.split('/')[1]?.toLowerCase() || 
                 filename.split('.').pop()?.toLowerCase() || 'unknown';
  const importTimestamp = new Date();
  const originalPath = file.webkitRelativePath || filename;

  // Comprehensive validation
  const validation = await validateImageIntegrity(file, config);
  if (!validation.valid) {
    const errorMsg = validation.errors.join('; ');
    throw new Error(`Validation failed: ${errorMsg}`);
  }

  try {
    // Compute hash concurrently if enabled
    let fileHash = '';
    if (config.enableHashing) {
      try {
        fileHash = await computeFileHash(file, config.hashAlgorithm);
      } catch (hashError) {
        console.warn(`Hash computation failed for ${filename}:`, hashError);
        fileHash = 'hash-error';
      }
    }

    // Extract metadata and generate thumbnail concurrently
    const [metadata, thumbnail] = await Promise.allSettled([
      extractMetadata(file, signal),
      generateThumbnail(file, config.thumbnailSize, signal)
    ]);

    let finalMetadata = { fileHash, dimensions: { width: 0, height: 0 } };
    let finalThumbnail = '';

    if (metadata.status === 'fulfilled') {
      finalMetadata = { ...finalMetadata, ...metadata.value };
    } else {
      console.warn(`Metadata extraction failed for ${filename}:`, metadata.reason);
      finalMetadata.error = (metadata.reason as Error).message;
    }

    if (thumbnail.status === 'fulfilled') {
      finalThumbnail = thumbnail.value;
    } else {
      console.warn(`Thumbnail generation failed for ${filename}:`, thumbnail.reason);
      finalMetadata.error = finalMetadata.error 
        ? `${finalMetadata.error}; Thumbnail failed: ${(thumbnail.reason as Error).message}`
        : (thumbnail.reason as Error).message;
    }

    const dimensions = finalMetadata.dimensions || { width: 0, height: 0 };

    const record: ImageRecord = {
      id,
      originalPath,
      filename,
      fileSize,
      dimensions,
      format,
      thumbnail: finalThumbnail,
      metadata: finalMetadata,
      importTimestamp,
      status: 'pending',
      progress: 0,
      error: undefined,
      fileHash,
      source: 'manual' // Will be set by caller
    };

    return record;
  } catch (error) {
    console.error(`Failed to process image ${filename}:`, error);
    
    return {
      id,
      originalPath,
      filename,
      fileSize,
      dimensions: { width: 0, height: 0 },
      format,
      thumbnail: '',
      metadata: { 
        fileHash: 'error',
        error: (error as Error).message 
      },
      importTimestamp,
      status: 'failed',
      progress: 0,
      error: (error as Error).message
    };
  }
};

/**
 * Enhanced duplicate detection with hash comparison
 */
export const detectDuplicates = (
  newRecords: ImageRecord[], 
  existingRecords: ImageRecord[],
  tolerance: 'exact' | 'filename' = 'exact'
): { 
  unique: ImageRecord[]; 
  duplicates: ImageRecord[]; 
  potentialDuplicates: ImageRecord[] 
} => {
  const existingHashes = new Set(existingRecords
    .filter(r => r.fileHash && r.fileHash !== 'error' && r.fileHash !== 'unknown')
    .map(r => r.fileHash)
  );
  
  const existingFilenames = new Set(existingRecords.map(r => r.filename.toLowerCase()));
  
  const unique: ImageRecord[] = [];
  const duplicates: ImageRecord[] = [];
  const potentialDuplicates: ImageRecord[] = [];

  for (const record of newRecords) {
    const hasExactHash = existingHashes.has(record.fileHash || '');
    const hasSameFilename = existingFilenames.has(record.filename.toLowerCase());
    
    if (hasExactHash) {
      duplicates.push(record);
    } else if (tolerance === 'filename' && hasSameFilename) {
      duplicates.push(record);
    } else if (hasSameFilename) {
      potentialDuplicates.push(record);
    } else {
      unique.push(record);
    }
  }

  return { unique, duplicates, potentialDuplicates };
};

/**
 * Process batch of files with enhanced concurrency control and cancellation
 */
export const processImageBatch = async (
  files: File[],
  config: ImageProcessingConfig = defaultConfig,
  onProgress?: (processed: number, total: number, errors: number) => void,
  signal?: AbortSignal
): Promise<ImageRecord[]> => {
  if (signal?.aborted) {
    throw new Error('Batch processing cancelled');
  }

  const { concurrentProcessingLimit } = config;
  const validFiles = await Promise.all(
    files.map(async (file) => {
      if (signal?.aborted) return null;
      const validation = await validateImageIntegrity(file, config);
      return validation.valid ? file : null;
    })
  );

  const filesToProcess = validFiles.filter((f): f is File => f !== null);
  const results: ImageRecord[] = [];
  let processedCount = 0;
  let errorCount = 0;
  const semaphore = new Array(concurrentProcessingLimit).fill(0);
  
  const processWithConcurrency = async () => {
    const processFile = async (file: File): Promise<void> => {
      // Wait for available slot
      while (semaphore.some(slot => slot > 0)) {
        if (signal?.aborted) {
          throw new Error('Processing cancelled');
        }
        await new Promise(resolve => setTimeout(resolve, 50));
      }

      const slotIndex = semaphore.findIndex(s => s === 0);
      if (slotIndex === -1) return;
      
      semaphore[slotIndex] = 1;
      
      try {
        const record = await processSingleImage(file, config, signal);
        results.push(record);
        
        if (record.status === 'failed') {
          errorCount++;
        }
      } catch (error) {
        console.error('Processing failed:', error);
        errorCount++;
        const failedRecord: ImageRecord = {
          id: generateImageId(),
          originalPath: file.webkitRelativePath || file.name,
          filename: file.name,
          fileSize: file.size,
          dimensions: { width: 0, height: 0 },
          format: file.type.split('/')[1]?.toLowerCase() || 'unknown',
          thumbnail: '',
          metadata: { error: (error as Error).message },
          importTimestamp: new Date(),
          status: 'failed',
          progress: 0,
          error: (error as Error).message
        };
        results.push(failedRecord);
      } finally {
        processedCount++;
        semaphore[slotIndex] = 0;
        onProgress?.(processedCount, filesToProcess.length, errorCount);
        
        // Yield control
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    };

    // Process files sequentially within concurrency limit
    for (const file of filesToProcess) {
      if (signal?.aborted) break;
      processFile(file).catch(console.error);
      
      // Wait if at limit
      while (semaphore.filter(s => s > 0).length >= concurrentProcessingLimit) {
        if (signal?.aborted) break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }

    // Wait for all active processing to complete
    while (semaphore.some(s => s > 0)) {
      if (signal?.aborted) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  };

  await processWithConcurrency();
  
  if (signal?.aborted) {
    // Mark remaining as cancelled
    for (let i = results.length; i < filesToProcess.length; i++) {
      results.push({
        id: generateImageId(),
        originalPath: filesToProcess[i].webkitRelativePath || filesToProcess[i].name,
        filename: filesToProcess[i].name,
        fileSize: filesToProcess[i].size,
        dimensions: { width: 0, height: 0 },
        format: filesToProcess[i].type.split('/')[1]?.toLowerCase() || 'unknown',
        thumbnail: '',
        metadata: { error: 'Batch cancelled' },
        importTimestamp: new Date(),
        status: 'cancelled',
        progress: 0,
        error: 'Batch processing was cancelled'
      });
    }
  }

  return results;
};

/**
 * Cancel processing for specific image records
 */
export const cancelImageProcessing = (records: ImageRecord[]): void => {
  records.forEach(record => {
    if (record.cancelToken) {
      record.cancelToken.abort();
    }
    record.status = 'cancelled';
    record.error = 'Processing cancelled by user';
    record.progress = 0;
  });
};

/**
 * Cleanup processed/cancelled image data
 */
export const cleanupProcessedImages = (records: ImageRecord[], keepThumbnails = false): void => {
  records.forEach(record => {
    if (!keepThumbnails) {
      record.thumbnail = '';
    }
    // Clear large metadata fields
    if (record.metadata.exif) {
      record.metadata.exif = {}; // Keep only essential fields in real implementation
    }
    if (record.cancelToken) {
      record.cancelToken = undefined;
    }
  });
  console.log(`Cleaned up ${records.length} image records`);
};

// Export enhanced functions
export default {
  processSingleImage,
  processImageBatch,
  detectDuplicates,
  generateThumbnail,
  extractMetadata,
  computeFileHash,
  validateImageIntegrity,
  validateImageHeader,
  cancelImageProcessing,
  cleanupProcessedImages,
  defaultConfig,
  isValidImageType,
  isFileSizeValid
};