import { MEDIA_TYPE_LABELS, type MediaType } from '@nexus/shared';
export { formatDuration, formatRuntime } from '@nexus/shared';

export function timeAgo(iso: string): string {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export const typeLabel = (t: MediaType) => MEDIA_TYPE_LABELS[t];
export const typePath = (t: MediaType) => (t === 'MOVIE' ? 'movies' : t === 'TV' ? 'tv' : 'anime');
export const isSeries = (t: MediaType) => t === 'TV' || t === 'ANIME_SERIES';

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

export const languageName = (code: string | null | undefined) => {
  if (!code) return '';
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code; } catch { return code; }
};
