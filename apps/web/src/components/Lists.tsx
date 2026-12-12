import { Lock } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { ListDTO } from '@nexus/shared';
import { mediaUrl } from '@/services/api';

export function ListCard({ list }: { list: ListDTO }) {
  return (
    <Link to={`/lists/${list.id}`} className="group block rounded-xl border border-line bg-surface p-3 hover:border-accent/50 transition-colors">
      <div className="flex h-28 gap-1 overflow-hidden rounded-lg bg-elevated">
        {list.previewPosters.slice(0, 4).map((p, i) => <img key={i} src={mediaUrl(p)} alt="" loading="lazy" className="h-full w-1/4 object-cover" />)}
        {list.previewPosters.length === 0 && <p className="m-auto text-xs text-muted">Empty list</p>}
      </div>
      <p className="mt-3 font-semibold text-sm flex items-center gap-1.5 group-hover:text-accent">{list.visibility === 'PRIVATE' && <Lock className="size-3.5 text-muted" aria-label="Private" />}{list.title}</p>
      <p className="text-xs text-muted">{list.itemCount} titles · by {list.owner.displayName}</p>
      {list.description && <p className="mt-1 text-xs text-fg/70 line-clamp-2">{list.description}</p>}
    </Link>
  );
}
