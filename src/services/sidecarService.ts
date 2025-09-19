import { invoke } from '@tauri-apps/api/tauri';
import { writeTextFile, exists, createDir } from '@tauri-apps/api/fs';
import { BaseDirectory } from '@tauri-apps/api/path';
import { exifr } from 'exifr';
import type { SidecarMetadata, ExportOptions } from './exportService';
import { generateSidecarData } from './exportService';
import type { Caption } from './captionService';
import { v4 as uuidv4 } from 'uuid'; // Placeholder for UUIDv8-A

export interface SidecarOptions {
  imageIds: string[]; // UUIDs of images to process
  format: 'jsonl' | 'xmp' | 'exif';
  destination?: string; // For JSONL files; XMP/EXIF embed in originals
  backupOriginals?: boolean;
  includeTechnical?: boolean;
}

export interface SidecarResult {
  id: string;
  format: string;
  processedCount: number;
  totalCount: number;
  success: boolean;
  errors: string[];
  filesCreated: string[];
  lineage: string[];
  createdAt: Date;
}

// Generate JSONL sidecar files alongside images
export async function generateJSONLSidecars(options: SidecarOptions): Promise<SidecarResult> {
  const { imageIds, destination, backupOriginals = true } = options;
  const results: SidecarResult = {
    id: uuidv4(),
    format: 'jsonl',
    processedCount: 0,
    totalCount: imageIds.length,
    success: true,
    errors: [],
    filesCreated: [],
    lineage: imageIds,
    createdAt: new Date()
  };

  try {
    // Fetch caption data for all images
    const captions = await fetchCaptionsForImages(imageIds);
    
    for (const caption of captions) {
      try {
        const sidecarData: SidecarMetadata = generateSidecarData(caption);
        const sidecarContent = JSON.stringify(sidecarData, null, 2);
        
        let sidecarPath: string;
        if (destination) {
          // Use custom destination
          await createDir(destination, { dir: BaseDirectory.Home, recursive: true });
          sidecarPath = `${destination}/${caption.original_filename || caption.current_filename}.jsonl`;
        } else {
          // Place alongside original image
          const imageDir = caption.file_path.substring(0, caption.file_path.lastIndexOf('/'));
          sidecarPath = `${imageDir}/${caption.original_filename || caption.current_filename}.jsonl`;
          
          // Ensure directory exists
          try {
            await createDir(imageDir, { dir: BaseDirectory.Home, recursive: true });
          } catch (dirError) {
            // Directory likely exists
            console.warn('Directory creation warning:', dirError);
          }
        }

        // Backup original if requested
        if (backupOriginals && !await exists(sidecarPath + '.original', { dir: BaseDirectory.Home })) {
          await backupOriginalFile(caption.file_path);
        }

        // Write sidecar file
        await writeTextFile({
          contents: sidecarContent,
          path: sidecarPath
        });

        results.filesCreated.push(sidecarPath);
        results.processedCount++;

      } catch (itemError) {
        const errorMsg = `Failed to generate sidecar for ${caption.image_uuid}: ${itemError instanceof Error ? itemError.message : 'Unknown error'}`;
        results.errors.push(errorMsg);
        console.error(errorMsg);
        // Continue with next item
      }
    }

    results.success = results.errors.length === 0;
    return results;

  } catch (error) {
    results.success = false;
    results.errors.push(error instanceof Error ? error.message : 'Batch sidecar generation failed');
    return results;
  }
}

// Embed metadata directly into image files using XMP/EXIF
export async function embedMetadataInImages(options: SidecarOptions): Promise<SidecarResult> {
  const { imageIds, format, backupOriginals = true } = options;
  const results: SidecarResult = {
    id: uuidv4(),
    format,
    processedCount: 0,
    totalCount: imageIds.length,
    success: true,
    errors: [],
    filesCreated: [], // Embedded, so no new files
    lineage: imageIds,
    createdAt: new Date()
  };

  try {
    // This operation requires Tauri command for file access and exifr integration
    // Frontend prepares metadata, Tauri handles file I/O and embedding
    const metadataBatch = await prepareMetadataBatch(imageIds);
    
    const tauriResult = await invoke<SidecarResult>('embed_metadata_batch', {
      imageIds,
      metadata: metadataBatch,
      format: format.toUpperCase(),
      backupOriginals
    });

    // Merge Tauri results
    Object.assign(results, tauriResult);
    return results;

  } catch (error) {
    results.success = false;
    results.errors.push(error instanceof Error ? error.message : 'Metadata embedding failed');
    return results;
  }
}

// Helper: Fetch captions for multiple image UUIDs
async function fetchCaptionsForImages(imageIds: string[]): Promise<Caption[]> {
  // This would query the database - using placeholder query similar to exportService
  const query = `
    SELECT 
      c.*,
      i.filename as original_filename,
      i.current_filename,
      i.file_path,
      i.dimensions,
      p.name as preset_name,
      ta.*
    FROM captions c
    JOIN images i ON c.image_uuid = i.uuid
    LEFT JOIN presets p ON c.preset_uuid = p.uuid
    LEFT JOIN technical_analysis ta ON c.id = ta.caption_uuid
    WHERE c.image_uuid IN (${imageIds.map(() => '?').join(',')}) AND c.status = 'completed'
  `;

  // Note: Actual DB execution would be in Tauri layer or via database service
  // For now, return mock data structure
  // In production, integrate with db.execute from database.ts
  console.warn('Database query placeholder - implement with actual DB connection');
  return []; // Replace with: await db.execute(query, imageIds).all() as Caption[];
}

// Helper: Prepare metadata batch for Tauri embedding
async function prepareMetadataBatch(imageIds: string[]): Promise<Record<string, any>[]> {
  const captions = await fetchCaptionsForImages(imageIds);
  return captions.map(caption => {
    const sidecarData = generateSidecarData(caption);
    
    return {
      image_uuid: caption.image_uuid,
      file_path: caption.file_path,
      metadata: {
        // Standard IPTC/XMP fields
        Caption: sidecarData.caption,
        Keywords: sidecarData.keywords.join(', '),
        Description: sidecarData.caption.substring(0, 100) + '...',
        Creator: 'NameR Namer App',
        
        // Custom XMP namespace for app-specific data
        'app:ImageUUID': sidecarData.image_uuid,
        'app:ProcessingTime': `${sidecarData.processing_time_ms}ms`,
        'app:ModelVersion': sidecarData.model_version,
        'app:Confidence': sidecarData.confidence,
        'app:Lineage': sidecarData.lineage.join(','),
        'app:ExportTimestamp': sidecarData.export_timestamp,
        'app:Version': sidecarData.version
      },
      technical: sidecarData.technical_analysis
    };
  });
}

// Helper: Backup original file before modification
async function backupOriginalFile(filePath: string): Promise<void> {
  try {
    const backupPath = `${filePath}.original`;
    const existsBackup = await exists(backupPath, { dir: BaseDirectory.Home });
    
    if (!existsBackup) {
      // Copy original to backup using Tauri command
      await invoke('create_file_backup', { sourcePath: filePath, backupPath });
    }
  } catch (error) {
    console.warn(`Backup failed for ${filePath}:`, error);
    // Continue without backup
  }
}

// Batch sidecar generation combining JSONL and embedding
export async function generateBatchSidecars(options: SidecarOptions): Promise<SidecarResult> {
  const results: SidecarResult = {
    id: uuidv4(),
    format: `${options.format}-batch`,
    processedCount: 0,
    totalCount: options.imageIds.length,
    success: true,
    errors: [],
    filesCreated: [],
    lineage: options.imageIds,
    createdAt: new Date()
  };

  let jsonlResult: SidecarResult | null = null;
  let embedResult: SidecarResult | null = null;

  // Generate JSONL sidecars if requested
  if (options.format === 'jsonl' || options.format === 'both') {
    jsonlResult = await generateJSONLSidecars(options);
    results.filesCreated.push(...jsonlResult.filesCreated);
    results.errors.push(...jsonlResult.errors);
    results.processedCount += jsonlResult.processedCount;
  }

  // Embed metadata if requested
  if (options.format === 'xmp' || options.format === 'exif' || options.format === 'both') {
    embedResult = await embedMetadataInImages({
      ...options,
      format: options.format as 'xmp' | 'exif'
    });
    results.processedCount += embedResult.processedCount;
    results.errors.push(...embedResult.errors);
  }

  results.success = results.errors.length === 0 && 
    (jsonlResult?.success ?? true) && 
    (embedResult?.success ?? true);

  return results;
}

// Progress tracking helper (to be called from Tauri progress updates)
export function updateSidecarProgress(operationId: string, progress: number, status: string): void {
  // Emit progress event to frontend
  const eventPayload = { operationId, progress, status };
  // In actual implementation, use Tauri event emit
  console.log(`Sidecar progress [${operationId}]: ${progress}% - ${status}`);
  // window.__TAURI__.event.emit('sidecar-progress', eventPayload);
}