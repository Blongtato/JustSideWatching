import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Flag, Heart, ListPlus, MessageCircle, PlayCircle, Star, Trash2, UserCheck, UserPlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { ActivityDTO, CommentDTO, ReportTarget, ReviewDTO, UserSummary } from '@nexus/shared';
import { useAuth } from '@/hooks/useAuth';
import { cn } from '@/lib/cn';
import { timeAgo } from '@/lib/format';
import { api, mediaUrl } from '@/services/api';
import { Button } from './ui/Button';
import { Badge, Spinner } from './ui/Feedback';
import { Modal } from './ui/Modal';
import { Avatar, Field, UserLink } from './ui/Misc';
import { useToast } from './ui/Toast';

export function FollowButton({ username, following, size = 'sm' }: { username: string; following: boolean; size?: 'sm' | 'md' }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const m = useMutation({
    mutationFn: () => (following ? api.del(`/follows/${username}`) : api.post(`/follows/${username}`)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profile', username] });
      qc.invalidateQueries({ queryKey: ['users'] });
      qc.invalidateQueries({ queryKey: ['activity'] });
      qc.invalidateQueries({ queryKey: ['follows'] });
      toast.success(following ? `Unfollowed @${username}` : `Following @${username}`);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  if (user?.username === username) return null;
  return (
    <Button
      size={size}
      variant={following ? 'secondary' : 'primary'}
      loading={m.isPending}
      icon={following ? <UserCheck className="size-4" /> : <UserPlus className="size-4" />}
      onClick={() => (user ? m.mutate() : navigate('/login'))}
      aria-pressed={following}
    >
      {following ? 'Following' : 'Follow'}
    </Button>
  );
}

export function UserCard({ user }: { user: UserSummary & { bio?: string; followerCount?: number; isFollowing?: boolean } }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-line bg-surface p-3">
      <Link to={`/profile/${user.username}`}><Avatar user={user} size={44} /></Link>
      <div className="min-w-0 flex-1">
        <UserLink user={user} className="block truncate text-sm" />
        <p className="truncate text-xs text-muted">@{user.username}{user.followerCount !== undefined && ` · ${user.followerCount} followers`}</p>
        {user.bio && <p className="mt-0.5 truncate text-xs text-fg/70">{user.bio}</p>}
      </div>
      <FollowButton username={user.username} following={!!user.isFollowing} />
    </div>
  );
}

const ACTIVITY_ICON = { STARTED_WATCHING: PlayCircle, COMPLETED: CheckCircle2, RATED: Star, REVIEWED: MessageCircle, CREATED_LIST: ListPlus, ADDED_TO_LIST: ListPlus } as const;

function describe(a: ActivityDTO) {
  const d = a.data as Record<string, string | number>;
  switch (a.type) {
    case 'STARTED_WATCHING': return 'started watching';
    case 'COMPLETED': return d.rewatch ? 'rewatched' : 'finished';
    case 'RATED': return `rated ${d.score}/10`;
    case 'REVIEWED': return 'reviewed';
    case 'CREATED_LIST': return `created the list “${d.listTitle}”`;
    case 'ADDED_TO_LIST': return `added to “${d.listTitle}”`;
  }
}

export function ActivityItem({ a }: { a: ActivityDTO }) {
  const Icon = ACTIVITY_ICON[a.type];
  const d = a.data as Record<string, string>;
  return (
    <article className="flex gap-3 rounded-xl border border-line bg-surface p-4">
      <Link to={`/profile/${a.user.username}`} className="shrink-0"><Avatar user={a.user} size={40} /></Link>
      <div className="min-w-0 flex-1">
        <p className="text-sm leading-relaxed">
          <UserLink user={a.user} /> <span className="text-muted">{describe(a)}</span>{' '}
          {a.media && <Link to={`/media/${a.media.id}`} className="font-semibold hover:text-accent">{a.media.title}</Link>}
          {a.type === 'CREATED_LIST' && (a.data as { listId?: string }) && null}
        </p>
        {a.type === 'REVIEWED' && d.excerpt && <p className="mt-2 text-sm text-fg/75 line-clamp-3 border-l-2 border-accent/50 pl-3">{d.excerpt}</p>}
        <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted"><Icon className="size-3.5" aria-hidden />{timeAgo(a.createdAt)}</p>
      </div>
      {a.media?.posterUrl && <Link to={`/media/${a.media.id}`} className="shrink-0" tabIndex={-1} aria-hidden><img src={mediaUrl(a.media.posterUrl)} alt="" loading="lazy" className="h-20 w-14 rounded-md object-cover" /></Link>}
    </article>
  );
}

const CONTENT_REASONS = ['Spam', 'Harassment', 'Spoilers', 'Hate speech', 'Inappropriate content', 'Other'];

export function ReportButton({ targetType, targetId, label = 'Report', reasons = CONTENT_REASONS, title = 'Report content', description, className }: {
  targetType: ReportTarget; targetId: string; label?: string; reasons?: readonly string[]; title?: string; description?: string; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState(reasons[0]);
  const [details, setDetails] = useState('');
  const { user } = useAuth();
  const toast = useToast();
  const m = useMutation({
    mutationFn: () => api.post('/reports', { targetType, targetId, reason, details }),
    onSuccess: () => { toast.success('Thanks — our moderators will review this.'); setOpen(false); },
    onError: (e: Error) => toast.error(e.message),
  });
  if (!user) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={label || title} className={className ?? 'flex items-center gap-1 text-xs text-muted hover:text-danger'}><Flag className="size-3.5" />{label}</button>
      <Modal open={open} onClose={() => setOpen(false)} title={title}>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
          {description && <p className="text-sm text-muted">{description}</p>}
          <Field label="Reason">
            <select className="w-full" value={reason} onChange={(e) => setReason(e.target.value)}>
              {reasons.map((r) => <option key={r}>{r}</option>)}
            </select>
          </Field>
          <Field label="Details (optional)"><textarea className="w-full" rows={3} maxLength={2000} value={details} onChange={(e) => setDetails(e.target.value)} /></Field>
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" variant="danger" loading={m.isPending}>Submit report</Button></div>
        </form>
      </Modal>
    </>
  );
}

function Comments({ review }: { review: ReviewDTO }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [body, setBody] = useState('');
  const q = useQuery({ queryKey: ['comments', review.id], queryFn: () => api.page<CommentDTO>(`/reviews/${review.id}/comments`, { pageSize: 50 }) });
  const add = useMutation({
    mutationFn: () => api.post<CommentDTO>(`/reviews/${review.id}/comments`, { body }),
    onSuccess: () => { setBody(''); qc.invalidateQueries({ queryKey: ['comments', review.id] }); qc.invalidateQueries({ queryKey: ['reviews'] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const del = useMutation({
    mutationFn: (id: string) => api.del(`/comments/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['comments', review.id] }); qc.invalidateQueries({ queryKey: ['reviews'] }); },
  });
  return (
    <div className="mt-3 space-y-3 border-t border-line pt-3">
      {q.isLoading && <Spinner className="py-3" />}
      {q.data?.data.map((c) => (
        <div key={c.id} className="flex gap-2.5">
          <Avatar user={c.author} size={28} />
          <div className="min-w-0 flex-1 rounded-lg bg-elevated px-3 py-2">
            <div className="flex items-center gap-2 text-xs"><UserLink user={c.author} /><span className="text-muted">{timeAgo(c.createdAt)}</span>
              <span className="ml-auto flex items-center gap-2">
                {(user?.id === c.author.id || user?.id === review.author.id || user?.role === 'ADMIN') && <button aria-label="Delete comment" onClick={() => del.mutate(c.id)} className="text-muted hover:text-danger"><Trash2 className="size-3.5" /></button>}
                {user && user.id !== c.author.id && <ReportButton targetType="COMMENT" targetId={c.id} label="" />}
              </span>
            </div>
            <p className="mt-0.5 text-sm whitespace-pre-line">{c.body}</p>
          </div>
        </div>
      ))}
      {user && (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (body.trim()) add.mutate(); }}>
          <input value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} placeholder="Add a comment…" aria-label="Add a comment" className="flex-1" />
          <Button type="submit" size="sm" loading={add.isPending} disabled={!body.trim()}>Post</Button>
        </form>
      )}
    </div>
  );
}

export function ReviewCard({ review, showMedia }: { review: ReviewDTO; showMedia?: boolean }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [expanded, setExpanded] = useState(false);
  const [reveal, setReveal] = useState(!review.containsSpoilers);
  const like = useMutation({
    mutationFn: () => (review.likedByMe ? api.del(`/reviews/${review.id}/like`) : api.post(`/reviews/${review.id}/like`)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['reviews'] }),
    onError: (e: Error) => toast.error(e.message),
  });
  const del = useMutation({
    mutationFn: () => api.del(`/reviews/${review.id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['reviews'] }); qc.invalidateQueries({ queryKey: ['media'] }); toast.success('Review deleted'); },
  });
  return (
    <article className="rounded-xl border border-line bg-surface p-4 md:p-5">
      <header className="flex items-start gap-3">
        <Avatar user={review.author} size={40} />
        <div className="min-w-0 flex-1">
          <p className="text-sm"><UserLink user={review.author} /> {showMedia && <>on <Link to={`/media/${review.media.id}`} className="font-semibold hover:text-accent">{review.media.title}</Link></>}</p>
          <p className="text-xs text-muted">{timeAgo(review.createdAt)}{review.updatedAt !== review.createdAt && ' · edited'}</p>
        </div>
        {review.score && <span className="flex items-center gap-1 rounded-md bg-accent/15 px-2 py-1 text-sm font-semibold"><Star className="size-3.5 fill-accent text-accent" />{review.score}/10</span>}
      </header>
      {review.title && <h3 className="mt-3 font-semibold">{review.title}</h3>}
      <div className="relative mt-1.5">
        <p className={cn('text-sm leading-relaxed text-fg/85 whitespace-pre-line', !reveal && 'blur-sm select-none')}>{review.body}</p>
        {!reveal && <button onClick={() => setReveal(true)} className="absolute inset-0 grid place-items-center"><Badge tone="warning">Contains spoilers — click to reveal</Badge></button>}
      </div>
      <footer className="mt-4 flex items-center gap-4 text-sm">
        <button onClick={() => (user ? like.mutate() : undefined)} disabled={!user || user.id === review.author.id} aria-pressed={review.likedByMe} className={cn('flex items-center gap-1.5 disabled:opacity-60', review.likedByMe ? 'text-accent' : 'text-muted hover:text-fg')}>
          <Heart className={cn('size-4', review.likedByMe && 'fill-current')} />{review.likeCount}<span className="sr-only">likes</span>
        </button>
        <button onClick={() => setExpanded((x) => !x)} aria-expanded={expanded} className="flex items-center gap-1.5 text-muted hover:text-fg"><MessageCircle className="size-4" />{review.commentCount}<span className="sr-only">comments</span></button>
        <div className="ml-auto flex items-center gap-3">
          {(user?.id === review.author.id || user?.role === 'ADMIN') && <button onClick={() => confirm('Delete this review?') && del.mutate()} className="flex items-center gap-1 text-xs text-muted hover:text-danger"><Trash2 className="size-3.5" />Delete</button>}
          {user && user.id !== review.author.id && <ReportButton targetType="REVIEW" targetId={review.id} />}
        </div>
      </footer>
      {expanded && <Comments review={review} />}
    </article>
  );
}

export function ReviewForm({ mediaId, onDone }: { mediaId: string; onDone?: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({ title: '', body: '', containsSpoilers: false, score: 0 });
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => api.post<ReviewDTO>('/reviews', { mediaId, title: form.title, body: form.body, containsSpoilers: form.containsSpoilers, ...(form.score ? { score: form.score } : {}) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reviews'] });
      qc.invalidateQueries({ queryKey: ['media', mediaId] });
      qc.invalidateQueries({ queryKey: ['activity'] });
      toast.success('Review published');
      setForm({ title: '', body: '', containsSpoilers: false, score: 0 });
      onDone?.();
    },
    onError: (e: Error) => setError(e.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (form.body.trim().length < 10) return setError('Reviews need at least 10 characters.');
    setError(null);
    m.mutate();
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-line bg-surface p-4" aria-label="Write a review">
      <div className="grid gap-3 md:grid-cols-[1fr_auto]">
        <input placeholder="Headline (optional)" aria-label="Review headline" value={form.title} maxLength={120} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        <select aria-label="Your score" value={form.score} onChange={(e) => setForm({ ...form, score: Number(e.target.value) })}>
          <option value={0}>No score</option>
          {Array.from({ length: 10 }, (_, i) => 10 - i).map((s) => <option key={s} value={s}>{s}/10</option>)}
        </select>
      </div>
      <textarea placeholder="What did you think?" aria-label="Review text" rows={4} className="w-full" maxLength={10000} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm cursor-pointer"><input type="checkbox" checked={form.containsSpoilers} onChange={(e) => setForm({ ...form, containsSpoilers: e.target.checked })} />Contains spoilers</label>
        <div className="flex items-center gap-3">
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <Button type="submit" loading={m.isPending}>Publish review</Button>
        </div>
      </div>
    </form>
  );
}
