import React from 'react';
import { ThemeProvider } from 'next-themes';
import { Layout } from '@/components/Layout';
import { LeftSidebar } from '@/components/LeftSidebar';
import { MainPanel } from '@/components/MainPanel';
import { RightSidebar } from '@/components/RightSidebar';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  useThemeStore,
  useAuthStore,
  useQueueStore,
  useLayoutStore,
  usePresetStore,
  useFilenameStore
} from '@/stores/appStore';
import './index.css';

function App() {
  // Zustand hooks for different state slices
  const {
    isDarkMode,
    toggleDarkMode
  } = useThemeStore();

  const {
    isAuthenticated,
    isLocalMode,
    userProvider,
    logout,
    enableAuth
  } = useAuthStore();

  const {
    queue,
    selectedItem,
    selectedItemCount,
    addToQueue,
    setSelectedItem,
    setSelectedItemCount
  } = useQueueStore();

  const {
    rightSidebarExpanded,
    setRightSidebarExpanded
  } = useLayoutStore();

  const {
    currentPreset,
    setCurrentPreset,
    presets
  } = usePresetStore();

  const {
    suggestedFilename,
    applyFilename
  } = useFilenameStore();

  const handleFilesDropped = (files: File[]) => {
    console.log('Files dropped:', files);
    // Create queue items from dropped files
    const newItems = files.map((file, index) => ({
      id: `${Date.now()}-${index}`,
      filename: file.name,
      thumbnail: 'https://via.placeholder.com/80x60?text=' + file.name.split('.')[0],
      status: 'pending' as const,
      progress: 0,
      eta: '00:00'
    }));
    addToQueue(newItems);
  };

  const handleCaptionChange = (caption: string) => {
    console.log('Caption changed:', caption);
    // Save caption logic would go here
  };

  const handlePresetChange = (preset: typeof currentPreset) => {
    setCurrentPreset(preset);
  };

  const handleApplyFilename = (filename: string) => {
    applyFilename(filename);
  };

  const handleExport = (format: 'csv' | 'txt' | 'md') => {
    console.log(`Exporting as ${format.toUpperCase()}`);
    // Export logic would go here
  };

  const handleRightSidebarHover = (expanded: boolean) => {
    setRightSidebarExpanded(expanded);
  };

  const handleEnableAuthClick = () => {
    enableAuth('google'); // Default provider
  };

  const handleLogoutClick = () => {
    logout();
  };

  const handleThemeToggleClick = () => {
    toggleDarkMode();
  };

  // Dashboard content with queue stats
  const renderDashboardContent = () => (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Dashboard</h1>
          <p className="text-muted-foreground mt-1">
            Welcome to your captioning workspace
          </p>
        </div>
        <div className="flex items-center space-x-2">
          <Badge variant="secondary" className="text-sm">
            {isLocalMode ? 'Local Mode' : 'Cloud Mode'}
          </Badge>
          <Button size="sm" variant="outline">
            New Project
          </Button>
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid gap-6 md:grid-cols-3">
        <Card className="backdrop-blur-md bg-white/10 border-white/20">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg flex items-center gap-2">
              <span className="w-2 h-2 bg-green-500 rounded-full"></span>
              Processing
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">
              {queue.filter(q => q.status === 'processing').length}
            </div>
            <p className="text-sm text-muted-foreground">Active jobs</p>
          </CardContent>
        </Card>

        <Card className="backdrop-blur-md bg-white/10 border-white/20">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg flex items-center gap-2">
              <span className="w-2 h-2 bg-blue-500 rounded-full"></span>
              In Queue
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">
              {queue.filter(q => q.status === 'pending').length}
            </div>
            <p className="text-sm text-muted-foreground">Waiting to process</p>
          </CardContent>
        </Card>

        <Card className="backdrop-blur-md bg-white/10 border-white/20">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg flex items-center gap-2">
              <span className="w-2 h-2 bg-gray-500 rounded-full"></span>
              Completed
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">
              {queue.filter(q => q.status === 'completed').length}
            </div>
            <p className="text-sm text-muted-foreground">Finished captions</p>
          </CardContent>
        </Card>
      </div>

      {/* Quick Actions */}
      <Card className="backdrop-blur-md bg-white/10 border-white/20">
        <CardHeader>
          <CardTitle>Quick Actions</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-3">
          <Button className="w-full bg-gradient-to-r from-blue-500 to-purple-600 hover:from-blue-600 hover:to-purple-700">
            Process New Videos
          </Button>
          <Button variant="outline" className="w-full">
            Review Captions
          </Button>
          <Button variant="outline" className="w-full">
            Export Batch
          </Button>
        </CardContent>
      </Card>

      {/* Recent Activity */}
      <Card className="backdrop-blur-md bg-white/10 border-white/20">
        <CardHeader>
          <CardTitle>Recent Activity</CardTitle>
        </CardHeader>
        <CardContent>
          {queue.length > 0 ? (
            <div className="space-y-3">
              {queue.slice(-3).reverse().map((item) => (
                <div key={item.id} className="flex items-center justify-between py-2 border-b border-border/20 last:border-b-0">
                  <div className="flex items-center space-x-3">
                    <div className="w-8 h-6 bg-muted rounded overflow-hidden">
                      <img
                        src={item.thumbnail}
                        alt={item.filename}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium truncate">{item.filename}</p>
                      <p className="text-xs text-muted-foreground truncate">
                        {item.status === 'processing' ? `${item.progress}% complete` : 
                         item.status.charAt(0).toUpperCase() + item.status.slice(1)}
                      </p>
                    </div>
                  </div>
                  <Badge variant={item.status === 'completed' ? "default" : "secondary"} size="sm">
                    {item.eta}
                  </Badge>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-center py-8">
              <p className="text-muted-foreground">No recent activity</p>
              <p className="text-sm text-muted-foreground/70 mt-1">
                Drop video files to start captioning
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );

  // For now, always show dashboard (can implement routing later)
  const mainContent = renderDashboardContent();

  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
      <div className={isDarkMode ? 'dark' : ''}>
        <Layout
          leftSidebar={
            <LeftSidebar
              isDarkMode={isDarkMode}
              onThemeToggle={handleThemeToggleClick}
              isAuthenticated={isAuthenticated}
              isLocalMode={isLocalMode}
              userProvider={userProvider}
              onLogout={handleLogoutClick}
              onEnableAuth={handleEnableAuthClick}
            />
          }
          mainPanel={
            <MainPanel
              onFilesDropped={handleFilesDropped}
              queue={queue}
              selectedItem={selectedItem}
              onCaptionChange={handleCaptionChange}
            />
          }
          rightSidebar={
            <div
              onMouseEnter={() => handleRightSidebarHover(true)}
              onMouseLeave={() => handleRightSidebarHover(false)}
            >
              <RightSidebar
                isExpanded={rightSidebarExpanded}
                currentPreset={currentPreset}
                onPresetChange={handlePresetChange}
                suggestedFilename={suggestedFilename}
                onApplyFilename={handleApplyFilename}
                onExport={handleExport}
                selectedItemCount={selectedItemCount}
              />
            </div>
          }
          className="min-h-screen"
        />
      </div>
    </ThemeProvider>
  );
}

export default App;