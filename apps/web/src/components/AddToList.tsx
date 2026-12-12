import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ListPlus, Lock, Plus } from 'lucide-react';
import { useState } from 'react';
import type { ListDTO } from '@nexus/shared';
import { api } from '@/services/api';
import { Button } from './ui/Button';
import { Spinner } from './ui/Feedback';
import { Modal } from './ui/Modal';
import { useToast } from './ui/Toast';

export function AddToListButton({ mediaId, title }: { mediaId: string; title: string }) {
  const [open, setOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const qc = useQueryClient();
  const toast = useToast();
  const lists = useQuery({ queryKey: ['lists', 'mine'], queryFn: () => api.get<ListDTO[]>('/lists/mine'), enabled: open });
  const add = useMutation({
    mutationFn: (listId: string) => api.post(`/lists/${listId}/items`, { mediaId }),
    onSuccess: () => { toast.success(`Added ${title} to list`); qc.invalidateQueries({ queryKey: ['lists'] }); setOpen(false); },
    onError: (e: Error) => toast.error(e.message),
  });
  const create = useMutation({
    mutationFn: async () => {
      const l = await api.post<ListDTO>('/lists', { title: newTitle, visibility: 'PUBLIC' });
      await api.post(`/lists/${l.id}/items`, { mediaId });
      return l;
    },
    onSuccess: (l) => { toast.success(`Created “${l.title}”`); qc.invalidateQueries({ queryKey: ['lists'] }); setNewTitle(''); setOpen(false); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <>
      <Button variant="secondary" icon={<ListPlus className="size-4" />} onClick={() => setOpen(true)}>Add to list</Button>
      <Modal open={open} onClose={() => setOpen(false)} title={`Add “${title}” to a list`}>
        {lists.isLoading ? <Spinner /> : (
          <div className="space-y-2">
            {lists.data?.length === 0 && <p className="text-sm text-muted">You don’t have any lists yet.</p>}
            {lists.data?.map((l) => (
              <button key={l.id} onClick={() => add.mutate(l.id)} disabled={add.isPending} className="flex w-full items-center justify-between rounded-lg border border-line bg-elevated px-4 py-3 text-left hover:border-accent/60">
                <span className="font-medium text-sm flex items-center gap-2">{l.visibility === 'PRIVATE' && <Lock className="size-3.5 text-muted" />}{l.title}</span>
                <span className="text-xs text-muted">{l.itemCount} titles</span>
              </button>
            ))}
          </div>
        )}
        <form className="mt-5 flex gap-2 border-t border-line pt-5" onSubmit={(e) => { e.preventDefault(); if (newTitle.trim()) create.mutate(); }}>
          <input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="New list name" aria-label="New list name" maxLength={100} className="flex-1" />
          <Button type="submit" icon={<Plus className="size-4" />} loading={create.isPending} disabled={!newTitle.trim()}>Create</Button>
        </form>
      </Modal>
    </>
  );
}
