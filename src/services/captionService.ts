import { invoke } from '@tauri-apps/api/tauri';
import { generateText, GenerateRequest } from './modelService';
import { extractMetadata } from './imageProcessor';
import { processCaption, ProcessingMetadata, PostProcessingRules, createDefaultPostProcessing } from './postProcessor';
import { getDatabaseService } from './database';

// Full PresetConfig interface matching database schema
export interface PresetConfig {
  id: number | string; // DB id or UUIDv8-A for custom
  name: string;
  description: string;
  promptTemplate: string; // Jinja-style with {{var}} and {% if %}
  maxLength: number;
  temperature: number; // 0.1-1.0
  modelPreference: 'e2b' | 'e4b' | 'bundled' | 'auto';
  safetyLevel: 'strict' | 'moderate' | 'none';
  postProcessing: PostProcessingRules | string; // JSON or parsed
  isActive: boolean;
  isCustom: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
  // Advanced features
  chainingSteps?: Array<{
    step: 'analyze' | 'describe' | 'refine';
    template: string;
    temperature?: number;
  }>;
}

// Extended CaptionRequest with advanced options
export interface CaptionRequest {
  imageId: string; // UUIDv8-A
  imagePath: string;
  presetId?: number | string; // Specific preset ID
  presetName?: string; // Fallback to name
  userPrompt?: string; // Optional override
  batchMode?: boolean; // For batch processing flag
  abTest?: boolean; // For A/B testing
  chainPrompts?: boolean; // Enable prompt chaining
}

// AB Test Result
export interface ABTestResult {
  presetId: string;
  caption: string;
  score: number; // User or auto score 1-10
  processingTimeMs: number;
  userPreference?: boolean; // Which won
}

// Extended response with preset usage
export interface CaptionResponse {
  caption: string;
  confidence?: number;
  tokensUsed: number;
  processingTimeMs: number;
  modelVersion: string;
  lineage: string[]; // :DERIVED_FROM UUID chain
  presetId: number | string;
  postProcessingMetadata?: ProcessingMetadata;
  warnings?: string[];
  stepResults?: Array<{ step: string; output: string }>; // For chaining
}

// Error interface
export interface CaptionError {
  code: string;
  message: string;
  fallbackUsed?: boolean;
}

// Main generation function with advanced features
export async function generateCaption(request: CaptionRequest): Promise<{
  success: boolean;
  response?: CaptionResponse;
  error?: CaptionError;
}> {
  const startTime = performance.now();
  const { imageId, imagePath, presetId, presetName, userPrompt, chainPrompts = false, abTest = false } = request;
  
  let lineage: string[] = [imageId];
  let warnings: string[] = [];
  let preset: PresetConfig | null = null;

  try {
    // 1. Load image metadata
    const metadata = await extractMetadata(new File([], imagePath));
    if (!metadata) {
      throw new Error('Failed to extract image metadata');
    }

    // 2. Fetch preset from database
    if (presetId || presetName) {
      preset = await getPreset(presetId || presetName!);
      if (!preset || !preset.isActive) {
        throw new Error(`Preset "${presetId || presetName}" not found or inactive`);
      }
      lineage.push(`preset-${preset.id}`);
    } else {
      preset = await getDefaultPreset();
      warnings.push('No preset specified; using default');
    }

    // 3. Initial template rendering
    let renderedPrompt = renderTemplate(preset.promptTemplate, {
      ...metadata,
      filename: imagePath.split('/').pop()?.split('.')[0] || 'image',
      date: new Date().toLocaleDateString(),
      userPrompt: userPrompt || '',
      technical: buildTechnicalDetails(metadata),
      composition: analyzeComposition(metadata),
      watermark: metadata.watermark ? 'visible' : 'none', // For conditional logic
    });

    if (!renderedPrompt) {
      throw new Error('Template rendering failed: invalid syntax or missing variables');
    }

    let caption: string;
    let stepResults: Array<{ step: string; output: string }> = [];

    if (chainPrompts && preset.chainingSteps) {
      // Prompt chaining: multi-step generation
      caption = await executePromptChain(preset, renderedPrompt, metadata, lineage, warnings);
      stepResults = preset.chainingSteps.map((step, index) => ({
        step: step.step,
        output: caption, // Simplified; track per-step in full impl
      }));
    } else {
      // Single step generation
      caption = await executeSingleGeneration(preset, renderedPrompt, metadata, lineage, warnings);
    }

    // 4. Post-process using preset rules
    const postRules: PostProcessingRules = typeof preset.postProcessing === 'string' 
      ? JSON.parse(preset.postProcessing) 
      : preset.postProcessing || createDefaultPostProcessing(preset.safetyLevel);
    
    const { processedCaption, metadata: procMeta } = await processCaption(
      caption, 
      metadata, 
      postRules, 
      preset
    );

    caption = processedCaption;
    warnings.push(...(procMeta.warnings || []));

    // 5. Store preset usage analytics
    await logPresetUsage({
      presetId: preset.id,
      imageId,
      processingTimeMs: Math.round(performance.now() - startTime),
      qualityScore: procMeta.qualityScore || 1.0,
      abTest: abTest,
      chainSteps: stepResults.length,
    });

    const processingTime = Math.round(performance.now() - startTime);
    const tokensUsed = caption.split(/\s+/).length; // Simplified

    return {
      success: true,
      response: {
        caption,
        confidence: 0.85, // Stub
        tokensUsed,
        processingTimeMs: processingTime,
        modelVersion: 'gemma2-2b', // From generation
        lineage,
        presetId: preset.id,
        postProcessingMetadata: procMeta,
        stepResults,
        warnings: warnings.length > 0 ? warnings : undefined,
      },
    };

  } catch (error: any) {
    console.error(`Caption generation failed for ${imageId}:`, error);
    const fallbackCaption = generatePlaceholderCaption(request, { width: 0, height: 0 });
    
    if (preset) {
      await logPresetUsage({
        presetId: preset.id,
        imageId,
        processingTimeMs: Math.round(performance.now() - startTime),
        qualityScore: 0.5,
      }).catch(console.error);
    }

    return {
      success: false,
      error: { 
        code: 'GenerationError', 
        message: error.message || 'Failed to generate caption',
        fallbackUsed: true,
      },
      response: {
        caption: fallbackCaption,
        confidence: 0,
        tokensUsed: 0,
        processingTimeMs: Math.round(performance.now() - startTime),
        modelVersion: 'error-fallback',
        lineage,
        presetId: preset?.id || 'default',
        warnings: [`Generation error: ${error.message}; using fallback`],
      },
    };
  }
}

// Execute prompt chaining
async function executePromptChain(
  preset: PresetConfig, 
  initialPrompt: string, 
  metadata: any, 
  lineage: string[], 
  warnings: string[]
): Promise<string> {
  let currentOutput = '';
  
  for (const step of preset.chainingSteps || []) {
    let stepPrompt = step.template;
    
    // Inject previous output
    if (currentOutput) {
      stepPrompt = stepPrompt.replace('{{previous_output}}', currentOutput);
    }
    
    // Render step-specific template
    stepPrompt = renderTemplate(stepPrompt, {
      ...metadata,
      previous_output: currentOutput,
      initial_prompt: initialPrompt,
    });
    
    if (!stepPrompt) {
      warnings.push(`Chaining step "${step.step}" failed: invalid template`);
      continue;
    }
    
    const stepRequest: GenerateRequest = {
      model: selectModel(preset.modelPreference, metadata),
      prompt: stepPrompt,
      options: {
        temperature: step.temperature || preset.temperature,
        maxTokens: preset.maxLength / 4,
      },
    };
    
    const stepResult = await generateText(stepRequest);
    currentOutput = stepResult.response.response.trim() || currentOutput;
    
    lineage.push(`chain-step-${step.step}`);
    
    if (step.step === 'refine') break; // Final step
  }
  
  return currentOutput;
}

// Single step generation (existing logic simplified)
async function executeSingleGeneration(
  preset: PresetConfig, 
  renderedPrompt: string, 
  metadata: any, 
  lineage: string[], 
  warnings: string[]
): Promise<string> {
  const modelName = selectModel(preset.modelPreference, metadata);
  const genRequest: GenerateRequest = {
    model: modelName,
    prompt: renderedPrompt,
    options: {
      temperature: preset.temperature,
      maxTokens: preset.maxLength / 4,
    },
  };

  const genResult = await generateText(genRequest);
  return genResult.response.response.trim() || generatePlaceholderCaption({ imageId: '', imagePath: '' }, metadata);
}

// Enhanced template rendering with conditional logic
function renderTemplate(template: string, variables: Record<string, any>): string | null {
  let rendered = template;

  // 1. Validate basic syntax
  const openBraces = (template.match(/{{/g) || []).length;
  const closeBraces = (template.match(/}}/g) || []).length;
  if (openBraces !== closeBraces) {
    console.warn('Template syntax error: unmatched braces');
    return null;
  }

  // 2. Handle conditional logic {% if %} {% endif %}
  rendered = processConditionals(rendered, variables);

  // 3. Replace variables
  const varMap: Record<string, string> = {
    '{{image_description}}': variables.image_description || 'an image',
    '{{filename}}': variables.filename || 'image',
    '{{dimensions}}': variables.dimensions || 'unknown',
    '{{date}}': variables.date || new Date().toLocaleDateString(),
    '{{technical}}': variables.technical || 'standard technical details',
    '{{composition}}': variables.composition || 'balanced composition',
    '{{userPrompt}}': variables.userPrompt || '',
    '{{previous_output}}': variables.previous_output || '',
    '{{initial_prompt}}': variables.initial_prompt || '',
  };

  for (const [placeholder, value] of Object.entries(varMap)) {
    const regex = new RegExp(escapeRegExp(placeholder), 'g');
    rendered = rendered.replace(regex, value);
  }

  // 4. Clean up remaining variables
  const remaining = rendered.match(/\{\{[^}]+\}\}/g);
  if (remaining) {
    console.warn('Unresolved template variables:', remaining);
    rendered = rendered.replace(/\{\{[^}]+\}\}/g, '');
  }

  return rendered.trim() || null;
}

// Process conditional logic in templates
function processConditionals(template: string, variables: Record<string, any>): string {
  let processed = template;
  
  // Simple conditionals: {% if var %}content{% endif %}
  const conditionalRegex = /\{\%\s*if\s+([^%]+)\s*\%\}(.*?)\{\%\s*endif\s*\%\}/gs;
  
  return processed.replace(conditionalRegex, (match, condition, content) => {
    // Parse condition (simplified: var == 'value' or just var)
    const trimmedCondition = condition.trim();
    const parts = trimmedCondition.split('==').map(p => p.trim().replace(/['"]/g, ''));
    
    let conditionMet = false;
    
    if (parts.length === 1) {
      // Simple variable existence: {% if watermark %}
      conditionMet = !!variables[parts[0]];
    } else if (parts.length === 2) {
      // Variable comparison: {% if watermark == 'visible' %}
      conditionMet = variables[parts[0]] === parts[1];
    }
    
    return conditionMet ? content.trim() : '';
  });
}

// A/B Testing function
export async function runABTest(
  imageId: string,
  imagePath: string,
  presetIds: (number | string)[],
  userPrompt?: string
): Promise<ABTestResult[]> {
  const results: ABTestResult[] = [];
  const metadata = await extractMetadata(new File([], imagePath));

  for (const presetId of presetIds) {
    const request: CaptionRequest = {
      imageId,
      imagePath,
      presetId,
      userPrompt,
      abTest: true,
    };

    const result = await generateCaption(request);
    if (result.success && result.response) {
      // Auto-score based on length, processing time, and basic quality heuristics
      const score = calculateABScore(result.response.caption, result.response.processingTimeMs);
      
      results.push({
        presetId: result.response.presetId.toString(),
        caption: result.response.caption,
        score,
        processingTimeMs: result.response.processingTimeMs,
      });
    }
  }

  // Sort by score for display
  return results.sort((a, b) => b.score - a.score);
}

// Calculate A/B test score (1-10)
function calculateABScore(caption: string, processingTimeMs: number): number {
  let score = 5; // Base
  
  // Length scoring (optimal 50-300 chars)
  const length = caption.length;
  if (length >= 50 && length <= 300) {
    score += 2;
  } else if (length < 20 || length > 500) {
    score -= 1;
  }
  
  // Processing time (faster is better, under 5000ms)
  if (processingTimeMs < 2000) {
    score += 1;
  } else if (processingTimeMs > 10000) {
    score -= 1;
  }
  
  // Basic readability (sentence variety)
  const sentences = caption.split(/[.!?]+/).filter(s => s.trim().length > 0);
  const words = caption.split(/\s+/).length;
  if (sentences.length > 1 && words / sentences.length < 25) {
    score += 1;
  }
  
  // Keyword density (simple)
  const keywords = ['image', 'photo', 'picture', 'scene', 'subject'];
  const keywordCount = keywords.filter(kw => caption.toLowerCase().includes(kw)).length;
  if (keywordCount >= 2) {
    score += 1;
  }
  
  return Math.max(1, Math.min(10, Math.round(score)));
}

// Existing functions (model selection, logging, etc.) remain the same...
function selectModel(preference: PresetConfig['modelPreference'], metadata: any): string {
  switch (preference) {
    case 'e2b': return 'gemma2-2b-e2b';
    case 'e4b': return 'gemma2-2b-e4b';
    case 'bundled': return 'gemma2-2b.onnx';
    case 'auto':
    default: return metadata.width * metadata.height > 2000000 ? 'bundled' : 'gemma2-2b-e2b';
  }
}

async function logPresetUsage(usage: {
  presetId: number | string;
  imageId: string;
  processingTimeMs: number;
  qualityScore: number;
  abTest?: boolean;
  chainSteps?: number;
}): Promise<void> {
  try {
    await invoke('log_preset_usage', {
      presetId: usage.presetId,
      imageId: usage.imageId,
      processingTimeMs: usage.processingTimeMs,
      qualityScore: usage.qualityScore,
      abTest: usage.abTest || false,
      chainSteps: usage.chainSteps || 0,
    });
  } catch (error) {
    console.error('Failed to log preset usage:', error);
  }
}

async function getPreset(idOrName: number | string): Promise<PresetConfig | null> {
  try {
    const db = getDatabaseService();
    const preset = await db.getPresetByIdOrName(idOrName);
    
    if (!preset) {
      console.warn(`Preset "${idOrName}" not found`);
      return null;
    }

    return {
      id: preset.id,
      name: preset.name,
      description: preset.description || '',
      promptTemplate: preset.prompt_template || '',
      maxLength: preset.max_length || 125,
      temperature: preset.temperature || 0.7,
      modelPreference: (preset.model_preference as any) || 'auto',
      safetyLevel: (preset.safety_level as any) || 'strict',
      postProcessing: preset.post_processing ? JSON.parse(preset.post_processing) : createDefaultPostProcessing(),
      isActive: preset.is_active !== 0,
      isCustom: preset.is_custom !== 0,
      version: preset.version || 1,
      createdAt: preset.created_at,
      updatedAt: preset.updated_at,
      chainingSteps: preset.chaining_steps ? JSON.parse(preset.chaining_steps) : undefined,
    };
  } catch (error) {
    console.error(`Failed to fetch preset "${idOrName}":`, error);
    return null;
  }
}

async function getDefaultPreset(): Promise<PresetConfig> {
  const db = getDatabaseService();
  const defaultPreset = await db.getPresetByName('Alt-text short');
  if (defaultPreset) {
    return getPreset('Alt-text short') as Promise<PresetConfig>;
  }
  return {
    id: 'default',
    name: 'Default',
    description: 'Fallback preset',
    promptTemplate: 'Describe this {{image_description}} image.',
    maxLength: 125,
    temperature: 0.7,
    modelPreference: 'auto',
    safetyLevel: 'strict',
    postProcessing: createDefaultPostProcessing(),
    isActive: true,
    isCustom: false,
    version: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    chainingSteps: undefined,
  };
}

function generatePlaceholderCaption(request: CaptionRequest, metadata: any): string {
  const { imagePath } = request;
  const filename = imagePath.split('/').pop()?.split('.')[0] || 'image';
  const date = new Date().toLocaleDateString();
  const { width = 0, height = 0 } = metadata;
  
  return `[${request.presetId || 'default'}] ${filename} - ${width}x${height} image imported on ${date}`;
}

function buildTechnicalDetails(metadata: any): string {
  return `${metadata.format || 'unknown'} format, ${metadata.width || 0}x${metadata.height || 0} dimensions, ${metadata.fileSize ? Math.round(metadata.fileSize / 1024) + 'KB' : 'unknown size'}`;
}

function analyzeComposition(metadata: any): string {
  const aspect = metadata.width > metadata.height ? 'landscape' : 'portrait';
  return `${aspect} composition with standard balance`;
}

function escapeRegExp(string: string): string {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Batch processing and AB testing remain the same...
export async function generateBatchCaptions(
  imageId: string,
  imagePath: string,
  presetIds: (number | string)[],
  userPrompt?: string
): Promise<CaptionResponse[]> {
  const results: CaptionResponse[] = [];
  const metadata = await extractMetadata(new File([], imagePath));

  for (const presetId of presetIds) {
    const request: CaptionRequest = {
      imageId,
      imagePath,
      presetId,
      userPrompt,
      batchMode: true,
    };

    const result = await generateCaption(request);
    if (result.success && result.response) {
      results.push(result.response);
    } else {
      results.push({
        caption: generatePlaceholderCaption(request, metadata),
        confidence: 0,
        tokensUsed: 0,
        processingTimeMs: 0,
        modelVersion: 'batch-error',
        lineage: [imageId],
        presetId,
        warnings: [result.error?.message || 'Batch processing error'],
      });
    }
  }

  return results;
}

export async function runABTest(
  imageId: string,
  imagePath: string,
  presetIds: (number | string)[],
  userPrompt?: string
): Promise<ABTestResult[]> {
  const results: ABTestResult[] = [];
  const metadata = await extractMetadata(new File([], imagePath));

  for (const presetId of presetIds) {
    const request: CaptionRequest = {
      imageId,
      imagePath,
      presetId,
      userPrompt,
      abTest: true,
    };

    const result = await generateCaption(request);
    if (result.success && result.response) {
      const score = calculateABScore(result.response.caption, result.response.processingTimeMs);
      
      results.push({
        presetId: result.response.presetId.toString(),
        caption: result.response.caption,
        score,
        processingTimeMs: result.response.processingTimeMs,
      });
    }
  }

  return results.sort((a, b) => b.score - a.score);
}

function calculateABScore(caption: string, processingTimeMs: number): number {
  let score = 5;
  
  const length = caption.length;
  if (length >= 50 && length <= 300) score += 2;
  else if (length < 20 || length > 500) score -= 1;
  
  if (processingTimeMs < 2000) score += 1;
  else if (processingTimeMs > 10000) score -= 1;
  
  const sentences = caption.split(/[.!?]+/).filter(s => s.trim().length > 0);
  const words = caption.split(/\s+/).length;
  if (sentences.length > 1 && words / sentences.length < 25) score += 1;
  
  const keywords = ['image', 'photo', 'picture', 'scene', 'subject'];
  const keywordCount = keywords.filter(kw => caption.toLowerCase().includes(kw)).length;
  if (keywordCount >= 2) score += 1;
  
  return Math.max(1, Math.min(10, Math.round(score)));
}