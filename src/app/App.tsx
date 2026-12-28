import { useState, useCallback, Component } from 'react';
import type { ReactNode } from 'react';
import { RouterProvider } from 'react-router-dom';
import { router } from '../router';
import { ErrorScreen } from '../components/ui/ErrorScreen';
import { AuthProvider, useAuth } from '../contexts/AuthContext';
import { PlayerProvider } from '../contexts/PlayerContext';
import { LibraryProvider } from '../contexts/LibraryContext';
import { ThemeProvider } from '../contexts/ThemeContext';
import { SettingsProvider } from '../contexts/SettingsContext';
import { CinematicBrandLoader } from '../components/ui/CinematicBrandLoader';

import { FriendsProvider } from '../contexts/FriendsContext';

// Error Boundary Architecture
class ErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean; error: Error | null }> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  render() {
    if (this.state.hasError) {
      return <ErrorScreen />;
    }
    return this.props.children;
  }
}

const AppContent = () => {
  const { isLoading } = useAuth();
  const [loaderFinished, setLoaderFinished] = useState(false);

  const handleFinish = useCallback(() => {
    setLoaderFinished(true);
  }, []);

  return (
    <>
      {!loaderFinished && (
        <CinematicBrandLoader 
          isReady={!isLoading} 
          onFinish={handleFinish} 
        />
      )}
      <RouterProvider router={router} />
    </>
  );
};

export const App = () => {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <AuthProvider>
          <SettingsProvider>
            <LibraryProvider>
              <PlayerProvider>
                <FriendsProvider>
                  <AppContent />
                </FriendsProvider>
              </PlayerProvider>
            </LibraryProvider>
          </SettingsProvider>
        </AuthProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
};

