import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { CurrentUser, Genre, UpdateProfileInput, UserSummary, Visibility } from '@nexus/shared';
import { Button } from '@/components/ui/Button';
import { Avatar, Field, Toggle } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/hooks/useAuth';
import { cn } from '@/lib/cn';
import { ApiError, api } from '@/services/api';

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="grid gap-6 border-b border-line py-8 md:grid-cols-[260px_1fr]">
      <div><h2 className="font-semibold">{title}</h2>{description && <p className="mt-1 text-sm text-muted">{description}</p>}</div>
      <div className="max-w-xl space-y-4">{children}</div>
    </section>
  );
}

const VIS: Array<{ value: Visibility; label: string }> = [{ value: 'PUBLIC', label: 'Everyone' }, { value: 'FOLLOWERS', label: 'Followers only' }, { value: 'PRIVATE', label: 'Only me' }];

export default function SettingsPage() {
  const { user, setUser, logout } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const u = user!;
  const [profile, setProfile] = useState({ displayName: u.displayName, bio: u.bio, avatarUrl: u.avatarUrl ?? '', bannerUrl: u.bannerUrl ?? '' });
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  const [pwError, setPwError] = useState<string | null>(null);
  const [del, setDel] = useState('');
  const genres = useQuery({ queryKey: ['genres'], queryFn: () => api.get<Genre[]>('/media/genres'), staleTime: Infinity });
  const blocked = useQuery({ queryKey: ['blocked'], queryFn: () => api.get<UserSummary[]>('/users/me/blocked') });

  const update = useMutation({
    mutationFn: (patch: UpdateProfileInput) => api.patch<CurrentUser>('/users/me', patch),
    onSuccess: (cu) => { setUser(cu); qc.invalidateQueries({ queryKey: ['profile'] }); toast.success('Settings saved'); },
    onError: (e: Error) => toast.error(e instanceof ApiError && e.details ? e.details.map((d) => d.message).join(', ') : e.message),
  });
  const changePw = useMutation({
    mutationFn: () => api.post('/auth/password', pw),
    onSuccess: () => { setPw({ currentPassword: '', newPassword: '' }); setPwError(null); toast.success('Password changed. Other devices were signed out.'); },
    onError: (e: Error) => setPwError(e instanceof ApiError && e.details ? e.details[0].message : e.message),
  });
  const deleteAccount = useMutation({
    mutationFn: () => api.del('/auth/account', { password: del }),
    onSuccess: async () => { await logout(); navigate('/'); },
    onError: (e: Error) => toast.error(e.message),
  });
  const unblock = useMutation({ mutationFn: (username: string) => api.del(`/users/${username}/block`), onSuccess: () => qc.invalidateQueries({ queryKey: ['blocked'] }) });

  const saveProfile = (e: FormEvent) => { e.preventDefault(); update.mutate({ displayName: profile.displayName, bio: profile.bio, avatarUrl: profile.avatarUrl || null, bannerUrl: profile.bannerUrl || null }); };
  const toggleGenre = (slug: string) => update.mutate({ preferredGenres: u.preferredGenres.includes(slug) ? u.preferredGenres.filter((g) => g !== slug) : [...u.preferredGenres, slug] });

  return (
    <div className="px-4 md:px-8 py-8 max-w-5xl">
      <h1 className="text-2xl md:text-3xl font-bold tracking-tight">Settings</h1>
      <p className="mt-1 text-muted">Signed in as @{u.username} · {u.email}</p>

      <Section title="Profile" description="How you appear to other people on Just Side Watching.">
        <form className="space-y-4" onSubmit={saveProfile}>
          <div className="flex items-center gap-4"><Avatar user={{ ...u, avatarUrl: profile.avatarUrl || null }} size={64} /><p className="text-xs text-muted">Use any https image URL for your avatar and banner.</p></div>
          <Field label="Display name"><input className="w-full" maxLength={50} value={profile.displayName} onChange={(e) => setProfile({ ...profile, displayName: e.target.value })} /></Field>
          <Field label="Bio"><textarea className="w-full" rows={3} maxLength={500} value={profile.bio} onChange={(e) => setProfile({ ...profile, bio: e.target.value })} /></Field>
          <Field label="Avatar URL"><input className="w-full" value={profile.avatarUrl} onChange={(e) => setProfile({ ...profile, avatarUrl: e.target.value })} placeholder="https://…" /></Field>
          <Field label="Banner URL"><input className="w-full" value={profile.bannerUrl} onChange={(e) => setProfile({ ...profile, bannerUrl: e.target.value })} placeholder="https://…" /></Field>
          <Button type="submit" loading={update.isPending}>Save profile</Button>
        </form>
      </Section>

      <Section title="Privacy" description="Enforced by the server for every API request, not just hidden in the interface.">
        {([['profileVisibility', 'Who can see my profile'], ['activityVisibility', 'Who can see my activity'], ['libraryVisibility', 'Who can see my library, favorites and stats']] as const).map(([k, label]) => (
          <Field key={k} label={label}>
            <select className="w-full" value={u[k]} onChange={(e) => update.mutate({ [k]: e.target.value as Visibility })}>
              {VIS.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
            </select>
          </Field>
        ))}
      </Section>

      <Section title="Playback" description="Applies when watching series.">
        <Toggle checked={u.autoplayNext} onChange={(v) => update.mutate({ autoplayNext: v })} label="Autoplay next episode" description="Start the next episode automatically when one ends." />
        <Field label="Countdown before autoplay (seconds)">
          <select className="w-full" value={u.autoplayCountdown} onChange={(e) => update.mutate({ autoplayCountdown: Number(e.target.value) })} disabled={!u.autoplayNext}>
            {[0, 5, 10, 15, 20, 30].map((s) => <option key={s} value={s}>{s === 0 ? 'Immediately' : `${s} seconds`}</option>)}
          </select>
        </Field>
      </Section>

      <Section title="Favorite genres" description="Used by your recommendations.">
        <div className="flex flex-wrap gap-2">
          {genres.data?.map((g) => (
            <button key={g.slug} aria-pressed={u.preferredGenres.includes(g.slug)} onClick={() => toggleGenre(g.slug)} className={cn('rounded-full border px-3 py-1 text-xs font-medium', u.preferredGenres.includes(g.slug) ? 'border-accent bg-accent/20' : 'border-line text-muted hover:text-fg')}>{g.name}</button>
          ))}
        </div>
      </Section>

      <Section title="Password" description="Changing your password signs out every other device.">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); changePw.mutate(); }}>
          <Field label="Current password"><input type="password" autoComplete="current-password" className="w-full" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} /></Field>
          <Field label="New password" hint="At least 8 characters with a letter and a number"><input type="password" autoComplete="new-password" className="w-full" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} /></Field>
          {pwError && <p role="alert" className="text-sm text-danger">{pwError}</p>}
          <Button type="submit" variant="secondary" loading={changePw.isPending} disabled={!pw.currentPassword || !pw.newPassword}>Change password</Button>
        </form>
      </Section>

      <Section title="Blocked users">
        {blocked.data?.length ? blocked.data.map((b) => (
          <div key={b.id} className="flex items-center gap-3"><Avatar user={b} size={32} /><span className="flex-1 text-sm">{b.displayName} <span className="text-muted">@{b.username}</span></span><Button size="sm" variant="secondary" onClick={() => unblock.mutate(b.username)}>Unblock</Button></div>
        )) : <p className="text-sm text-muted">You haven’t blocked anyone.</p>}
      </Section>

      <Section title="Account">
        <Button variant="secondary" onClick={() => void logout().then(() => navigate('/'))}>Sign out</Button>
        <div className="rounded-xl border border-danger/40 bg-danger/5 p-4 space-y-3">
          <p className="text-sm font-semibold text-danger">Delete account</p>
          <p className="text-sm text-muted">Permanently deletes your profile, library, reviews, lists and history. This cannot be undone.</p>
          <input type="password" aria-label="Confirm password to delete account" placeholder="Enter your password to confirm" className="w-full" value={del} onChange={(e) => setDel(e.target.value)} />
          <Button variant="danger" disabled={!del} loading={deleteAccount.isPending} onClick={() => confirm('Delete your account permanently?') && deleteAccount.mutate()}>Delete my account</Button>
        </div>
      </Section>
    </div>
  );
}
