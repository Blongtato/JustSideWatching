import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CalendarDays, Lock, MoreHorizontal } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { ActivityDTO, LibraryEntryDTO, ListDTO, MediaSummary, ProfileDTO, ReviewDTO, UserSummary } from '@nexus/shared';
import { ListCard } from '@/components/Lists';
import { MediaCard } from '@/components/MediaCard';
import { Row } from '@/components/MediaRow';
import { ActivityItem, FollowButton, ReportButton, ReviewCard } from '@/components/Social';
import { StatsPanel } from '@/components/Stats';
import { ButtonLink } from '@/components/ui/Button';
import { Badge, EmptyState, ErrorState, Skeleton, Spinner } from '@/components/ui/Feedback';
import { Modal } from '@/components/ui/Modal';
import { Avatar, Pagination, Tabs } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/hooks/useAuth';
import { LibraryGrid } from './Library';
import { api, mediaUrl } from '@/services/api';

type Tab = 'overview' | 'library' | 'lists' | 'reviews' | 'activity';

function Private({ what }: { what: string }) {
  return <EmptyState icon={<Lock className="size-9" />} title={`This ${what} is private`} description="The owner’s privacy settings don’t allow you to see this." />;
}

function FollowList({ username, kind, open, onClose }: { username: string; kind: 'followers' | 'following'; open: boolean; onClose: () => void }) {
  const q = useQuery({ queryKey: ['follows', username, kind], queryFn: () => api.page<UserSummary>(`/users/${username}/${kind}`, { pageSize: 60 }), enabled: open });
  return (
    <Modal open={open} onClose={onClose} title={kind === 'followers' ? 'Followers' : 'Following'}>
      {q.isLoading ? <Spinner /> : q.error ? <ErrorState error={q.error} /> : q.data?.data.length === 0 ? <p className="text-sm text-muted">Nobody yet.</p> : (
        <ul className="space-y-2">{q.data?.data.map((u) => (
          <li key={u.id}><Link to={`/profile/${u.username}`} onClick={onClose} className="flex items-center gap-3 rounded-lg p-2 hover:bg-fg/5"><Avatar user={u} size={36} /><span><span className="block text-sm font-medium">{u.displayName}</span><span className="block text-xs text-muted">@{u.username}</span></span></Link></li>
        ))}</ul>
      )}
    </Modal>
  );
}

function Overview({ p }: { p: ProfileDTO }) {
  const u = p.user.username;
  const favs = useQuery({ queryKey: ['profile', u, 'favorites'], queryFn: () => api.get<MediaSummary[]>(`/users/${u}/favorites`), enabled: p.canViewLibrary });
  const recent = useQuery({ queryKey: ['profile', u, 'recent'], queryFn: () => api.get<Array<{ media: MediaSummary; watchedAt: string }>>(`/users/${u}/recent`), enabled: p.canViewLibrary });
  const activity = useQuery({ queryKey: ['profile', u, 'activity-preview'], queryFn: () => api.page<ActivityDTO>(`/users/${u}/activity`, { pageSize: 5 }), enabled: p.canViewActivity });
  return (
    <div className="space-y-10">
      {p.canViewLibrary ? (
        <>
          {!!favs.data?.length && <div className="-mx-4 md:-mx-8"><Row title="Favorites">{favs.data.map((m) => <MediaCard key={m.id} media={m} className="w-[130px] md:w-[150px]" />)}</Row></div>}
          {!!recent.data?.length && <div className="-mx-4 md:-mx-8"><Row title="Recently watched">{recent.data.map((r) => <MediaCard key={r.media.id} media={r.media} className="w-[130px] md:w-[150px]" />)}</Row></div>}
          {p.stats && <section><h2 className="mb-3 text-lg font-semibold">Viewing statistics</h2><StatsPanel stats={p.stats} /></section>}
        </>
      ) : <Private what="library" />}
      <section>
        <h2 className="mb-3 text-lg font-semibold">Recent activity</h2>
        {!p.canViewActivity ? <Private what="activity" /> : activity.data?.data.length ? <div className="space-y-3">{activity.data.data.map((a) => <ActivityItem key={a.id} a={a} />)}</div> : <p className="text-sm text-muted">No activity yet.</p>}
      </section>
    </div>
  );
}

function LibraryTab({ p }: { p: ProfileDTO }) {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['profile', p.user.username, 'library', page], queryFn: () => api.page<LibraryEntryDTO>(`/users/${p.user.username}/library`, { page, pageSize: 30 }), enabled: p.canViewLibrary });
  if (!p.canViewLibrary) return <Private what="library" />;
  if (q.isLoading) return <Spinner />;
  if (!q.data?.data.length) return <EmptyState title="Library is empty" />;
  return <><LibraryGrid items={q.data.data} /><Pagination page={page} totalPages={q.data.meta.totalPages} onChange={setPage} /></>;
}

function ActivityTab({ p }: { p: ProfileDTO }) {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['profile', p.user.username, 'activity', page], queryFn: () => api.page<ActivityDTO>(`/users/${p.user.username}/activity`, { page, pageSize: 20 }), enabled: p.canViewActivity });
  if (!p.canViewActivity) return <Private what="activity" />;
  if (q.isLoading) return <Spinner />;
  if (!q.data?.data.length) return <EmptyState title="No activity yet" />;
  return <div className="space-y-3">{q.data.data.map((a) => <ActivityItem key={a.id} a={a} />)}<Pagination page={page} totalPages={q.data.meta.totalPages} onChange={setPage} /></div>;
}

export default function ProfilePage() {
  const { username = '' } = useParams();
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('overview');
  const [followModal, setFollowModal] = useState<'followers' | 'following' | null>(null);
  const [menu, setMenu] = useState(false);
  const q = useQuery({ queryKey: ['profile', username, user?.id], queryFn: () => api.get<ProfileDTO>(`/users/${username}`) });
  const lists = useQuery({ queryKey: ['lists', 'user', username], queryFn: () => api.get<ListDTO[]>(`/users/${username}/lists`), enabled: tab === 'lists' && !!q.data?.canViewProfile });
  const reviews = useQuery({ queryKey: ['reviews', 'user', username], queryFn: () => api.page<ReviewDTO>(`/users/${username}/reviews`, { pageSize: 20 }), enabled: tab === 'reviews' && !!q.data?.canViewProfile });
  const block = useMutation({
    mutationFn: (on: boolean) => (on ? api.post(`/users/${username}/block`) : api.del(`/users/${username}/block`)),
    onSuccess: (_d, on) => { qc.invalidateQueries({ queryKey: ['profile', username] }); toast.success(on ? `Blocked @${username}` : `Unblocked @${username}`); setMenu(false); },
  });
  if (q.isLoading) return <div><Skeleton className="h-56 rounded-none" /><div className="p-8"><Skeleton className="h-8 w-48" /></div></div>;
  if (q.error || !q.data) return <div className="p-8"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>;
  const p = q.data;
  return (
    <div>
      <div className="relative h-44 md:h-60 bg-surface overflow-hidden">
        {p.bannerUrl && <img src={mediaUrl(p.bannerUrl)} alt="" className="h-full w-full object-cover" />}
        <div className="absolute inset-0 bg-gradient-to-t from-bg to-transparent" />
      </div>
      <div className="px-4 md:px-8 -mt-16 relative">
        <div className="flex flex-col md:flex-row md:items-end gap-4 md:gap-6">
          <Avatar user={p.user} size={128} className="ring-4 ring-bg" />
          <div className="min-w-0 flex-1 pb-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl md:text-3xl font-bold tracking-tight">{p.user.displayName}</h1>
              {p.user.isDemo && <Badge tone="demo">Demo account</Badge>}
              {!p.canViewProfile && <Badge><Lock className="size-3" />Private</Badge>}
            </div>
            <p className="text-muted">@{p.user.username}{p.followsYou && <span className="ml-2 text-xs rounded bg-fg/5 px-1.5 py-0.5">Follows you</span>}</p>
            <div className="mt-2 flex flex-wrap items-center gap-4 text-sm">
              <button onClick={() => setFollowModal('followers')} className="hover:text-accent"><span className="font-semibold">{p.followerCount}</span> <span className="text-muted">followers</span></button>
              <button onClick={() => setFollowModal('following')} className="hover:text-accent"><span className="font-semibold">{p.followingCount}</span> <span className="text-muted">following</span></button>
              <span className="flex items-center gap-1 text-muted"><CalendarDays className="size-3.5" />Joined {new Date(p.joinedAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</span>
            </div>
          </div>
          <div className="flex items-center gap-2 pb-1">
            {p.isSelf ? <ButtonLink to="/settings" variant="secondary" size="sm">Edit profile</ButtonLink> : !p.isBlocked && <FollowButton username={p.user.username} following={p.isFollowing} size="md" />}
            {user && !p.isSelf && (
              <div className="relative">
                <button aria-label="More options" onClick={() => setMenu((m) => !m)} className="grid size-10 place-items-center rounded-full border border-line hover:bg-fg/5"><MoreHorizontal className="size-4" /></button>
                {menu && (
                  <div className="absolute right-0 z-20 mt-2 w-48 rounded-xl border border-line bg-elevated py-1 shadow-2xl">
                    <button onClick={() => block.mutate(!p.isBlocked)} className="flex w-full items-center gap-2 px-4 py-2 text-sm text-danger hover:bg-fg/5"><Ban className="size-4" />{p.isBlocked ? 'Unblock' : 'Block'} @{p.user.username}</button>
                    <div className="px-4 py-2"><ReportButton targetType="USER" targetId={p.user.id} label="Report user" /></div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
        {p.bio && <p className="mt-4 max-w-2xl text-fg/85">{p.bio}</p>}
        {p.isBlocked && <p className="mt-4 rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm">You’ve blocked this user. You won’t see their activity, reviews or comments.</p>}
        <Tabs className="mt-6" tabs={[{ value: 'overview', label: 'Overview' }, { value: 'library', label: 'Library' }, { value: 'lists', label: 'Lists' }, { value: 'reviews', label: 'Reviews' }, { value: 'activity', label: 'Activity' }]} value={tab} onChange={setTab} />
        <div className="py-6">
          {!p.canViewProfile ? <Private what="profile" /> : (
            <>
              {tab === 'overview' && <Overview p={p} />}
              {tab === 'library' && <LibraryTab p={p} />}
              {tab === 'activity' && <ActivityTab p={p} />}
              {tab === 'lists' && (lists.isLoading ? <Spinner /> : lists.data?.length ? <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{lists.data.map((l) => <ListCard key={l.id} list={l} />)}</div> : <EmptyState title="No public lists" />)}
              {tab === 'reviews' && (reviews.isLoading ? <Spinner /> : reviews.data?.data.length ? <div className="space-y-3 max-w-3xl">{reviews.data.data.map((r) => <ReviewCard key={r.id} review={r} showMedia />)}</div> : <EmptyState title="No reviews yet" />)}
            </>
          )}
        </div>
      </div>
      {followModal && <FollowList username={p.user.username} kind={followModal} open onClose={() => setFollowModal(null)} />}
    </div>
  );
}
