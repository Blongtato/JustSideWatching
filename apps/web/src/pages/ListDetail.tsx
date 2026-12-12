import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Pencil, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { ListDetailDTO } from '@nexus/shared';
import { MediaCard } from '@/components/MediaCard';
import { ReportButton } from '@/components/Social';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState, Spinner } from '@/components/ui/Feedback';
import { Modal } from '@/components/ui/Modal';
import { Avatar, Field } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/hooks/useAuth';
import { api } from '@/services/api';

export default function ListDetailPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [edit, setEdit] = useState(false);
  const q = useQuery({ queryKey: ['lists', id], queryFn: () => api.get<ListDetailDTO>(`/lists/${id}`) });
  const [form, setForm] = useState({ title: '', description: '', visibility: 'PUBLIC' as 'PUBLIC' | 'PRIVATE' });
  const save = useMutation({ mutationFn: () => api.patch(`/lists/${id}`, form), onSuccess: () => { qc.invalidateQueries({ queryKey: ['lists'] }); setEdit(false); toast.success('List updated'); }, onError: (e: Error) => toast.error(e.message) });
  const del = useMutation({ mutationFn: () => api.del(`/lists/${id}`), onSuccess: () => { qc.invalidateQueries({ queryKey: ['lists'] }); navigate('/library'); toast.success('List deleted'); } });
  const remove = useMutation({ mutationFn: (mediaId: string) => api.del(`/lists/${id}/items/${mediaId}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['lists', id] }) });
  if (q.isLoading) return <Spinner className="py-24" />;
  if (q.error || !q.data) return <div className="p-8"><ErrorState error={q.error} /></div>;
  const l = q.data;
  const mine = user?.id === l.owner.id;
  return (
    <div className="px-4 md:px-8 py-8 space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <p className="text-xs uppercase tracking-wider text-muted flex items-center gap-1.5">{l.visibility === 'PRIVATE' && <Lock className="size-3" />}{l.visibility === 'PRIVATE' ? 'Private list' : 'List'}</p>
          <h1 className="mt-1 text-2xl md:text-3xl font-bold tracking-tight">{l.title}</h1>
          <Link to={`/profile/${l.owner.username}`} className="mt-2 inline-flex items-center gap-2 text-sm text-muted hover:text-fg"><Avatar user={l.owner} size={24} />{l.owner.displayName} · {l.itemCount} titles</Link>
          {l.description && <p className="mt-3 text-fg/85">{l.description}</p>}
        </div>
        {mine ? (
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" icon={<Pencil className="size-4" />} onClick={() => { setForm({ title: l.title, description: l.description, visibility: l.visibility }); setEdit(true); }}>Edit</Button>
            <Button variant="ghost" size="sm" icon={<Trash2 className="size-4" />} onClick={() => confirm('Delete this list?') && del.mutate()}>Delete</Button>
          </div>
        ) : <ReportButton targetType="LIST" targetId={l.id} />}
      </header>
      {l.items.length === 0 ? <EmptyState title="This list is empty" description={mine ? 'Add titles from any details page with “Add to list”.' : undefined} /> : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-x-4 gap-y-6">
          {l.items.map((it, i) => (
            <div key={it.media.id} className="relative">
              <span className="absolute -left-1 -top-1 z-10 grid size-6 place-items-center rounded-full bg-accent text-xs font-bold">{i + 1}</span>
              <MediaCard media={it.media} />
              {mine && <button aria-label={`Remove ${it.media.title}`} onClick={() => remove.mutate(it.media.id)} className="absolute right-2 top-2 grid size-7 place-items-center rounded-full bg-black/70 hover:bg-black"><X className="size-4" /></button>}
            </div>
          ))}
        </div>
      )}
      <Modal open={edit} onClose={() => setEdit(false)} title="Edit list">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <Field label="Title"><input className="w-full" required maxLength={100} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
          <Field label="Description"><textarea className="w-full" rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
          <Field label="Visibility"><select className="w-full" value={form.visibility} onChange={(e) => setForm({ ...form, visibility: e.target.value as 'PUBLIC' })}><option value="PUBLIC">Public</option><option value="PRIVATE">Private</option></select></Field>
          <div className="flex justify-end"><Button type="submit" loading={save.isPending}>Save</Button></div>
        </form>
      </Modal>
    </div>
  );
}
