import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Spinner } from './components/ui/Feedback';
import { useAuth } from './hooks/useAuth';
import { AppLayout } from './layouts/AppLayout';
import { HomePage } from './pages/Home';
import { LoginPage, RegisterPage } from './pages/Auth';

const DiscoverPage = lazy(() => import('./pages/Discover'));
const BrowsePage = lazy(() => import('./pages/Browse'));
const SearchPage = lazy(() => import('./pages/Search'));
const ExplorePage = lazy(() => import('./pages/Explore'));
const MediaPage = lazy(() => import('./pages/MediaDetails'));
const WatchPage = lazy(() => import('./pages/Watch'));
const LibraryPage = lazy(() => import('./pages/Library'));
const WatchlistPage = lazy(() => import('./pages/Watchlist'));
const HistoryPage = lazy(() => import('./pages/History'));
const SocialPage = lazy(() => import('./pages/Social'));
const ProfilePage = lazy(() => import('./pages/Profile'));
const ListPage = lazy(() => import('./pages/ListDetail'));
const SettingsPage = lazy(() => import('./pages/Settings'));
const AdminPage = lazy(() => import('./pages/admin/Admin'));
const NotFoundPage = lazy(() => import('./pages/NotFound'));

/** Client-side guard for a nicer UX. Every protected API route is also enforced server-side. */
export function Protected({ children, admin }: { children: ReactNode; admin?: boolean }) {
  const { user, status } = useAuth();
  const loc = useLocation();
  if (status === 'loading') return <Spinner className="py-32" />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  if (admin && user.role !== 'ADMIN') return <Navigate to="/" replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <Suspense fallback={<Spinner className="py-32" />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/watch/:id" element={<Protected><WatchPage /></Protected>} />
        <Route path="/watch/:id/:episodeId" element={<Protected><WatchPage /></Protected>} />
        <Route element={<AppLayout />}>
          <Route index element={<HomePage />} />
          <Route path="/discover" element={<DiscoverPage />} />
          <Route path="/movies" element={<BrowsePage kind="movies" />} />
          <Route path="/tv" element={<BrowsePage kind="tv" />} />
          <Route path="/anime" element={<BrowsePage kind="anime" />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/explore" element={<ExplorePage />} />
          <Route path="/media/:id" element={<MediaPage />} />
          <Route path="/library" element={<Protected><LibraryPage /></Protected>} />
          <Route path="/watchlist" element={<Protected><WatchlistPage /></Protected>} />
          <Route path="/history" element={<Protected><HistoryPage /></Protected>} />
          <Route path="/social" element={<SocialPage />} />
          <Route path="/profile/:username" element={<ProfilePage />} />
          <Route path="/lists/:id" element={<ListPage />} />
          <Route path="/settings" element={<Protected><SettingsPage /></Protected>} />
          <Route path="/admin" element={<Protected admin><AdminPage /></Protected>} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
