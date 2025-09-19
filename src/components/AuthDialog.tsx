import React from 'react';
import { 
  Dialog, 
  DialogContent, 
  DialogDescription, 
  DialogHeader, 
  DialogTitle, 
  DialogTrigger 
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card';
import { Separator } from '@/components/ui/separator';
import { 
  Google, 
  Github, 
  Facebook,
  Shield,
  Lock,
  Cloud,
  UserCheck
} from 'lucide-react';
import { useAuthActions } from '@/stores/authStore';
import { Provider } from '@/stores/authStore';

interface AuthDialogProps {
  children: React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function AuthDialog({ children, open, onOpenChange }: AuthDialogProps) {
  const { loginWithProvider, setError } = useAuthActions();

  const providers: {
    id: Provider;
    name: string;
    icon: React.ReactNode;
    description: string;
    privacyNote: string;
  }[] = [
    {
      id: 'google',
      name: 'Google',
      icon: <Google className="w-5 h-5" />,
      description: 'Sign in with your Google account to sync captions across devices',
      privacyNote: 'Google only receives your email and profile info for authentication'
    },
    {
      id: 'github',
      name: 'GitHub',
      icon: <Github className="w-5 h-5" />,
      description: 'Connect with GitHub for developer-focused caption workflows',
      privacyNote: 'GitHub receives basic profile info; no repository access required'
    },
    {
      id: 'facebook',
      name: 'Facebook',
      icon: <Facebook className="w-5 h-5" />,
      description: 'Use Facebook login for social caption sharing features',
      privacyNote: 'Facebook receives your public profile and email for account linking'
    }
  ];

  const handleProviderClick = async (provider: Provider) => {
    try {
      await loginWithProvider(provider);
      if (onOpenChange) {
        onOpenChange(false);
      }
    } catch (error) {
      console.error('Auth dialog error:', error);
      setError('Failed to start authentication. Please try again.');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        {children}
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center space-x-2">
            <Cloud className="w-5 h-5" />
            <span>Choose Your Provider</span>
          </DialogTitle>
          <DialogDescription className="text-sm">
            Select an authentication provider to enable cloud features and sync your captions across devices.
          </DialogDescription>
        </DialogHeader>
        
        <div className="space-y-4 py-2">
          <Separator />
          
          <div className="space-y-3">
            {providers.map((provider) => (
              <HoverCard key={provider.id}>
                <HoverCardTrigger asChild>
                  <Button
                    variant="outline"
                    className="w-full justify-start space-x-3 p-3 h-auto"
                    onClick={() => handleProviderClick(provider.id)}
                  >
                    <div className="flex items-center space-x-3">
                      <div className={cn(
                        'w-8 h-8 rounded-md flex items-center justify-center',
                        provider.id === 'google' && 'bg-blue-500 text-white',
                        provider.id === 'github' && 'bg-gray-800 text-white',
                        provider.id === 'facebook' && 'bg-blue-800 text-white'
                      )}>
                        {provider.icon}
                      </div>
                      <div className="flex-1 text-left">
                        <div className="font-medium">{provider.name}</div>
                        <div className="text-xs text-muted-foreground">Continue with {provider.name}</div>
                      </div>
                      <UserCheck className="w-4 h-4 text-green-500 ml-auto" />
                    </div>
                  </Button>
                </HoverCardTrigger>
                <HoverCardContent className="w-80">
                  <div className="space-y-2">
                    <h4 className="font-medium">{provider.name} Authentication</h4>
                    <p className="text-sm text-muted-foreground">{provider.description}</p>
                    <Separator className="my-2" />
                    <div className="flex items-center space-x-2 text-xs text-muted-foreground">
                      <Lock className="w-3 h-3" />
                      <span>{provider.privacyNote}</span>
                    </div>
                    <div className="flex items-center space-x-2 text-xs text-muted-foreground mt-2">
                      <Shield className="w-3 h-3" />
                      <span>Secure OAuth 2.0 with PKCE protection</span>
                    </div>
                  </div>
                </HoverCardContent>
              </HoverCard>
            ))}
          </div>
        </div>

        <Separator />

        <div className="pt-4 space-y-2 text-xs text-muted-foreground">
          <p>By signing in, you agree to our <span className="underline cursor-pointer">Terms of Service</span> and <span className="underline cursor-pointer">Privacy Policy</span>.</p>
          <p className="text-center">
            Need help? <span className="underline cursor-pointer">Contact support</span>
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}