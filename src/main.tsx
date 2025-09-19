import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthInit } from './stores/authStore';

const queryClient = new QueryClient();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthInitializer>
        <App />
      </AuthInitializer>
    </QueryClientProvider>
  </React.StrictMode>,
);

// Component to initialize auth after React mounts
function AuthInitializer({ children }: { children: React.ReactNode }) {
  const initializeAuth = useAuthInit();
  
  return <>{children}</>;
}