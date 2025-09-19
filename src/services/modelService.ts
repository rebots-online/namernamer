/**
 * Model Service for Ollama Integration
// Enhanced error handling and fallback configuration
export const MODEL_CONFIG = {
  baseUrl: `http://localhost:${DEFAULT_PORT}`,
  timeoutMs: 10000,
  maxRetries: 3,
  fallbackMessages: {
    notInstalled: 'Ollama is not installed or running. Please download from https://ollama.ai and start with "ollama serve" on port 11434.',
    modelNotFound: 'Model not available locally. Use pullModel() to download or check Ollama status.',
    networkError: 'Connection to Ollama failed. Ensure Ollama is running and accessible on localhost:11434.',
    timeout: 'Ollama request timed out. Check server load or network connectivity.',
    unknown: 'An unexpected error occurred with Ollama integration.',
  },
} as const;

interface RetryConfig {
  maxRetries: number;
  timeoutMs: number;
  delayMs?: number;
}
 * Handles Gemma model management and API interactions
 * UUIDv8-A for service entity: 018f9d8a-1234-5678-9abc-def012345678 (conceptual; generate real on persistence)
 * :DERIVED_FROM queue_manager.rs ImageRecord processing pipeline
 */

import { invoke } from '@tauri-apps/api/tauri';

// Interfaces
export interface ModelInfo {
  name: string;
  model: string;
  size: number; // in MB
  digest: string;
  details: {
    family: string;
    family: string;
    parameter_size: string;
    quantization_level: number;
    license: string;
    modalities: string[]; // e.g., ['text', 'vision']
  };
  expires_at?: string;
  license?: string;
  modelfile?: string;
  parameters?: string;
  template?: string;
  system?: string;
  total_size?: number;
}

export interface PullProgress {
  total: number;
  completed: number;
  status: string;
  digest?: string;
}

export interface OllamaError {
  error: string;
  message: string;
  code?: number;
}

// Constants
const OLLAMA_BASE_URL = 'http://localhost:11434';
const DEFAULT_PORT = 11434;
const GEMMA_MODELS = {
  e2b: 'gemma2:2b', // Placeholder for Gemma 3n:e2b multimodal
  e4b: 'gemma2:9b', // Placeholder for Gemma 3n:e4b multimodal
};

// Core Functions

/**
 * Check if Ollama is available and model exists locally
 */
export async function checkModelAvailability(modelName: string): Promise<{ available: boolean; error?: OllamaError }> {
  try {
    const result = await executeOllamaRequest<{ license?: string; modelfile?: string }>(
    '/api/show',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: modelName }),
    }
  );

  if (result.error) {
    if (result.error.code === 404) {
      return { available: false };
    }
    // Graceful fallback
    console.warn('Model availability check failed:', result.error.message);
    return { 
      available: false, 
      error: result.error 
    };
  }

  return { available: true };
}

/**
 * Pull/download a model from Ollama registry with progress tracking
 */
export async function pullModel(modelName: string, onProgress?: (progress: PullProgress) => void): Promise<{ success: boolean; error?: OllamaError }> {
  try {
    // Try SSE streaming for real-time progress (Ollama /api/pull supports streaming)
    const pullUrl = `${MODEL_CONFIG.baseUrl}/api/pull/${modelName}`;
    let pullResponse: Response | null = null;
    let eventSource: EventSource | null = null;
    const startTime = Date.now();
    const maxWait = 300000; // 5 minutes

    // First, initiate the pull request
    pullResponse = await fetch(pullUrl, { method: 'POST' });
    
    if (!pullResponse.ok) {
      const error = await pullResponse.json() as OllamaError;
      return { success: false, error };
    }

    // Attempt SSE for progress (if browser supports EventSource)
    if (typeof EventSource !== 'undefined') {
      eventSource = new EventSource(pullUrl.replace('/pull/', '/pull/stream/') || pullUrl);
      
      eventSource.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (onProgress && data.status) {
            onProgress({
              total: data.total || 100,
              completed: data.completed || 0,
              status: data.status || 'Downloading...',
              digest: data.digest,
            });
          }
          if (data.status === 'success' || data.done) {
            eventSource?.close();
          }
        } catch (parseError) {
          console.warn('Failed to parse pull progress:', parseError);
        }
      };

      eventSource.onerror = (error) => {
        console.warn('SSE progress stream error, falling back to polling:', error);
        eventSource?.close();
      };
    }

    // Fallback polling with executeOllamaRequest
    while (Date.now() - startTime < maxWait) {
      const availability = await checkModelAvailability(modelName);
      if (availability.available) {
        eventSource?.close();
        return { success: true };
      }
      
      // Enhanced progress simulation during polling
      if (onProgress && !eventSource) {
        const elapsed = Date.now() - startTime;
        const progress = Math.min(100, (elapsed / maxWait) * 100);
        onProgress({
          total: 100,
          completed: progress,
          status: `Downloading... (${Math.round(progress)}%)`,
        });
      }

      await new Promise(resolve => setTimeout(resolve, 3000)); // Poll every 3s
    }

    eventSource?.close();
    return { 
      success: false, 
      error: { error: 'Timeout', message: MODEL_CONFIG.fallbackMessages.timeout } 
    };
  } catch (error) {
    console.error('Model pull failed:', error);
    return { 
      success: false, 
      error: { 
        error: 'NetworkError', 
        message: MODEL_CONFIG.fallbackMessages.networkError 
      } 
    };
  }
}

/**
 * List all available models installed via Ollama
 */
export async function listAvailableModels(): Promise<ModelInfo[]> {
  try {
    const result = await executeOllamaRequest<{ models: ModelInfo[] }>('/api/tags', { method: 'GET' });

  if (result.error) {
// Bundled Model Fallback with ONNX Runtime Web (Step 3a)
// Requires: npm install onnxruntime-web uuid
import * as ort from 'onnxruntime-web';
import { v8 as uuidv8 } from 'uuid';

export interface BundledModelConfig {
  path: string;
  tokenizerPath?: string;
  maxTokens: number;
  temperature: number;
  vocabSize: number;
}

export interface BundledGenerateRequest {
  prompt: string;
  maxTokens?: number;
  temperature?: number;
  onStream?: (chunk: { token: string; full: string; done: boolean }) => void;
}

interface ONNXSession {
  session: ort.InferenceSession;
  tokenizer: any; // HuggingFace tokenizer or simple BPE
  vocab: Map<number, string>;
  vocabSize: number;
  eosToken: number;
}

let bundledSession: ONNXSession | null = null;
const BUNDLED_MODEL_PATH = '/models/gemma2-2b.onnx';
const BUNDLED_CONFIG: BundledModelConfig = {
  path: BUNDLED_MODEL_PATH,
  maxTokens: 100,
  temperature: 0.7,
  vocabSize: 256000, // Gemma vocab size
};

/**
 * Check if bundled model is loaded and ready
 */
export function isBundledModelLoaded(): boolean {
  return bundledSession !== null;
}

/**
 * Load bundled ONNX model for offline inference (local-first fallback)
 */
export async function loadBundledModel(progressCallback?: (progress: number) => void): Promise<{ success: boolean; error?: string }> {
  if (bundledSession) return { success: true };

  try {
    console.log('Loading bundled Gemma 2B ONNX model for offline fallback...');
    
    // Step 1: Configure ONNX Runtime Web (WebAssembly backend for browser)
    ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.18.0/dist/';
    ort.env.logLevel = 'error'; // Reduce verbosity
    
    // Step 2: Load model with progress (simulated for demo)
    if (progressCallback) progressCallback(10);
    
    const sessionOptions: ort.SessionOptions = {
      executionProviders: ['wasm'], // WebAssembly for broad compatibility
      graphOptimizationLevel: 'all',
      enableCpuMemArena: true,
      enableMemPattern: true,
      interOpNumThreads: navigator.hardwareConcurrency || 4,
      intraOpNumThreads: 1,
    };

    if (progressCallback) progressCallback(30);
    
    // Load ONNX model session
    const session = await ort.InferenceSession.create(BUNDLED_MODEL_PATH, sessionOptions);
    
    if (progressCallback) progressCallback(60);
    
    // Step 3: Initialize tokenizer (simple vocab mapping for demo)
    // In production: Load proper Gemma tokenizer.json via fetch
    const tokenizer = await initBundledTokenizer();
    
    bundledSession = {
      session,
      tokenizer,
      vocab: new Map(Object.entries(tokenizer.vocab)),
      vocabSize: BUNDLED_CONFIG.vocabSize,
      eosToken: tokenizer.eos_token_id || 2,
    };
    
    if (progressCallback) progressCallback(100);
    
    console.log('Bundled model loaded successfully:', {
      modelPath: BUNDLED_MODEL_PATH,
      vocabSize: bundledSession.vocabSize,
      executionProvider: 'wasm',
    });
    
    return { success: true };
    
  } catch (error: any) {
    console.error('Failed to load bundled model:', error);
    bundledSession = null;
    
    const errorMsg = error.message || 'Unknown error loading ONNX model';
    return { 
      success: false, 
      error: errorMsg 
    };
  }
}

/**
 * Generate text using bundled ONNX model (offline fallback)
 */
export async function generateWithBundled(
  request: BundledGenerateRequest
): Promise<{ success: boolean; response: string; tokensUsed: number; error?: string }> {
  if (!bundledSession) {
    const loadResult = await loadBundledModel();
    if (!loadResult.success) {
      return { 
        success: false, 
        response: '', 
        tokensUsed: 0, 
        error: loadResult.error || 'Model not loaded' 
      };
    }
  }

  try {
    const { prompt, maxTokens = BUNDLED_CONFIG.maxTokens, temperature = BUNDLED_CONFIG.temperature, onStream } = request;
    
    console.log(`Generating with bundled model: "${prompt.substring(0, 50)}..."`);
    
    // Step 1: Tokenize input
    const inputIds = bundledSession.tokenizer.encode(prompt, { add_special_tokens: true });
    let generatedTokens = [...inputIds];
    let fullText = prompt;
    let tokensUsed = 0;
    
    const startTime = performance.now();

export async function generateText(
  request: GenerateRequest,
  onStream?: (partial: { chunk: string; full: string; done: boolean }) => void,
  allowBundled: boolean = true
): Promise<{ success: boolean; response?: GenerateResponse; error?: OllamaError }> {
  // Seamless switch to bundled model if Ollama unavailable (Step 3b)
  if (!await isOllamaRunning() && allowBundled) {
    console.log('Ollama unavailable, switching to bundled model fallback...');
    
    // Load bundled model if not already loaded
    if (!isBundledModelLoaded()) {
      const loadResult = await loadBundledModel((progress) => {
        console.log(`Bundled model loading: ${progress}%`);
      });
      
      if (!loadResult.success) {
        console.error('Bundled model load failed:', loadResult.error);
        return {
          success: false,
          error: {
            error: 'FallbackUnavailable',
            message: `Both Ollama and bundled model unavailable: ${loadResult.error}`,
          },
        };
      }
    }

    // Use bundled generation
    const bundledRequest: BundledGenerateRequest = {
      prompt: request.prompt,
      maxTokens: request.options?.maxTokens,
      temperature: request.options?.temperature,
      onStream: (bundledChunk) => {
        if (onStream) {
          onStream({
            chunk: bundledChunk.token,
            full: bundledChunk.full,
            done: bundledChunk.done,
          });
        }
      },
    };

    const bundledResult = await generateWithBundled(bundledRequest);
    
    if (!bundledResult.success) {
      return {
        success: false,
        error: {
          error: 'BundledGenerationError',
          message: bundledResult.error || 'Bundled model inference failed',
        },
      };
    }

    // Adapt bundled response to GenerateResponse format
    const totalDuration = bundledResult.tokensUsed * 50; // Estimated ~50ms/token
    const response: GenerateResponse = {
      response: bundledResult.response,
      done: true,
      totalDuration,
      loadDuration: 0,
      promptEvalCount: 0,
      evalCount: bundledResult.tokensUsed,
    };

    return { success: true, response };
  }

  // Original Ollama logic (when available or bundled disabled)
  return new Promise((resolve, reject) => {
    try {
      const url = `${MODEL_CONFIG.baseUrl}/api/generate`;
      const controller
    
    // Step 2: Autoregressive generation loop
    for (let step = 0; step < maxTokens; step++) {
      // Prepare input tensor for ONNX
      const inputTensor = new ort.Tensor('int32', generatedTokens, [1, generatedTokens.length]);
      
      // Run inference (simplified: in production, use proper input names from model)
      const feeds: Record<string, ort.Tensor> = {
        'input_ids': inputTensor,
        'attention_mask': new ort.Tensor('int32', new Array(generatedTokens.length).fill(1), [1, generatedTokens.length]),
        'position_ids': createPositionIds(generatedTokens.length),
      };
      
      const results = await bundledSession.session.run(feeds);
      const logits = results.logits.data as Float32Array;
      
      // Sample next token (top-k with temperature)
      const nextTokenId = sampleToken(logits.slice(-bundledSession.vocabSize), temperature);
      
      if (nextTokenId === bundledSession.eosToken) {
        break; // End of sequence
      }
      
      generatedTokens.push(nextTokenId);
      const tokenText = bundledSession.vocab.get(nextTokenId) || '[UNK]';
      fullText += tokenText;
      tokensUsed++;
      
      // Stream token if callback provided
      if (onStream) {
        onStream({ 
          token: tokenText, 
          full: fullText, 
          done: nextTokenId === bundledSession.eosToken 
        });
      }
      
      if (nextTokenId === bundledSession.eosToken) break;
    }
    
    const processingTime = performance.now() - startTime;
    console.log(`Bundled generation complete: ${tokensUsed} tokens in ${processingTime.toFixed(2)}ms`);
    
    return {
      success: true,
      response: fullText.trim(),
      tokensUsed,
    };
    
  } catch (error: any) {
    console.error('Bundled generation failed:', error);
    return {
      success: false,
      response: '',
      tokensUsed: 0,
      error: error.message || 'Inference error',
    };
  }
}

/**
 * Initialize bundled tokenizer (stub - production uses HF transformers)
 */
async function initBundledTokenizer(): Promise<any> {
  // Simple vocab for demo (production: fetch tokenizer.json)
  const vocab = {
    0: '<pad>',
    1: '<unk>',
    2: '<eos>',
    101: 'the',
    1996: 'cat',
    2003: 'sat',
    2017: 'on',
    1996: 'mat',
    // ... in production: full 256k Gemma vocab
  };
  
  return {
    vocab,
    eos_token_id: 2,
    pad_token_id: 0,
    unk_token_id: 1,
    
    encode: (text: string, options?: { add_special_tokens?: boolean }) => {
      // Simple whitespace tokenizer for demo
      const tokens = text.toLowerCase().trim().split(/\s+/).map(word => {
        const tokenId = Object.keys(vocab).find(id => vocab[id as any] === word);
        return parseInt(tokenId || '1'); // 1 = <unk>
      });
      
      if (options?.add_special_tokens) {
        tokens.unshift(101); // BOS
        tokens.push(2); // EOS
      }
      
      return tokens;
    },
    
    decode: (tokenIds: number[]) => {
      return tokenIds.map(id => vocab[id] || '<unk>').join(' ');
    },
  };
}

/**
 * Create position IDs tensor for transformer input
 */
function createPositionIds(seqLen: number): ort.Tensor {
  const positions = new Int32Array(seqLen);
  for (let i = 0; i < seqLen; i++) {
    positions[i] = i;
  }
  return new ort.Tensor('int32', positions, [1, seqLen]);
}

/**
 * Sample next token from logits (top-k sampling with temperature)
 */
function sampleToken(logits: Float32Array, temperature: number): number {
  // Normalize logits with temperature
  const maxLogit = Math.max(...logits);
  const probs = logits.map(l => Math.exp((l - maxLogit) / temperature));
  const sum = probs.reduce((a, b) => a + b, 0);
  const normalized = probs.map(p => p / sum);
  
  // Simple sampling (production: use proper multinomial)
  let r = Math.random();
  let cumulative = 0;
  for (let i = 0; i < normalized.length; i++) {
    cumulative += normalized[i];
    if (r <= cumulative) {
      return i;
    }
  }
  
  return 1; // <unk> fallback
}

/**
 * Unload bundled model to free memory
 */
export function unloadBundledModel(): void {
  bundledSession = null;
  ort.env.clearCache?.();
  console.log('Bundled model unloaded');
}

// Update getRecommendedModel to prefer bundled fallback
export async function getRecommendedModel(allowBundled = true): Promise<string> {
  // First check Ollama
  if (await isOllamaRunning()) {
    const models = await listAvailableModels();
    const gemmaAvailable = models.find(m => m.name.includes('gemma'));
    if (gemmaAvailable) return gemmaAvailable.name;
    
    // Pull if not available
    const pullResult = await pullModel(GEMMA_MODELS.e2b);
    if (pullResult.success) return GEMMA_MODELS.e2b;
  }
  
  // Fallback to bundled
  if (allowBundled) {
    const loadResult = await loadBundledModel();
    if (loadResult.success) {
      return 'gemma2-2b-bundled-onnx';
    }
  }
  
  return GEMMA_MODELS.e2b; // Last resort
}
    console.warn('Failed to list models:', result.error.message);
    // Graceful fallback: return empty array with warning
    if (result.error.message.includes('not installed') || result.error.message.includes('NetworkError')) {
      console.info(MODEL_CONFIG.fallbackMessages.notInstalled);
    }
    return [];
  }

  return result.data?.models || [];
}

/**
 * Get detailed information about a specific model
 */
export async function getModelInfo(modelName: string): Promise<ModelInfo | null> {
  try {
    const result = await executeOllamaRequest<ModelInfo>('/api/show', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: modelName }),
    });

  if (result.error) {
    console.warn(`Failed to get model info for ${modelName}:`, result.error.message);
    // Graceful fallback: return null with logged warning for user notification
    return null;
  }

  const data = result.data;
  return {
    ...data,
    modalities: data?.details?.modalities || ['text'], // Default to text if not multimodal
  } as ModelInfo | null;
}

/**
 * Check if Ollama server is running
 */
export async function isOllamaRunning(): Promise<boolean> {
  try {
    const response = await fetch(`${OLLAMA_BASE_URL}/api/tags`, { method: 'GET' });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Get recommended model based on hardware (stub for Step 5)
 */
export function getRecommendedModel(): string {
  // TODO: Integrate hardware detection in Step 5
  return GEMMA_MODELS.e2b; // Default to smaller model
}

// Export types for external use
export type { PullProgress, OllamaError };
      const response = await fetch(`${MODEL_CONFIG.baseUrl}${endpoint}`, {
        ...options,
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (response.ok) {
        const data = await response.json() as T;
        return { data, error: undefined, retryCount };
      }

      // Handle HTTP errors
      const errorData = await response.json().catch(() => ({})) as Partial<OllamaError>;
      lastError = {
        error: `HTTP ${response.status}`,
        message: errorData.message || `Server returned ${response.status}`,
        code: response.status,
      };

    } catch (error: any) {
      // Categorize errors
      if (error.name === 'AbortError') {
        lastError = {
          error: 'Timeout',
          message: MODEL_CONFIG.fallbackMessages.timeout,
          code: 408,
        };
      } else if (error.name === 'TypeError' && error.message.includes('fetch')) {
        lastError = {
          error: 'NetworkError',
          message: MODEL_CONFIG.fallbackMessages.networkError,
          code: 0,
        };
      } else {
        lastError = {
          error: 'UnknownError',
          message: error.message || MODEL_CONFIG.fallbackMessages.unknown,
        };
      }
    }

    retryCount++;
    if (retryCount <= retryConfig.maxRetries && lastError && lastError.code !== 404) {
      // Exponential backoff
      const delay = retryConfig.delayMs ? retryConfig.delayMs * retryCount : 1000 * Math.pow(2, retryCount);
      console.warn(`Retrying Ollama request (${retryCount}/${retryConfig.maxRetries}) in ${delay}ms:`, lastError);
      await new Promise(resolve => setTimeout(resolve, delay));
    } else {
      console.error(`Ollama request failed after ${retryCount} retries:`, lastError);
      return { data: undefined, error: lastError, retryCount };
    }
  }

  return { data: undefined, error: lastError, retryCount };
}

/**
 * Generate text using Ollama model (stub for caption generation)
 * Note: Gemma2 is text-only; for multimodal (image+text), use Llava or similar vision models
 * Full implementation in captionService with image base64 support
 */
export interface GenerateRequest {
  model: string;
  prompt: string;
  stream?: boolean;
  options?: {
    temperature?: number;
    maxTokens?: number;
    topP?: number;
  };
}

export interface GenerateResponse {
  response: string;
  done: boolean;
  context?: number[];
  totalDuration?: number;
  loadDuration?: number;
  promptEvalCount?: number;
  evalCount?: number;
}

export async function generateText(
  request: GenerateRequest,
  onStream?: (partial: { chunk: string; full: string; done: boolean }) => void
): Promise<{ success: boolean; response?: GenerateResponse; error?: OllamaError }> {
  return new Promise((resolve, reject) => {
    try {
      if (!await isOllamaRunning()) {
        resolve({
          success: false,
          error: {
            error: 'OllamaUnavailable',
            message: MODEL_CONFIG.fallbackMessages.notInstalled,
          },
        });
        return;
      }

      const url = `${MODEL_CONFIG.baseUrl}/api/generate`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), MODEL_CONFIG.timeoutMs * 2); // Longer for streaming

      const fetchOptions: RequestInit = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: request.model,
          prompt: request.prompt,
          stream: true, // Always stream for real-time
          options: {
            ...request.options,
            temperature: request.options?.temperature || 0.7,
            num_predict: request.options?.maxTokens || 512,
          },
        }),
        signal: controller.signal,
      };

      let fullResponse = '';
      let done = false;
      const startTime = Date.now();

      if (typeof EventSource !== 'undefined' && request.stream !== false) {
        // Use EventSource for SSE streaming
        const eventSource = new EventSource(url, { withCredentials: false });

        eventSource.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data);
            
            if (data.response) {
              fullResponse += data.response;
              if (onStream) {
                onStream({ chunk: data.response, full: fullResponse, done: false });
              }
            }

            if (data.done) {
              done = true;
              eventSource.close();
              clearTimeout(timeoutId);

              const totalDuration = Date.now() - startTime;
              const response: GenerateResponse = {
                response: fullResponse.trim(),
                done: true,
                totalDuration,
                loadDuration: data.load_duration || 0,
                promptEvalCount: data.prompt_eval_count || 0,
                evalCount: data.eval_count || fullResponse.split(/\s+/).length,
              };

              resolve({ success: true, response });
            }
          } catch (parseError) {
            console.warn('Failed to parse streaming response:', parseError, event.data);
          }
        };

        eventSource.onerror = (error) => {
          console.error('Streaming error:', error);
          eventSource.close();
          clearTimeout(timeoutId);
          reject(new Error('Streaming connection failed'));
        };

        eventSource.onopen = () => {
          console.log('Streaming connection opened');
        };

      } else {
        // Fallback to fetch with streaming response
        fetch(url, fetchOptions)
          .then(async (response) => {
            if (!response.ok) {
              throw new Error(`HTTP ${response.status}: ${response.statusText}`);
            }

            const reader = response.body?.getReader();
            const decoder = new TextDecoder();
            let buffer = '';

            if (!reader) {
              throw new Error('No response body');
            }

            async function readStream() {
              try {
                while (!done) {
                  const { done: readerDone, value } = await reader.read();
                  
                  if (readerDone) break;

                  buffer += decoder.decode(value, { stream: true });
                  
                  // Parse SSE format (data: {...}\n\n)
                  const lines = buffer.split('\n');
                  buffer = lines.pop() || ''; // Keep incomplete line

                  for (const line of lines) {
                    if (line.startsWith('data: ')) {
                      const jsonStr = line.slice(6);
                      if (jsonStr === '[DONE]') {
                        done = true;
                        break;
                      }

                      try {
                        const data = JSON.parse(jsonStr);
                        
                        if (data.response) {
                          fullResponse += data.response;
                          if (onStream) {
                            onStream({ chunk: data.response, full: fullResponse, done: false });
                          }
                        }

                        if (data.done) {
                          done = true;
                          
                          const totalDuration = Date.now() - startTime;
                          const response: GenerateResponse = {
                            response: fullResponse.trim(),
                            done: true,
                            totalDuration,
                            loadDuration: data.load_duration || 0,
                            promptEvalCount: data.prompt_eval_count || 0,
                            evalCount: data.eval_count || fullResponse.split(/\s+/).length,
                          };

                          clearTimeout(timeoutId);
                          resolve({ success: true, response });
                          return;
                        }
                      } catch (parseError) {
                        console.warn('Failed to parse SSE chunk:', parseError);
                      }
                    }
                  }
                }

                if (!done) {
                  // Stream ended without done signal
                  const totalDuration = Date.now() - startTime;
                  const response: GenerateResponse = {
                    response: fullResponse.trim(),
                    done: true,
                    totalDuration,
                  };
                  clearTimeout(timeoutId);
                  resolve({ success: true, response });
                }
              } catch (error) {
                clearTimeout(timeoutId);
                reject(error);
              }
            }

            readStream();
          })
          .catch((error) => {
            clearTimeout(timeoutId);
            reject(error);
          });
      }

    } catch (error) {
      console.error('Text generation setup failed:', error);
      reject({
        success: false,
        error: {
          error: 'GenerationError',
          message: 'Failed to generate text with model',
        },
      });
    }
  });
}

// Initialize Ollama detection on service load
(async () => {
  const detection = await detectOllama();
  if (!detection.available) {
    console.warn('Ollama not detected:', detection.error);
  }
})();
// Hardware Detection and Dynamic Model Selection (Step 5)
// Uses Tauri system info commands for CPU/RAM/GPU detection

export interface SystemInfo {
  cpuCores: number;
  totalRamGb: number;
  gpuAvailable: boolean;
  gpuName?: string;
  os?: string;
  architecture?: string;
}

/**
 * Get system hardware information via Tauri backend
 */
export async function getSystemInfo(): Promise<SystemInfo> {
  try {
    const info = await invoke<SystemInfo>('get_system_info');
    
    console.log('System info detected:', {
      cpuCores: info.cpuCores,
      ramGb: info.totalRamGb,
      gpu: info.gpuAvailable ? info.gpuName || 'Detected' : 'None',
      os: info.os,
    });
    
    return info;
  } catch (error) {
    console.warn('Failed to get system info, using defaults:', error);
    // Fallback to reasonable defaults
    return {
      cpuCores: navigator.hardwareConcurrency || 4,
      totalRamGb: 8, // Assume mid-range
      gpuAvailable: false,
      os: 'unknown',
    };
  }
}

/**
 * Determine hardware capability tier
 */
function getHardwareTier(systemInfo: SystemInfo): 'high' | 'mid' | 'low' {
  const { totalRamGb, gpuAvailable, cpuCores } = systemInfo;
  
  if (totalRamGb >= 16 && gpuAvailable) {
    return 'high'; // Gemma 3n:e4b capable
  } else if (totalRamGb >= 8 || (totalRamGb >= 4 && cpuCores >= 6)) {
    return 'mid'; // Gemma 3n:e2b capable
  } else {
    return 'low'; // Bundled 2B or fallback
  }
}

/**
 * Enhanced getRecommendedModel with hardware detection (Step 5)
 */
export async function getRecommendedModel(allowBundled = true): Promise<string> {
  // Cache system info to avoid repeated calls
  if (!globalThis.systemInfoCache) {
    globalThis.systemInfoCache = await getSystemInfo();
  }
  
  const systemInfo = globalThis.systemInfoCache as SystemInfo;
  const hardwareTier = getHardwareTier(systemInfo);
  
  console.log(`Hardware tier detected: ${hardwareTier} (RAM: ${systemInfo.totalRamGb}GB, GPU: ${systemInfo.gpuAvailable}, CPU: ${systemInfo.cpuCores} cores)`);
  
  // Step 1: Check Ollama availability and installed models
  if (await isOllamaRunning()) {
    const models = await listAvailableModels();
    
    // High-end: Prefer e4b if available
    if (hardwareTier === 'high') {
      const e4bModel = models.find(m => m.name.includes('gemma') && m.name.includes('9b') || m.name.includes('e4b'));
      if (e4bModel) return e4bModel.name;
      
      // Fallback to e2b
      const e2bModel = models.find(m => m.name.includes('gemma') && (m.name.includes('2b') || m.name.includes('e2b')));
      if (e2bModel) return e2bModel.name;
    }
    
    // Mid/low: Use e2b or available Gemma
    const gemmaModel = models.find(m => m.name.includes('gemma'));
    if (gemmaModel) return gemmaModel.name;
    
    // Pull recommended model based on tier
    let targetModel = hardwareTier === 'high' ? GEMMA_MODELS.e4b : GEMMA_MODELS.e2b;
    const pullResult = await pullModel(targetModel);
    if (pullResult.success) {
      return targetModel;
    }
  }
  
  // Step 2: Fallback to bundled model if allowed
  if (allowBundled && hardwareTier !== 'low') {
    const loadResult = await loadBundledModel();
    if (loadResult.success) {
      // Select bundled variant based on hardware
      if (hardwareTier === 'high' && systemInfo.totalRamGb >= 12) {
        return 'gemma2-9b-bundled-onnx'; // If larger bundled available
      }
      return 'gemma2-2b-bundled-onnx';
    }
  }
  
  // Step 3: Final fallback
  if (hardwareTier === 'low' || !allowBundled) {
    console.log('Low hardware detected: using minimal fallback processing');
    return 'fallback-minimal'; // Triggers placeholder in captionService
  }
  
  return GEMMA_MODELS.e2b; // Default
}

/**
 * Configure Ollama for hardware optimization
 */
export async function optimizeOllamaForHardware(systemInfo: SystemInfo): Promise<void> {
  try {
    // Set GPU acceleration if available
    if (systemInfo.gpuAvailable) {
      console.log(`Configuring Ollama for GPU acceleration: ${systemInfo.gpuName}`);
      // In production, set environment variables or modelfile
      // For now, log preference
      await invoke('set_ollama_gpu_preference', { enabled: true, gpuName: systemInfo.gpuName });
    }
    
    // Adjust worker pool size based on CPU cores
    const optimalWorkers = (systemInfo.cpuCores / 2).max(1).min(4) as usize;
    console.log(`Recommended worker pool size: ${optimalWorkers} (based on ${systemInfo.cpuCores} cores)`);
    
    // Update queue manager concurrency if available
    // This would integrate with Step 7 parallel processing
  } catch (error) {
    console.warn('Failed to optimize Ollama for hardware:', error);
  }
}

// Initialize hardware detection on service load
(async () => {
  try {
    const systemInfo = await getSystemInfo();
    await optimizeOllamaForHardware(systemInfo);
  } catch (error) {
    console.warn('Hardware detection initialization failed:', error);
  }
})();

// Clear cache for testing
export function clearSystemInfoCache(): void {
  delete (globalThis as any).systemInfoCache;
}