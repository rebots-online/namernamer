import React, { useState, useEffect } from 'react';
import { 
  Dialog, 
  DialogContent, 
  DialogDescription, 
  DialogFooter, 
  DialogHeader, 
  DialogTitle 
} from './ui/dialog';
import { 
  Form, 
  FormControl, 
  FormField, 
  FormItem, 
  FormLabel, 
  FormMessage 
} from './ui/form';
import { Input } from './ui/input';
import { Textarea } from './ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Button } from './ui/button';
import { Label } from './ui/label';
import { Badge } from './ui/badge';
import { Switch } from './ui/switch';
import { Card, CardContent } from './ui/card';
import { Alert, AlertDescription } from './ui/alert';
import { AlertCircle, CheckCircle, Copy, Download, Upload, Trash2, Edit, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import * as z from 'zod';
import { PresetConfig, PostProcessingRules } from '../services/captionService';
import { invoke } from '@tauri-apps/api/tauri';
import { readTextFile, writeTextFile } from '@tauri-apps/api/dialog';
import { PresetEditorProps } from '../types/preset';

// Validation schema
const formSchema = z.object({
  name: z.string()
    .min(1, 'Preset name is required')
    .max(50, 'Name must be 50 characters or less')
    .refine((val) => /^[a-zA-Z0-9_\-\s]+$/.test(val), 'Name can only contain letters, numbers, spaces, underscores, and hyphens'),
  description: z.string()
    .min(10, 'Description must be at least 10 characters')
    .max(200, 'Description must be 200 characters or less'),
  promptTemplate: z.string()
    .min(20, 'Template must be at least 20 characters')
    .max(2000, 'Template must be 2000 characters or less')
    .refine((val) => {
      const openBraces = (val.match(/{{/g) || []).length;
      const closeBraces = (val.match(/}}/g) || []).length;
      return openBraces === closeBraces;
    }, 'Template has unmatched {{ }} braces'),
  maxLength: z.coerce.number()
    .min(10, 'Maximum length must be at least 10 characters')
    .max(5000, 'Maximum length cannot exceed 5000 characters'),
  temperature: z.coerce.number()
    .min(0.1, 'Temperature must be at least 0.1')
    .max(1.0, 'Temperature cannot exceed 1.0')
    .refine((val) => Number.isFinite(val), 'Must be a valid number'),
  modelPreference: z.enum(['e2b', 'e4b', 'bundled', 'auto']),
  safetyLevel: z.enum(['strict', 'moderate', 'none']),
  isActive: z.boolean().default(true),
  postProcessing: z.object({
    safety: z.object({
      level: z.enum(['strict', 'moderate', 'none']),
      filters: z.array(z.enum(['profanity', 'violence', 'explicit', 'demographic', 'bias'])),
      replacements: z.record(z.string(), z.string()).optional(),
    }),
    technical: z.object({
      enabled: z.boolean(),
      checks: z.array(z.enum(['artifacts', 'blur', 'resolution', 'watermark', 'noise'])),
      warnings: z.array(z.string()).optional(),
    }),
    style: z.object({
      grammar: z.boolean(),
      seo: z.boolean(),
      consistency: z.object({
        tone: z.enum(['neutral', 'professional', 'casual', 'descriptive']),
        brandVoice: z.string().optional(),
      }),
      lengthEnforce: z.boolean(),
      maxLength: z.number().min(10),
      minLength: z.number().optional(),
    }),
  }).optional(),
}).refine((data) => {
  // Unique name validation handled in backend
  return true;
}, {
  message: 'Preset name must be unique',
  path: ['name'],
});

type FormData = z.infer<typeof formSchema>;

// Default post-processing rules
const defaultPostProcessing: PostProcessingRules = {
  safety: {
    level: 'strict',
    filters: ['profanity', 'violence', 'explicit', 'demographic', 'bias'],
    replacements: {
      'fuck': 'f***',
      'shit': 's***',
      'kill': 'eliminate',
      'sex': 'artistic form',
    },
  },
  technical: {
    enabled: true,
    checks: ['artifacts', 'blur', 'resolution', 'watermark', 'noise'],
  },
  style: {
    grammar: true,
    seo: true,
    consistency: { tone: 'neutral' },
    lengthEnforce: true,
    maxLength: 300,
    minLength: 50,
  },
};

const sampleVariables = {
  image_description: 'A vibrant sunset over a tropical beach with palm trees silhouetted against orange and purple skies, gentle waves lapping at the shore.',
  filename: 'sunset_beach',
  dimensions: '1920x1080',
  date: '2024-01-15',
  technical: 'JPEG, 2.1MB, landscape orientation, f/2.8, ISO 100',
  composition: 'rule of thirds, golden hour lighting, balanced foreground/background',
};

const PresetEditor: React.FC<PresetEditorProps> = ({
  open = false,
  onOpenChange,
  preset: initialPreset,
  mode = 'create', // 'create' | 'edit' | 'duplicate'
  onSuccess,
}) => {
  const form = useForm<FormData>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: '',
      description: '',
      promptTemplate: '',
      maxLength: 125,
      temperature: 0.7,
      modelPreference: 'auto',
      safetyLevel: 'strict',
      isActive: true,
      postProcessing: defaultPostProcessing,
    },
  });

  const [preview, setPreview] = useState('');
  const [templateError, setTemplateError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [importing, setImporting] = useState(false);

  // Initialize form with preset data
  useEffect(() => {
    if (open && initialPreset) {
      form.reset({
        name: initialPreset.name,
        description: initialPreset.description,
        promptTemplate: initialPreset.promptTemplate,
        maxLength: initialPreset.maxLength,
        temperature: initialPreset.temperature,
        modelPreference: initialPreset.modelPreference,
        safetyLevel: initialPreset.safetyLevel,
        isActive: initialPreset.isActive,
        postProcessing: typeof initialPreset.postProcessing === 'string' 
          ? JSON.parse(initialPreset.postProcessing) 
          : initialPreset.postProcessing,
      });
      
      // Update preview
      updateTemplatePreview(initialPreset.promptTemplate);
    } else if (open && mode === 'create') {
      form.reset({
        name: '',
        description: '',
        promptTemplate: 'Describe this {{image_description}} image for {{filename}} using {{composition}} and {{technical}} details.',
        maxLength: 125,
        temperature: 0.7,
        modelPreference: 'auto',
        safetyLevel: 'strict',
        isActive: true,
        postProcessing: defaultPostProcessing,
      });
      updateTemplatePreview('Describe this {{image_description}} image...');
    }
  }, [open, initialPreset, mode]);

  const updateTemplatePreview = (template: string) => {
    try {
      let previewText = template;
      
      // Replace variables with sample data
      Object.entries(sampleVariables).forEach(([key, value]) => {
        const regex = new RegExp(`\\{\\{${key}\\}\\}`, 'g');
        previewText = previewText.replace(regex, value.toString());
      });

      // Clean up any remaining {{var}}
      previewText = previewText.replace(/\{\{[^}]+\}\}/g, '[variable]');

      // Truncate for preview
      if (previewText.length > 200) {
        previewText = previewText.substring(0, 200) + '...';
      }

      setPreview(previewText);
      setTemplateError('');
    } catch (error) {
      setTemplateError('Invalid template syntax');
      setPreview('Template preview unavailable');
    }
  };

  const watchTemplate = form.watch('promptTemplate');
  useEffect(() => {
    if (watchTemplate) {
      updateTemplatePreview(watchTemplate);
    }
  }, [watchTemplate]);

  const onSubmit = async (data: FormData) => {
    setIsSubmitting(true);
    
    try {
      const presetData: Partial<PresetConfig> = {
        ...data,
        id: initialPreset?.id || undefined,
        version: initialPreset?.version || 1,
        isCustom: true,
        createdAt: initialPreset?.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        postProcessing: data.postProcessing || defaultPostProcessing,
      };

      let result;
      if (mode === 'edit' && initialPreset) {
        result = await invoke('update_preset', { 
          id: initialPreset.id, 
          preset: presetData 
        });
        toast.success('Preset updated successfully');
      } else {
        // Create or duplicate
        result = await invoke('create_preset', { 
          preset: { ...presetData, name: data.name + (mode === 'duplicate' ? ' Copy' : '') }
        });
        toast.success(mode === 'duplicate' ? 'Preset duplicated' : 'Preset created successfully');
      }

      // Refresh presets in parent
      onSuccess?.(result as PresetConfig);
      
      // Reset form and close
      form.reset();
      onOpenChange?.(false);
    } catch (error: any) {
      console.error('Preset save failed:', error);
      toast.error(error.message || `Failed to ${mode} preset`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!initialPreset) return;
    
    if (confirm(`Delete preset "${initialPreset.name}"? This cannot be undone.`)) {
      try {
        await invoke('delete_preset', { id: initialPreset.id });
        toast.success('Preset deleted');
        onSuccess?.();
        onOpenChange?.(false);
      } catch (error: any) {
        toast.error(error.message || 'Failed to delete preset');
      }
    }
  };

  const handleExport = async () => {
    if (!initialPreset) return;
    
    try {
      const presetJson = JSON.stringify(initialPreset, null, 2);
      const fileName = `${initialPreset.name.toLowerCase().replace(/\s+/g, '_')}_preset.json`;
      
      await writeTextFile({
        contents: presetJson,
        path: fileName,
      });
      
      toast.success('Preset exported successfully');
    } catch (error: any) {
      toast.error('Failed to export preset');
    }
  };

  const handleImport = async () => {
    try {
      setImporting(true);
      const selected = await readTextFile('*.json');
      
      const importedPreset: Partial<PresetConfig> = JSON.parse(selected);
      
      // Validate imported preset
      const validation = formSchema.safeParse({
        name: importedPreset.name,
        description: importedPreset.description || '',
        promptTemplate: importedPreset.promptTemplate || '',
        maxLength: importedPreset.maxLength || 125,
        temperature: importedPreset.temperature || 0.7,
        modelPreference: (importedPreset.modelPreference as any) || 'auto',
        safetyLevel: (importedPreset.safetyLevel as any) || 'strict',
        isActive: (importedPreset.isActive as any) || true,
        postProcessing: importedPreset.postProcessing || defaultPostProcessing,
      });

      if (!validation.success) {
        toast.error('Invalid preset format');
        return;
      }

      // Set form values
      form.reset(validation.data);
      updateTemplatePreview(validation.data.promptTemplate);
      
      toast.success('Preset imported successfully');
    } catch (error: any) {
      toast.error(error.message || 'Failed to import preset');
    } finally {
      setImporting(false);
    }
  };

  const isEditing = mode === 'edit' && initialPreset;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {mode === 'edit' && <Edit className="w-4 h-4" />}
            {mode === 'duplicate' && <Copy className="w-4 h-4" />}
            {mode === 'create' && <Plus className="w-4 h-4" />}
            {mode === 'create' ? 'Create New Preset' : mode === 'duplicate' ? 'Duplicate Preset' : 'Edit Preset'}
          </DialogTitle>
          <DialogDescription>
            Configure your caption generation preset. All fields are required except advanced post-processing options.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto py-2">
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
              {/* Basic Information */}
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <FormField
                    control={form.control}
                    name="name"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Name <span className="text-destructive">*</span></FormLabel>
                        <FormControl>
                          <Input placeholder="e.g., Product Description" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  
                  <FormField
                    control={form.control}
                    name="modelPreference"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Model Preference</FormLabel>
                        <Select onValueChange={field.onChange} defaultValue={field.value}>
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="Select model preference" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="auto">Auto (Best available)</SelectItem>
                            <SelectItem value="e2b">E2B (Fast, local)</SelectItem>
                            <SelectItem value="e4b">E4B (High quality)</SelectItem>
                            <SelectItem value="bundled">Bundled (Offline)</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                <FormField
                  control={form.control}
                  name="description"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Description <span className="text-destructive">*</span></FormLabel>
                      <FormControl>
                        <Textarea 
                          placeholder="Brief description of what this preset is used for..." 
                          rows={3}
                          {...field} 
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              {/* Template Configuration */}
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <Label className="text-sm font-medium">Prompt Template <span className="text-destructive">*</span></Label>
                  <Badge variant="outline" className="text-xs">
                    Available: {{image_description}}, {{filename}}, {{dimensions}}, {{date}}, {{technical}}, {{composition}}
                  </Badge>
                </div>
                
                <FormField
                  control={form.control}
                  name="promptTemplate"
                  render={({ field }) => (
                    <FormItem>
                      <FormControl>
                        <Textarea 
                          placeholder="Enter your Jinja-style template here. Use {{variable_name}} for dynamic content." 
                          rows={6}
                          className={cn(templateError && "border-destructive")}
                          {...field}
                          onChange={(e) => {
                            field.onChange(e);
                            updateTemplatePreview(e.target.value);
                          }}
                        />
                      </FormControl>
                      {templateError && (
                        <Alert className="mt-2 border-destructive">
                          <AlertCircle className="h-4 w-4" />
                          <AlertDescription>{templateError}</AlertDescription>
                        </Alert>
                      )}
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {/* Live Preview */}
                <Card className="bg-muted/50">
                  <CardContent className="pt-4">
                    <div className="flex items-center justify-between mb-2">
                      <Label className="text-sm font-medium">Live Preview</Label>
                      <Badge variant="secondary" className="text-xs">
                        Sample: Sunset Beach Photo
                      </Badge>
                    </div>
                    <div className="bg-background p-3 rounded-md border text-sm leading-relaxed max-h-24 overflow-y-auto">
                      {preview || 'Enter a template above to see the preview...'}
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* Advanced Settings */}
              <div className="space-y-4">
                <Label className="text-sm font-medium border-b border-border/50 pb-2">
                  Advanced Settings
                </Label>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  <FormField
                    control={form.control}
                    name="maxLength"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Max Length (chars)</FormLabel>
                        <FormControl>
                          <Input 
                            type="number" 
                            placeholder="125" 
                            min={10}
                            max={5000}
                            {...field} 
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="temperature"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Temperature (0.1-1.0)</FormLabel>
                        <FormControl>
                          <Input 
                            type="number" 
                            placeholder="0.7" 
                            min={0.1}
                            max={1.0}
                            step={0.1}
                            {...field} 
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="safetyLevel"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Safety Level</FormLabel>
                        <Select onValueChange={field.onChange} defaultValue={field.value}>
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="Select safety level" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="strict">Strict (PG-safe)</SelectItem>
                            <SelectItem value="moderate">Moderate</SelectItem>
                            <SelectItem value="none">None</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                <FormField
                  control={form.control}
                  name="isActive"
                  render={({ field }) => (
                    <FormItem className="flex flex-row items-center justify-between p-3 border rounded-lg">
                      <div className="space-y-0.5">
                        <FormLabel className="text-base">Active Preset</FormLabel>
                        <FormDescription>
                          Enable this preset for use in caption generation
                        </FormDescription>
                      </div>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />
              </div>

              {/* Post-Processing (Advanced - Collapsible) */}
              <div className="space-y-2">
                <details className="group">
                  <summary className="cursor-pointer text-sm font-medium flex items-center gap-1 p-2 rounded-md hover:bg-accent">
                    <span>Post-Processing Rules</span>
                    <span className="text-xs text-muted-foreground transition-all group-open:rotate-180">
                      ▼
                    </span>
                  </summary>
                  <div className="mt-2 space-y-3 p-3 bg-muted/50 rounded-md">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <Label className="text-xs font-medium mb-1 block">Safety Filters</Label>
                        <div className="space-y-1 text-xs">
                          <label className="flex items-center gap-2">
                            <input 
                              type="checkbox" 
                              className="rounded" 
                              defaultChecked={true}
                            />
                            Profanity
                          </label>
                          <label className="flex items-center gap-2">
                            <input 
                              type="checkbox" 
                              className="rounded" 
                              defaultChecked={true}
                            />
                            Violence
                          </label>
                          <label className="flex items-center gap-2">
                            <input 
                              type="checkbox" 
                              className="rounded" 
                              defaultChecked={true}
                            />
                            Explicit Content
                          </label>
                        </div>
                      </div>
                      
                      <div>
                        <Label className="text-xs font-medium mb-1 block">Technical Checks</Label>
                        <div className="space-y-1 text-xs">
                          <label className="flex items-center gap-2">
                            <input 
                              type="checkbox" 
                              className="rounded" 
                              defaultChecked={true}
                            />
                            Artifacts
                          </label>
                          <label className="flex items-center gap-2">
                            <input 
                              type="checkbox" 
                              className="rounded" 
                              defaultChecked={true}
                            />
                            Blur Detection
                          </label>
                          <label className="flex items-center gap-2">
                            <input 
                              type="checkbox" 
                              className="rounded" 
                              defaultChecked={true}
                            />
                            Resolution
                          </label>
                        </div>
                      </div>
                    </div>

                    <div className="pt-2">
                      <Label className="text-xs font-medium mb-1 block">Style Enhancements</Label>
                      <div className="flex flex-wrap gap-2 mt-1">
                        <label className="flex items-center gap-1 px-2 py-1 bg-background rounded-md text-xs border">
                          <input type="checkbox" className="rounded" defaultChecked />
                          Grammar
                        </label>
                        <label className="flex items-center gap-1 px-2 py-1 bg-background rounded-md text-xs border">
                          <input type="checkbox" className="rounded" defaultChecked />
                          SEO
                        </label>
                        <label className="flex items-center gap-1 px-2 py-1 bg-background rounded-md text-xs border">
                          <input type="checkbox" className="rounded" defaultChecked />
                          Length Control
                        </label>
                      </div>
                    </div>
                  </div>
                </details>
              </div>
            </form>
          </Form>
        </div>

        <DialogFooter className="flex flex-wrap gap-2 pt-4 bg-muted/50">
          <div className="flex-1 space-x-2">
            {isEditing && (
              <>
                <Button 
                  type="button"
                  variant="destructive" 
                  size="sm"
                  onClick={handleDelete}
                  className="gap-1"
                >
                  <Trash2 className="w-3 h-3" />
                  Delete
                </Button>
                <Button 
                  type="button"
                  variant="outline" 
                  size="sm"
                  onClick={handleExport}
                  className="gap-1"
                >
                  <Download className="w-3 h-3" />
                  Export JSON
                </Button>
              </>
            )}
            <Button 
              type="button"
              variant="outline" 
              size="sm"
              onClick={handleImport}
              disabled={importing}
              className="gap-1"
            >
              {importing ? (
                <>
                  <div className="w-3 h-3 border-2 border-current rounded-full animate-spin" />
                  Importing...
                </>
              ) : (
                <>
                  <Upload className="w-3 h-3" />
                  Import JSON
                </>
              )}
            </Button>
          </div>
          
          <div className="flex space-x-2">
            <Button 
              type="button"
              variant="outline" 
              size="sm"
              onClick={() => onOpenChange?.(false)}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
            <Button 
              type="submit"
              size="sm"
              onClick={form.handleSubmit(onSubmit)}
              disabled={isSubmitting || !form.formState.isValid}
              className="gap-1"
            >
              {isSubmitting ? (
                <>
                  <div className="w-4 h-4 border-2 border-current rounded-full animate-spin" />
                  {mode === 'create' ? 'Creating...' : 'Saving...'}
                </>
              ) : (
                <>
                  {mode === 'duplicate' ? <Copy className="w-3 h-3" /> : <CheckCircle className="w-3 h-3" />}
                  {mode === 'create' ? 'Create' : mode === 'duplicate' ? 'Duplicate' : 'Save'}
                </>
              )}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default PresetEditor;

// Types export for parent components
export interface PresetEditorProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  preset?: Partial<PresetConfig> | null;
  mode?: 'create' | 'edit' | 'duplicate';
  onSuccess?: (preset: PresetConfig) => void;
}