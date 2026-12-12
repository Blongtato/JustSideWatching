import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { MediaSummary } from '@nexus/shared';
import { MediaCard, MediaCardSkeleton } from './MediaCard';

export function Row({ title, subtitle, href, children }: { title: string; subtitle?: string; href?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const scroll = (dir: number) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.85, behavior: 'smooth' });
  return (
    <section className="group/row relative" aria-label={title}>
      <div className="flex items-end justify-between mb-3 px-4 md:px-8">
        <div>
          <h2 className="text-lg md:text-xl font-semibold tracking-tight">{title}</h2>
          {subtitle && <p className="text-xs text-muted mt-0.5">{subtitle}</p>}
        </div>
        {href && <Link to={href} className="text-sm text-muted hover:text-fg">See all</Link>}
      </div>
      <div className="relative">
        <button aria-label={`Scroll ${title} left`} onClick={() => scroll(-1)} className="hidden md:grid absolute left-0 top-0 bottom-10 z-10 w-10 place-items-center bg-gradient-to-r from-bg to-transparent opacity-0 group-hover/row:opacity-100 focus:opacity-100 transition-opacity">
          <ChevronLeft className="size-6" />
        </button>
        <div ref={ref} className="flex gap-3 md:gap-4 overflow-x-auto scrollbar-none scroll-smooth snap-x px-4 md:px-8 pb-2">
          {children}
        </div>
        <button aria-label={`Scroll ${title} right`} onClick={() => scroll(1)} className="hidden md:grid absolute right-0 top-0 bottom-10 z-10 w-10 place-items-center bg-gradient-to-l from-bg to-transparent opacity-0 group-hover/row:opacity-100 focus:opacity-100 transition-opacity">
          <ChevronRight className="size-6" />
        </button>
      </div>
    </section>
  );
}

export function MediaRow({ title, subtitle, items, loading, href }: { title: string; subtitle?: string; items?: MediaSummary[]; loading?: boolean; href?: string }) {
  if (!loading && !items?.length) return null;
  return (
    <Row title={title} subtitle={subtitle} href={href}>
      {loading
        ? Array.from({ length: 8 }, (_, i) => <MediaCardSkeleton key={i} className="w-[140px] md:w-[170px]" />)
        : items!.map((m) => <MediaCard key={m.id} media={m} className="w-[140px] md:w-[170px] snap-start" />)}
    </Row>
  );
}
