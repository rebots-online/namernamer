
import React, { useState, useEffect } from 'react';
import { 
  Wand2, 
  FileText, 
  Download, 
  Play, 
  Pause, 
  Settings, 
  ChevronLeft, 
  ChevronRight,
  Copy,
  Eye,
  Zap,
  Shield,
  File,
  AlertCircle,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  Plus,
  Edit,
  Save,
  Trash2,
  Folder,
  FileImage,
  Image,
  Database
} from 'lucide-react';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Input } from './ui/input';
import { Switch } from './ui/switch';
import { HoverCard, HoverCardContent, HoverCardTrigger } from './ui/hover-card';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from './ui/card';
import { Progress } from './ui/progress';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger, DropdownMenuSeparator } from './ui/dropdown-menu';
import { Label } from './ui/label';
import { performExport } from '../services/exportService';
import { generateBatchSidecars } from '../services/sidecarService';
import { Textarea } from './ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog';
import { PresetConfig, FilenameSuggestion } from '../services/database';
import { generateAllSuggestions, generateFilenameSuggestions } from '../services/filenameGenerator';
import { getDatabaseService } from '../services/database';
import { useAppStore } from '../stores/appStore';
import { useQueueStore } from '../stores/queueStore';
import { invoke } from '@tauri-apps/api/tauri';
import { toast } from 'sonner';
import { cn } from '../lib/utils';
import { useSelectedImage } from '../hooks/useSelectedImage';

import { ExportOptions } from '../services/exportService';
import { SidecarOptions } from '../services/sidecarService';
import { invoke } from '@tauri-apps/api/tauri';
import { open } from '@tauri-apps/api/dialog';
import { toast } from 'sonner';

interface RightSidebarProps {
  className?: string;
  isExpanded?: boolean;
  currentPreset?: string;
  onPresetChange?: (preset: PresetConfig) => void;
  suggestedFilename?: string;
  onApplyFilename?: (filename: string) => void;
  onExport?: (options: ExportOptions) => void;
  onSidecarExport?: (options: SidecarOptions) => void;
  selectedItemCount?: number;
  selectedImageIds?: string[]; // For export context
  onBatchProcess?: (presets: PresetConfig[]) => void;
  onBulkRename?: (pattern: string, images: string[]) => void;
}

const sampleImageData = {
  image_description: 'A serene mountain landscape at dawn with mist rolling through the valley, golden sunlight filtering through pine trees, and a crystal-clear lake reflecting the first light of day.',
  filename: 'mountain_dawn',
  dimensions: '2048x1365',
  date: '2024-01-20',
  technical: 'RAW, 8.5MB, landscape, f/8, ISO 100, 1/200s',
  composition: 'rule of thirds, leading lines, natural framing',
};

interface FilenamePattern {
  id: string;
  name: string;
  pattern: string;
  description: string;
  variablesUsed: string[];
  createdAt: string;
  isDefault: boolean;
}

const RightSidebar: React.FC<RightSidebarProps> = ({
  className,
  isExpanded = false,
  currentPreset: initialPresetId = 'default',
  onPresetChange,
  suggestedFilename = '',
  onApplyFilename,
  onExport,
  selectedItemCount = 0,
  onBatchProcess,
  onBulkRename,
}) => {
  const [isExpandedState, setIsExpandedState] = useState(isExpanded);
  const [presets, setPresets] = useState<PresetConfig[]>([]);
  const [currentPreset, setCurrentPreset] = useState<PresetConfig | null>(null);
  const [filenameInput, setFilenameInput] = useState(suggestedFilename);
  const [isProcessing, setIsProcessing] = useState(false);
  const [batchPresets, setBatchPresets] = useState<PresetConfig[]>([]);
  const [showBatchSelector, setShowBatchSelector] = useState(false);
  const [filenameSuggestions, setFilenameSuggestions] = useState<FilenameSuggestion[]>([]);
  const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(false);
  const [currentSuggestionIndex, setCurrentSuggestionIndex] = useState(0);
  // Settings state
  const [showSettings, setShowSettings] = useState(false);
  const [filenamePatterns, setFilenamePatterns] = useState<FilenamePattern[]>([]);
  const [selectedPattern, setSelectedPattern] = useState<FilenamePattern | null>(null);
  const [newPatternName, setNewPatternName] = useState('');
  const [newPatternTemplate, setNewPatternTemplate] = useState('{date}-{keywords:3}-{counter}');
  const [newPatternDescription, setNewPatternDescription] = useState('');
  const [patternPreview, setPatternPreview] = useState('');
  const [bulkPattern, setBulkPattern] = useState('');

  const appStore = useAppStore();
  const queueStore = useQueueStore();
  const selectedImage = useSelectedImage();
  const db = getDatabaseService();

  // Load presets and patterns on mount
  useEffect(() => {
    loadPresets();
    loadFilenamePatterns();
  }, []);

  useEffect(() => {
    if (initialPresetId && presets.length > 0) {
      const preset = presets.find(p => p.id === initialPresetId || p.name.toLowerCase().includes(initialPresetId.toLowerCase()));
      if (preset) {
        setCurrentPreset(preset);
        onPresetChange?.(preset);
      }
    }
  }, [initialPresetId, presets]);

  // Load filename suggestions when selected image changes
  useEffect(() => {
    if (selectedImage?.id) {
      loadFilenameSuggestions(selectedImage.id);
    } else {
      setFilenameSuggestions([]);
      setFilenameInput('');
    }
  }, [selectedImage?.id]);

  // Update filename input when suggestion is applied
  useEffect(() => {
    if (filenameSuggestions.length > 0 && filenameInput === '') {
      setFilenameInput(filenameSuggestions[0].suggestedName);
    }
  }, [filenameSuggestions]);

  // Pattern preview update
  useEffect(() => {
    if (selectedImage) {
      updatePatternPreview(newPatternTemplate);
    }
  }, [newPatternTemplate, selectedImage]);

  const loadPresets = async () => {
    try {
      const allPresets = await db.getPresets();
      const activePresets = allPresets.filter(p => p.isActive).sort((a, b) => 
        (!a.isCustom ? -1 : 1) || b.name.localeCompare(a.name)
      );
      setPresets(activePresets);
      
      if (!currentPreset && activePresets.length > 0) {
        const defaultPreset = activePresets.find(p => !p.isCustom && p.name === 'Alt-text short') || activePresets[0];
        setCurrentPreset(defaultPreset);
        onPresetChange?.(defaultPreset);
      }
    } catch (error) {
      console.error('Failed to load presets:', error);
      toast.error('Failed to load presets');
    }
  };

  const loadFilenameSuggestions = async (imageId: string) => {
    try {
      setIsLoadingSuggestions(true);
      const suggestions = await db.getFilenameSuggestionsByImageId(imageId);
      
      if (suggestions.length === 0) {
        const caption = selectedImage?.caption || sampleImageData.image_description;
        const generated = generateAllSuggestions(
          { id: imageId, created_at: new Date().toISOString() } as any,
          caption,
          'sample-caption-uuid'
        );
        
        for (const suggestion of generated) {
          await db.addFilenameSuggestion({
            imageId,
            strategy: suggestion.strategy,
            suggestedName: suggestion.suggestedName,
            confidence: suggestion.confidence,
            keywords: JSON.stringify(suggestion.keywords),
            length: suggestion.length,
            validity: suggestion.validity,
            generatedAt: new Date().toISOString(),
            lineage: JSON.stringify(suggestion.lineage),
          });
        }
        
        const savedSuggestions = await db.getFilenameSuggestionsByImageId(imageId);
        setFilenameSuggestions(savedSuggestions);
      } else {
        setFilenameSuggestions(suggestions);
      }
    } catch (error) {
      console.error('Failed to load filename suggestions:', error);
      toast.error('Failed to load filename suggestions');
      if (selectedImage) {
        const caption = selectedImage.caption || sampleImageData.image_description;
        const generated = generateAllSuggestions(
          { id: imageId, created_at: new Date().toISOString() } as any,
          caption,
          'sample-caption-uuid'
        );
        setFilenameSuggestions(generated.map(s => ({ ...s, applied: false, appliedAt: undefined })));
      }
    } finally {
      setIsLoadingSuggestions(false);
    }
  };

  const loadFilenamePatterns = async () => {
    try {
      const settings = await db.getSettings();
      const patternSettings = settings.filter(s => s.key.startsWith('filename_pattern_'));
      
      const patterns: FilenamePattern[] = patternSettings.map(s => {
        try {
          const patternData = JSON.parse(s.value);
          return {
            id: s.key.replace('filename_pattern_', ''),
            name: patternData.name || s.key,
            pattern: patternData.template || '{date}',
            description: patternData.description || '',
            variablesUsed: patternData.variables || [],
            createdAt: s.updated_at,
            isDefault: patternData.isDefault || false,
          };
        } catch {
          return {
            id: s.key.replace('filename_pattern_', ''),
            name: s.key,
            pattern: '{date}',
            description: 'Custom pattern',
            variablesUsed: [],
            createdAt: s.updated_at,
            isDefault: false,
          };
        }
      });
      
      // Add default patterns if none exist
      if (patterns.length === 0) {
        const defaults = [
          {
            id: 'default',
            name: 'Standard Date-Keywords',
            pattern: '{date}-{keywords:3}-{counter}',
            description: 'YYYY-MM-DD with 3 keywords and counter',
            variablesUsed: ['date', 'keywords', 'counter'],
            createdAt: new Date().toISOString(),
            isDefault: true,
          },
          {
            id: 'simple',
            name: 'Simple Keywords',
            pattern: '{keywords:2}',
            description: 'Just 2 main keywords',
            variablesUsed: ['keywords'],
            createdAt: new Date().toISOString(),
            isDefault: false,
          },
        ];
        
        setFilenamePatterns(defaults);
        // Save defaults to DB
        for (const pattern of defaults) {
          await db.setSetting(
            `filename_pattern_${pattern.id}`,
            JSON.stringify({
              name: pattern.name,
              template: pattern.pattern,
              description: pattern.description,
              variables: pattern.variablesUsed,
              isDefault: pattern.isDefault,
            })
          );
        }
      } else {
        setFilenamePatterns(patterns);
      }
      
      // Set first pattern as selected
      if (patterns.length > 0) {
        setSelectedPattern(patterns[0]);
      }
    } catch (error) {
      console.error('Failed to load filename patterns:', error);
      toast.error('Failed to load filename patterns');
      // Fallback defaults
      const defaults = [
        {
          id: 'default',
          name: 'Standard Date-Keywords',
          pattern: '{date}-{keywords:3}-{counter}',
          description: 'YYYY-MM-DD with 3 keywords and counter',
          variablesUsed: ['date', 'keywords', 'counter'],
          createdAt: new Date().toISOString(),
          isDefault: true,
        }
      ];
      setFilenamePatterns(defaults);
      setSelectedPattern(defaults[0]);
    }
  };

  const updatePatternPreview = (template: string) => {
    if (!selectedImage) return;
    
    try {
      const keywords = extractKeywordsFromCaption(selectedImage.caption || sampleImageData.image_description);
      const date = new Date(selectedImage.created_at || Date.now()).toISOString().split('T')[0];
      const counter = Math.floor(Math.random() * 1000);
      
      let preview = template;
      
      // Replace {date}
      preview = preview.replace(/\{date\}/g, date);
      
      // Replace {time}
      preview = preview.replace(/\{time\}/g, new Date().toTimeString().split(' ')[0]);
      
      // Replace {counter}
      preview = preview.replace(/\{counter\}/g, counter.toString());
      
      // Replace {uuid}
      preview = preview.replace(/\{uuid\}/g, uuidv4());
      
      // Replace {original}
      preview = preview.replace(/\{original\}/g, selectedImage.filename.split('.')[0]);
      
      // Replace {keywords:N}
      preview = preview.replace(/\{keywords:(\d+)\}/g, (match, num) => {
        const n = parseInt(num);
        return keywords.slice(0, n).join('-') || 'image';
      });
      
      // Replace {caption-keywords:N}
      preview = preview.replace(/\{caption-keywords:(\d+)\}/g, (match, num) => {
        const n = parseInt(num);
        return keywords.slice(0, n).join('-') || 'image';
      });
      
      // Replace {caption-subject}
      preview = preview.replace(/\{caption-subject\}/g, keywords[0] || 'image');
      
      setPatternPreview(preview);
    } catch (error) {
      console.error('Pattern preview error:', error);
      setPatternPreview('Preview error - invalid template');
    }
  };

  const extractKeywordsFromCaption = (caption: string): string[] => {
    if (!caption) return [];
    
    const stopWords = new Set([
      'a', 'an', 'the', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by',
      'is', 'are', 'was', 'were', 'be', 'been', 'have', 'has', 'had', 'do', 'does', 'did',
      'will', 'would', 'could', 'should', 'may', 'might', 'must', 'can', 'this', 'that',
      'these', 'those', 'i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her',
      'us', 'them', 'my', 'your', 'his', 'its', 'our', 'their'
    ]);
    
    const words = caption.toLowerCase()
      .replace(/[^\w\s]/g, '')
      .split(/\s+/)
      .filter(word => word.length > 2 && !stopWords.has(word));
    
    const wordCount = words.reduce((acc, word) => {
      acc[word] = (acc[word] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);
    
    return Object.keys(wordCount)
      .sort((a, b) => (wordCount[b] || 0) - (wordCount[a] || 0))
      .slice(0, 5);
  };

  const savePattern = async () => {
    if (!newPatternName.trim() || !newPatternTemplate.trim()) {
      toast.error('Name and template are required');
      return;
    }
    
    try {
      const patternId = `custom_${Date.now()}`;
      const pattern: FilenamePattern = {
        id: patternId,
        name: newPatternName.trim(),
        pattern: newPatternTemplate.trim(),
        description: newPatternDescription.trim(),
        variablesUsed: extractVariables(newPatternTemplate),
        createdAt: new Date().toISOString(),
        isDefault: false,
      };
      
      await db.setSetting(
        `filename_pattern_${patternId}`,
        JSON.stringify({
          name: pattern.name,
          template: pattern.pattern,
          description: pattern.description,
          variables: pattern.variablesUsed,
          isDefault: false,
        })
      );
      
      setFilenamePatterns(prev => [...prev, pattern]);
      setSelectedPattern(pattern);
      
      // Reset form
      setNewPatternName('');
      setNewPatternTemplate('{date}-{keywords:3}-{counter}');
      setNewPatternDescription('');
      
      toast.success('Pattern saved successfully');
    } catch (error) {
      console.error('Failed to save pattern:', error);
      toast.error('Failed to save pattern');
    }
  };

  const extractVariables = (template: string): string[] => {
    const variables = template.match(/\{[^{}]+\}/g) || [];
    return [...new Set(variables.map(v => v.slice(1, -1)))];
  };

  const deletePattern = async (patternId: string) => {
    try {
      await db.setSetting(`filename_pattern_${patternId}`, ''); // Clear setting
      setFilenamePatterns(prev => prev.filter(p => p.id !== patternId));
      
      if (selectedPattern?.id === patternId) {
        setSelectedPattern(null);
      }
      
      toast.success('Pattern deleted');
    } catch (error) {
      console.error('Failed to delete pattern:', error);
      toast.error('Failed to delete pattern');
    }
  };

  const handleBulkRename = () => {
    if (!bulkPattern.trim() || selectedItemCount === 0) {
      toast.error('Please select a pattern and images');
      return;
    }
    
    if (onBulkRename) {
      const selectedIds = Array.from({length: selectedItemCount}, (_, i) => `image-${i}`);
      onBulkRename(bulkPattern, selectedIds);
      toast.success(`Bulk rename started for ${selectedItemCount} images`);
    }
  };

  const handlePresetChange = (presetId: string) => {
    const preset = presets.find(p => p.id === presetId || p.name.toLowerCase() === presetId.toLowerCase());
    if (preset) {
      setCurrentPreset(preset);
      onPresetChange?.(preset);
      appStore.setCurrentPreset(preset.name);
      toast.message(`Switched to ${preset.name} preset`);
    }
  };

  const handleFilenameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFilenameInput(e.target.value);
    setCurrentSuggestionIndex(0);
  };

  const handleApplyFilename = () => {
    if (onApplyFilename && filenameInput.trim()) {
      onApplyFilename(filenameInput.trim());
      
      const matchingSuggestion = filenameSuggestions.find(s => s.suggestedName === filenameInput.trim());
      if (matchingSuggestion && !matchingSuggestion.applied) {
        db.updateFilenameSuggestionApplied(matchingSuggestion.id, true);
      }
      
      toast.success(`Filename "${filenameInput.trim()}" applied to ${selectedItemCount} item${selectedItemCount !== 1 ? 's' : ''}`);
    }
  };

  const handleCopyFilename = () => {
    navigator.clipboard.writeText(filenameInput).then(() => {
      toast.success('Filename copied to clipboard');
    });
  };

  const selectSuggestion = (suggestion: FilenameSuggestion, index: number) => {
    setFilenameInput(suggestion.suggestedName);
    setCurrentSuggestionIndex(index);
    
    if (!suggestion.applied) {
      db.updateFilenameSuggestionApplied(suggestion.id, true);
    }
    
    toast.message(`Selected: ${suggestion.strategy} (${suggestion.confidence?.toFixed(2)} confidence)`);
  };

  const cycleSuggestion = (direction: 'next' | 'prev') => {
    if (filenameSuggestions.length === 0) return;
    
    const newIndex = direction === 'next' 
      ? (currentSuggestionIndex + 1) % filenameSuggestions.length 
      : (currentSuggestionIndex - 1 + filenameSuggestions.length) % filenameSuggestions.length;
    
    selectSuggestion(filenameSuggestions[newIndex], newIndex);
  };

  const validateFilename = (name: string): { valid: boolean; type: 'valid' | 'too-long' | 'invalid-chars'; length: number } => {
    const invalidChars = /[/\\:*?"<>|]/;
    const maxLength = 255;
    
    if (invalidChars.test(name)) {
      return { valid: false, type: 'invalid-chars', length: name.length };
    }
    
    if (name.length > maxLength) {
      return { valid: false, type: 'too-long', length: name.length };
    }
    
    return { valid: true, type: 'valid', length: name.length };
  };

  const filenameValidation = validateFilename(filenameInput);
  const inputClassName = cn(
    'pr-8 h-10 transition-colors',
    filenameValidation.valid && 'border-green-500 focus:border-green-500 ring-green-500/20',
    !filenameValidation.valid && filenameValidation.type === 'invalid-chars' && 'border-destructive focus:border-destructive ring-destructive/20',
    !filenameValidation.valid && filenameValidation.type === 'too-long' && 'border-yellow-500 focus:border-yellow-500 ring-yellow-500/20'
  );

  const getStrategyBadge = (strategy: string) => {
    const badges = {
      'date-description': { variant: 'outline' as const, label: 'Date-Desc', color: 'bg-blue-100 text-blue-800' },
      'slug-keywords': { variant: 'secondary' as const, label: 'Keywords', color: 'bg-green-100 text-green-800' },
      'minimal': { variant: 'default' as const, label: 'Minimal', color: 'bg-purple-100 text-purple-800' },
      'custom': { variant: 'destructive' as const, label: 'Custom', color: 'bg-orange-100 text-orange-800' }
    };
    const badge = badges[strategy as keyof typeof badges] || badges['date-description'];
    return <Badge variant={badge.variant} className={cn('text-xs', badge.color)}>{badge.label}</Badge>;
  };

  const handleBatchProcess = () => {
    if (onBatchProcess && batchPresets.length > 0 && selectedItemCount > 0) {
      onBatchProcess(batchPresets);
      setShowBatchSelector(false);
// ===== EXPORT CONFIGURATION =====
  // Export state
  const [showExportDialog, setShowExportDialog] = useState(false);
  const [exportFormat, setExportFormat] = useState<'csv' | 'txt' | 'markdown' | 'jsonl' | 'xmp' | 'exif'>('csv');
  const [exportProgress, setExportProgress] = useState(0);
  const [isExporting, setIsExporting] = useState(false);
  const [exportOptions, setExportOptions] = useState({
    selectedItems: true, // true = selected, false = all completed
    includeImages: false,
    includeSidecars: false,
    backupOriginals: true,
    presets: [] as string[],
    destination: '',
    confidenceThreshold: 0.5,
    filenamePattern: '{date}-{keywords:3}-{counter}'
  });

  // Export configuration functions
  const handleExportFormatChange = (format: 'csv' | 'txt' | 'markdown' | 'jsonl' | 'xmp' | 'exif') => {
    setExportFormat(format);
  };

  const handleOptionChange = (key: string, value: any) => {
    setExportOptions(prev => ({ ...prev, [key]: value }));
  };

  const selectExportDestination = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: 'Select Export Destination Folder'
      });
      
      if (selected && typeof selected === 'string') {
        setExportOptions(prev => ({ ...prev, destination: selected }));
        toast.success('Export destination selected');
      }
    } catch (error) {
      console.error('Folder selection failed:', error);
      toast.error('Failed to select export folder');
    }
  };

  const validateExportOptions = (): boolean => {
    if (!exportOptions.destination) {
      toast.error('Please select an export destination folder');
      return false;
    }
    
    if (exportFormat === 'xmp' || exportFormat === 'exif') {
      if (!exportOptions.backupOriginals) {
        // Warn about embedding without backup
        if (!confirm('Embedding metadata will modify original files. Backup originals?')) {
          return false;
        }
      }
    }
    
    return true;
  };

  const executeExport = async () => {
    if (!validateExportOptions()) return;

    setIsExporting(true);
    setExportProgress(0);

    try {
      let result: any;
      
      // Prepare image IDs based on selection
      let imageIds: string[] = [];
      if (exportOptions.selectedItems && selectedImageIds && selectedImageIds.length > 0) {
        imageIds = selectedImageIds;
      } else {
        // Get all completed image IDs from database/store
        // For now, use selected or fallback to empty array
        imageIds = selectedImageIds || [];
      }

      // Prepare common options
      const baseOptions: ExportOptions = {
        format: exportFormat,
        selectedItems: imageIds,
        includeImages: exportOptions.includeImages,
        destination: exportOptions.destination,
        presets: exportOptions.presets,
        includeSidecars: exportOptions.includeSidecars,
        backupOriginals: exportOptions.backupOriginals
      };

      // Progress simulation for UI (will be replaced with real progress in Tauri integration)
      const progressInterval = setInterval(() => {
        setExportProgress(prev => Math.min(prev + 15, 85));
      }, 300);

      if (exportFormat === 'xmp' || exportFormat === 'exif') {
        // Sidecar embedding - prepare options for Tauri command
        const sidecarOptions: SidecarOptions = {
          imageIds,
          format: exportFormat,
          destination: exportOptions.destination,
          backupOriginals: exportOptions.backupOriginals,
          includeTechnical: true
        };
        
        // Call Tauri command for embedding (will be implemented in step 4)
        result = await invoke('generate_sidecars', { 
          options: sidecarOptions 
        });
        
        // Notify parent if needed
        onSidecarExport?.(sidecarOptions);
        
      } else if (exportFormat === 'jsonl' && exportOptions.includeSidecars) {
        // Generate JSONL sidecars
        const sidecarOptions: SidecarOptions = {
          imageIds,
          format: 'jsonl',
          destination: exportOptions.destination,
          backupOriginals: exportOptions.backupOriginals,
          includeTechnical: true
        };
        
        result = await generateBatchSidecars(sidecarOptions);
        onSidecarExport?.(sidecarOptions);
        
      } else {
        // Standard text-based export formats
        result = await performExport(baseOptions);
        
        // Notify parent if needed
        onExport?.(baseOptions);
      }

      clearInterval(progressInterval);
      
      // Simulate final processing
      setExportProgress(95);
      
      setTimeout(() => {
        setExportProgress(100);
        
        setTimeout(() => {
          setIsExporting(false);
          setExportProgress(0);
          setShowExportDialog(false);
          
          if (result && result.success !== false) {
            const processedCount = result.itemCount || result.processedCount || imageIds.length;
            toast.success(
              `Export completed successfully! Processed ${processedCount} item${processedCount !== 1 ? 's' : ''} to ${exportOptions.destination}`
            );
            
            if (result.filesCreated && result.filesCreated.length > 0) {
              toast.success(
                `Created ${result.filesCreated.length} file${result.filesCreated.length !== 1 ? 's' : ''}`,
                { duration: 4000 }
              );
            }
          } else {
            const errorMsg = result?.errors?.[0] || 'Unknown export error';
            toast.error(`Export failed: ${errorMsg}`);
          }
          
          // Optional: Open export folder
          if (result?.success && exportOptions.destination) {
            invoke('plugin:shell | open', { path: exportOptions.destination });
          }
          
        }, 800);
        
      }, 300);

    } catch (error) {
      console.error('Export execution failed:', error);
      setIsExporting(false);
      setExportProgress(0);
      
      const errorMsg = error instanceof Error ? error.message : 'Unknown export error';
      toast.error(`Export failed: ${errorMsg}`);
    }
  };

  const getFormatPreview = (format: string): string => {
    switch (format) {
      case 'csv':
        return 'Structured data: filename,caption,timestamp,preset,confidence...';
      case 'txt':
        return 'Simple captions with filename headers';
      case 'markdown':
        return 'Gallery format with ![alt](image) syntax and formatted captions';
      case 'jsonl':
        return 'One JSON record per line with full metadata';
      case 'xmp':
        return 'Embed IPTC/XMP metadata directly in image files';
      case 'exif':
        return 'Embed EXIF metadata directly in image files';
      default:
        return 'Select format';
    }
  };

  const getExportScope = (): string => {
    if (exportOptions.selectedItems && selectedItemCount > 0) {
      return `${selectedItemCount} selected item${selectedItemCount !== 1 ? 's' : ''}`;
    }
    return 'All completed items';
  };

  // Export configuration dialog
  const ExportDialog = () => (
    <Dialog open={showExportDialog} onOpenChange={setShowExportDialog}>
      <DialogTrigger asChild>
        <Button 
          variant="outline" 
          size="sm"
          className="w-full justify-start gap-2"
          onClick={() => setShowExportDialog(true)}
        >
          <Download className="w-4 h-4" />
          <span>Export Metadata</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Download className="w-5 h-5" />
            Export Configuration
          </DialogTitle>
        </DialogHeader>
        
        <div className="space-y-6">
          {/* Format Selection */}
          <div className="space-y-2">
            <Label className="text-sm font-medium">Export Format</Label>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="w-full justify-between">
                  <span>{exportFormat.toUpperCase()}</span>
                  <ChevronDown className="w-4 h-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-full max-w-sm">
                {(['csv', 'txt', 'markdown', 'jsonl', 'xmp', 'exif'] as const).map(format => (
                  <DropdownMenuItem 
                    key={format} 
                    onClick={() => handleExportFormatChange(format)}
                    className="flex flex-col items-start w-full"
                  >
                    <span className="font-medium">{format.toUpperCase()}</span>
                    <span className="text-xs text-muted-foreground">
                      {getFormatPreview(format)}
                    </span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            
            <p className="text-xs text-muted-foreground">
              Scope: {getExportScope()}
            </p>
          </div>

          {/* Destination Folder */}
          <div className="space-y-2">
            <Label className="text-sm font-medium">Destination Folder</Label>
            <div className="flex gap-2">
              <Input
                value={exportOptions.destination || ''}
                placeholder="Click to select folder..."
                readOnly
                className="flex-1"
              />
              <Button 
                type="button" 
                variant="outline" 
                size="sm"
                onClick={selectExportDestination}
              >
                <Folder className="w-4 h-4 mr-1" />
                Select
              </Button>
            </div>
            {exportOptions.destination && (
              <p className="text-xs text-muted-foreground">
                {exportOptions.destination}
              </p>
            )}
          </div>

          {/* Export Options */}
          <div className="space-y-4">
            <Label className="text-sm font-semibold">Options</Label>
            
            <div className="space-y-3">
              {/* Include Images */}
              <div className="flex items-center justify-between">
                <div className="space-y-1">
                  <Label className="flex items-center gap-2 text-sm">
                    <FileImage className="w-4 h-4" />
                    Include Images
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Copy image files to destination (increases file size)
                  </p>
                </div>
                <Switch 
                  checked={exportOptions.includeImages}
                  onCheckedChange={(checked) => handleOptionChange('includeImages', checked)}
                />
              </div>

              {/* Include Sidecars */}
              <div className="flex items-center justify-between">
                <div className="space-y-1">
                  <Label className="flex items-center gap-2 text-sm">
                    <FileText className="w-4 h-4" />
                    Generate Sidecars
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Create JSONL metadata files alongside images
                  </p>
                </div>
                <Switch 
                  checked={exportOptions.includeSidecars}
                  onCheckedChange={(checked) => handleOptionChange('includeSidecars', checked)}
                  disabled={exportFormat === 'xmp' || exportFormat === 'exif'}
                />
              </div>

              {/* Backup Originals */}
              <div className="flex items-center justify-between">
                <div className="space-y-1">
                  <Label className="flex items-center gap-2 text-sm">
                    <Shield className="w-4 h-4" />
                    Backup Originals
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Create .original backups before embedding metadata
                  </p>
                </div>
                <Switch 
                  checked={exportOptions.backupOriginals}
                  onCheckedChange={(checked) => handleOptionChange('backupOriginals', checked)}
                  disabled={exportFormat !== 'xmp' && exportFormat !== 'exif'}
                />
              </div>

              {/* Export Scope */}
              <div className="space-y-2">
                <Label className="text-sm">Export Scope</Label>
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <input
                      type="radio"
                      id="export-selected"
                      checked={exportOptions.selectedItems}
                      onChange={() => handleOptionChange('selectedItems', true)}
                      className="rounded"
                    />
                    <Label htmlFor="export-selected" className="text-sm cursor-pointer">
                      Selected Items ({selectedItemCount})
                    </Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="radio"
                      id="export-all"
                      checked={!exportOptions.selectedItems}
                      onChange={() => handleOptionChange('selectedItems', false)}
                      className="rounded"
                    />
                    <Label htmlFor="export-all" className="text-sm cursor-pointer">
                      All Completed Items
                    </Label>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Advanced Options */}
          <details className="space-y-2">
            <summary className="text-sm font-medium cursor-pointer text-foreground/80 hover:text-foreground">
              Advanced Options ▼
            </summary>
            <div className="space-y-3 pt-2 border-t">
              {/* Preset Filter */}
              <div className="space-y-2">
                <Label className="text-sm">Filter by Presets</Label>
                <Select 
                  onValueChange={(value) => handleOptionChange('presets', value ? [value] : [])}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="All presets" />
                  </SelectTrigger>
                  <SelectContent>
                    {presets.map(preset => (
                      <SelectItem key={preset.id} value={preset.name}>
                        {preset.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Confidence Threshold */}
              <div className="space-y-2">
                <Label className="text-sm">Minimum Confidence</Label>
                <div className="flex gap-2 items-center">
                  <Input
                    type="number"
                    min="0"
                    max="1"
                    step="0.1"
                    value={exportOptions.confidenceThreshold}
                    onChange={(e) => handleOptionChange('confidenceThreshold', parseFloat(e.target.value))}
                    className="w-20"
                  />
                  <span className="text-sm text-muted-foreground">
                    {exportOptions.confidenceThreshold > 0 ? `≥ ${(exportOptions.confidenceThreshold * 100).toFixed(0)}%` : 'All'}
                  </span>
                </div>
              </div>

              {/* Filename Pattern */}
              <div className="space-y-2">
                <Label className="text-sm">Filename Pattern (for exported files)</Label>
                <Input
                  value={exportOptions.filenamePattern}
                  onChange={(e) => handleOptionChange('filenamePattern', e.target.value)}
                  placeholder="{date}-{keywords:3}"
                  className="w-full"
                />
                <p className="text-xs text-muted-foreground">
                  Available: {date}, {time}, {keywords}, {counter}, {uuid}, {original}
                </p>
              </div>
            </div>
          </details>

          {/* Progress Indicator */}
          {isExporting && (
            <div className="space-y-2">
              <Label className="text-sm font-medium">Export Progress</Label>
              <Progress value={exportProgress} className="w-full" />
              <p className="text-xs text-muted-foreground">
                {exportProgress === 100 ? 'Completing...' : `${exportProgress.toFixed(0)}%`}
              </p>
            </div>
          )}
        </div>

        <div className="flex gap-3 pt-6">
          <Button 
            variant="outline" 
            onClick={() => setShowExportDialog(false)}
            disabled={isExporting}
          >
            Cancel
          </Button>
          <Button 
            onClick={executeExport}
            disabled={isExporting || !exportOptions.destination}
            className="flex-1"
          >
            {isExporting ? (
              <>
                <Play className="w-4 h-4 mr-2 animate-spin" />
                Exporting...
              </>
            ) : (
              <>
                <Download className="w-4 h-4 mr-2" />
                Start Export ({getExportScope()})
              </>
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );

  // Export section in sidebar
  const ExportSection = () => (
    <Card className="space-y-3 p-4">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium flex items-center gap-2">
          <Download className="w-4 h-4" />
          Export & Share
        </CardTitle>
        <CardDescription>
          Export captions, metadata, and generate sidecar files
        </CardDescription>
      </CardHeader>
      
      <div className="space-y-2">
        {/* Quick Export Buttons */}
        <div className="grid grid-cols-2 gap-2 mb-3">
          <Button 
            variant="ghost" 
            size="sm" 
            className="justify-start h-9"
            onClick={() => {
              setExportFormat('csv');
              setShowExportDialog(true);
            }}
          >
            <FileText className="w-4 h-4 mr-2" />
            CSV
          </Button>
          <Button 
            variant="ghost" 
            size="sm" 
            className="justify-start h-9"
            onClick={() => {
              setExportFormat('jsonl');
              setShowExportDialog(true);
            }}
          >
            <Database className="w-4 h-4 mr-2" />
            JSONL
          </Button>
          <Button 
            variant="ghost" 
            size="sm" 
            className="justify-start h-9"
            onClick={() => {
              setExportFormat('xmp');
              setShowExportDialog(true);
            }}
          >
            <Image className="w-4 h-4 mr-2" />
            Embed XMP
          </Button>
          <Button 
            variant="ghost" 
            size="sm" 
            className="justify-start h-9"
            onClick={() => {
              setExportFormat('markdown');
              setShowExportDialog(true);
            }}
          >
            <FileText className="w-4 h-4 mr-2" />
            Markdown
          </Button>
        </div>

        {/* Full Configuration */}
        <ExportDialog />
        
        {/* Recent Exports Placeholder */}
        <div className="text-xs text-muted-foreground text-center py-2 border-t">
          Recent exports will appear here
        </div>
      </div>
    </Card>
  );

  // Add ExportSection to the main render after batch processing
      toast.success(`Batch processing ${batchPresets.length} presets for ${selectedItemCount} items`);
      setIsProcessing(true);
      
      setTimeout(() => {
        setIsProcessing(false);
        toast.success('Batch processing completed');
      }, 2000);
    }
  };

  const toggleBatchSelector = () => {
    setShowBatchSelector(!showBatchSelector);
  };

  const togglePresetInBatch = (preset: PresetConfig, checked: boolean) => {
    if (checked) {
      setBatchPresets(prev => [...prev.filter(p => p.id !== preset.id), preset]);
    } else {
      setBatchPresets(prev => prev.filter(p => p.id !== preset.id));
    }
  };

  const generatePresetPreview = (preset: PresetConfig): string => {
    try {
      let preview = preset.promptTemplate;
      
      Object.entries(sampleImageData).forEach(([key, value]) => {
        const regex = new RegExp(`\\{\\{${key}\\}\\}`, 'g');
        preview = preview.replace(regex, value.toString());
      });

      preview = preview.replace(/\{\{[^}]+\}\}/g, '[dynamic]');

      return preview.length > 120 ? preview.substring(0, 120) + '...' : preview;
    } catch {
      return preset.promptTemplate.substring(0, 120) + '...';
    }
  };

  const getPresetSafetyBadge = (preset: PresetConfig) => {
    switch (preset.safetyLevel) {
      case 'strict': return <Badge variant="default" className="text-xs"><Shield className="w-2 h-2 mr-1" />PG-Safe</Badge>;
      case 'moderate': return <Badge variant="secondary" className="text-xs">Moderate</Badge>;
      case 'none': return <Badge variant="outline" className="text-xs">Unfiltered</Badge>;
      default: return null;
    }
  };

  const getPresetModelBadge = (preset: PresetConfig) => {
    const models = {
      e2b: 'Fast Local',
      e4b: 'High Quality', 
      bundled: 'Offline',
      auto: 'Auto'
    };
    return <Badge variant="outline" className="text-xs">{models[preset.modelPreference as keyof typeof models]}</Badge>;
  };

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.tagName.toLowerCase() === 'input') return;
      
      if (e.key === 'Enter' && filenameInput.trim()) {
        e.preventDefault();
        handleApplyFilename();
      } else if (e.key === 'Escape') {
        setFilenameInput('');
      } else if (e.key === 'Tab' && filenameSuggestions.length > 0) {
        e.preventDefault();
        cycleSuggestion('next');
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [filenameInput, filenameSuggestions, currentSuggestionIndex]);

  return (
    <aside className={cn(
      "flex flex-col h-full transition-all duration-300",
      isExpanded ? "w-80" : "w-64",
      className
    )}>
      {/* Header */}
      <div className={cn(
        "p-4 border-b border-border/50 bg-gradient-to-b from-transparent to-white/5 dark:to-gray-900/5",
        "flex items-center justify-between sticky top-0 z-10 backdrop-blur"
      )}>
        <div className={cn(
          "flex items-center space-x-2 overflow-hidden transition-all",
          isExpanded ? 'w-full' : 'w-0'
        )}>
          <Wand2 className="w-4 h-4 text-muted-foreground flex-shrink-0" />
          <span className={cn(
            "text-sm font-medium text-foreground whitespace-nowrap transition-all",
            isExpanded ? 'block ml-2' : 'hidden'
          )}>
            NameRamer Controls
          </span>
        </div>
        
        <div className="flex items-center space-x-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setIsExpandedState(!isExpandedState)}
            className="h-6 w-6 p-0"
          >
            {isExpandedState ? <ChevronLeft className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
          </Button>
          <Badge 
            variant="secondary" 
            className={cn("text-xs transition-all", 
              isExpandedState ? 'opacity-100' : 'opacity-0 w-0 overflow-hidden'
            )}
          >
            {selectedItemCount} selected
          </Badge>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-6">
        {/* Preset Selector */}
        <Card className={cn("w-full", !isExpandedState && "pointer-events-none")}>
          <CardContent className="pt-6 space-y-4">
            <div className="space-y-2">
              <Label className="text-sm font-medium flex items-center gap-1">
                <FileText className="w-3 h-3" />
                Caption Preset
              </Label>
              <div className="relative">
                <Select value={currentPreset?.id?.toString() || currentPreset?.name || ''} onValueChange={handlePresetChange}>
                  <SelectTrigger className="w-full h-10">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="w-full max-h-60 z-50">
                    {presets.map((preset) => (
                      <HoverCard key={preset.id} openDelay={0} closeDelay={100}>
                        <HoverCardTrigger asChild>
                          <SelectItem 
                            value={preset.id.toString() || preset.name}
                            className="relative cursor-pointer focus:bg-accent"
                          >
                            <div className="flex items-center justify-between w-full py-2">
                              <div className="flex items-center gap-3 flex-1 min-w-0">
                                <div className={cn(
                                  "w-2 h-2 rounded-full",
                                  preset.isCustom ? "bg-blue-500" : "bg-green-500"
                                )} />
                                <span className="font-medium text-sm truncate">{preset.name}</span>
                              </div>
                              <div className="flex items-center gap-1 ml-2 flex-shrink-0">
                                {getPresetModelBadge(preset)}
                                {getPresetSafetyBadge(preset)}
                              </div>
                            </div>
                          </SelectItem>
                        </HoverCardTrigger>
                        <HoverCardContent className="w-80 p-4" side="right" sideOffset={8}>
                          <div className="space-y-3">
                            <div className="flex items-start gap-3">
                              <div className={cn(
                                "w-2 h-2 rounded-full mt-1 flex-shrink-0",
                                preset.isCustom ? "bg-blue-500" : "bg-green-500"
                              )} />
                              <div className="space-y-1 flex-1 min-w-0">
                                <h4 className="font-medium text-sm truncate">{preset.name}</h4>
                                <p className="text-xs text-muted-foreground line-clamp-2">{preset.description}</p>
                              </div>
                            </div>
                            
                            <Separator className="my-2" />
                            
                            <div className="space-y-2">
                              <div className="flex items-center justify-between text-xs">
                                <span className="text-muted-foreground">Length:</span>
                                <Badge variant="outline" className="text-xs">{preset.maxLength} chars</Badge>
                              </div>
                              <div className="flex
  {showExportDialog && <ExportDialog />}

  {/* Render ExportSection after batch processing, before filename suggestions */}
  {isExpandedState && (
    <div className="space-y-4 mt-4">
      <ExportSection />
    </div>
  )}