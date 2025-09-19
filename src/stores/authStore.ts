import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { invoke } from '@tauri-apps/api/tauri';
import { listen } from '@tauri-apps/api/event';

// Types
export interface User {
  id: string;
  name: string;
  email: string;
  avatar?: string;
  provider: 'google' | 'facebook' | 'github';
}

export type Provider = 'google' | 'facebook' | 'github';

interface AuthState {
  // Auth state
  isAuthenticated: boolean;
  isLocalMode: boolean;
  user: User | null;
  provider: Provider | null;
  isLoading: boolean;
  error: string | null;

  // Actions
  setAuthenticated: (auth: boolean, provider?: Provider, user?: User) => void;
  setLocalMode: (local: boolean) => void;
  toggleLocalMode: () => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  
  // SSO Actions
  loginWithProvider: (provider: Provider) => Promise<void>;
  handleAuthCallback: (url: string) => Promise<void>;
  logout: () => Promise<void>;
  getUserProfile: () => Promise<User | null>;
  
  // Initialization
  initializeAuth: () => void;
}

interface OAuthStateParams {
  code?: string;
  state?: string;
  provider?: Provider;
  error?: string;
}

// Global auth state
const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      // Initial state
      isAuthenticated: false,
      isLocalMode: true,
      user: null,
      provider: null,
      isLoading: false,
      error: null,

      // Basic setters
      setAuthenticated: (auth, provider, user) => 
        set({ 
          isAuthenticated: auth, 
          provider: provider || null,
          user: user || null,
          isLocalMode: !auth,
          error: null
        }),
      setLocalMode: (local) => set({ isLocalMode: local }),
      toggleLocalMode: () => {
        const current = get().isLocalMode;
        set({ isLocalMode: !current });
        if (!current && get().isAuthenticated) {
          // Switching to local mode: logout
          get().logout();
        }
      },
      setLoading: (loading) => set({ isLoading: loading }),
      setError: (error) => set({ error }),

      // SSO login - initiates OAuth flow
      loginWithProvider: async (provider: Provider) => {
        try {
          set({ isLoading: true, error: null });
          
          // Call Tauri command to initiate SSO
          const result = await invoke<string>('initiate_sso_login', { 
            provider,
            state: '' // Tauri handles state internally
          });
          
          console.log('SSO initiated:', result);
          // The Tauri command opens the browser; callback will be handled separately
          
        } catch (error) {
          console.error('Login error:', error);
          set({ 
            isLoading: false, 
            error: error instanceof Error ? error.message : 'Login failed',
            isLocalMode: true 
          });
        }
      },

      // Handle OAuth callback from deep link
      handleAuthCallback: async (url: string) => {
        try {
          set({ isLoading: true, error: null });
          
          // Parse URL for OAuth parameters
          const urlObj = new URL(url);
          const params = new URLSearchParams(urlObj.hash.substring(1)) || 
                        new URLSearchParams(urlObj.search);
          
          const code = params.get('code');
          const state = params.get('state');
          const error = params.get('error');
          const provider = params.get('provider') as Provider || get().provider;

          if (error) {
            throw new Error(`OAuth error: ${error}`);
          }

          if (!code || !state || !provider) {
            throw new Error('Missing OAuth parameters');
          }

          // Call Tauri command to handle callback
          const user = await invoke<User>('handle_sso_callback', {
            code,
            state,
            provider,
            receivedState: state // Validate state
          });

          // Update auth state
          get().setAuthenticated(true, provider, user);
          set({ isLoading: false });

          console.log('Auth callback successful:', user);

        } catch (error) {
          console.error('Auth callback error:', error);
          set({ 
            isLoading: false, 
            error: error instanceof Error ? error.message : 'Authentication failed',
            isAuthenticated: false,
            provider: null,
            user: null
          });
        }
      },

      // Logout
      logout: async () => {
        try {
          set({ isLoading: true });
          
          if (get().provider) {
            await invoke<void>('logout', { 
              provider: get().provider 
            });
          }

          // Clear auth state
          set({ 
            isAuthenticated: false, 
            provider: null, 
            user: null, 
            isLocalMode: true,
            error: null,
            isLoading: false 
          });

        } catch (error) {
          console.error('Logout error:', error);
          set({ 
            error: error instanceof Error ? error.message : 'Logout failed',
            isLoading: false 
          });
        }
      },

      // Get current user profile
      getUserProfile: async () => {
        try {
          if (!get().provider) return null;
          
          const user = await invoke<User>('get_user_profile', {
            provider: get().provider
          });
          
          if (user) {
            set({ user });
          }
          
          return user;
        } catch (error) {
          console.error('Get profile error:', error);
          set({ error: error instanceof Error ? error.message : 'Failed to load profile' });
          return null;
        }
      },

      // Initialize auth listener and check for existing session
      initializeAuth: () => {
        // Set up Tauri deep link listener for OAuth callback
        const unlisten = listen<OAuthStateParams>('auth-callback', (event) => {
          console.log('Received auth callback:', event.payload);
          if (event.payload) {
            get().handleAuthCallback(`namer://callback#${new URLSearchParams(event.payload as any).toString()}`);
          }
        });

        // Check for existing authentication on app start
        get().getUserProfile().then((user) => {
          if (user) {
            set({ 
              isAuthenticated: true, 
              provider: user.provider as Provider,
              user,
              isLocalMode: false 
            });
          }
        });

        // Store unlisten function for cleanup
        (window as any).authUnlisten = unlisten;
        
        console.log('Auth listener initialized');
      }
    }),
    {
      name: 'auth-storage',
      partialize: (state) => ({
        isAuthenticated: state.isAuthenticated,
        isLocalMode: state.isLocalMode,
        provider: state.provider,
        user: state.user ? { 
          ...state.user, 
          // Don't persist sensitive data if needed
        } : null,
      }),
    }
  )
);

export default useAuthStore;

// Hook to initialize auth on app mount
export const useAuthInit = () => {
  const initializeAuth = useAuthStore((state) => state.initializeAuth);
  
  // Initialize once on mount
  if (typeof window !== 'undefined' && (window as any).__AUTH_INITIALIZED !== true) {
    initializeAuth();
    (window as any).__AUTH_INITIALIZED = true;
  }
};

// Export individual selectors for convenience
export const useAuthStatus = () => useAuthStore((state) => ({
  isAuthenticated: state.isAuthenticated,
  isLocalMode: state.isLocalMode,
  isLoading: state.isLoading,
  error: state.error
}));

export const useUser = () => useAuthStore((state) => ({
  user: state.user,
  provider: state.provider
}));

export const useAuthActions = () => useAuthStore((state) => ({
  loginWithProvider: state.loginWithProvider,
  logout: state.logout,
  toggleLocalMode: state.toggleLocalMode,
  setLocalMode: state.setLocalMode
}));