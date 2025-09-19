import React from 'react';
import { cn } from '@/lib/utils';

interface LayoutProps {
  leftSidebar?: React.ReactNode;
  mainPanel?: React.ReactNode;
  rightSidebar?: React.ReactNode;
  className?: string;
}

export function Layout({
  leftSidebar,
  mainPanel,
  rightSidebar,
  className,
}: LayoutProps) {
  return (
    <div className={cn(
      "grid grid-cols-1 md:grid-cols-[1fr_3fr_1fr] h-screen bg-background",
      "dark:bg-gray-900",
      className
    )}>
      {/* Left Sidebar - Fixed on desktop, full width on mobile */}
      <aside className={cn(
        "col-span-1 border-r border-border bg-card/80 backdrop-blur-md",
        "dark:border-gray-700 dark:bg-gray-800/80",
        "md:w-64 md:fixed md:h-full md:z-10"
      )}>
        {leftSidebar}
      </aside>

      {/* Main Panel - Flexible content area */}
      <main className={cn(
        "col-span-1 md:col-span-3 md:ml-0 lg:ml-64",
        "p-6 overflow-y-auto",
        "md:col-start-2 lg:col-start-3"
      )}>
        {mainPanel}
      </main>

      {/* Right Sidebar - Collapsible, expands on hover */}
      <aside className={cn(
        "col-span-1 hidden md:block",
        "border-l border-border bg-card/80 backdrop-blur-md",
        "dark:border-gray-700 dark:bg-gray-800/80",
        "w-64 ml-4 hover:w-80 transition-all duration-300 ease-in-out",
        "overflow-hidden",
        "fixed right-0 top-0 h-full z-20"
      )}>
        <div className="h-full w-full group">
          <div className={cn(
            "absolute inset-0 bg-gradient-to-r from-transparent to-white/10 dark:to-gray-900/10",
            "pointer-events-none transition-opacity duration-300"
          )} />
          {rightSidebar}
        </div>
      </aside>

      {/* Mobile overlay for right sidebar toggle if needed */}
      {rightSidebar && (
        <div className="md:hidden fixed inset-0 bg-black/50 z-30" />
      )}
    </div>
  );
}