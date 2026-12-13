import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, CheckCircle2, Database, HardDrive, Plus, RefreshCw, Search, Server, Shield, Square, Trash2, XCircle } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { SOURCE_PROVIDERS, type HealthReport, type SourceProvider } from '@nexus/shared';
import { Button } from '@/components/ui/Button';
import { Badge, EmptyState, ErrorState, Spinner } from '@/components/ui/Feedback';
import { Modal } from '@/components/ui/Modal';
import { Avatar, Field, Pagination, Tabs } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { useDebounce } from '@/hooks/useDebounce';
import { formatBytes, timeAgo, typeLabel } from '@/lib/format';
import { api, mediaUrl } from '@/services/api';
import { ProvidersAdmin } from './Providers';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Tab = 'overview' | 'users' | 'media' | 'providers' | 'sources' | 'streams' | 'reports' | 'moderation';

function Card({ title, icon, children, action }: { title: string; icon?: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-surface p-4 md:p-5">
      <div className="mb-4 flex items-center justify-between gap-3"><h2 className="flex items-center gap-2 font-semibold">{icon}{title}</h2>{action}</div>
      {children}
    </section>
  );
}

function useAdminMutation(fn: (arg: any) => Promise<unknown>, keys: string[], msg: string) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => { keys.forEach((k) => qc.invalidateQueries({ queryKey: ['admin', k] })); toast.success(msg); },
    onError: (e: Error) => toast.error(e.message),
  });
}

function Overview() {
  const o = useQuery({ queryKey: ['admin', 'overview'], queryFn: () => api.get<any>('/admin/overview'), refetchInterval: 15_000 });
  const h = useQuery({ queryKey: ['admin', 'health'], queryFn: () => api.get<HealthReport>('/admin/health'), refetchInterval: 30_000 });
  const cleanup = useAdminMutation(() => api.post('/admin/storage/cleanup'), ['overview'], 'Expired cache files removed');
  if (o.isLoading) return <Spinner />;
  if (o.error) return <ErrorState error={o.error} />;
  const d = o.data;
  const pct = Math.min(100, (d.storage.totalBytes / d.storage.limitBytes) * 100);
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {[['Users', d.users], ['Titles', d.media], ['Sources', d.sources], ['Reviews', d.reviews], ['Live streams', d.activeSessions], ['Open reports', d.openReports]].map(([k, v]) => (
          <div key={k} className="rounded-xl border border-line bg-surface px-4 py-3"><p className="text-xs text-muted">{k}</p><p className="mt-1 text-2xl font-bold tabular-nums">{v}</p></div>
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Application health" icon={<Activity className="size-4" />}>
          {h.data ? (
            <ul className="space-y-2 text-sm">
              <li className="flex items-center justify-between"><span>Status</span><Badge tone={h.data.status === 'ok' ? 'success' : 'danger'}>{h.data.status}</Badge></li>
              <li className="flex items-center justify-between"><span>Uptime</span><span className="text-muted">{Math.round(h.data.uptimeSeconds / 60)} min · v{h.data.version}</span></li>
              {Object.entries(h.data.checks).map(([k, c]) => (
                <li key={k} className="flex items-center justify-between gap-4"><span className="capitalize flex items-center gap-2">{c.ok ? <CheckCircle2 className="size-4 text-success" /> : <XCircle className="size-4 text-danger" />}{k}</span><span className="text-xs text-muted text-right">{c.detail}</span></li>
              ))}
            </ul>
          ) : <Spinner />}
        </Card>
        <Card title="Storage" icon={<HardDrive className="size-4" />} action={<Button size="sm" variant="secondary" loading={cleanup.isPending} onClick={() => cleanup.mutate(undefined)}>Remove expired files</Button>}>
          <p className="text-sm">{formatBytes(d.storage.totalBytes)} of {formatBytes(d.storage.limitBytes)} used</p>
          <div className="mt-2 h-2 rounded-full bg-fg/5"><div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} /></div>
          <p className="mt-2 text-xs text-muted">Torrent cache {formatBytes(d.storage.torrentBytes)} · HLS segments {formatBytes(d.storage.hlsBytes)}</p>
          <p className="mt-4 text-sm"><span className="text-muted">Metadata providers: </span>TMDB {d.providers.TMDB ? <Badge tone="success">configured</Badge> : <Badge>not configured</Badge>} · AniList {d.providers.ANILIST ? <Badge tone="success">enabled</Badge> : <Badge>disabled</Badge>}</p>
        </Card>
      </div>
    </div>
  );
}

function Users() {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const dq = useDebounce(q);
  const r = useQuery({ queryKey: ['admin', 'users', dq, page], queryFn: () => api.page<any>('/admin/users', { q: dq, page, pageSize: 25 }) });
  const upd = useAdminMutation(({ id, data }: { id: string; data: any }) => api.patch(`/admin/users/${id}`, data), ['users'], 'User updated');
  return (
    <Card title="Registered users" action={<input type="search" placeholder="Search username or email" aria-label="Search users" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />}>
      {r.isLoading ? <Spinner /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted"><tr><th className="py-2 pr-4">User</th><th className="pr-4">Email</th><th className="pr-4">Role</th><th className="pr-4">Status</th><th className="pr-4">Joined</th><th /></tr></thead>
            <tbody className="divide-y divide-line">
              {r.data?.data.map((u: any) => (
                <tr key={u.id}>
                  <td className="py-2.5 pr-4"><Link to={`/profile/${u.username}`} className="flex items-center gap-2 hover:text-accent"><Avatar user={u} size={28} />{u.displayName}<span className="text-muted">@{u.username}</span>{u.isDemo && <Badge tone="demo">demo</Badge>}</Link></td>
                  <td className="pr-4 text-muted">{u.email}</td>
                  <td className="pr-4"><select value={u.role} onChange={(e) => upd.mutate({ id: u.id, data: { role: e.target.value } })} className="py-1 text-xs"><option>USER</option><option>ADMIN</option></select></td>
                  <td className="pr-4"><Badge tone={u.status === 'ACTIVE' ? 'success' : 'danger'}>{u.status}</Badge></td>
                  <td className="pr-4 text-muted">{new Date(u.createdAt).toLocaleDateString()}</td>
                  <td className="text-right"><Button size="sm" variant={u.status === 'ACTIVE' ? 'ghost' : 'secondary'} onClick={() => upd.mutate({ id: u.id, data: { status: u.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' } })}>{u.status === 'ACTIVE' ? 'Disable' : 'Enable'}</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {r.data && <Pagination page={page} totalPages={r.data.meta.totalPages} onChange={setPage} />}
        </div>
      )}
    </Card>
  );
}

function SyncPanel() {
  const jobs = useQuery({ queryKey: ['admin', 'sync'], queryFn: () => api.get<any>('/admin/sync'), refetchInterval: 5000 });
  const [form, setForm] = useState({ provider: 'TMDB', kind: 'trending', query: '', externalId: '', mediaType: 'movie' });
  const sync = useAdminMutation(() => api.post('/admin/sync', { provider: form.provider, kind: form.kind, query: form.query || undefined, externalId: form.externalId || undefined, mediaType: form.kind === 'item' && form.provider === 'TMDB' ? form.mediaType : undefined }), ['sync', 'media'], 'Sync queued');
  const p = jobs.data?.providers;
  return (
    <Card title="Metadata synchronization" icon={<RefreshCw className="size-4" />}>
      {p && !p.TMDB && !p.ANILIST && <p className="mb-4 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">No metadata provider is configured. Set <code>TMDB_API_KEY</code> (or <code>TMDB_READ_TOKEN</code>) and/or <code>ANILIST_ENABLED=true</code> on the server to enable synchronization.</p>}
      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); sync.mutate(undefined); }}>
        <Field label="Provider"><select value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })}><option>TMDB</option><option>ANILIST</option></select></Field>
        <Field label="Job"><select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}><option value="trending">Trending titles</option><option value="search">Search & import</option><option value="item">Single title by ID</option></select></Field>
        {form.kind === 'search' && <Field label="Query"><input value={form.query} onChange={(e) => setForm({ ...form, query: e.target.value })} required /></Field>}
        {form.kind === 'item' && <Field label="External ID"><input value={form.externalId} onChange={(e) => setForm({ ...form, externalId: e.target.value })} required /></Field>}
        {form.kind === 'item' && form.provider === 'TMDB' && <Field label="Kind"><select value={form.mediaType} onChange={(e) => setForm({ ...form, mediaType: e.target.value })}><option value="movie">Movie</option><option value="tv">TV</option></select></Field>}
        <Button type="submit" loading={sync.isPending}>Run sync</Button>
      </form>
      <ul className="mt-4 divide-y divide-line text-sm">
        {jobs.data?.jobs.map((j: any) => (
          <li key={j.id} className="flex flex-wrap items-center gap-3 py-2">
            <Badge tone={j.status === 'SUCCEEDED' ? 'success' : j.status === 'FAILED' ? 'danger' : 'warning'}>{j.status}</Badge>
            <span className="font-medium">{j.kind}</span>
            <span className="text-muted">{timeAgo(j.createdAt)}</span>
            {j.result && <span className="text-xs text-muted">{j.result.created} created · {j.result.updated} updated</span>}
            {j.error && <span className="text-xs text-danger">{j.error}</span>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function MediaAdmin() {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const dq = useDebounce(q);
  const r = useQuery({ queryKey: ['admin', 'media', dq, page], queryFn: () => api.page<any>('/admin/media', { q: dq, page, pageSize: 20 }) });
  const del = useAdminMutation((id: string) => api.del(`/admin/media/${id}`), ['media'], 'Title deleted');
  const upd = useAdminMutation(({ id, data }: { id: string; data: any }) => api.patch(`/admin/media/${id}`, data), ['media'], 'Title updated');
  return (
    <div className="space-y-6">
      <SyncPanel />
      <Card title="Media records" icon={<Database className="size-4" />} action={<input type="search" placeholder="Search titles" aria-label="Search media" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />}>
        {r.isLoading ? <Spinner /> : (
          <ul className="divide-y divide-line">
            {r.data?.data.map((m: any) => (
              <li key={m.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                <img src={mediaUrl(m.posterUrl ?? '')} alt="" className="h-12 w-8 rounded object-cover bg-elevated" />
                <div className="min-w-0 flex-1">
                  <Link to={`/media/${m.id}`} className="font-medium hover:text-accent">{m.title}</Link>
                  <p className="text-xs text-muted">{typeLabel(m.type)} · {m.releaseYear ?? '—'} · {m.sourceCount} sources · {m.episodeCount} episodes{m.externalIds.length ? ` · ${m.externalIds.join(', ')}` : ''}</p>
                </div>
                {m.isDemo && <Badge tone="demo">demo</Badge>}
                <select aria-label="Release status" value={m.status} onChange={(e) => upd.mutate({ id: m.id, data: { status: e.target.value } })} className="py-1 text-xs">
                  {['RELEASED', 'AIRING', 'UPCOMING', 'ENDED', 'CANCELED'].map((s) => <option key={s}>{s}</option>)}
                </select>
                <Button size="sm" variant="ghost" icon={<Trash2 className="size-4" />} onClick={() => confirm(`Delete “${m.title}” and all related data?`) && del.mutate(m.id)}>Delete</Button>
              </li>
            ))}
          </ul>
        )}
        {r.data && <Pagination page={page} totalPages={r.data.meta.totalPages} onChange={setPage} />}
      </Card>
    </div>
  );
}

function AddSource({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [provider, setProvider] = useState<SourceProvider>('LOCAL');
  const [search, setSearch] = useState('');
  const [mediaQ, setMediaQ] = useState('');
  const dm = useDebounce(mediaQ);
  const [form, setForm] = useState({ mediaId: '', episodeId: '', label: '', locator: '', filePath: '', quality: '', license: '' });
  const found = useQuery({ queryKey: ['admin', 'source-search', provider, search], queryFn: () => api.get<any[]>('/admin/sources/search', { provider, q: search }), enabled: open });
  const media = useQuery({ queryKey: ['admin', 'media-pick', dm], queryFn: () => api.page<any>('/admin/media', { q: dm, pageSize: 8 }), enabled: open });
  const create = useAdminMutation(() => api.post('/admin/sources', { ...form, provider, episodeId: form.episodeId || null, filePath: form.filePath || null, quality: form.quality || null }), ['sources'], 'Source added');
  return (
    <Modal open={open} onClose={onClose} title="Add authorized source" className="sm:max-w-2xl">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); create.mutate(undefined, { onSuccess: onClose }); }}>
        <p className="text-xs text-muted">Only add media you own or that is public domain / openly licensed. Remote URLs must be on <code>HTTP_SOURCE_ALLOWED_HOSTS</code>; local paths are relative to <code>MEDIA_ROOT</code>.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Provider"><select className="w-full" value={provider} onChange={(e) => setProvider(e.target.value as SourceProvider)}>{SOURCE_PROVIDERS.map((p) => <option key={p}>{p}</option>)}</select></Field>
          <Field label={provider === 'LOCAL' ? 'Search media folder' : 'Search approved catalog'}><input className="w-full" value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
        </div>
        {!!found.data?.length && (
          <ul className="max-h-36 overflow-y-auto rounded-lg border border-line divide-y divide-line text-sm">
            {found.data.map((f) => <li key={f.locator}><button type="button" className="w-full px-3 py-2 text-left hover:bg-fg/5" onClick={() => setForm({ ...form, locator: f.locator, label: form.label || f.name, license: form.license || f.license || '', filePath: f.filePath ?? '' })}>{f.name} <span className="text-xs text-muted">{f.size ? formatBytes(f.size) : ''}</span></button></li>)}
          </ul>
        )}
        <Field label="Locator" hint={provider === 'TORRENT' ? 'magnet:?xt=… or file:relative/path.torrent' : provider === 'HTTP' ? 'https://allowed-host/video.mp4' : 'relative/path/in/media/root.mp4'}><input className="w-full" required value={form.locator} onChange={(e) => setForm({ ...form, locator: e.target.value })} /></Field>
        {provider === 'TORRENT' && <Field label="File inside torrent (optional)"><input className="w-full" value={form.filePath} onChange={(e) => setForm({ ...form, filePath: e.target.value })} /></Field>}
        <Field label="Attach to title"><input className="w-full" placeholder="Search titles" value={mediaQ} onChange={(e) => setMediaQ(e.target.value)} /></Field>
        <select className="w-full" required value={form.mediaId} onChange={(e) => setForm({ ...form, mediaId: e.target.value })} aria-label="Title">
          <option value="">Select a title…</option>
          {media.data?.data.map((m: any) => <option key={m.id} value={m.id}>{m.title} ({m.releaseYear ?? '—'})</option>)}
        </select>
        <Field label="Episode ID (optional, for series)"><input className="w-full" value={form.episodeId} onChange={(e) => setForm({ ...form, episodeId: e.target.value })} /></Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Label"><input className="w-full" required value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} /></Field>
          <Field label="Quality"><input className="w-full" placeholder="1080p" value={form.quality} onChange={(e) => setForm({ ...form, quality: e.target.value })} /></Field>
          <Field label="License"><input className="w-full" required placeholder="CC-BY 4.0" value={form.license} onChange={(e) => setForm({ ...form, license: e.target.value })} /></Field>
        </div>
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={create.isPending}>Validate & add</Button></div>
      </form>
    </Modal>
  );
}

function Sources() {
  const [page, setPage] = useState(1);
  const [add, setAdd] = useState(false);
  const toast = useToast();
  const r = useQuery({ queryKey: ['admin', 'sources', page], queryFn: () => api.page<any>('/admin/sources', { page, pageSize: 25 }) });
  const toggle = useAdminMutation(({ id, isEnabled }: { id: string; isEnabled: boolean }) => api.patch(`/admin/sources/${id}`, { isEnabled }), ['sources'], 'Source updated');
  const del = useAdminMutation((id: string) => api.del(`/admin/sources/${id}`), ['sources'], 'Source removed');
  const validate = async (id: string) => {
    try {
      const v = await api.post<{ ok: boolean; reason?: string }>(`/admin/sources/${id}/validate`);
      if (v.ok) toast.success('Source is valid and authorized'); else toast.error(`Invalid: ${v.reason}`);
    } catch (e) { toast.error((e as Error).message); }
  };
  return (
    <Card title="Approved media sources" icon={<Server className="size-4" />} action={<Button size="sm" icon={<Plus className="size-4" />} onClick={() => setAdd(true)}>Add source</Button>}>
      {r.isLoading ? <Spinner /> : r.data?.data.length === 0 ? <EmptyState title="No sources configured" /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted"><tr><th className="py-2 pr-4">Title</th><th className="pr-4">Provider</th><th className="pr-4">Locator</th><th className="pr-4">License</th><th className="pr-4">Enabled</th><th /></tr></thead>
            <tbody className="divide-y divide-line">
              {r.data?.data.map((s: any) => (
                <tr key={s.id}>
                  <td className="py-2.5 pr-4"><Link to={`/media/${s.media.id}`} className="hover:text-accent">{s.media.title}</Link>{s.episode && <span className="text-xs text-muted"> · S{s.episode.season.number}E{s.episode.number}</span>}<p className="text-xs text-muted">{s.label}</p></td>
                  <td className="pr-4"><Badge>{s.provider}</Badge></td>
                  <td className="pr-4 max-w-[16rem] truncate font-mono text-xs text-muted" title={s.locator}>{s.locator}</td>
                  <td className="pr-4 text-xs text-muted">{s.license}</td>
                  <td className="pr-4"><input type="checkbox" aria-label="Enabled" checked={s.isEnabled} onChange={(e) => toggle.mutate({ id: s.id, isEnabled: e.target.checked })} /></td>
                  <td className="whitespace-nowrap text-right"><Button size="sm" variant="ghost" onClick={() => validate(s.id)}>Validate</Button><Button size="sm" variant="ghost" onClick={() => confirm('Remove this source?') && del.mutate(s.id)}><Trash2 className="size-4" /></Button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {r.data && <Pagination page={page} totalPages={r.data.meta.totalPages} onChange={setPage} />}
        </div>
      )}
      <AddSource open={add} onClose={() => setAdd(false)} />
    </Card>
  );
}

function Streams() {
  const r = useQuery({ queryKey: ['admin', 'streams'], queryFn: () => api.get<any>('/admin/streams'), refetchInterval: 3000 });
  const stop = useAdminMutation((id: string) => api.del(`/admin/streams/${id}`), ['streams'], 'Session stopped');
  return (
    <div className="space-y-6">
      <Card title="Live streaming sessions" icon={<Activity className="size-4" />}>
        {r.isLoading ? <Spinner /> : r.data?.live.length === 0 ? <p className="text-sm text-muted">No active sessions.</p> : (
          <ul className="divide-y divide-line text-sm">
            {r.data?.live.map((s: any) => (
              <li key={s.id} className="flex flex-wrap items-center gap-3 py-2.5">
                {s.user && <Avatar user={s.user} size={28} />}
                <span className="font-medium">{s.user?.username}</span>
                <span className="text-muted">{s.sourceLabel}</span>
                <Badge>{s.provider}</Badge><Badge tone={s.status === 'READY' ? 'success' : s.status === 'ERROR' ? 'danger' : 'warning'}>{s.status}</Badge><Badge>{s.mode}</Badge>
                {s.provider === 'TORRENT' && <span className="text-xs text-muted">{s.peers} peers · {formatBytes(s.downloadSpeed)}/s · {Math.round(s.progress * 100)}%</span>}
                <span className="text-xs text-muted">last seen {timeAgo(s.lastAccessAt)}</span>
                <Button className="ml-auto" size="sm" variant="ghost" icon={<Square className="size-3.5" />} onClick={() => stop.mutate(s.id)}>Stop</Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="Recent sessions">
        <ul className="divide-y divide-line text-sm">
          {r.data?.recent.map((s: any) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 py-2"><span className="font-medium">{s.user.username}</span><span className="text-muted">{s.source.label}</span><Badge>{s.status}</Badge><span className="text-xs text-muted">{timeAgo(s.startedAt)}</span>{s.error && <span className="text-xs text-danger">{s.error}</span>}</li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function Reports() {
  const [status, setStatus] = useState('OPEN');
  const r = useQuery({ queryKey: ['admin', 'reports', status], queryFn: () => api.page<any>('/admin/reports', { status, pageSize: 50 }) });
  const resolve = useAdminMutation(({ id, data }: { id: string; data: any }) => api.patch(`/admin/reports/${id}`, data), ['reports', 'overview', 'providers', 'sources'], 'Report updated');
  return (
    <Card title="User reports" icon={<Shield className="size-4" />} action={<select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Report status"><option>OPEN</option><option>RESOLVED</option><option>DISMISSED</option></select>}>
      {r.isLoading ? <Spinner /> : r.data?.data.length === 0 ? <p className="text-sm text-muted">No reports.</p> : (
        <ul className="space-y-3">
          {r.data?.data.map((rep: any) => (
            <li key={rep.id} className="rounded-lg border border-line bg-elevated p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2"><Badge tone="warning">{rep.targetType}</Badge><span className="font-semibold">{rep.reason}</span><span className="text-muted">by @{rep.reporter.username} · {timeAgo(rep.createdAt)}</span></div>
              {rep.details && <p className="mt-1 text-muted">{rep.details}</p>}
              {rep.targetType === 'SOURCE' && !rep.target && <p className="mt-2 text-xs text-muted">This source no longer exists (its provider was removed).</p>}
              {rep.targetType === 'SOURCE' && rep.target ? (
                <div className="mt-2 rounded bg-fg/5 p-2 text-xs text-fg/80">
                  <Link to={`/media/${rep.target.mediaId}`} className="font-medium text-accent hover:underline">{rep.target.title}</Link>
                  <p className="mt-0.5 text-muted">{rep.target.kind.toLowerCase()} · {rep.target.providerName ? `provider ${rep.target.providerName}${rep.target.providerEnabled === false ? ' (disabled)' : ''}` : 'server-configured source'}{rep.target.blocked ? ' · blocked' : ''}</p>
                </div>
              ) : rep.target && <pre className="mt-2 whitespace-pre-wrap rounded bg-fg/5 p-2 text-xs text-fg/80">{rep.target.body ?? rep.target.title ?? rep.target.username}</pre>}
              {rep.status === 'OPEN' && rep.targetType === 'SOURCE' && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {rep.target && <Button size="sm" variant="danger" onClick={() => resolve.mutate({ id: rep.id, data: { status: 'RESOLVED', hideContent: true } })}>Block source & resolve</Button>}
                  {rep.target?.providerId && rep.target.providerEnabled && <Button size="sm" variant="danger" onClick={() => confirm(`Disable ${rep.target.providerName}? All of its sources are hidden until you enable it again.`) && resolve.mutate({ id: rep.id, data: { status: 'RESOLVED', hideContent: true, disableProvider: true } })}>Block & disable provider</Button>}
                  <Button size="sm" variant="secondary" onClick={() => resolve.mutate({ id: rep.id, data: { status: 'RESOLVED' } })}>Resolve</Button>
                  <Button size="sm" variant="ghost" onClick={() => resolve.mutate({ id: rep.id, data: { status: 'DISMISSED' } })}>Dismiss</Button>
                </div>
              )}
              {rep.status === 'OPEN' && rep.targetType !== 'SOURCE' && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" variant="danger" onClick={() => resolve.mutate({ id: rep.id, data: { status: 'RESOLVED', hideContent: true } })}>{rep.targetType === 'USER' ? 'Disable account' : rep.targetType === 'LIST' ? 'Make private' : 'Hide content'} & resolve</Button>
                  <Button size="sm" variant="secondary" onClick={() => resolve.mutate({ id: rep.id, data: { status: 'RESOLVED' } })}>Resolve</Button>
                  <Button size="sm" variant="ghost" onClick={() => resolve.mutate({ id: rep.id, data: { status: 'DISMISSED' } })}>Dismiss</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Moderation() {
  const [kind, setKind] = useState<'reviews' | 'comments'>('reviews');
  const [page, setPage] = useState(1);
  const r = useQuery({ queryKey: ['admin', 'moderation', kind, page], queryFn: () => api.page<any>('/admin/moderation', { kind, page, pageSize: 20 }) });
  const mod = useAdminMutation(({ id, status }: { id: string; status: string }) => api.patch(`/admin/moderation/${kind}/${id}`, { status }), ['moderation'], 'Moderation applied');
  return (
    <Card title="Reviews & comments" icon={<Search className="size-4" />} action={<select value={kind} onChange={(e) => { setKind(e.target.value as 'reviews'); setPage(1); }} aria-label="Content type"><option value="reviews">Reviews</option><option value="comments">Comments</option></select>}>
      {r.isLoading ? <Spinner /> : (
        <ul className="divide-y divide-line">
          {r.data?.data.map((c: any) => (
            <li key={c.id} className="flex gap-3 py-3 text-sm">
              <Avatar user={c.author} size={28} />
              <div className="min-w-0 flex-1">
                <p><span className="font-medium">@{c.author.username}</span> <span className="text-muted">on {c.media?.title} · {timeAgo(c.createdAt)}</span> {c.status === 'HIDDEN' && <Badge tone="danger">hidden</Badge>}</p>
                {c.title && <p className="font-semibold">{c.title}</p>}
                <p className="text-fg/80 line-clamp-2">{c.body}</p>
              </div>
              <Button size="sm" variant={c.status === 'VISIBLE' ? 'ghost' : 'secondary'} onClick={() => mod.mutate({ id: c.id, status: c.status === 'VISIBLE' ? 'HIDDEN' : 'VISIBLE' })}>{c.status === 'VISIBLE' ? 'Hide' : 'Restore'}</Button>
            </li>
          ))}
        </ul>
      )}
      {r.data && <Pagination page={page} totalPages={r.data.meta.totalPages} onChange={setPage} />}
    </Card>
  );
}

export default function AdminPage() {
  const [tab, setTab] = useState<Tab>('overview');
  return (
    <div className="px-4 md:px-8 py-8 space-y-6">
      <header>
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight flex items-center gap-2"><Shield className="size-7 text-accent" />Administration</h1>
        <p className="mt-1 text-muted">Manage users, catalog, playback sources, streaming sessions and moderation. API docs at <a href={mediaUrl('/api/docs')} className="text-accent hover:underline">/api/docs</a>.</p>
      </header>
      <Tabs tabs={[{ value: 'overview', label: 'Overview' }, { value: 'users', label: 'Users' }, { value: 'media', label: 'Media & sync' }, { value: 'providers', label: 'Providers' }, { value: 'sources', label: 'Sources' }, { value: 'streams', label: 'Streams' }, { value: 'reports', label: 'Reports' }, { value: 'moderation', label: 'Moderation' }]} value={tab} onChange={setTab} />
      {tab === 'overview' && <Overview />}
      {tab === 'users' && <Users />}
      {tab === 'media' && <MediaAdmin />}
      {tab === 'providers' && <ProvidersAdmin />}
      {tab === 'sources' && <Sources />}
      {tab === 'streams' && <Streams />}
      {tab === 'reports' && <Reports />}
      {tab === 'moderation' && <Moderation />}
    </div>
  );
}
