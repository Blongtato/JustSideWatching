import { Clapperboard, Compass, Eye, Film, Home, Library, LogIn, LogOut, PanelLeftClose, PanelLeftOpen, Plug, Search, Settings, Shield, Sparkles, Tv, User, Users } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { NotificationBell } from '@/components/NotificationBell';
import { SearchBox } from '@/components/SearchBox';
import { ButtonLink } from '@/components/ui/Button';
import { Avatar } from '@/components/ui/Misc';
import { useAuth } from '@/hooks/useAuth';
import { cn } from '@/lib/cn';
import { API_ORIGIN } from '@/services/api';

const NAV = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/discover', label: 'Discover', icon: Compass },
  { to: '/movies', label: 'Movies', icon: Film },
  { to: '/tv', label: 'TV Shows', icon: Tv },
  { to: '/anime', label: 'Anime', icon: Sparkles },
  { to: '/explore', label: 'Explore providers', icon: Plug },
  { to: '/library', label: 'My Library', icon: Library },
  { to: '/social', label: 'Social', icon: Users },
  { to: '/settings', label: 'Settings', icon: Settings },
];

function readCollapsed() {
  try { return localStorage.getItem('jsw.sidebar') === 'collapsed'; } catch { return false; }
}

export function Logo({ compact }: { compact?: boolean }) {
  return (
    <Link to="/" className="flex items-center gap-2 font-extrabold tracking-tight text-base whitespace-nowrap" aria-label="Just Side Watching home">
      <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-accent to-accent-2 text-white"><Eye className="size-4.5" /></span>
      {!compact && <span>Just Side Watching</span>}
    </Link>
  );
}

export function AppLayout() {
  const { user, logout } = useAuth();
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [menu, setMenu] = useState(false);
  const loc = useLocation();
  useEffect(() => {
    try { localStorage.setItem('jsw.sidebar', collapsed ? 'collapsed' : 'open'); } catch { /* storage unavailable */ }
  }, [collapsed]);
  useEffect(() => { setMenu(false); window.scrollTo({ top: 0 }); }, [loc.pathname]);
  // The web app can be hosted separately from its API (e.g. GitHub Pages); say so clearly if it's unreachable.
  const health = useQuery({
    queryKey: ['server-health'],
    queryFn: async () => {
      const r = await fetch(`${API_ORIGIN}/api/v1/health`);
      if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) throw new Error('unreachable');
      return true;
    },
    retry: 1,
    refetchInterval: (q) => (q.state.status === 'error' ? 30_000 : false),
  });

  return (
    <div className="min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:z-[200] focus:top-2 focus:left-2 focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2">Skip to content</a>
      {/* Desktop sidebar */}
      <aside className={cn('hidden md:flex fixed inset-y-0 left-0 z-40 flex-col border-r border-line bg-bg/95 backdrop-blur transition-[width] duration-300 ease-out-soft', collapsed ? 'w-[72px]' : 'w-64')} aria-label="Main navigation">
        <div className={cn('flex h-16 items-center', collapsed ? 'justify-center' : 'justify-between px-4')}>
          <Logo compact={collapsed} />
          {!collapsed && <button aria-label="Collapse sidebar" onClick={() => setCollapsed(true)} className="rounded-md p-1.5 text-muted hover:text-fg hover:bg-fg/5"><PanelLeftClose className="size-4" /></button>}
        </div>
        {collapsed && <button aria-label="Expand sidebar" onClick={() => setCollapsed(false)} className="mx-auto mb-2 rounded-md p-1.5 text-muted hover:text-fg hover:bg-fg/5"><PanelLeftOpen className="size-4" /></button>}
        <nav className="flex-1 space-y-1 px-3 py-2">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} title={collapsed ? label : undefined}
              className={({ isActive }) => cn('flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors', collapsed && 'justify-center px-0', isActive ? 'bg-accent/15 text-fg' : 'text-muted hover:text-fg hover:bg-fg/5')}>
              {({ isActive }) => (<><Icon className={cn('size-5 shrink-0', isActive && 'text-accent')} />{!collapsed && <span>{label}</span>}</>)}
            </NavLink>
          ))}
          {user?.role === 'ADMIN' && (
            <NavLink to="/admin" title={collapsed ? 'Admin' : undefined} className={({ isActive }) => cn('flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors', collapsed && 'justify-center px-0', isActive ? 'bg-accent/15 text-fg' : 'text-muted hover:text-fg hover:bg-fg/5')}>
              <Shield className="size-5 shrink-0" />{!collapsed && <span>Admin</span>}
            </NavLink>
          )}
        </nav>
        {!collapsed && <p className="px-5 pb-4 text-[11px] leading-relaxed text-muted/70">Demo catalog and media are fictional and CC0-licensed.</p>}
      </aside>

      <div className={cn('transition-[padding] duration-300 ease-out-soft', collapsed ? 'md:pl-[72px]' : 'md:pl-64')}>
        {/* Top bar */}
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line/60 bg-bg/80 px-4 md:px-8 backdrop-blur-lg">
          <div className="md:hidden"><Logo /></div>
          <SearchBox className="hidden sm:block flex-1 max-w-xl" />
          <div className="ml-auto flex items-center gap-1.5">
            <Link to="/search" className="sm:hidden grid size-10 place-items-center rounded-full hover:bg-fg/5" aria-label="Search"><Search className="size-5" /></Link>
            {user ? (
              <>
                <NotificationBell />
                <div className="relative">
                  <button onClick={() => setMenu((m) => !m)} aria-label="Account menu" aria-expanded={menu} className="rounded-full p-0.5 hover:ring-2 hover:ring-accent/50">
                    <Avatar user={user} size={34} />
                  </button>
                  {menu && (
                    <div className="absolute right-0 z-50 mt-2 w-56 overflow-hidden rounded-xl border border-line bg-elevated py-1 shadow-2xl">
                      <div className="px-4 py-2.5 border-b border-line">
                        <p className="text-sm font-semibold truncate">{user.displayName}</p>
                        <p className="text-xs text-muted truncate">@{user.username}</p>
                      </div>
                      <Link to={`/profile/${user.username}`} className="flex items-center gap-2.5 px-4 py-2 text-sm hover:bg-fg/5"><User className="size-4" />Profile</Link>
                      <Link to="/watchlist" className="flex items-center gap-2.5 px-4 py-2 text-sm hover:bg-fg/5"><Library className="size-4" />Watchlist</Link>
                      <Link to="/history" className="flex items-center gap-2.5 px-4 py-2 text-sm hover:bg-fg/5"><Clapperboard className="size-4" />History</Link>
                      <Link to="/settings" className="flex items-center gap-2.5 px-4 py-2 text-sm hover:bg-fg/5"><Settings className="size-4" />Settings</Link>
                      <button onClick={() => void logout()} className="flex w-full items-center gap-2.5 px-4 py-2 text-sm text-danger hover:bg-fg/5"><LogOut className="size-4" />Sign out</button>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <ButtonLink to={`/login?next=${encodeURIComponent(loc.pathname)}`} size="sm" icon={<LogIn className="size-4" />}>Sign in</ButtonLink>
            )}
          </div>
        </header>
        {health.isError && (
          <div role="alert" className="mx-4 md:mx-8 mt-4 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
            <p className="font-semibold">Can’t reach the Just Side Watching server{API_ORIGIN ? ` at ${API_ORIGIN}` : ''}.</p>
            <p className="mt-0.5 text-muted">
              This page is only the web app. Browsing, accounts and streaming need the API server running.
              {!API_ORIGIN && ' For GitHub Pages, set apiUrl in apps/web/pages.config.json to your API’s address and rebuild.'}
            </p>
          </div>
        )}
        <main id="main" className="pb-24 md:pb-12 min-h-[calc(100vh-4rem)]">
          <Outlet />
        </main>
      </div>

      {/* Mobile bottom navigation */}
      <nav className="md:hidden fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-bg/95 backdrop-blur-lg pb-[env(safe-area-inset-bottom)]" aria-label="Mobile navigation">
        {[
          { to: '/', label: 'Home', icon: Home, end: true },
          { to: '/discover', label: 'Discover', icon: Compass },
          { to: '/search', label: 'Search', icon: Search },
          { to: '/library', label: 'Library', icon: Library },
          { to: '/social', label: 'Social', icon: Users },
        ].map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => cn('flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium', isActive ? 'text-accent' : 'text-muted')}>
            <Icon className="size-5" />{label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
