import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { AddonMetaPreviewDTO } from '@nexus/shared';
import { MediaCardSkeleton } from '@/components/MediaCard';
import { useAuth } from '@/hooks/useAuth';
import { api } from '@/services/api';
import { useToast } from '@/components/ui/Toast';

/**
 * A title offered by an add-on provider. Opening it imports the metadata on demand (the local
 * catalog only stores titles somebody actually opened) and then shows the normal details page.
 */
export function ProviderMetaCard({ item }: { item: AddonMetaPreviewDTO }) {
  const navigate = useNavigate();
  const loc = useLocation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const imp = useMutation({
    mutationFn: () => api.post<{ mediaId: string }>('/providers/import', { providerId: item.providerId, type: item.type, stremioId: item.stremioId }),
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ['provider-catalog'] }); navigate(`/media/${r.mediaId}`); },
    onError: (e: Error) => toast.error(e.message),
  });
  const open = () => {
    if (item.localId) return navigate(`/media/${item.localId}`);
    if (!user) return navigate(`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`);
    imp.mutate();
  };
  return (
    <button type="button" onClick={open} disabled={imp.isPending} className="group text-left focus-visible:outline-none" aria-label={`${item.name}${item.releaseInfo ? ` (${item.releaseInfo})` : ''}${item.localId ? '' : ' — add to catalog and open'}`}>
      <div className="relative aspect-[2/3] overflow-hidden rounded-xl bg-elevated ring-1 ring-line transition group-hover:ring-accent group-focus-visible:ring-2 group-focus-visible:ring-accent">
        {item.poster ? <img src={item.poster} alt="" loading="lazy" className="h-full w-full object-cover" /> : <div className="grid h-full place-items-center p-3 text-center text-sm font-semibold text-muted">{item.name}</div>}
        {item.localId && <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white"><CheckCircle2 className="size-3" />In catalog</span>}
        {imp.isPending && <div className="absolute inset-0 grid place-items-center bg-black/50"><Loader2 className="size-7 animate-spin text-white" /></div>}
      </div>
      <p className="mt-2 line-clamp-2 text-sm font-semibold leading-tight">{item.name}</p>
      <p className="text-xs text-muted">{[item.releaseInfo, item.genres.slice(0, 2).join(', ')].filter(Boolean).join(' · ')}</p>
      <p className="text-[11px] text-muted">via {item.providerName}</p>
    </button>
  );
}

export function ProviderGrid({ items, loading }: { items?: AddonMetaPreviewDTO[]; loading?: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7">
      {items?.map((m) => <ProviderMetaCard key={`${m.providerId}:${m.type}:${m.stremioId}`} item={m} />)}
      {loading && Array.from({ length: 6 }, (_, i) => <MediaCardSkeleton key={i} />)}
    </div>
  );
}
