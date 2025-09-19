import { v4 as uuidv4 } from 'uuid'; // Temporary; replace with UUIDv8-A implementation
import type { Image } from '../types'; // Assume Image type exists or define later

// Simple stop words for keyword extraction
const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by',
  'is', 'are', 'was', 'were', 'be', 'been', 'have', 'has', 'had', 'do', 'does', 'did',
  'will', 'would', 'could', 'should', 'may', 'might', 'must', 'can', 'this', 'that',
  'these', 'those', 'i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her',
  'us', 'them', 'my', 'your', 'his', 'its', 'our', 'their'
]);

// Invalid filename characters
const INVALID_CHARS_REGEX = /[/\\:*?"<>|]/g;
const MAX_FILENAME_LENGTH = 255; // Conservative limit for cross-platform

export interface FilenameSuggestion {
  id: string; // UUIDv8-A
  imageId: string; // References images.id
  strategy: 'date-description' | 'slug-keywords' | 'minimal' | 'custom';
  suggestedName: string; // Without extension
  confidence: number; // 0-1 based on keyword strength
  keywords: string[];
  length: number; // Character count
  validity: 'valid' | 'too-long' | 'invalid-chars'; // Filesystem validation
  generatedAt: Date;
  lineage: string[]; // :DERIVED_FROM caption UUID
}

interface KeywordInfo {
  word: string;
  count: number;
  isNounOrAdj: boolean; // Simple heuristic
}

/**
 * Extracts keywords from caption text using frequency analysis.
 * Prioritizes nouns/adjectives, removes stop words.
 */
function extractKeywords(caption: string, maxKeywords: number = 5): string[] {
  if (!caption || typeof caption !== 'string') return [];

  // Simple tokenization and normalization
  const words = caption.toLowerCase()
    .replace(/[^\w\s]/g, '') // Remove punctuation
    .split(/\s+/)
    .filter(word => word.length > 2 && !STOP_WORDS.has(word));

  // Count frequency
  const wordCount = new Map<string, number>();
  words.forEach(word => {
    wordCount.set(word, (wordCount.get(word) || 0) + 1);
  });

  // Simple POS heuristic: assume longer words or common descriptive ones are nouns/adjs
  const keywords = Array.from(wordCount.entries())
    .map(([word, count]) => ({ word, count, isNounOrAdj: word.length > 4 })) // Basic heuristic
    .filter(kw => kw.isNounOrAdj || kw.count > 1)
    .sort((a, b) => b.count - a.count || b.word.length - a.word.length)
    .slice(0, maxKeywords)
    .map(kw => kw.word);

  return keywords;
}

/**
 * Slugifies text for filename: lowercase, hyphens, remove specials.
 */
function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(INVALID_CHARS_REGEX, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * Validates filename: checks length and invalid chars.
 */
function validateFilename(name: string): 'valid' | 'too-long' | 'invalid-chars' {
  const cleanName = name.replace(INVALID_CHARS_REGEX, '');
  if (cleanName !== name) return 'invalid-chars';
  if (cleanName.length > MAX_FILENAME_LENGTH) return 'too-long';
  return 'valid';
}

/**
 * Generates confidence score based on keyword quality and count.
 */
function calculateConfidence(keywords: string[], strategy: string): number {
  const base = keywords.length / 5; // Max 5 keywords
  const quality = keywords.reduce((sum, kw) => sum + (kw.length > 4 ? 1 : 0.5), 0) / keywords.length;
  return Math.min(1, base * quality * (strategy === 'minimal' ? 0.8 : 1)); // Minimal slightly lower
}

/**
 * Date-Description strategy: YYYY-MM-DD_description-keywords
 */
function generateDateDescription(image: Image, caption: string, captionUuid: string): FilenameSuggestion {
  const keywords = extractKeywords(caption, 4);
  const dateStr = new Date(image.created_at || Date.now()).toISOString().split('T')[0]; // YYYY-MM-DD
  const descPart = keywords.slice(0, 3).join('-') || 'image';
  const suggestedName = `${dateStr}-${descPart}`;
  const validity = validateFilename(suggestedName);
  const confidence = calculateConfidence(keywords, 'date-description');

  return {
    id: uuidv4(), // TODO: Replace with UUIDv8-A
    imageId: image.id,
    strategy: 'date-description',
    suggestedName,
    confidence,
    keywords,
    length: suggestedName.length,
    validity,
    generatedAt: new Date(),
    lineage: [captionUuid]
  };
}

/**
 * Slug-Keywords strategy: top 3-5 keywords slugged
 */
function generateSlugKeywords(image: Image, caption: string, captionUuid: string): FilenameSuggestion {
  const keywords = extractKeywords(caption, 5);
  const suggestedName = keywords.slice(0, 4).join('-') || 'image';
  const validity = validateFilename(suggestedName);
  const confidence = calculateConfidence(keywords, 'slug-keywords');

  return {
    id: uuidv4(), // TODO: Replace with UUIDv8-A
    imageId: image.id,
    strategy: 'slug-keywords',
    suggestedName,
    confidence,
    keywords,
    length: suggestedName.length,
    validity,
    generatedAt: new Date(),
    lineage: [captionUuid]
  };
}

/**
 * Minimal strategy: 1-3 essential keywords
 */
function generateMinimal(image: Image, caption: string, captionUuid: string): FilenameSuggestion {
  const keywords = extractKeywords(caption, 3);
  const suggestedName = keywords.slice(0, 2).join('-') || 'image';
  const validity = validateFilename(suggestedName);
  const confidence = calculateConfidence(keywords, 'minimal');

  return {
    id: uuidv4(), // TODO: Replace with UUIDv8-A
    imageId: image.id,
    strategy: 'minimal',
    suggestedName,
    confidence,
    keywords,
    length: suggestedName.length,
    validity,
    generatedAt: new Date(),
    lineage: [captionUuid]
  };
}

/**
 * Generates filename suggestions using specified strategy.
 * Requires image and caption data.
 */
export function generateFilenameSuggestions(
  image: Image,
  caption: string,
  captionUuid: string,
  strategy: 'date-description' | 'slug-keywords' | 'minimal' = 'date-description'
): FilenameSuggestion {
  switch (strategy) {
    case 'date-description':
      return generateDateDescription(image, caption, captionUuid);
    case 'slug-keywords':
      return generateSlugKeywords(image, caption, captionUuid);
    case 'minimal':
      return generateMinimal(image, caption, captionUuid);
    default:
      throw new Error(`Unknown strategy: ${strategy}`);
  }
}

/**
 * Generates multiple suggestions for an image (one per strategy).
 */
export function generateAllSuggestions(
  image: Image,
  caption: string,
  captionUuid: string
): FilenameSuggestion[] {
  return [
    generateDateDescription(image, caption, captionUuid),
    generateSlugKeywords(image, caption, captionUuid),
    generateMinimal(image, caption, captionUuid)
  ];
}

/**
 * Checks for duplicates and appends suffix if needed.
 * Requires access to filesystem or DB to check existence.
 */
export function resolveUniqueFilename(baseName: string, extension: string, checkExistence: (fullPath: string) => Promise<boolean>): Promise<string> {
  const fullName = `${baseName}${extension}`;
  return checkExistence(fullName).then(exists => {
    if (!exists) return fullName;
    let counter = 1;
    const nameWithoutExt = baseName;
    const ext = extension;
    while (true) {
      const candidate = `${nameWithoutExt}-${counter}${ext}`;
      if (!checkExistence(candidate)) return candidate;
      counter++;
    }
  });
}

// TODO: Integrate with pattern templates in later steps
// TODO: Add custom strategy support
// TODO: Enhance keyword extraction with better NLP if deps allow