/**
 * Deterministic SVG artwork for seeded demo titles and default avatars/banners.
 * Keeps the demo fully offline and avoids shipping third-party copyrighted images.
 */
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function rng(seed: number) {
  let x = seed || 1;
  return () => ((x = (Math.imul(x ^ (x >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296);
}

function wrap(title: string, max: number): string[] {
  const words = title.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > max && cur) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 4);
}

export type ArtKind = 'poster' | 'backdrop' | 'thumb' | 'avatar' | 'banner';

export function renderArt(kind: ArtKind, seed: string, title = '', hueParam?: number): string {
  const h = hash(seed);
  const r = rng(h);
  const hue = hueParam ?? h % 360;
  const dims = { poster: [500, 750], backdrop: [1280, 720], thumb: [400, 225], avatar: [256, 256], banner: [1500, 400] }[kind];
  const [w, hgt] = dims;
  const bg = `hsl(${hue} 35% 12%)`;
  const c1 = `hsl(${hue} 70% 55%)`;
  const c2 = `hsl(${(hue + 40) % 360} 60% 45%)`;
  const c3 = `hsl(${(hue + 200) % 360} 45% 30%)`;
  const shapes: string[] = [];
  const style = h % 3;
  for (let i = 0; i < 6; i++) {
    const x = r() * w;
    const y = r() * hgt;
    const s = (0.15 + r() * 0.45) * Math.max(w, hgt);
    const fill = [c1, c2, c3][i % 3];
    const op = (0.18 + r() * 0.35).toFixed(2);
    if (style === 0) shapes.push(`<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${(s / 2).toFixed(0)}" fill="${fill}" opacity="${op}"/>`);
    else if (style === 1) shapes.push(`<rect x="${(x - s / 2).toFixed(0)}" y="${(y - s / 2).toFixed(0)}" width="${s.toFixed(0)}" height="${(s * 0.6).toFixed(0)}" transform="rotate(${(r() * 60 - 30).toFixed(0)} ${x.toFixed(0)} ${y.toFixed(0)})" fill="${fill}" opacity="${op}"/>`);
    else shapes.push(`<path d="M ${(x - s / 2).toFixed(0)} ${(y + s / 2).toFixed(0)} L ${x.toFixed(0)} ${(y - s / 2).toFixed(0)} L ${(x + s / 2).toFixed(0)} ${(y + s / 2).toFixed(0)} Z" fill="${fill}" opacity="${op}"/>`);
  }
  // Horizon line motif for a cinematic feel.
  shapes.push(`<rect x="0" y="${(hgt * (0.55 + r() * 0.2)).toFixed(0)}" width="${w}" height="${(hgt * 0.004 + 1).toFixed(1)}" fill="${c1}" opacity="0.5"/>`);
  let text = '';
  if (kind === 'poster' && title) {
    const lines = wrap(title.toUpperCase(), 14);
    const fs = lines.some((l) => l.length > 11) ? 44 : 54;
    text = lines.map((l, i) => `<text x="40" y="${hgt - 70 - (lines.length - 1 - i) * (fs + 6)}" font-family="Inter, Helvetica, Arial, sans-serif" font-weight="800" font-size="${fs}" fill="#F5F5F7" letter-spacing="1">${esc(l)}</text>`).join('') +
      `<text x="40" y="${hgt - 36}" font-family="Inter, Helvetica, Arial, sans-serif" font-size="16" fill="#F5F5F7" opacity="0.7" letter-spacing="2">JUST SIDE WATCHING · DEMO</text>`;
  } else if (kind === 'avatar' && title) {
    text = `<text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" font-family="Inter, Helvetica, Arial, sans-serif" font-weight="700" font-size="110" fill="#F5F5F7">${esc(title.slice(0, 1).toUpperCase())}</text>`;
  }
  const shade = kind === 'poster'
    ? `<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0.45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.75"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#s)"/>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${hgt}" viewBox="0 0 ${w} ${hgt}"><rect width="100%" height="100%" fill="${bg}"/>${shapes.join('')}${shade}${text}</svg>`;
}
