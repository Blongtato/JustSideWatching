import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import type { LibraryStatus, UserMediaState } from '@nexus/shared';
import { api } from '@/services/api';
import { useAuth } from './useAuth';
import { useToast } from '@/components/ui/Toast';

/** Library mutations shared by cards, hero banners and the details page. */
export function useMediaActions(mediaId: string) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  const after = (state: UserMediaState) => {
    // Optimistically patch every cached copy of this title (keys are ['media', id, userId]).
    qc.setQueriesData({ queryKey: ['media', mediaId] }, (old: unknown) => (old && typeof old === 'object' ? { ...old, userState: state } : old));
    qc.invalidateQueries({ queryKey: ['media', mediaId] });
    qc.invalidateQueries({ queryKey: ['library'] });
    qc.invalidateQueries({ queryKey: ['watchlist'] });
    qc.invalidateQueries({ queryKey: ['home'] });
    qc.invalidateQueries({ queryKey: ['media-state', mediaId] });
  };
  const requireUser = () => {
    if (!user) {
      navigate(`/login?next=${encodeURIComponent(location.pathname)}`);
      return false;
    }
    return true;
  };
  const onError = (e: Error) => toast.error(e.message);

  const watchlist = useMutation({
    mutationFn: (on: boolean) => (on ? api.post<UserMediaState>('/library/watchlist', { mediaId }) : api.del<UserMediaState>(`/library/watchlist/${mediaId}`)),
    onSuccess: (s, on) => { after(s); toast.success(on ? 'Added to your watchlist' : 'Removed from your watchlist'); },
    onError,
  });
  const favorite = useMutation({
    mutationFn: (on: boolean) => (on ? api.put<UserMediaState>(`/library/${mediaId}/favorite`) : api.del<UserMediaState>(`/library/${mediaId}/favorite`)),
    onSuccess: (s, on) => { after(s); toast.success(on ? 'Added to favorites' : 'Removed from favorites'); },
    onError,
  });
  const status = useMutation({
    mutationFn: (status: LibraryStatus | null) => (status ? api.put<UserMediaState>(`/library/${mediaId}`, { status }) : api.del<UserMediaState>(`/library/${mediaId}`)),
    onSuccess: (s) => { after(s); toast.success('Library updated'); qc.invalidateQueries({ queryKey: ['activity'] }); },
    onError,
  });
  const rewatch = useMutation({
    mutationFn: () => api.put<UserMediaState>(`/library/${mediaId}`, { rewatch: true }),
    onSuccess: (s) => { after(s); toast.success('Rewatch started — progress reset'); },
    onError,
  });
  const rate = useMutation({
    mutationFn: (score: number | null) => (score ? api.put(`/media/${mediaId}/rating`, { score }) : api.del(`/media/${mediaId}/rating`)),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['media', mediaId] }); qc.invalidateQueries({ queryKey: ['activity'] }); toast.success('Rating saved'); },
    onError,
  });

  return {
    toggleWatchlist: (on: boolean) => requireUser() && watchlist.mutate(on),
    toggleFavorite: (on: boolean) => requireUser() && favorite.mutate(on),
    setStatus: (s: LibraryStatus | null) => requireUser() && status.mutate(s),
    startRewatch: () => requireUser() && rewatch.mutate(),
    rate: (score: number | null) => requireUser() && rate.mutate(score),
    pending: watchlist.isPending || favorite.isPending || status.isPending || rate.isPending,
  };
}
