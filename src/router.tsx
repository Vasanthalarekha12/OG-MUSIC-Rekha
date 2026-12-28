import { lazyPage as lazy } from './utils/lazyPage';
import { createBrowserRouter, Navigate } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import { Home } from './pages/home/Home';
import { Login } from './pages/auth/Login';
import { Register } from './pages/auth/Register';
import { ForgotPassword } from './pages/auth/ForgotPassword';
import { ResetPassword } from './pages/auth/ResetPassword';
import { PlaceholderPage } from './components/ui/PlaceholderPage';
import { AdminLayout } from './components/layout/AdminLayout';
import { LoaderPreview } from './pages/preview/LoaderPreview';
import { ErrorScreen } from './components/ui/ErrorScreen';

// Route-level code splitting: each page downloads only when first opened,
// so the first load (Home) is much lighter on mobile data.
const Explore = lazy(() => import('./pages/explore/Explore').then(m => ({ default: m.Explore })));
const Albums = lazy(() => import('./pages/albums/Albums').then(m => ({ default: m.Albums })));
const Artists = lazy(() => import('./pages/artists/Artists').then(m => ({ default: m.Artists })));
const Genres = lazy(() => import('./pages/genres/Genres').then(m => ({ default: m.Genres })));
const Playlists = lazy(() => import('./pages/playlists/Playlists').then(m => ({ default: m.Playlists })));
const Favorites = lazy(() => import('./pages/favorites/Favorites').then(m => ({ default: m.Favorites })));
const History = lazy(() => import('./pages/history/History').then(m => ({ default: m.History })));
const MostPlayed = lazy(() => import('./pages/history/MostPlayed').then(m => ({ default: m.MostPlayed })));
const PlaylistDetails = lazy(() => import('./pages/playlists/PlaylistDetails').then(m => ({ default: m.PlaylistDetails })));
const Queue = lazy(() => import('./pages/queue/Queue').then(m => ({ default: m.Queue })));
const Search = lazy(() => import('./pages/search/Search').then(m => ({ default: m.Search })));
const AlbumDetails = lazy(() => import('./pages/albums/AlbumDetails').then(m => ({ default: m.AlbumDetails })));
const ArtistDetails = lazy(() => import('./pages/artists/ArtistDetails').then(m => ({ default: m.ArtistDetails })));
const GenreDetails = lazy(() => import('./pages/genres/GenreDetails').then(m => ({ default: m.GenreDetails })));
const Settings = lazy(() => import('./pages/settings/Settings').then(m => ({ default: m.Settings })));
const YouTube = lazy(() => import('./pages/youtube/YouTube').then(m => ({ default: m.YouTube })));
const AdminDashboard = lazy(() => import('./pages/admin/AdminDashboard').then(m => ({ default: m.AdminDashboard })));
const Friends = lazy(() => import('./pages/friends/Friends').then(m => ({ default: m.Friends })));

// errorElement: a crashing page shows our screen, not React Router's developer error
export const router = createBrowserRouter([{ errorElement: <ErrorScreen />, children: [
  { path: '/loader-preview', element: <LoaderPreview /> },
  {
    path: '/',
    element: <AppShell><Navigate to="/home" replace /></AppShell>,
  },
  {
    path: '/home',
    element: <AppShell><Home /></AppShell>,
  },
  {
    path: '/explore',
    element: <AppShell><Explore /></AppShell>,
  },
  { path: '/albums', element: <AppShell><Albums /></AppShell> },
  { path: '/album/:id', element: <AppShell><AlbumDetails /></AppShell> },
  { path: '/artists', element: <AppShell><Artists /></AppShell> },
  { path: '/artist/:id', element: <AppShell><ArtistDetails /></AppShell> },
  { path: '/genres', element: <AppShell><Genres /></AppShell> },
  { path: '/genre/:id', element: <AppShell><GenreDetails /></AppShell> },
  { path: '/playlists', element: <AppShell><Playlists /></AppShell> },
  { path: '/playlist/:id', element: <AppShell><PlaylistDetails /></AppShell> },
  { path: '/friends', element: <AppShell><Friends /></AppShell> },
  { path: '/friends/invite/:token', element: <AppShell><Friends /></AppShell> },
  // Short invite links: og-music-rekha.vercel.app/j/abcd2345
  { path: '/j/:token', element: <AppShell><Friends /></AppShell> },
  { path: '/favorites', element: <AppShell><Favorites /></AppShell> },
  { path: '/history', element: <AppShell><History /></AppShell> },
  { path: '/most-played', element: <AppShell><MostPlayed /></AppShell> },
  { path: '/queue', element: <AppShell><Queue /></AppShell> },
  { path: '/youtube', element: <AppShell><YouTube /></AppShell> },
  { path: '/settings', element: <AppShell><Settings /></AppShell> },
  { path: '/search', element: <AppShell><Search /></AppShell> },
  
  // Real Cinematic Auth Routes
  { path: '/login', element: <Login /> },
  { path: '/register', element: <Register /> },
  { path: '/forgot-password', element: <ForgotPassword /> },
  { path: '/reset-password', element: <ResetPassword /> },
  
  // Admin routes architecture
  { 
    path: '/admin', 
    element: <AdminLayout><AdminDashboard /></AdminLayout> 
  },
  { 
    path: '/admin/songs', 
    element: <AdminLayout><PlaceholderPage title="Manage Songs" /></AdminLayout> 
  },
  { 
    path: '/admin/albums', 
    element: <AdminLayout><PlaceholderPage title="Manage Albums" /></AdminLayout> 
  },
  { 
    path: '/admin/artists', 
    element: <AdminLayout><PlaceholderPage title="Manage Artists" /></AdminLayout> 
  },
  { 
    path: '/admin/users', 
    element: <AdminLayout><PlaceholderPage title="Manage Users" /></AdminLayout> 
  },

  // Unknown address (old or mistyped link): go Home
  { path: '*', element: <AppShell><Navigate to="/home" replace /></AppShell> },
] }]);
