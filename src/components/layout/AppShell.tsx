import { useState, useEffect, useLayoutEffect, useRef, Suspense } from 'react';
import { useLocation } from 'react-router-dom';

const PageFallback = () => (
  <div style={{ display: 'flex', justifyContent: 'center', padding: '64px 0' }}>
    <div style={{ width: 32, height: 32, border: '3px solid rgba(220,38,38,0.2)', borderTopColor: 'var(--brand-red, #dc2626)', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
  </div>
);
import { Sidebar } from './Sidebar';
import { MobileDrawer } from './MobileDrawer';
import { MobileHeader } from './MobileHeader';
import { BottomNavigation } from './BottomNavigation';
import { MiniPlayer } from '../player/MiniPlayer';
import { TopHeader } from './TopHeader';
import { JoinRequestToast } from '../friends/JoinRequestToast';
import { ToastHost } from '../ui/Toast';

interface AppShellProps {
  children: React.ReactNode;
}

export const AppShell = ({ children }: AppShellProps) => {
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  // All pages share one scroll area, so a new page must start at its top
  const mainRef = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  useLayoutEffect(() => { mainRef.current?.scrollTo(0, 0); }, [pathname]);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  return (
    <div style={{ 
      display: 'flex', 
      // dvh = visible viewport on mobile browsers (100vh hid the bottom nav under the URL bar)
      height: '100dvh', 
      width: '100%',
      overflow: 'hidden',
      backgroundColor: 'var(--bg-primary)'
    }}>
      {/* Desktop Sidebar */}
      {!isMobile && (
        <div style={{ flexShrink: 0, width: 'var(--sidebar-width)' }}>
          <Sidebar />
        </div>
      )}

      {/* Mobile Drawer */}
      {isMobile && (
        <MobileDrawer 
          isOpen={isDrawerOpen} 
          onClose={() => setIsDrawerOpen(false)} 
        />
      )}

      {/* Main Content Area */}
      <div style={{ 
        flex: 1, 
        display: 'flex', 
        flexDirection: 'column', 
        minWidth: 0, /* Crucial for preventing flex children from overflowing */
        position: 'relative'
      }}>
        {isMobile ? <MobileHeader onMenuClick={() => setIsDrawerOpen(true)} /> : <TopHeader />}
        
        <main ref={mainRef} style={{ 
          flex: 1, 
          overflowY: 'auto', 
          overflowX: 'hidden',
          padding: isMobile ? '16px' : '32px', 
          paddingBottom: isMobile ? 'calc(var(--mobile-nav-height) + var(--miniplayer-height) + 24px)' : 'calc(var(--miniplayer-height) + 32px)' 
        }}>
          <Suspense fallback={<PageFallback />}>{children}</Suspense>
        </main>

        {/* Global Player UI */}
        <div style={{ 
          position: 'absolute', 
          bottom: isMobile ? 'var(--mobile-nav-height)' : 0, 
          left: 0, 
          right: 0,
          zIndex: 50 
        }}>
          <MiniPlayer />
        </div>
        
        {isMobile && <BottomNavigation />}

        {/* Listen-together: host can admit friends from any page */}
        <JoinRequestToast />
        <ToastHost />
      </div>
    </div>
  );
};
