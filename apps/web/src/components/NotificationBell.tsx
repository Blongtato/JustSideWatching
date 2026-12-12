import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { NotificationDTO } from '@nexus/shared';
import { cn } from '@/lib/cn';
import { timeAgo } from '@/lib/format';
import { api } from '@/services/api';
import { Spinner } from './ui/Feedback';
import { Avatar } from './ui/Misc';

/** In-app notifications. Uses periodic polling for the unread count (30s). */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const ref = useRef<HTMLDivElement>(null);
  const count = useQuery({ queryKey: ['notifications', 'count'], queryFn: () => api.get<{ unread: number }>('/notifications/unread-count'), refetchInterval: 30_000 });
  const list = useQuery({ queryKey: ['notifications', 'list'], queryFn: () => api.page<NotificationDTO>('/notifications', { pageSize: 20 }), enabled: open });
  const markAll = useMutation({
    mutationFn: () => api.post('/notifications/read', {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const unread = count.data?.unread ?? 0;
  return (
    <div ref={ref} className="relative">
      <button aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} aria-expanded={open} onClick={() => setOpen((o) => !o)} className="relative grid size-10 place-items-center rounded-full hover:bg-white/5">
        <Bell className="size-5" />
        {unread > 0 && <span className="absolute top-1.5 right-1.5 min-w-4 h-4 px-1 rounded-full bg-accent text-[10px] font-bold grid place-items-center">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-[22rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-line bg-elevated shadow-2xl">
          <div className="flex items-center justify-between px-4 py-3 border-b border-line">
            <h2 className="font-semibold text-sm">Notifications</h2>
            <button onClick={() => markAll.mutate()} disabled={!unread} className="flex items-center gap-1 text-xs text-accent disabled:text-muted"><CheckCheck className="size-3.5" />Mark all read</button>
          </div>
          <div className="max-h-[60vh] overflow-y-auto">
            {list.isLoading && <Spinner />}
            {list.data?.data.length === 0 && <p className="px-4 py-8 text-center text-sm text-muted">You’re all caught up.</p>}
            {list.data?.data.map((n) => {
              const body = (
                <div className={cn('flex gap-3 px-4 py-3 hover:bg-white/5', !n.readAt && 'bg-accent/5')}>
                  {n.actor ? <Avatar user={n.actor} size={32} /> : <div className="grid size-8 shrink-0 place-items-center rounded-full bg-accent/20"><Bell className="size-4 text-accent" /></div>}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm leading-snug">{n.message}</p>
                    <p className="mt-0.5 text-xs text-muted">{timeAgo(n.createdAt)}</p>
                  </div>
                  {!n.readAt && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-accent" aria-label="Unread" />}
                </div>
              );
              return n.link ? <Link key={n.id} to={n.link} onClick={() => setOpen(false)}>{body}</Link> : <div key={n.id}>{body}</div>;
            })}
          </div>
        </div>
      )}
    </div>
  );
}
