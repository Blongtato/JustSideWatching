import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, ChevronLeft, ChevronRight, Gauge, Keyboard, Loader2, Users } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { PROGRESS_SAVE_INTERVAL_MS, type EpisodeDTO, type MediaDetail, type PlaybackSourceDTO, type SeasonDTO, type StreamSessionDTO } from '@nexus/shared';
import { NoAuthorizedSource, ProviderDiagnostics, SourceReportButton, sourceSummary, useSources } from '@/components/Sources';
import { VideoPlayer, type PlayerHandle } from '@/components/VideoPlayer';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { useAuth } from '@/hooks/useAuth';
import { cn } from '@/lib/cn';
import { formatBytes, isSeries } from '@/lib/format';
import { API_BASE, api, getAccessToken, mediaUrl } from '@/services/api';

type EpisodeContext = {
  episode: { id: string; mediaId: string; seasonNumber: number; number: number; title: string; isSpecial: boolean };
  sources: PlaybackSourceDTO[];
  previous: { id: string; seasonNumber: number; number: number; title: string } | null;
  next: { id: string; seasonNumber: number; number: number; title: string } | null;
};
type Progress = Array<{ episodeId: string | null; positionSeconds: number; durationSeconds: number; completed: boolean }>;

const SHORTCUTS: Array<[string, string]> = [
  ['Space / K', 'Play or pause'], ['← / →', 'Seek 10 seconds'], ['J / L', 'Seek 10 seconds'], ['↑ / ↓', 'Volume'], ['M', 'Mute'], ['F', 'Fullscreen'],
  ['C', 'Toggle subtitles'], ['< / >', 'Playback speed'], ['0–9', 'Jump to 0–90%'], ['N / P', 'Next / previous episode'], ['?', 'Show shortcuts'],
];

/** Sends progress even while the page is unloading (keepalive keeps the request alive). */
function saveProgress(body: { mediaId: string; episodeId: string | null; positionSeconds: number; durationSeconds: number; final?: boolean }): Promise<unknown> {
  const token = getAccessToken();
  if (!token || !body.durationSeconds || !Number.isFinite(body.durationSeconds)) return Promise.resolve();
  return fetch(`${API_BASE}/progress`, { method: 'PUT', keepalive: true, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }).catch(() => {});
}

function stopSession(id: string) {
  const token = getAccessToken();
  if (token) void fetch(`${API_BASE}/stream/${id}`, { method: 'DELETE', keepalive: true, headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
}

export default function WatchPage() {
  const { id = '', episodeId } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const qc = useQueryClient();
  const playerRef = useRef<PlayerHandle>(null);
  const [session, setSession] = useState<StreamSessionDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [help, setHelp] = useState(false);
  const lastSaved = useRef(0);
  const latest = useRef({ pos: 0, dur: 0 });

  const media = useQuery({ queryKey: ['media', id, user?.id], queryFn: () => api.get<MediaDetail>(`/media/${id}`) });
  const series = media.data ? isSeries(media.data.type) : false;
  const ctx = useQuery({ queryKey: ['episode', episodeId], queryFn: () => api.get<EpisodeContext>(`/episodes/${episodeId}`), enabled: !!episodeId });
  const progress = useQuery({ queryKey: ['progress', id], queryFn: () => api.get<Progress>(`/progress/${id}`), staleTime: 0 });

  // Series without an episode in the URL: resume the latest episode or start at the first playable one.
  useEffect(() => {
    if (!media.data || !series || episodeId) return;
    (async () => {
      const resume = media.data.userState?.progress?.episodeId;
      if (resume) return navigate(`/watch/${id}/${resume}`, { replace: true });
      for (const s of [...media.data.seasons].sort((a: SeasonDTO, b: SeasonDTO) => (a.number || 999) - (b.number || 999))) {
        const r = await api.get<{ episodes: EpisodeDTO[] }>(`/seasons/${s.id}/episodes`);
        const ep = r.episodes.find((e) => e.isPlayable) ?? r.episodes.find((e) => e.canCheckProviders);
        if (ep) return navigate(`/watch/${id}/${ep.id}`, { replace: true });
      }
      setError('No episodes of this series are available to stream yet.');
    })().catch((e) => setError((e as Error).message));
  }, [media.data, series, episodeId, id, navigate]);

  // Server-configured and add-on sources, resolved together (characteristics, de-duplicated, best first).
  const resolution = useSources(id, episodeId ?? null, !!media.data && (!series || !!episodeId));
  const sources = useMemo(() => resolution.data?.sources ?? [], [resolution.data]);
  const sourceId = params.get('source') && sources.some((s) => s.id === params.get('source')) ? params.get('source')! : sources[0]?.id;
  const source = sources.find((s) => s.id === sourceId);

  const start = useMutation({
    mutationFn: (sid: string) => api.post<StreamSessionDTO>('/stream', { sourceId: sid }),
    onSuccess: (s) => { setSession(s); setError(s.status === 'ERROR' ? s.message ?? 'Playback failed to start.' : null); },
    onError: (e: Error) => setError(e.message),
  });
  useEffect(() => {
    if (!sourceId) return;
    setSession(null);
    setError(null);
    start.mutate(sourceId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId]);
  useEffect(() => () => { if (session) stopSession(session.id); }, [session?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Poll real streaming status: fast while buffering, slower during playback (peer/speed stats).
  useEffect(() => {
    if (!session || session.status === 'ERROR' || session.status === 'STOPPED') return;
    const t = setInterval(async () => {
      try {
        const s = await api.get<StreamSessionDTO>(`/stream/${session.id}/status`);
        setSession((prev) => (prev && prev.playbackUrl && s.playbackUrl ? { ...s, playbackUrl: prev.playbackUrl } : s));
        if (s.status === 'ERROR') setError(s.message ?? 'The stream stopped unexpectedly.');
      } catch (e) {
        setError((e as Error).message);
      }
    }, session.playbackUrl && session.provider !== 'TORRENT' && session.mode === 'direct' ? 15_000 : 2_000);
    return () => clearInterval(t);
  }, [session?.id, session?.status, session?.playbackUrl, session?.provider, session?.mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const scope = episodeId ?? null;
  const resumeAt = useMemo(() => {
    const t = Number(params.get('t'));
    if (t > 0) return t;
    const p = progress.data?.find((x) => x.episodeId === scope);
    return p && !p.completed && p.positionSeconds > 5 ? p.positionSeconds : 0;
  }, [progress.data, scope, params]);

  const persist = useCallback((final = false): Promise<unknown> => {
    const { pos, dur } = latest.current;
    if (pos < 1) return Promise.resolve();
    lastSaved.current = Date.now();
    return saveProgress({ mediaId: id, episodeId: scope, positionSeconds: pos, durationSeconds: dur, final });
  }, [id, scope]);

  // Save on tab hide / close and when leaving the player, then refresh views that show progress.
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') void persist(true); };
    const onPageHide = () => void persist(true);
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      void persist(true).finally(() => {
        for (const key of [['media', id], ['progress', id], ['home'], ['history'], ['library'], ['season']]) qc.invalidateQueries({ queryKey: key });
      });
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [persist, id, qc]);

  const next = ctx.data?.next;
  const prev = ctx.data?.previous;
  const goEpisode = useCallback((epId: string) => { void persist(true); navigate(`/watch/${id}/${epId}`); }, [id, navigate, persist]);

  // Autoplay next episode with a configurable countdown.
  useEffect(() => {
    if (countdown === null) return;
    if (countdown <= 0) { if (next) goEpisode(next.id); return; }
    const t = setTimeout(() => setCountdown((c) => (c === null ? null : c - 1)), 1000);
    return () => clearTimeout(t);
  }, [countdown, next, goEpisode]);
  useEffect(() => setCountdown(null), [episodeId]);

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return;
      const p = playerRef.current?.player();
      if (!p) return;
      const k = e.key;
      const seek = (d: number) => p.currentTime(Math.max(0, (p.currentTime() ?? 0) + d));
      if (k === ' ' || k === 'k') { e.preventDefault(); if (p.paused()) void p.play(); else p.pause(); }
      else if (k === 'ArrowRight' || k === 'l') { e.preventDefault(); seek(10); }
      else if (k === 'ArrowLeft' || k === 'j') { e.preventDefault(); seek(-10); }
      else if (k === 'ArrowUp') { e.preventDefault(); p.volume(Math.min(1, (p.volume() ?? 1) + 0.1)); }
      else if (k === 'ArrowDown') { e.preventDefault(); p.volume(Math.max(0, (p.volume() ?? 1) - 0.1)); }
      else if (k === 'm') p.muted(!p.muted());
      else if (k === 'f') { if (p.isFullscreen()) void p.exitFullscreen(); else void p.requestFullscreen(); }
      else if (k === '>' || k === '<') {
        const rates = [0.5, 0.75, 1, 1.25, 1.5, 2];
        const i = rates.indexOf(p.playbackRate() ?? 1);
        p.playbackRate(rates[Math.max(0, Math.min(rates.length - 1, (i < 0 ? 2 : i) + (k === '>' ? 1 : -1)))]);
      } else if (k === 'c') {
        const tracks = Array.from(p.textTracks() as unknown as ArrayLike<TextTrack>).filter((t) => t.kind === 'subtitles');
        const showing = tracks.findIndex((t) => t.mode === 'showing');
        tracks.forEach((t) => (t.mode = 'disabled'));
        if (tracks.length && showing < tracks.length - 1) tracks[showing + 1].mode = 'showing';
      } else if (/^[0-9]$/.test(k)) { const d = p.duration() ?? 0; if (d) p.currentTime((d * Number(k)) / 10); }
      else if (k === 'n' && next) goEpisode(next.id);
      else if (k === 'p' && prev) goEpisode(prev.id);
      else if (k === '?') setHelp(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, prev, goEpisode]);

  const m = media.data;
  const title = m ? (ctx.data ? `${m.title} — S${ctx.data.episode.seasonNumber} E${ctx.data.episode.number}: ${ctx.data.episode.title}` : m.title) : '';
  useEffect(() => { if (title) document.title = `${title} · Just Side Watching`; return () => { document.title = 'Just Side Watching'; }; }, [title]);

  const buffering = !session || (!session.playbackUrl && session.status !== 'ERROR') || start.isPending;
  const showStats = session && (session.provider === 'TORRENT' || session.mode === 'hls');

  return (
    <div className="theme-dark fixed inset-0 bg-black text-fg">
      {session?.playbackUrl && !error && (
        <VideoPlayer
          key={session.playbackUrl}
          ref={playerRef}
          src={mediaUrl(session.playbackUrl)}
          type={session.mimeType ?? 'video/mp4'}
          poster={mediaUrl(m?.backdropUrl)}
          startAt={resumeAt}
          subtitles={session.subtitles.map((t) => ({ ...t, url: mediaUrl(t.url) }))}
          onWaiting={setWaiting}
          onTime={(pos, dur) => {
            latest.current = { pos, dur };
            if (Date.now() - lastSaved.current > PROGRESS_SAVE_INTERVAL_MS) void persist();
          }}
          onPause={(pos, dur) => { latest.current = { pos, dur }; void persist(); }}
          onEnded={() => {
            void persist(true);
            if (next && (user?.autoplayNext ?? true)) setCountdown(user?.autoplayCountdown ?? 10);
          }}
          onError={(msg) => setError(msg)}
        />
      )}

      {/* Top overlay */}
      <div className="absolute inset-x-0 top-0 z-20 flex flex-wrap items-center gap-3 bg-gradient-to-b from-black/85 to-transparent px-4 py-3 md:px-6">
        <Link to={m ? `/media/${m.id}` : '/'} className="flex items-center gap-2 rounded-full px-2 py-1.5 hover:bg-fg/10" aria-label="Back to details"><ArrowLeft className="size-5" /></Link>
        <h1 className="min-w-0 flex-1 truncate text-sm md:text-base font-semibold">{title}</h1>
        {sources.length > 1 && (
          <label className="flex items-center gap-2 text-xs"><Gauge className="size-4" /><span className="sr-only">Quality / source</span>
            <select value={sourceId} onChange={(e) => { void persist(); setParams((p) => { p.set('source', e.target.value); p.set('t', String(Math.floor(latest.current.pos))); return p; }, { replace: true }); }} className="h-8 py-0 text-xs bg-black/60">
              {sources.map((s) => <option key={s.id} value={s.id}>{sourceSummary(s) || s.label}</option>)}
            </select>
          </label>
        )}
        {source && <SourceReportButton source={source} label="" className="rounded-full p-2 text-fg/80 hover:bg-fg/10 hover:text-danger" />}
        {prev && <Button size="sm" variant="ghost" icon={<ChevronLeft className="size-4" />} onClick={() => goEpisode(prev.id)}>Previous</Button>}
        {next && <Button size="sm" variant="ghost" onClick={() => goEpisode(next.id)}>Next episode<ChevronRight className="size-4" /></Button>}
        <button aria-label="Keyboard shortcuts" onClick={() => setHelp(true)} className="rounded-full p-2 hover:bg-fg/10"><Keyboard className="size-4" /></button>
      </div>

      {/* Streaming status (real values reported by the server) */}
      {showStats && session && !error && (
        <div className="absolute right-4 top-16 z-20 rounded-lg bg-black/70 px-3 py-2 text-xs text-fg/85 backdrop-blur space-y-0.5" aria-live="polite">
          <p className="font-semibold">{session.provider === 'TORRENT' ? 'Torrent stream' : session.provider === 'HLS' ? 'Remote HLS stream' : 'HLS stream'} · {session.status.toLowerCase()}</p>
          {session.provider === 'TORRENT' && <p className="flex items-center gap-1.5"><Users className="size-3" />{session.peers} peers · {formatBytes(session.downloadSpeed)}/s · {Math.round(session.progress * 100)}% downloaded</p>}
          {session.bufferedSeconds !== null && <p>{Math.round(session.bufferedSeconds)}s available</p>}
        </div>
      )}

      {/* Buffering / starting */}
      {(buffering || waiting) && !error && (
        <div className="absolute inset-0 z-10 grid place-items-center pointer-events-none">
          <div className="flex flex-col items-center gap-3 text-center">
            <Loader2 className="size-10 animate-spin text-accent" />
            <p className="text-sm text-fg/80">{!session ? (resolution.isLoading ? 'Checking providers…' : sources.length || media.isLoading || ctx.isLoading ? 'Starting stream…' : '') : session.message ?? (session.status === 'BUFFERING' ? 'Buffering…' : 'Loading…')}</p>
          </div>
        </div>
      )}

      {/* No source */}
      {m && resolution.data && sources.length === 0 && !(series && !episodeId) && (
        <div className="absolute inset-0 z-30 grid place-items-center px-6 text-center">
          <div className="max-w-md text-left">
            <AlertTriangle className="mx-auto size-10 text-warning" />
            <h2 className="mt-3 text-center text-xl font-semibold">Not available to stream</h2>
            <div className="mt-4"><NoAuthorizedSource data={resolution.data} what={episodeId ? 'episode' : 'title'} /></div>
            <ProviderDiagnostics data={resolution.data} />
            <div className="mt-5 text-center"><ButtonLink to={`/media/${id}`} variant="secondary">Back to details</ButtonLink></div>
          </div>
        </div>
      )}
      {resolution.isError && (
        <div className="absolute inset-0 z-30 grid place-items-center px-6 text-center">
          <div>
            <AlertTriangle className="mx-auto size-10 text-danger" />
            <h2 className="mt-3 text-xl font-semibold">Could not check sources</h2>
            <p className="mt-1 text-sm text-muted">{(resolution.error as Error).message}</p>
            <Button className="mt-5" onClick={() => resolution.refetch()}>Try again</Button>
          </div>
        </div>
      )}

      {/* Errors */}
      {error && (
        <div className="absolute inset-0 z-30 grid place-items-center px-6 text-center bg-black/80">
          <div className="max-w-md">
            <AlertTriangle className="mx-auto size-10 text-danger" />
            <h2 className="mt-3 text-xl font-semibold">Playback problem</h2>
            <p className="mt-2 text-sm text-fg/80">{error}</p>
            {source && <p className="mt-1 text-xs text-muted">Source: {source.label}{source.providerName ? ` via ${source.providerName}` : ''} ({source.provider.toLowerCase()})</p>}
            {sources.length > 1 && <p className="mt-1 text-xs text-muted">Other sources are available from the picker at the top.</p>}
            {source && <div className="mt-2 flex justify-center"><SourceReportButton source={source} label="Report this source" /></div>}
            <div className="mt-5 flex justify-center gap-3">
              {sourceId && <Button onClick={() => { setError(null); start.mutate(sourceId); }}>Try again</Button>}
              <ButtonLink to={`/media/${id}`} variant="secondary">Back to details</ButtonLink>
            </div>
          </div>
        </div>
      )}

      {/* Up next */}
      {countdown !== null && next && (
        <div className="absolute bottom-24 right-6 z-30 w-80 rounded-xl border border-line bg-elevated/95 p-4 shadow-2xl backdrop-blur" role="alertdialog" aria-label="Up next">
          <p className="text-xs uppercase tracking-wider text-muted">Up next in {countdown}s</p>
          <p className="mt-1 font-semibold">S{next.seasonNumber} E{next.number}: {next.title}</p>
          <div className="mt-3 flex gap-2">
            <Button size="sm" onClick={() => goEpisode(next.id)}>Play now</Button>
            <Button size="sm" variant="ghost" onClick={() => setCountdown(null)}>Cancel</Button>
          </div>
        </div>
      )}

      <Modal open={help} onClose={() => setHelp(false)} title="Keyboard shortcuts">
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          {SHORTCUTS.map(([k, v]) => (
            <div key={k} className="contents"><dt className="font-mono text-xs rounded bg-elevated px-2 py-1 text-center">{k}</dt><dd className={cn('text-fg/85 self-center')}>{v}</dd></div>
          ))}
        </dl>
      </Modal>
    </div>
  );
}
