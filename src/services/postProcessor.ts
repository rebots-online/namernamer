import { ImageMetadata } from './imageProcessor';
import { PresetConfig } from '../types/preset'; // Assume this will be defined later

// Post-processing rules interface matching database JSON structure
export interface PostProcessingRules {
  safety: {
    level: 'strict' | 'moderate' | 'none';
    filters: Array<'profanity' | 'violence' | 'explicit' | 'demographic' | 'bias'>;
    replacements?: Record<string, string>; // e.g., {"fuck": "f***", "kill": "eliminate"}
  };
  technical: {
    enabled: boolean;
    checks: Array<'artifacts' | 'blur' | 'resolution' | 'watermark' | 'noise'>;
    warnings: Array<string>; // Dynamic warnings to append
  };
  style: {
    grammar: boolean;
    seo: boolean;
    consistency: {
      tone: 'neutral' | 'professional' | 'casual' | 'descriptive';
      brandVoice?: string;
    };
    lengthEnforce: boolean;
    maxLength: number;
    minLength?: number;
  };
}

// Processing metadata output
export interface ProcessingMetadata {
  filtersApplied: string[];
  warnings: string[];
  qualityScore: number; // 0-1
  processingTimeMs: number;
  originalLength: number;
  finalLength: number;
  changesMade: number;
}

// Profanity and explicit content filter lists (expandable)
const PROFANITY_LIST = [
  'fuck', 'shit', 'damn', 'bitch', 'asshole', 'cunt', 'dick', 'pussy',
  'bastard', 'whore', 'slut', 'cock', 'tits', 'nigger', 'faggot', 'retard'
];

const VIOLENCE_TERMS = [
  'kill', 'murder', 'blood', 'gore', 'torture', 'rape', 'assault', 'stab', 'shoot'
];

const EXPLICIT_TERMS = [
  'sex', 'nude', 'naked', 'porn', 'orgasm', 'masturbate', 'erection', 'vagina'
];

const DEMOGRAPHIC_PATTERNS = [
  /woman|man|girl|boy|female|male|child|adult|elderly|asian|black|white|hispanic|native/gi,
  /gender|ethnicity|race|age|old|young|fat|thin|ugly|beautiful|sexy|hot|attractive/gi
];

const BIAS_TERMS = [
  'beautiful', 'ugly', 'perfect', 'flawed', 'stunning', 'horrible', 'amazing', 'terrible',
  'gorgeous', 'hideous', 'sexy', 'repulsive', 'ideal', 'defective'
];

// Main post-processing function
export async function processCaption(
  rawCaption: string,
  imageMetadata: ImageMetadata,
  rules: PostProcessingRules,
  preset: Partial<PresetConfig>
): Promise<{ processedCaption: string; metadata: ProcessingMetadata }> {
  const startTime = performance.now();
  let caption = rawCaption.trim();
  const originalLength = caption.length;
  
  const metadata: ProcessingMetadata = {
    filtersApplied: [],
    warnings: [],
    qualityScore: 1.0,
    processingTimeMs: 0,
    originalLength,
    finalLength: 0,
    changesMade: 0
  };

  // 1. Content Safety Filters (always applied first, mandatory)
  ({ caption, metadata } = applySafetyFilters(caption, rules, metadata, imageMetadata));

  // 2. Technical Analysis Rules
  if (rules.technical.enabled) {
    const techResult = analyzeTechnicalQuality(imageMetadata, caption, rules.technical);
    caption = techResult.updatedCaption;
    metadata.warnings.push(...techResult.warnings);
    metadata.qualityScore *= techResult.qualityMultiplier;
  }

  // 3. Style Enhancement Rules
  if (rules.style.grammar || rules.style.seo || rules.style.lengthEnforce) {
    ({ caption, metadata } = enhanceStyle(caption, rules.style, preset, metadata));
  }

  // Final length enforcement
  if (rules.style.lengthEnforce && preset.maxLength) {
    caption = enforceLength(caption, preset.maxLength, rules.style.minLength || 10, metadata);
  }

  metadata.finalLength = caption.length;
  metadata.processingTimeMs = Math.round(performance.now() - startTime);

  // Calculate overall quality score (0-1)
  metadata.qualityScore = Math.max(0, Math.min(1, metadata.qualityScore));

  return { processedCaption: caption, metadata };
}

// Safety filters implementation
function applySafetyFilters(
  caption: string,
  rules: PostProcessingRules,
  metadata: ProcessingMetadata,
  imageMetadata: ImageMetadata
): { caption: string; metadata: ProcessingMetadata } {
  let processed = caption;
  const changes = { count: 0 };

  // Profanity filter
  if (rules.safety.filters.includes('profanity') && rules.safety.level !== 'none') {
    processed = filterProfanity(processed, rules.safety.replacements || {}, changes);
    if (changes.count > 0) metadata.filtersApplied.push('profanity');
  }

  // Violence filter
  if (rules.safety.filters.includes('violence')) {
    processed = filterViolence(processed, rules.safety.replacements || {}, changes);
    if (changes.count > 0) metadata.filtersApplied.push('violence');
  }

  // Explicit content filter
  if (rules.safety.filters.includes('explicit')) {
    processed = filterExplicit(processed, rules.safety.replacements || {}, changes);
    if (changes.count > 0) metadata.filtersApplied.push('explicit');
  }

  // Demographic blocking (flag rather than block, for awareness)
  if (rules.safety.filters.includes('demographic') && rules.safety.level === 'strict') {
    const demoMatches = checkDemographicReferences(processed);
    if (demoMatches.length > 0) {
      metadata.warnings.push(`Demographic references detected: ${demoMatches.slice(0, 3).join(', ')}`);
      metadata.qualityScore *= 0.8;
      // Neutralize if strict
      processed = neutralizeDemographics(processed);
      metadata.filtersApplied.push('demographic');
    }
  }

  // Bias mitigation
  if (rules.safety.filters.includes('bias')) {
    processed = mitigateBias(processed, changes);
    if (changes.count > 0) metadata.filtersApplied.push('bias');
  }

  metadata.changesMade += changes.count;
  return { caption: processed, metadata };
}

// Individual filter implementations
function filterProfanity(text: string, replacements: Record<string, string>, changes: { count: number }): string {
  let processed = text;
  const words = text.toLowerCase().split(/\s+/);
  words.forEach((word, index) => {
    const cleanWord = word.replace(/[^\w]/g, '');
    if (PROFANITY_LIST.includes(cleanWord)) {
      const replacement = replacements[cleanWord] || `${cleanWord[0]}***`;
      processed = processed.replace(new RegExp(`\\b${word}\\b`, 'gi'), replacement);
      changes.count++;
    }
  });
  return processed;
}

function filterViolence(text: string, replacements: Record<string, string>, changes: { count: number }): string {
  let processed = text;
  VIOLENCE_TERMS.forEach(term => {
    const regex = new RegExp(`\\b${term}\\b`, 'gi');
    if (regex.test(processed)) {
      const replacement = replacements[term] || `depict intense action`;
      processed = processed.replace(regex, replacement);
      changes.count++;
    }
  });
  return processed;
}

function filterExplicit(text: string, replacements: Record<string, string>, changes: { count: number }): string {
  let processed = text;
  EXPLICIT_TERMS.forEach(term => {
    const regex = new RegExp(`\\b${term}\\b`, 'gi');
    if (regex.test(processed)) {
      const replacement = replacements[term] || `artistic form`;
      processed = processed.replace(regex, replacement);
      changes.count++;
    }
  });
  return processed;
}

function checkDemographicReferences(text: string): string[] {
  const matches: string[] = [];
  DEMOGRAPHIC_PATTERNS.forEach(pattern => {
    const found = text.match(pattern);
    if (found) matches.push(...found.slice(0, 3)); // Limit to first 3
  });
  return [...new Set(matches)]; // Unique
}

function neutralizeDemographics(text: string): string {
  // Simple replacement for sensitive demographic terms
  return text
    .replace(/\bwoman\b/gi, 'person')
    .replace(/\bman\b/gi, 'person')
    .replace(/\bgirl\b/gi, 'individual')
    .replace(/\bboy\b/gi, 'individual')
    .replace(/\bfemale\b/gi, 'person')
    .replace(/\bmale\b/gi, 'person')
    .replace(/\byoung\b/gi, 'person')
    .replace(/\bold\b/gi, 'person')
    .replace(/\bfat\b/gi, 'person')
    .replace(/\bthin\b/gi, 'person')
    .replace(/\bbeautiful\b/gi, 'visually appealing')
    .replace(/\bugly\b/gi, 'visually distinct')
    .replace(/\bsexy\b/gi, 'stylish')
    .replace(/\bhot\b/gi, 'trendy');
}

function mitigateBias(text: string, changes: { count: number }): string {
  let processed = text;
  BIAS_TERMS.forEach(term => {
    const regex = new RegExp(`\\b${term}\\b`, 'gi');
    if (regex.test(processed)) {
      const neutral = term.includes('beautiful') || term.includes('gorgeous') || term.includes('stunning') 
        ? 'visually appealing' 
        : term.includes('ugly') || term.includes('hideous') || term.includes('horrible') 
        ? 'distinctive' 
        : 'notable';
      processed = processed.replace(regex, neutral);
      changes.count++;
    }
  });
  return processed;
}

// Technical analysis
function analyzeTechnicalQuality(
  metadata: ImageMetadata,
  caption: string,
  rules: PostProcessingRules['technical']
): { updatedCaption: string; warnings: string[]; qualityMultiplier: number } {
  const warnings: string[] = [];
  let multiplier = 1.0;
  let updatedCaption = caption;

  // Artifact detection
  if (rules.checks.includes('artifacts')) {
    if (metadata.format === 'jpeg' && metadata.fileSize < 50000) { // Heuristic for compression artifacts
      warnings.push('Possible compression artifacts detected due to small file size');
      updatedCaption += ' (may contain compression artifacts)';
      multiplier *= 0.9;
    }
    // Watermark detection (simple heuristic - check for common watermark patterns in caption if analyzed)
    if (caption.toLowerCase().includes('watermark') || caption.toLowerCase().includes('logo')) {
      warnings.push('Watermark or logo detected in image');
      updatedCaption += ' (contains watermark)';
    }
  }

  // Blur detection (based on metadata or prior analysis)
  if (rules.checks.includes('blur') && metadata.blurScore && metadata.blurScore > 0.5) {
    warnings.push('Image appears blurry');
    multiplier *= 0.8;
  }

  // Resolution warning
  if (rules.checks.includes('resolution')) {
    const [width, height] = metadata.dimensions?.split('x') || ['0', '0'];
    const res = parseInt(width) * parseInt(height);
    if (res < 500000) { // < 0.5MP
      warnings.push('Low resolution image');
      multiplier *= 0.85;
    }
  }

  // Noise levels (heuristic)
  if (rules.checks.includes('noise') && metadata.fileSize > 10 * 1024 * 1024) { // Very large file may indicate noise
    warnings.push('High noise levels possible');
    multiplier *= 0.9;
  }

  // Composition analysis (basic - could integrate with imageProcessor)
  if (rules.checks.includes('artifacts')) { // Reuse for composition
    // Placeholder: assume analysis from caption or metadata
    if (!caption.toLowerCase().includes('balanced') && !caption.toLowerCase().includes('composed')) {
      updatedCaption += ' (standard composition)';
    }
  }

  // Lighting conditions
  if (metadata.lighting && rules.checks.includes('artifacts')) { // Extend checks if needed
    if (metadata.lighting === 'overexposed' || metadata.lighting === 'underexposed') {
      warnings.push(`Lighting issue: ${metadata.lighting}`);
      multiplier *= 0.9;
    }
  }

  return { updatedCaption, warnings, qualityMultiplier: multiplier };
}

// Style enhancements
function enhanceStyle(
  caption: string,
  styleRules: PostProcessingRules['style'],
  preset: Partial<PresetConfig>,
  metadata: ProcessingMetadata
): { caption: string; metadata: ProcessingMetadata } {
  let processed = caption;

  // Grammar and style correction (basic regex-based)
  if (styleRules.grammar) {
    processed = basicGrammarCorrection(processed);
    metadata.filtersApplied.push('grammar');
  }

  // SEO optimization
  if (styleRules.seo) {
    processed = optimizeForSEO(processed, preset.name || '');
    metadata.filtersApplied.push('seo');
  }

  // Consistency enforcement (tone matching)
  if (styleRules.consistency.tone) {
    processed = enforceTone(processed, styleRules.consistency.tone, styleRules.consistency.brandVoice);
    metadata.filtersApplied.push('tone');
  }

  metadata.changesMade += countStyleChanges(caption, processed); // Simple diff
  return { caption: processed, metadata };
}

function basicGrammarCorrection(text: string): string {
  // Basic fixes: capitalization, punctuation, common errors
  let processed = text
    .replace(/\s+/g, ' ') // Multiple spaces
    .replace(/([.!?])\s*([a-z])/g, (match, p1, p2) => `${p1} ${p2.toUpperCase()}`) // Sentence case
    .replace(/([a-z])([A-Z])/g, (match, p1, p2) => `${p1} ${p2}`) // Word breaks
    .replace(/,\s*([a-z])/g, (match, p1) => `, ${p1.toUpperCase()}`); // After comma

  // Add period if missing
  if (!processed.match(/[.!?]$/)) {
    processed += '.';
  }

  return processed.trim();
}

function optimizeForSEO(caption: string, presetName: string): string {
  // Keyword placement: front-load important terms
  // Readability: shorter sentences, active voice
  // Assume preset name contains keywords
  const keywords = presetName.toLowerCase().split(' ').filter(k => k.length > 2);
  
  let processed = caption;
  keywords.forEach(keyword => {
    const regex = new RegExp(`\\b${keyword}\\b`, 'gi');
    if (!regex.test(processed)) {
      // Inject keyword naturally if missing (simple prepend)
      processed = `${keyword} ${processed}`.replace(/\b(?:a|an|the)\s+/, '');
    }
  });

  // Readability scoring (heuristic)
  const sentenceCount = (processed.match(/[.!?]+/g) || []).length;
  const wordCount = processed.split(/\s+/).length;
  if (wordCount / sentenceCount > 25) { // Long sentences
    // Split logic (basic)
    processed = processed.replace(/ because | since | as /gi, '. $&');
  }

  return processed;
}

function enforceTone(caption: string, tone: string, brandVoice?: string): string {
  let processed = caption;

  // Neutral/Professional: remove slang, formalize
  if (tone === 'professional') {
    processed = processed
      .replace(/\bawesome\b/gi, 'excellent')
      .replace(/\bcool\b/gi, 'effective')
      .replace(/\bgreat\b/gi, 'superior')
      .replace(/!/g, '.'); // Reduce excitement
  }

  // Casual: add contractions, friendly terms
  if (tone === 'casual') {
    processed = processed
      .replace(/ is /gi, "'s ")
      .replace(/ will /gi, "'ll ")
      .replace(/ does not /gi, "doesn't ")
      .replace(/\bexcellent\b/gi, 'great')
      .replace(/\bsuperior\b/gi, 'awesome');
  }

  // Descriptive: enhance adjectives
  if (tone === 'descriptive') {
    processed += ' with vivid detail.';
  }

  // Brand voice integration
  if (brandVoice) {
    processed = `${brandVoice} ${processed}`.trim();
  }

  return processed;
}

function countStyleChanges(original: string, processed: string): number {
  // Simple Levenshtein distance approximation
  return Math.abs(original.length - processed.length) + (original.match(/[!?.]/g)?.length || 0) - (processed.match(/[!?.]/g)?.length || 0);
}

// Length enforcement
function enforceLength(
  caption: string,
  maxLength: number,
  minLength: number,
  metadata: ProcessingMetadata
): string {
  let processed = caption;

  if (processed.length > maxLength) {
    // Truncate intelligently: keep first sentences
    const sentences = processed.split(/[.!?]+/).filter(s => s.trim());
    let truncated = '';
    for (const sentence of sentences) {
      if ((truncated + sentence + '.').length <= maxLength) {
        truncated += sentence + '. ';
      } else {
        break;
      }
    }
    processed = truncated.trim();
    if (processed.length < maxLength * 0.8) {
      metadata.warnings.push('Caption significantly truncated to meet length limit');
      metadata.qualityScore *= 0.9;
    }
  } else if (processed.length < minLength) {
    // Pad with generic descriptors (avoid repetition)
    const padding = ' This image features clear visual elements.';
    while (processed.length < minLength && processed.length + padding.length <= maxLength) {
      processed += padding;
    }
    if (processed.length < minLength) {
      metadata.warnings.push('Caption padded to meet minimum length');
    }
  }

  return processed;
}

// Default rules factory for presets
export function createDefaultPostProcessing(safetyLevel: 'strict' | 'moderate' | 'none' = 'strict'): PostProcessingRules {
  return {
    safety: {
      level: safetyLevel,
      filters: ['profanity', 'violence', 'explicit', 'demographic', 'bias'],
      replacements: {
        'fuck': 'f***', 'shit': 's***', 'kill': 'eliminate', 'sex': 'artistic form'
      }
    },
    technical: {
      enabled: true,
      checks: ['artifacts', 'blur', 'resolution', 'watermark', 'noise'],
      warnings: []
    },
    style: {
      grammar: true,
      seo: true,
      consistency: { tone: 'neutral' },
      lengthEnforce: true,
      maxLength: 300,
      minLength: 50
    }
  };
}

// Validation for rules
export function validatePostProcessingRules(rules: PostProcessingRules): boolean {
  if (!rules.safety.level || !['strict', 'moderate', 'none'].includes(rules.safety.level)) return false;
  if (rules.style.maxLength < 10 || rules.style.maxLength > 1000) return false;
  if (rules.technical.checks.length === 0 && rules.technical.enabled) return false;
  return true;
}