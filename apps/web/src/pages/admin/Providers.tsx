import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, ChevronDown, KeyRound, Plug, Plus, RefreshCw, Trash2, XCircle } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { AddonManifestPreviewDTO, AddonProviderDTO, AddonTestResultDTO } from '@nexus/shared';
import { Button } from '@/components/ui/Button';
import { Badge, EmptyState, ErrorState, Spinner } from '@/components/ui/Feedback';
import { Modal } from '@/components/ui/Modal';
import { Field, Toggle } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/lib/cn';
import { timeAgo } from '@/lib/format';
import { api } from '@/services/api';

const KEY = ['admin', 'providers'];
const HEALTH_TONE = { HEALTHY: 'success', DEGRADED: 'warning', DOWN: 'danger', UNKNOWN: 'default' } as const;
const HEALTH_DOT = { HEALTHY: 'bg-success', DEGRADED: 'bg-warning', DOWN: 'bg-danger', UNKNOWN: 'bg-fg/30' } as const;
const KINDS = ['HTTP', 'HLS', 'TORRENT'] as const;
const RESOURCES = ['catalog', 'meta', 'stream', 'subtitles'] as const;
const RESOURCE_LABEL = { catalog: 'Catalogs', meta: 'Metadata', stream: 'Streams', subtitles: 'Subtitles' } as const;

const hostsToText = (h: string[]) => h.join('\n');
const textToHosts = (t: string) => t.split(/[\s,]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);

function useProviderMutation<T>(fn: (arg: T) => Promise<unknown>, msg: string) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: KEY }); void qc.invalidateQueries({ queryKey: ['provider-catalogs'] }); void qc.invalidateQueries({ queryKey: ['sources'] }); toast.success(msg); },
    onError: (e: Error) => toast.error(e.message),
  });
}

function Chips({ items }: { items: string[] }) {
  return <span className="flex flex-wrap gap-1">{items.map((i) => <span key={i} className="rounded bg-elevated px-1.5 py-0.5 text-[11px] font-medium text-fg/80">{i}</span>)}</span>;
}

function InstallProvider({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [url, setUrl] = useState('');
  const [preview, setPreview] = useState<AddonManifestPreviewDTO | null>(null);
  const [license, setLicense] = useState('');
  const [ack, setAck] = useState(false);
  const [hosts, setHosts] = useState('');
  const [anyHost, setAnyHost] = useState(true);
  const [kinds, setKinds] = useState<string[]>(['HTTP', 'HLS']);
  const [enable, setEnable] = useState(false);
  const [pathConfig, setPathConfig] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (!open) { setUrl(''); setPreview(null); setLicense(''); setAck(false); setHosts(''); setAnyHost(true); setKinds(['HTTP', 'HLS']); setEnable(false); setPathConfig(''); setError(null); } }, [open]);
  const check = useMutation({
    mutationFn: () => api.post<AddonManifestPreviewDTO>('/admin/providers/preview', { manifestUrl: url }),
    onSuccess: (p) => { setPreview(p); setError(null); },
    onError: (e: Error) => { setPreview(null); setError(e.message); },
  });
  const install = useProviderMutation(() => api.post('/admin/providers', {
    manifestUrl: preview!.manifestUrl, license, acknowledgeAuthorization: ack, enabled: enable,
    permissions: { anyStreamHost: anyHost, streamHosts: textToHosts(hosts), streamKinds: kinds },
    ...(pathConfig ? { credentials: { pathConfig } } : {}),
  }), 'Provider installed');
  return (
    <Modal open={open} onClose={onClose} title="Install a provider" className="sm:max-w-2xl">
      <div className="space-y-4">
        <p className="text-xs text-muted">
          Providers speak the <a className="text-accent hover:underline" href="https://stremio.github.io/stremio-addon-sdk/protocol.html" target="_blank" rel="noopener noreferrer">Stremio add-on protocol</a>.
          Only install providers whose content you are authorized to stream. Unauthorized torrent indexes, scrapers and DRM circumvention tools must not be installed.
        </p>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); check.mutate(); }}>
          <label className="flex-1"><span className="sr-only">Manifest URL</span><input className="w-full" required type="url" placeholder="https://provider.example.org/manifest.json" value={url} onChange={(e) => setUrl(e.target.value)} /></label>
          <Button type="submit" variant="secondary" loading={check.isPending}>Check</Button>
        </form>
        {error && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{error}</p>}
        {preview && (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); install.mutate(undefined, { onSuccess: onClose }); }}>
            <div className="rounded-lg border border-line bg-elevated/50 p-3 text-sm">
              <p className="font-semibold">{preview.name} <span className="font-normal text-muted">v{preview.version} · {preview.addonId}</span></p>
              {preview.description && <p className="mt-1 text-muted">{preview.description}</p>}
              <div className="mt-2 grid gap-1.5 text-xs">
                <p className="flex flex-wrap items-center gap-2"><span className="w-20 text-muted">Resources</span><Chips items={preview.resources} /></p>
                <p className="flex flex-wrap items-center gap-2"><span className="w-20 text-muted">Media types</span><Chips items={preview.types} /></p>
                {preview.idPrefixes.length > 0 && <p className="flex flex-wrap items-center gap-2"><span className="w-20 text-muted">ID prefixes</span><Chips items={preview.idPrefixes} /></p>}
                <p className="flex flex-wrap items-center gap-2"><span className="w-20 text-muted">Catalogs</span>{preview.catalogs.length ? <Chips items={preview.catalogs.map((c) => `${c.name} (${c.type})`)} /> : <span className="text-muted">none</span>}</p>
              </div>
            </div>
            {preview.warnings.length > 0 && (
              <ul className="space-y-1 text-xs text-warning">{preview.warnings.map((w) => <li key={w} className="flex gap-1.5"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" />{w}</li>)}</ul>
            )}
            {preview.alreadyInstalled ? <p className="text-sm text-muted">This provider is already installed.</p> : (
              <>
                <Field label="License / authorization statement" hint="Recorded with the provider and shown with its sources, e.g. “Public-domain films from our archive” or “CC BY 4.0 catalogue we license”.">
                  <textarea className="w-full" rows={2} required minLength={10} value={license} onChange={(e) => setLicense(e.target.value)} />
                </Field>
                <Toggle checked={!anyHost} onChange={(v) => setAnyHost(!v)} label="Restrict stream hosts" description="Off (default): streams may come from any public host, and members report bad ones for you to review. Private and internal addresses are always refused." />
                {!anyHost && (
                  <Field label="Allowed stream hosts" hint="One per line; *.example.org matches subdomains.">
                    <textarea className="w-full font-mono text-xs" rows={2} value={hosts} onChange={(e) => setHosts(e.target.value)} />
                  </Field>
                )}
                <fieldset className="text-sm"><legend className="mb-1.5 font-medium">Allowed stream kinds</legend>
                  <div className="flex gap-4">{KINDS.map((k) => (
                    <label key={k} className="flex items-center gap-1.5"><input type="checkbox" checked={kinds.includes(k)} onChange={(e) => setKinds(e.target.checked ? [...kinds, k] : kinds.filter((x) => x !== k))} />{k === 'TORRENT' ? 'Torrent (P2P)' : k}</label>
                  ))}</div>
                </fieldset>
                <Field label="Configuration segment (optional, stored encrypted)" hint="For add-ons that expect configuration in the URL before /manifest.json. Never shown again after saving.">
                  <input className="w-full font-mono text-xs" type="password" autoComplete="off" value={pathConfig} onChange={(e) => setPathConfig(e.target.value)} />
                </Field>
                <Toggle checked={enable} onChange={setEnable} label="Enable immediately" description="Disabled providers are installed but not used." />
                <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={ack} onChange={(e) => setAck(e.target.checked)} required />I confirm this provider only supplies content that this server is authorized to stream.</label>
                <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={install.isPending} disabled={!ack}>Install provider</Button></div>
              </>
            )}
          </form>
        )}
      </div>
    </Modal>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <div className="space-y-2"><h4 className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</h4>{children}</div>;
}

function ProviderSettings({ p }: { p: AddonProviderDTO }) {
  const [perm, setPerm] = useState(p.permissions);
  const [hosts, setHosts] = useState(hostsToText(p.permissions.streamHosts));
  const [settings, setSettings] = useState(p.settings);
  const [license, setLicense] = useState(p.license);
  const [pathConfig, setPathConfig] = useState('');
  const [headerName, setHeaderName] = useState('');
  const [headerValue, setHeaderValue] = useState('');
  const save = useProviderMutation(() => api.patch(`/admin/providers/${p.id}`, {
    license, settings, permissions: { ...perm, streamHosts: textToHosts(hosts) },
    ...(pathConfig || headerName ? { credentials: { ...(pathConfig ? { pathConfig } : {}), ...(headerName ? { headers: { [headerName]: headerValue } } : {}) } } : {}),
  }), 'Provider settings saved');
  const clearCreds = useProviderMutation(() => api.patch(`/admin/providers/${p.id}`, { credentials: null }), 'Credentials removed');
  const toggleCatalog = (key: string, on: boolean) => setSettings({ ...settings, disabledCatalogs: on ? settings.disabledCatalogs.filter((c) => c !== key) : [...settings.disabledCatalogs, key] });
  return (
    <form className="mt-4 grid gap-6 border-t border-line pt-4 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: () => { setPathConfig(''); setHeaderName(''); setHeaderValue(''); } }); }}>
      <Section title="Permissions">
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {RESOURCES.map((r) => (
            <label key={r} className={cn('flex items-center gap-1.5', !p.resources.includes(r) && 'opacity-50')}>
              <input type="checkbox" disabled={!p.resources.includes(r)} checked={perm[r] && p.resources.includes(r)} onChange={(e) => setPerm({ ...perm, [r]: e.target.checked })} />{RESOURCE_LABEL[r]}
            </label>
          ))}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {KINDS.map((k) => (
            <label key={k} className="flex items-center gap-1.5"><input type="checkbox" checked={perm.streamKinds.includes(k)} onChange={(e) => setPerm({ ...perm, streamKinds: e.target.checked ? [...perm.streamKinds, k] : perm.streamKinds.filter((x) => x !== k) })} />{k === 'TORRENT' ? 'Torrent (P2P)' : k}</label>
          ))}
        </div>
        <Toggle checked={!perm.anyStreamHost} onChange={(v) => setPerm({ ...perm, anyStreamHost: !v })} label="Restrict stream hosts" description="Off: any public host is accepted and members report problems. Private/internal addresses are always refused." />
        {!perm.anyStreamHost && (
          <Field label="Allowed stream hosts" hint="One per line; *.example.org matches subdomains.">
            <textarea className="w-full font-mono text-xs" rows={3} value={hosts} onChange={(e) => setHosts(e.target.value)} />
          </Field>
        )}
        <Toggle checked={perm.adminOnly} onChange={(v) => setPerm({ ...perm, adminOnly: v })} label="Administrators only" description="Hide this provider's sources from other members (useful for testing)." />
      </Section>
      <Section title="Configuration">
        <div className="grid grid-cols-3 gap-3">
          <Field label="Timeout (ms)"><input className="w-full" type="number" min={1000} max={30000} step={500} value={settings.timeoutMs} onChange={(e) => setSettings({ ...settings, timeoutMs: Number(e.target.value) })} /></Field>
          <Field label="Metadata cache (min)"><input className="w-full" type="number" min={0} max={10080} value={settings.cacheMinutes} onChange={(e) => setSettings({ ...settings, cacheMinutes: Number(e.target.value) })} /></Field>
          <Field label="Stream cache (min)"><input className="w-full" type="number" min={0} max={1440} value={settings.streamCacheMinutes} onChange={(e) => setSettings({ ...settings, streamCacheMinutes: Number(e.target.value) })} /></Field>
        </div>
        {p.catalogs.length > 0 && (
          <div className="text-sm"><p className="mb-1 font-medium">Catalogs</p>
            <div className="flex flex-wrap gap-x-4 gap-y-1">{p.catalogs.map((c) => {
              const key = `${c.type}/${c.id}`;
              return <label key={key} className="flex items-center gap-1.5"><input type="checkbox" checked={!settings.disabledCatalogs.includes(key)} onChange={(e) => toggleCatalog(key, e.target.checked)} />{c.name} <span className="text-xs text-muted">({c.type})</span></label>;
            })}</div>
          </div>
        )}
        <Field label="License / authorization statement"><textarea className="w-full" rows={2} minLength={10} value={license} onChange={(e) => setLicense(e.target.value)} /></Field>
      </Section>
      <Section title="Credentials (write-only, stored encrypted)">
        <p className="flex items-center gap-2 text-xs text-muted"><KeyRound className="size-3.5" />
          {p.credentials.pathConfig || p.credentials.headerNames.length
            ? <>Stored: {[p.credentials.pathConfig && 'configuration segment', ...p.credentials.headerNames.map((h) => `header ${h}`)].filter(Boolean).join(', ')}</>
            : 'No credentials stored.'}
        </p>
        <Field label="Replace configuration segment"><input className="w-full font-mono text-xs" type="password" autoComplete="off" value={pathConfig} onChange={(e) => setPathConfig(e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Header name"><input className="w-full font-mono text-xs" placeholder="X-Api-Key" value={headerName} onChange={(e) => setHeaderName(e.target.value)} /></Field>
          <Field label="Header value"><input className="w-full font-mono text-xs" type="password" autoComplete="off" value={headerValue} onChange={(e) => setHeaderValue(e.target.value)} /></Field>
        </div>
        {(p.credentials.pathConfig || p.credentials.headerNames.length > 0) && <Button type="button" size="sm" variant="ghost" onClick={() => confirm('Remove all stored credentials for this provider?') && clearCreds.mutate(undefined)}>Remove stored credentials</Button>}
      </Section>
      <div className="flex items-end justify-end md:col-span-2"><Button type="submit" loading={save.isPending}>Save settings</Button></div>
    </form>
  );
}

function ProviderRow({ p, index, count, onMove }: { p: AddonProviderDTO; index: number; count: number; onMove: (dir: -1 | 1) => void }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<AddonTestResultDTO | null>(null);
  const qc = useQueryClient();
  const toast = useToast();
  const toggle = useProviderMutation((enabled: boolean) => api.patch(`/admin/providers/${p.id}`, { enabled }), p.enabled ? 'Provider disabled' : 'Provider enabled');
  const remove = useProviderMutation(() => api.del(`/admin/providers/${p.id}`), 'Provider removed');
  const test = useMutation({
    mutationFn: () => api.post<AddonTestResultDTO>(`/admin/providers/${p.id}/test`),
    onSuccess: (r) => { setResult(r); void qc.invalidateQueries({ queryKey: KEY }); (r.ok ? toast.success : toast.error)(r.ok ? 'Connection OK' : r.message ?? 'Connection test failed'); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <li className={cn('rounded-xl border border-line bg-surface p-4', !p.enabled && 'opacity-80')}>
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex flex-col gap-1">
          <button type="button" aria-label={`Move ${p.name} up`} disabled={index === 0} onClick={() => onMove(-1)} className="rounded p-1 hover:bg-fg/5 disabled:opacity-30"><ArrowUp className="size-4" /></button>
          <button type="button" aria-label={`Move ${p.name} down`} disabled={index === count - 1} onClick={() => onMove(1)} className="rounded p-1 hover:bg-fg/5 disabled:opacity-30"><ArrowDown className="size-4" /></button>
        </div>
        {p.logoUrl ? <img src={p.logoUrl} alt="" className="size-11 rounded-lg bg-elevated object-contain" /> : <span className="grid size-11 place-items-center rounded-lg bg-accent/10 text-accent"><Plug className="size-5" /></span>}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">{p.name}</h3>
            <span className="text-xs text-muted">v{p.version}</span>
            {p.isDemo && <Badge tone="demo">Demo</Badge>}
            <Badge tone={HEALTH_TONE[p.health]}><span className={cn('size-1.5 rounded-full', HEALTH_DOT[p.health])} />{p.health.toLowerCase()}</Badge>
            {p.flags.p2p && <Badge tone="warning">P2P</Badge>}
            {p.permissions.adminOnly && <Badge>Admins only</Badge>}
            {p.openReports > 0 && <Badge tone="danger">{p.openReports} open report{p.openReports === 1 ? '' : 's'}</Badge>}
          </div>
          <p className="mt-0.5 truncate font-mono text-xs text-muted" title={p.manifestUrl}>{p.manifestUrl}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
            <span className="flex items-center gap-1.5"><span className="text-muted">Types</span><Chips items={p.types} /></span>
            <span className="flex items-center gap-1.5"><span className="text-muted">Resources</span><Chips items={p.resources.filter((r) => (RESOURCES as readonly string[]).includes(r)).map((r) => RESOURCE_LABEL[r as keyof typeof RESOURCE_LABEL])} /></span>
            <span className="text-muted">Priority {p.priority} · {p.sourceCount} resolved source{p.sourceCount === 1 ? '' : 's'}</span>
          </div>
          <p className="mt-1 text-xs text-muted">
            {p.lastCheckedAt ? <>Checked {timeAgo(p.lastCheckedAt)}{p.lastLatencyMs !== null ? ` · ${p.lastLatencyMs} ms` : ''}</> : 'Not checked yet'}
            {p.lastError && <span className="text-danger"> · {p.lastError}</span>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Toggle checked={p.enabled} onChange={(v) => toggle.mutate(v)} label={p.enabled ? 'Enabled' : 'Disabled'} />
          <Button size="sm" variant="secondary" icon={<RefreshCw className="size-3.5" />} loading={test.isPending} onClick={() => test.mutate()}>Test</Button>
          <Button size="sm" variant="ghost" onClick={() => setOpen((o) => !o)} aria-expanded={open}>Configure<ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} /></Button>
          <Button size="sm" variant="ghost" aria-label={`Remove ${p.name}`} onClick={() => confirm(`Remove ${p.name}? Its resolved sources are deleted too.`) && remove.mutate(undefined)}><Trash2 className="size-4" /></Button>
        </div>
      </div>
      {result && (
        <ul className="mt-3 space-y-1 rounded-lg bg-elevated/60 p-3 text-xs" aria-label="Connection test results">
          {result.checks.map((c) => <li key={c.name} className="flex items-start gap-2">{c.ok ? <CheckCircle2 className="size-3.5 shrink-0 text-success" /> : <XCircle className="size-3.5 shrink-0 text-danger" />}<span className="font-medium">{c.name}</span><span className="text-muted">{c.detail}</span></li>)}
        </ul>
      )}
      {open && <ProviderSettings p={p} />}
    </li>
  );
}

export function ProvidersAdmin() {
  const [install, setInstall] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();
  const r = useQuery({ queryKey: KEY, queryFn: () => api.get<AddonProviderDTO[]>('/admin/providers') });
  const reorder = useMutation({
    mutationFn: (ids: string[]) => api.put<AddonProviderDTO[]>('/admin/providers/order', { ids }),
    onSuccess: (rows) => { qc.setQueryData(KEY, rows); void qc.invalidateQueries({ queryKey: ['sources'] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const move = (i: number, dir: -1 | 1) => {
    const ids = r.data!.map((p) => p.id);
    [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]];
    reorder.mutate(ids);
  };
  return (
    <section className="rounded-xl border border-line bg-surface p-4 md:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-semibold"><Plug className="size-4" />Add-on providers</h2>
          <p className="mt-0.5 text-xs text-muted">Catalog, metadata, stream and subtitle providers (Stremio add-on protocol). Higher in the list wins when two providers return the same source.</p>
        </div>
        <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setInstall(true)}>Install provider</Button>
      </div>
      {r.isLoading ? <Spinner /> : r.error ? <ErrorState error={r.error} onRetry={() => r.refetch()} /> : !r.data?.length ? (
        <EmptyState icon={<Plug className="size-9" />} title="No providers installed" description="Install an approved provider by its manifest URL. The demo seed installs the bundled CC0 demo providers." />
      ) : (
        <ul className="space-y-3">{r.data.map((p, i) => <ProviderRow key={p.id} p={p} index={i} count={r.data!.length} onMove={(d) => move(i, d)} />)}</ul>
      )}
      <InstallProvider open={install} onClose={() => setInstall(false)} />
    </section>
  );
}
