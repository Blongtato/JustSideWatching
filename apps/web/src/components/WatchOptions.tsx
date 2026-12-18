import { useQuery } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { useState } from 'react';
import type { WatchOffer, WatchOptions as Options } from '@nexus/shared';
import { api } from '@/services/api';

const OFFERS: Array<[WatchOffer, string]> = [['stream', 'Stream'], ['free', 'Free'], ['ads', 'Free with ads'], ['rent', 'Rent'], ['buy', 'Buy']];

function localeCountry(): string {
  const region = /[-_]([A-Za-z]{2})(?:$|[-_])/.exec(navigator.language)?.[1];
  return region?.toUpperCase() ?? 'US';
}

function countryName(code: string): string {
  try { return new Intl.DisplayNames(undefined, { type: 'region' }).of(code) ?? code; } catch { return code; }
}

/** Licensed services that carry a title. Hidden when the server has no TMDB access. */
export function WatchOptions({ mediaId }: { mediaId: string }) {
  const [country, setCountry] = useState(localeCountry);
  const q = useQuery({
    queryKey: ['watch-options', mediaId, country],
    queryFn: () => api.get<Options>(`/media/${mediaId}/watch-options?country=${country}`),
    placeholderData: (prev) => prev,
    retry: false,
  });
  if (!q.data) return null;
  const { link, services, countries, matched } = q.data;
  const options = [...new Set([country, ...countries])].map((c) => [c, countryName(c)] as const).sort((a, b) => a[1].localeCompare(b[1]));
  return (
    <section aria-labelledby="where-h" className="rounded-xl border border-line bg-surface p-4 text-sm">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 id="where-h" className="font-semibold">Where to watch</h2>
        {countries.length > 0 && (
          <select aria-label="Country" value={country} onChange={(e) => setCountry(e.target.value)} className="max-w-36 text-xs">
            {options.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        )}
      </div>
      {!matched && <p className="text-muted">We couldn’t look this title up, so it may still be available on a streaming service.</p>}
      {matched && services.length === 0 && <p className="text-muted">No streaming, rental or purchase options are listed{countries.length ? ` for ${countryName(country)}` : ''}.</p>}
      <dl className="space-y-3">
        {OFFERS.map(([offer, label]) => {
          const list = services.filter((s) => s.offer === offer);
          return list.length > 0 && (
            <div key={offer}>
              <dt className="mb-1.5 text-xs text-muted">{label}</dt>
              <dd className="flex flex-wrap gap-2">
                {list.map((s) => (
                  <span key={s.name} className="inline-flex items-center gap-1.5 rounded-lg bg-elevated px-2 py-1 text-xs">
                    {s.logoUrl && <img src={s.logoUrl} alt="" loading="lazy" className="size-5 rounded" />}{s.name}
                  </span>
                ))}
              </dd>
            </div>
          );
        })}
      </dl>
      {link && <a href={link} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex items-center gap-1.5 font-medium text-accent hover:underline">See links to watch<ExternalLink className="size-3.5" /></a>}
      {services.length > 0 && <p className="mt-2 text-xs text-muted">Availability data by <a href="https://www.justwatch.com" target="_blank" rel="noopener noreferrer" className="hover:underline">JustWatch</a>, via TMDB.</p>}
    </section>
  );
}
