import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Captions, Globe, HardDrive, Play, Plug, RefreshCw, Server, ShieldOff, Volume2, Waypoints } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { SOURCE_REPORT_REASONS, type PlaybackSourceDTO, type SourceResolutionDTO } from '@nexus/shared';
import { ReportButton } from '@/components/Social';
import { Button } from '@/components/ui/Button';
import { Badge, Skeleton } from '@/components/ui/Feedback';
import { useAuth } from '@/hooks/useAuth';
import { cn } from '@/lib/cn';
import { formatBytes, languageName } from '@/lib/format';
import { api } from '@/services/api';

export const sourcesKey = (mediaId: string, episodeId: string | null) => ['sources', mediaId, episodeId] as const;

/** Resolves playable sources for a title or episode (server sources + every enabled add-on provider). */
export function useSources(mediaId: string, episodeId: string | null, enabled = true) {
  return useQuery({
    queryKey: sourcesKey(mediaId, episodeId),
    queryFn: () => api.get<SourceResolutionDTO>(`/media/${mediaId}/sources${episodeId ? `?episodeId=${episodeId}` : ''}`),
    enabled: enabled && !!mediaId,
    staleTime: 60_000,
  });
}

const KIND = {
  LOCAL: { label: 'This server', icon: HardDrive },
  HTTP: { label: 'Direct', icon: Server },
  HLS: { label: 'HLS', icon: Waypoints },
  TORRENT: { label: 'Torrent', icon: Globe },
} as const;

const VARIANT_LABEL: Record<string, string> = { sub: 'Subtitled', dub: 'Dubbed', 'dual-audio': 'Dual audio', 'multi-audio': 'Multi audio' };
const langs = (codes: string[]) => codes.map((c) => languageName(c) ?? c.toUpperCase()).join(', ');

/** One-line description used in compact places such as the player's source picker. */
export function sourceSummary(s: PlaybackSourceDTO): string {
  return [s.resolution, s.variant ? VARIANT_LABEL[s.variant] ?? s.variant : null, s.audioLanguages.length ? langs(s.audioLanguages.slice(0, 2)) : null, KIND[s.provider].label, s.providerName]
    .filter(Boolean).join(' · ');
}

function Chip({ icon: Icon, children, title }: { icon?: typeof Globe; children: React.ReactNode; title?: string }) {
  return (
    <span title={title} className="inline-flex items-center gap-1 rounded-md bg-elevated px-1.5 py-0.5 text-[11px] font-medium text-fg/80">
      {Icon && <Icon className="size-3 text-muted" aria-hidden />}{children}
    </span>
  );
}

/** Lets members flag a source (broken, mislabeled, unauthorized…) for administrators to review. */
export function SourceReportButton({ source, label = 'Report', className }: { source: PlaybackSourceDTO; label?: string; className?: string }) {
  return (
    <ReportButton targetType="SOURCE" targetId={source.id} label={label} className={className} reasons={SOURCE_REPORT_REASONS} title="Report this source"
      description={`“${source.label}”${source.providerName ? ` from ${source.providerName}` : ''}. An administrator reviews every report; nothing is removed automatically.`} />
  );
}

export function SourceCard({ s, playHref }: { s: PlaybackSourceDTO; playHref?: string }) {
  const K = KIND[s.provider];
  return (
    <li className="rounded-xl border border-line bg-surface p-3">
      <div className="flex items-center gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent" title={K.label}><K.icon className="size-4" aria-hidden /></span>
        <p className="min-w-0 flex-1 truncate text-sm font-semibold" title={s.label}>{s.label}</p>
        {playHref && <Link to={playHref} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-accent px-3 text-sm font-semibold text-white hover:bg-accent/90" aria-label={`Play ${s.label}`}><Play className="size-3.5 fill-current" />Play</Link>}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {s.resolution && <Chip>{s.resolution}{s.hdr ? ' HDR' : ''}</Chip>}
        {s.codec && <Chip>{s.codec}</Chip>}
        {s.variant && <Chip>{VARIANT_LABEL[s.variant] ?? s.variant}</Chip>}
        {s.audioLanguages.length > 0 && <Chip icon={Volume2} title="Audio">{langs(s.audioLanguages)}</Chip>}
        {(s.subtitles.length > 0 || s.subtitleLanguages.length > 0) && <Chip icon={Captions} title="Subtitles">{s.subtitles.length ? s.subtitles.map((t) => t.label).join(', ') : langs(s.subtitleLanguages)}</Chip>}
        {s.sizeBytes !== null && <Chip>{formatBytes(s.sizeBytes)}</Chip>}
        <Chip>{s.availability}</Chip>
      </div>
      <div className="mt-1.5 flex items-start justify-between gap-3">
        <div className="min-w-0">
          {s.providerName && <p className="text-[11px] text-muted">via {s.providerName}{s.alsoFrom.length ? ` · also offered by ${s.alsoFrom.join(', ')}` : ''}</p>}
          <p className="mt-0.5 line-clamp-1 text-[11px] text-muted" title={s.license}>License: {s.license}</p>
        </div>
        <SourceReportButton source={s} />
      </div>
    </li>
  );
}

const STATUS_TONE = { ok: 'success', empty: 'default', error: 'danger', timeout: 'warning', skipped: 'default', unsupported: 'default' } as const;
const STATUS_LABEL = { ok: 'Sources found', empty: 'No sources', error: 'Error', timeout: 'Timed out', skipped: 'Skipped', unsupported: 'Not covered' } as const;

export function ProviderDiagnostics({ data }: { data: SourceResolutionDTO }) {
  const [open, setOpen] = useState(false);
  if (!data.providers.length) return null;
  return (
    <div className="mt-3 text-xs">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="inline-flex items-center gap-1 text-muted hover:text-fg">
        <Plug className="size-3.5" />Checked {data.providers.length} provider{data.providers.length === 1 ? '' : 's'}
        <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <ul className="mt-2 space-y-1.5">
          {data.providers.map((p) => (
            <li key={p.providerId} className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{p.name}</span>
              <Badge tone={STATUS_TONE[p.status]}>{STATUS_LABEL[p.status]}</Badge>
              {p.latencyMs !== null && <span className="text-muted">{p.latencyMs} ms</span>}
              {p.message && <span className="text-muted">{p.message}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function NoAuthorizedSource({ data, what = 'title' }: { data?: SourceResolutionDTO; what?: string }) {
  return (
    <div className="rounded-xl border border-dashed border-line bg-surface/60 p-4 text-sm">
      <p className="flex items-center gap-2 font-semibold"><ShieldOff className="size-4 text-muted" />No authorized source</p>
      <p className="mt-1 text-muted">
        {data?.providersConfigured
          ? `None of the enabled providers offered an authorized stream for this ${what}. It stays in the catalog for tracking, ratings and reviews.`
          : `No playback source is configured for this ${what}. It stays in the catalog for tracking, ratings and reviews.`}
      </p>
    </div>
  );
}

/** Full source list with characteristics, provider diagnostics and a refresh action. */
export function SourceList({ mediaId, episodeId = null, playHref, what = 'title' }: { mediaId: string; episodeId?: string | null; playHref: (s: PlaybackSourceDTO) => string; what?: string }) {
  const { user } = useAuth();
  const q = useSources(mediaId, episodeId);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    try {
      await api.get<SourceResolutionDTO>(`/media/${mediaId}/sources?refresh=1${episodeId ? `&episodeId=${episodeId}` : ''}`);
      await q.refetch();
    } finally {
      setRefreshing(false);
    }
  };
  if (q.isLoading) return <div className="space-y-2" aria-busy><p className="text-xs text-muted">Checking providers…</p><Skeleton className="h-16" /><Skeleton className="h-16" /></div>;
  if (q.isError) return <p role="alert" className="text-sm text-danger">Could not check sources: {(q.error as Error).message}</p>;
  const data = q.data!;
  return (
    <div>
      {data.sources.length ? (
        <ul className="space-y-2">{data.sources.map((s) => <SourceCard key={s.id} s={s} playHref={playHref(s)} />)}</ul>
      ) : <NoAuthorizedSource data={data} what={what} />}
      <div className="flex flex-wrap items-center gap-3">
        <ProviderDiagnostics data={data} />
        {user && data.providersConfigured && (
          <Button size="sm" variant="ghost" className="mt-3" loading={refreshing} icon={<RefreshCw className="size-3.5" />} onClick={refresh}>Check again</Button>
        )}
      </div>
    </div>
  );
}
