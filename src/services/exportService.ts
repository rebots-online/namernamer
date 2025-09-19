import { db } from './database';
import type { Caption, PresetConfig } from './captionService';
import { v4 as uuidv4 } from 'uuid'; // Placeholder for UUIDv8-A; proper implementation in persistence layer

export interface ExportOptions {
  selectedItems?: string[]; // Image UUIDs, optional for all
  format: 'csv' | 'txt' | 'markdown' | 'jsonl' | 'xmp' | 'exif';
  includeImages?: boolean; // Embed base64 or copy files
  destination?: string; // User-selected folder
  presets?: string[]; // Filter by preset usage
  includeSidecars?: boolean;
  backupOriginals?: boolean;
}

export interface ExportResult {
  id: string; // UUIDv8-A for export operation
  format: string;
  itemCount: number;
  fileCount: number;
  size: number; // Bytes (placeholder; calculate actual in Tauri layer)
  destination: string;
  success: boolean;
  errors: string[];
  lineage: string[]; // :DERIVED_FROM source data UUIDs
  createdAt: Date;
}

export interface SidecarMetadata {
  image_uuid: string;
  original_filename: string;
  current_filename: string;
  caption: string;
  preset: string;
  keywords: string[];
  confidence: number;
  processing_time_ms: number;
  model_version: string;
  safety_filters_applied: string[];
  technical_analysis: {
    watermark: boolean;
    blur_score: number;
    lighting: string;
  };
  lineage: string[];
  export_timestamp: string;
  version: number;
}

// Query to fetch export data from database
async function fetchExportData(options: ExportOptions): Promise<Caption[]> {
  const { selectedItems, presets } = options;
  let query = `
    SELECT 
      c.id as caption_id,
      c.image_uuid,
      c.caption,
      c.confidence,
      c.processing_time,
      c.model_version,
      c.safety_filters,
      c.created_at,
      i.filename as original_filename,
      i.current_filename,
      i.file_path,
      i.dimensions,
      p.name as preset_name,
      p.keywords as preset_keywords,
      ta.watermark_detected as watermark,
      ta.blur_score,
      ta.lighting_condition as lighting
    FROM captions c
    JOIN images i ON c.image_uuid = i.uuid
    LEFT JOIN presets p ON c.preset_uuid = p.uuid
    LEFT JOIN technical_analysis ta ON c.id = ta.caption_uuid
    WHERE c.status = 'completed'
  `;
  const params: any[] = [];

  if (selectedItems && selectedItems.length > 0) {
    query += ` AND c.image_uuid IN (${selectedItems.map(() => '?').join(',')})`;
    params.push(...selectedItems);
  }

  if (presets && presets.length > 0) {
    query += ` AND p.name IN (${presets.map(() => '?').join(',')})`;
    params.push(...presets);
  }

  query += ' ORDER BY c.created_at DESC';

  const result = await db.execute(query, params);
  return result.all() as Caption[];
}

// Format-specific export generators
function generateCSV(data: Caption[], options: ExportOptions): string {
  if (data.length === 0) return '';

  const headers = [
    'filename',
    'caption',
    'timestamp',
    'preset',
    'confidence',
    'keywords',
    'dimensions',
    'processing_time',
    'filename_suggestion'
  ];

  let csv = headers.join(',') + '\n';

  data.forEach(item => {
    const row = [
      `"${item.original_filename || item.current_filename}"`,
      `"${item.caption.replace(/"/g, '""')}"`,
      `"${item.created_at}"`,
      `"${item.preset_name || 'default'}"`,
      item.confidence || '',
      `"${(item.preset_keywords || []).join(',')}"`,
      item.dimensions ? `${item.dimensions.width}x${item.dimensions.height}` : '',
      item.processing_time || '',
      `"${item.current_filename || item.original_filename}"`
    ];
    csv += row.join(',') + '\n';
  });

  return csv;
}

function generateTXT(data: Caption[]): string {
  let txt = '';

  data.forEach(item => {
    txt += `${item.original_filename || item.current_filename}\n`;
    txt += `${item.caption}\n\n`;
  });

  return txt;
}

function generateMarkdown(data: Caption[], options: ExportOptions): string {
  const date = new Date().toISOString().split('T')[0];
  let md = `# Captioned Images Gallery - ${date}\n\n`;

  // Group by preset
  const grouped = data.reduce((acc, item) => {
    const preset = item.preset_name || 'default';
    if (!acc[preset]) acc[preset] = [];
    acc[preset].push(item);
    return acc;
  }, {} as Record<string, Caption[]>);

  Object.entries(grouped).forEach(([preset, items]) => {
    md += `## ${preset.charAt(0).toUpperCase() + preset.slice(1)} Presets\n\n`;
    
    items.forEach(item => {
      md += `![${item.caption.substring(0, 50)}...](${item.current_filename || item.original_filename})\n`;
      md += `**Caption:** ${item.caption}\n`;
      md += `**Keywords:** ${item.preset_keywords?.join(', ') || ''}\n`;
      md += `**Processing:** ${item.model_version || 'Gemma 3n:e2b'}, ${item.processing_time || '2.45s'}\n\n`;
    });
  });

  return md;
}

function generateJSONL(data: Caption[]): string {
  let jsonl = '';

  data.forEach(item => {
    const record: SidecarMetadata = {
      image_uuid: item.image_uuid,
      original_filename: item.original_filename || '',
      current_filename: item.current_filename || item.original_filename || '',
      caption: item.caption,
      preset: item.preset_name || 'default',
      keywords: item.preset_keywords ? item.preset_keywords.split(',') : [],
      confidence: item.confidence || 0,
      processing_time_ms: item.processing_time || 0,
      model_version: item.model_version || 'gemma-3n-e2b',
      safety_filters_applied: item.safety_filters ? item.safety_filters.split(',') : [],
      technical_analysis: {
        watermark: item.watermark || false,
        blur_score: item.blur_score || 0,
        lighting: item.lighting || 'unknown'
      },
      lineage: [item.caption_id], // Add full lineage from DB
      export_timestamp: new Date().toISOString(),
      version: 1
    };
    jsonl += JSON.stringify(record) + '\n';
  });

  return jsonl;
}

// Main export function
export async function performExport(options: ExportOptions): Promise<ExportResult> {
  try {
    const data = await fetchExportData(options);
    
    if (data.length === 0) {
      return {
        id: uuidv4(),
        format: options.format,
        itemCount: 0,
        fileCount: 0,
        size: 0,
        destination: options.destination || '',
        success: false,
        errors: ['No data available for export'],
        lineage: [],
        createdAt: new Date()
      };
    }

    let content = '';
    switch (options.format) {
      case 'csv':
        content = generateCSV(data, options);
        break;
      case 'txt':
        content = generateTXT(data);
        break;
      case 'markdown':
        content = generateMarkdown(data, options);
        break;
      case 'jsonl':
        content = generateJSONL(data);
        break;
      case 'xmp':
      case 'exif':
        // Handled in sidecar service
        content = '';
        break;
      default:
        throw new Error(`Unsupported format: ${options.format}`);
    }

    const lineage = data.map(item => item.image_uuid);
    
    return {
      id: uuidv4(),
      format: options.format,
      itemCount: data.length,
      fileCount: 1, // Single file per export; multiple for sidecars
      size: new Blob([content]).size, // Approximate size
      destination: options.destination || '',
      success: true,
      errors: [],
      lineage,
      createdAt: new Date()
    };
  } catch (error) {
    console.error('Export failed:', error);
    return {
      id: uuidv4(),
      format: options.format,
      itemCount: 0,
      fileCount: 0,
      size: 0,
      destination: options.destination || '',
      success: false,
      errors: [error instanceof Error ? error.message : 'Unknown error'],
      lineage: [],
      createdAt: new Date()
    };
  }
}

// Generate sidecar data for a single item (used in batch operations)
export function generateSidecarData(caption: Caption): SidecarMetadata {
  return {
    image_uuid: caption.image_uuid,
    original_filename: caption.original_filename || '',
    current_filename: caption.current_filename || caption.original_filename || '',
    caption: caption.caption,
    preset: caption.preset_name || 'default',
    keywords: caption.preset_keywords ? caption.preset_keywords.split(',') : [],
    confidence: caption.confidence || 0,
    processing_time_ms: caption.processing_time || 0,
    model_version: caption.model_version || 'gemma-3n-e2b',
    safety_filters_applied: caption.safety_filters ? caption.safety_filters.split(',') : [],
    technical_analysis: {
      watermark: caption.watermark || false,
      blur_score: caption.blur_score || 0,
      lighting: caption.lighting || 'unknown'
    },
    lineage: [caption.caption_id],
    export_timestamp: new Date().toISOString(),
    version: 1
  };
}