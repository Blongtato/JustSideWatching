import { CatalogResults } from '@/components/CatalogResults';
import { FilterPanel, useCatalogParams } from '@/components/Filters';

export default function DiscoverPage() {
  const ctl = useCatalogParams();
  return (
    <div className="px-4 md:px-8 py-8 space-y-6">
      <header>
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight">Discover</h1>
        <p className="mt-1 text-muted">Combine filters to find exactly what you’re in the mood for.</p>
      </header>
      <FilterPanel ctl={ctl} />
      <CatalogResults query={ctl.query} />
    </div>
  );
}
