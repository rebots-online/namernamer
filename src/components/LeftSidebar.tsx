import React, { useState } from 'react';
import { 
  LayoutDashboard, 
  Film, 
  Settings, 
  Palette, 
  FileText, 
  Plus 
} from 'lucide-react';
import { Button } from './ui/button';
import { Switch } from './ui/switch';
import { Separator } from './ui/separator';
import { Badge } from './ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { HoverCard, HoverCardContent, HoverCardTrigger } from './ui/hover-card';
import { PresetConfig } from '../services/captionService';
import { getDatabaseService } from '../services/database';
import { useThemeStore } from '../stores/themeStore';
import AuthDialog from './AuthDialog';

interface LeftSidebarProps {
  className?: string;
}

interface PresetCardProps {
  preset: PresetConfig;
  onSelect?: (preset: PresetConfig) => void;
  readOnly?: boolean;
  showSample?: boolean;
}

const PresetCard: React.FC<PresetCardProps> = ({ preset, onSelect, readOnly = false, showSample = true }) => {
  const [hovered, setHovered] = useState(false);
  
  const sampleOutput = showSample ? generateSampleOutput(preset) : '';
  const modelCompat = preset.modelPreference === 'auto' ? 'All Models' : preset.modelPreference.toUpperCase();
  const charRange = `${preset.maxLength} chars`;
  const safetyBadge = preset.safetyLevel === 'strict' ? 'PG-Safe' : preset.safetyLevel;

  return (
    <Card 
      className={cn(
        "w-full cursor-pointer transition-all duration-200 hover:shadow-md border-border",
        hovered && !readOnly && "border-primary shadow-md ring-1 ring-primary/20",
        readOnly && "opacity-70 cursor-default"
      )}
      onMouseEnter={() => !readOnly && setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={() => !readOnly && onSelect?.(preset)}
    >
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between">
          <div className="space-y-1">
            <CardTitle className="text-sm font-medium leading-tight line-clamp-1">
              {preset.name}
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed line-clamp-2">
              {preset.description}
            </CardDescription>
          </div>
          <div className="flex flex-col items-end space-y-1 ml-2">
            <Badge variant="outline" className="text-xs px-2 py-0.5">
              {modelCompat}
            </Badge>
            <Badge variant="secondary" className="text-xs px-2 py-0.5">
              {charRange}
            </Badge>
            {!readOnly && (
              <Badge variant={preset.safetyLevel === 'strict' ? 'default' : 'outline'} className="text-xs">
                {safetyBadge}
              </Badge>
            )}
          </div>
        </div>
      </CardHeader>
      
      {showSample && (
        <CardContent className="pt-0 pb-3">
          <Separator className="my-2" />
          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground mb-1">Sample Output:</p>
            <p className="text-xs leading-relaxed text-foreground/80 line-clamp-3 bg-muted/50 p-2 rounded-sm">
              {sampleOutput}
            </p>
            {preset.postProcessing && (
              <div className="flex flex-wrap gap-1 mt-2">
                {Object.entries(preset.postProcessing).map(([key, value]) => (
                  <Badge key={key} variant="outline" className="text-xs">
                    {key}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        </CardContent>
      )}
      
      {!readOnly && (
        <CardContent className="pt-0 pb-2">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Version {preset.version} • {new Date(preset.createdAt).toLocaleDateString()}</span>
            <div className="flex gap-1">
              <HoverCard>
                <HoverCardTrigger asChild>
                  <Button variant="ghost" size="sm" className="h-5 w-5 p-0">
                    <FileText className="h-3 w-3" />
                  </Button>
                </HoverCardTrigger>
                <HoverCardContent className="w-64">
                  <div className="space-y-1">
                    <h4 className="font-medium">Template Preview</h4>
                    <p className="text-sm text-muted-foreground whitespace-pre-wrap">
                      {preset.promptTemplate.substring(0, 100)}...
                    </p>
                  </div>
                </HoverCardContent>
              </HoverCard>
              <Button variant="ghost" size="sm" className="h-5 w-5 p-0">
                <Plus className="h-3 w-3" />
              </Button>
            </div>
          </div>
        </CardContent>
      )}
    </Card>
  );
};

const PresetsPanel: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'built-in' | 'custom' | 'templates'>('built-in');
  const [presets, setPresets] = useState<PresetConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedPreset, setSelectedPreset] = useState<PresetConfig | null>(null);

  React.useEffect(() => {
    loadPresets();
  }, []);

  const loadPresets = async () => {
    try {
      setLoading(true);
      const db = getDatabaseService();
      const allPresets = await db.getAllPresets();
      
      // Filter and categorize
      const builtIn = allPresets.filter(p => !p.is_custom && p.is_active);
      const custom = allPresets.filter(p => p.is_custom && p.is_active);
      const templates = allPresets.filter(p => !p.is_active); // Inactive as templates
      
      setPresets([
        ...builtIn.map(p => ({ ...p, category: 'built-in' as const })),
        ...custom.map(p => ({ ...p, category: 'custom' as const })),
        ...templates.map(p => ({ ...p, category: 'templates' as const })),
      ]);
    } catch (error) {
      console.error('Failed to load presets:', error);
    } finally {
      setLoading(false);
    }
  };

  const filteredPresets = presets.filter(p => {
    if (activeTab === 'built-in') return p.category === 'built-in';
    if (activeTab === 'custom') return p.category === 'custom';
    if (activeTab === 'templates') return p.category === 'templates';
    return true;
  });

  const handlePresetSelect = (preset: PresetConfig) => {
    setSelectedPreset(preset);
    // Emit to app store or parent for RightSidebar integration
    // appStore.setCurrentPreset(preset.name);
  };

  const handleCreateNew = () => {
    // Open PresetEditor dialog (implemented in step 5)
    // setShowPresetEditor(true);
    console.log('Open PresetEditor dialog');
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-center space-y-2">
          <div className="w-6 h-6 border-2 border-primary/20 border-t-primary rounded-full animate-spin mx-auto" />
          <p className="text-sm text-muted-foreground">Loading presets...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full p-4 space-y-4 overflow-y-auto">
      {/* Header */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-semibold">Caption Presets</h1>
          <Button 
            variant="outline" 
            size="sm" 
            onClick={handleCreateNew}
            className="gap-1"
          >
            <Plus className="w-3 h-3" />
            New Preset
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          Configure caption styles and processing rules for different use cases.
        </p>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-2 text-xs">
        <div className="text-center p-2 bg-muted rounded">
          <div className="font-medium text-foreground">{presets.filter(p => !p.is_custom).length}</div>
          <div className="text-muted-foreground">Built-in</div>
        </div>
        <div className="text-center p-2 bg-muted rounded">
          <div className="font-medium text-foreground">{presets.filter(p => p.is_custom).length}</div>
          <div className="text-muted-foreground">Custom</div>
        </div>
        <div className="text-center p-2 bg-muted rounded">
          <div className="font-medium text-foreground">{presets.length}</div>
          <div className="text-muted-foreground">Total</div>
        </div>
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as any)} className="flex-1">
        <TabsList className="grid w-full grid-cols-3">
          <TabsTrigger value="built-in">Built-in</TabsTrigger>
          <TabsTrigger value="custom">Custom</TabsTrigger>
          <TabsTrigger value="templates">Templates</TabsTrigger>
        </TabsList>

        <TabsContent value="built-in" className="mt-4 space-y-3">
          <div className="space-y-3">
            {filteredPresets.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                <Palette className="w-8 h-8 mx-auto mb-2 opacity-50" />
                <p className="text-sm">No built-in presets available</p>
              </div>
            ) : (
              filteredPresets.map((preset) => (
                <PresetCard
                  key={preset.id}
                  preset={preset}
                  readOnly={true}
                  onSelect={handlePresetSelect}
                />
              ))
            )}
          </div>
        </TabsContent>

        <TabsContent value="custom" className="mt-4 space-y-3">
          <div className="space-y-3">
            {filteredPresets.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                <Plus className="w-8 h-8 mx-auto mb-2 opacity-50" />
                <p className="text-sm">No custom presets yet</p>
                <p className="text-xs">Create your first preset to get started</p>
                <Button variant="link" size="sm" onClick={handleCreateNew} className="mt-2 p-0 h-auto">
                  Create New Preset
                </Button>
              </div>
            ) : (
              filteredPresets.map((preset) => (
                <PresetCard
                  key={preset.id}
                  preset={preset}
                  onSelect={handlePresetSelect}
                />
              ))
            )}
          </div>
        </TabsContent>

        <TabsContent value="templates" className="mt-4 space-y-3">
          <div className="space-y-3">
            {filteredPresets.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                <FileText className="w-8 h-8 mx-auto mb-2 opacity-50" />
                <p className="text-sm">No template presets available</p>
              </div>
            ) : (
              filteredPresets.map((preset) => (
                <PresetCard
                  key={preset.id}
                  preset={preset}
                  showSample={false}
                  onSelect={handlePresetSelect}
                />
              ))
            )}
          </div>
        </TabsContent>
      </Tabs>

      {/* Quick Actions */}
      {selectedPreset && (
        <div className="pt-4 border-t border-border/50 space-y-2">
          <Separator />
          <div className="space-y-2">
            <h3 className="text-sm font-medium">Selected: {selectedPreset.name}</h3>
            <div className="flex gap-2">
              <Button 
                variant="outline" 
                size="sm" 
                className="flex-1"
                onClick={() => {/* Apply to queue */}}
              >
                Apply to Queue
              </Button>
              <Button 
                variant="ghost" 
                size="sm"
                onClick={() => {/* Quick preview */}}
              >
                Preview
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// Generate sample output for preset preview
function generateSampleOutput(preset: PresetConfig): string {
  const sampleImage = {
    filename: 'sunset_beach',
    dimensions: '1920x1080',
    date: '2024-01-15',
    technical: 'JPEG, 2.1MB, landscape orientation',
    composition: 'rule of thirds, golden hour lighting',
    image_description: 'A vibrant sunset over a tropical beach with palm trees silhouetted against orange and purple skies, gentle waves lapping at the shore, and distant mountains on the horizon.'
  };

  let sample = preset.promptTemplate
    .replace(/\{\{image_description\}\}/g, sampleImage.image_description)
    .replace(/\{\{filename\}\}/g, sampleImage.filename)
    .replace(/\{\{dimensions\}\}/g, sampleImage.dimensions)
    .replace(/\{\{date\}\}/g, sampleImage.date)
    .replace(/\{\{technical\}\}/g, sampleImage.technical)
    .replace(/\{\{composition\}\}/g, sampleImage.composition)
    .substring(0, 150); // Truncate for preview

  // Add model/temperature info
  sample += ` [${preset.modelPreference}, Temp: ${preset.temperature.toFixed(1)}]`;

  return sample;
}

const LeftSidebar: React.FC<LeftSidebarProps> = ({ className }) => {
  const { isDarkMode, toggleDarkMode } = useThemeStore();
  const [activeView, setActiveView] = useState<'main' | 'presets'>('main');
  const [authDialogOpen, setAuthDialogOpen] = useState(false);

  const navItems = [
    { icon: LayoutDashboard, label: 'Dashboard', href: '/', view: 'main' as const },
    { icon: Film, label: 'Caption Queue', href: '/queue', view: 'main' as const },
    { icon: Palette, label: 'Presets', href: '/presets', view: 'presets' as const },
    { icon: Settings, label: 'Settings', href: '/settings', view: 'main' as const },
  ];

  const handleNavClick = (view: 'main' | 'presets') => {
    setActiveView(view);
  };

  const handleEnableAuth = () => {
    setAuthDialogOpen(true);
  };

  return (
    <aside className={cn(
      "flex flex-col h-full bg-card",
      className
    )}>
      {/* Navigation */}
      <div className="p-4 border-b border-border">
        <div className="space-y-2">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-8 h-8 bg-primary rounded-lg flex items-center justify-center">
              <Film className="w-4 h-4 text-primary-foreground" />
            </div>
            <h1 className="text-xl font-bold">NameRamer</h1>
          </div>
          
          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeView === item.view;
              return (
                <Button
                  key={item.href}
                  variant={isActive ? "secondary" : "ghost"}
                  className={cn(
                    "w-full justify-start",
                    isActive 
                      ? "bg-accent text-accent-foreground hover:bg-accent/80" 
                      : "text-muted-foreground hover:text-foreground hover:bg-accent/50"
                  )}
                  onClick={() => handleNavClick(item.view)}
                >
                  <Icon className="w-4 h-4 mr-3 flex-shrink-0" />
                  {item.label}
                </Button>
              );
            })}
          </nav>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-hidden">
        {activeView === 'presets' ? (
          <PresetsPanel />
        ) : (
          <div className="p-4 space-y-4">
            {/* Recent Activity */}
            <div className="space-y-2">
              <h3 className="text-sm font-medium text-muted-foreground">Recent Activity</h3>
              <div className="space-y-2 text-xs text-muted-foreground">
                <div className="flex items-center justify-between">
                  <span>Processed 12 images</span>
                  <Badge variant="secondary" className="text-xs">Today</Badge>
                </div>
                <div className="flex items-center justify-between">
                  <span>Generated 45 captions</span>
                  <Badge variant="secondary" className="text-xs">This week</Badge>
                </div>
              </div>
            </div>

            <Separator />

            {/* Settings */}
            <div className="space-y-3">
              <h3 className="text-sm font-medium text-muted-foreground">Preferences</h3>
              
              <div className="flex items-center justify-between p-3 bg-accent/50 rounded-lg">
                <span className="text-sm font-medium text-muted-foreground">Dark Mode</span>
                <Switch
                  checked={isDarkMode}
                  onCheckedChange={toggleDarkMode}
                  className="data-[state=checked]:bg-blue-500"
                />
              </div>

              <div className="p-3 bg-accent/50 rounded-lg">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-muted-foreground">Auto-save Captions</span>
                  <Switch checked={true} disabled className="data-[state=checked]:bg-blue-500" />
                </div>
                <p className="text-xs text-muted-foreground mt-1">Automatically save generated captions to your library</p>
              </div>
            </div>

            <Separator />

            {/* Authentication */}
            <div className="text-center py-4">
              <User className="w-8 h-8 mx-auto mb-2 text-muted-foreground" />
              <p className="text-sm text-muted-foreground mb-2">Sign in to sync captions across devices</p>
              <AuthDialog 
                open={authDialogOpen} 
                onOpenChange={setAuthDialogOpen}
              >
                <Button 
                  variant="outline" 
                  size="sm" 
                  onClick={handleEnableAuth}
                  className="w-full"
                >
                  Sign In
                </Button>
              </AuthDialog>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};

export default LeftSidebar;