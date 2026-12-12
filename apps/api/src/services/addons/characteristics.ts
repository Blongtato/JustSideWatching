/**
 * Extracts human-facing characteristics (resolution, languages, size, ...) from the free-text
 * name/title/description that add-ons put on streams. Add-ons follow loose conventions
 * (e.g. "1080p", "💾 1.4 GB", "👤 42", "🔊 ja · 💬 en, es", flag emojis), so this is best-effort
 * and every field may be unknown.
 */

export interface StreamCharacteristics {
  resolution: string | null;
  hdr: boolean;
  codec: string | null;
  sizeBytes: number | null;
  seeders: number | null;
  variant: 'sub' | 'dub' | 'dual-audio' | 'multi-audio' | null;
  audioLanguages: string[];
  subtitleLanguages: string[];
}

const ISO3: Record<string, string> = {
  eng: 'en', jpn: 'ja', jap: 'ja', spa: 'es', esp: 'es', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', ita: 'it', kor: 'ko', chi: 'zh', zho: 'zh',
  por: 'pt', rus: 'ru', hin: 'hi', ara: 'ar', swe: 'sv', dan: 'da', nor: 'no', fin: 'fi', dut: 'nl', nld: 'nl', pol: 'pl', tur: 'tr', tha: 'th',
  vie: 'vi', ind: 'id', ukr: 'uk', heb: 'he', gre: 'el', ell: 'el', cze: 'cs', ces: 'cs', hun: 'hu', rum: 'ro', ron: 'ro',
};
const COUNTRY_LANG: Record<string, string> = {
  GB: 'en', US: 'en', AU: 'en', CA: 'en', JP: 'ja', ES: 'es', MX: 'es', AR: 'es', FR: 'fr', DE: 'de', AT: 'de', IT: 'it', KR: 'ko', CN: 'zh', TW: 'zh', HK: 'zh',
  PT: 'pt', BR: 'pt', RU: 'ru', IN: 'hi', SA: 'ar', SE: 'sv', DK: 'da', NO: 'no', FI: 'fi', NL: 'nl', PL: 'pl', TR: 'tr', TH: 'th', VN: 'vi', ID: 'id',
  UA: 'uk', IL: 'he', GR: 'el', CZ: 'cs', HU: 'hu', RO: 'ro',
};
const WORD_LANG: Record<string, string> = {
  english: 'en', japanese: 'ja', spanish: 'es', latino: 'es', castellano: 'es', french: 'fr', german: 'de', italian: 'it', korean: 'ko', chinese: 'zh',
  mandarin: 'zh', portuguese: 'pt', russian: 'ru', hindi: 'hi', arabic: 'ar',
};

export function normalizeLang(token: string): string | null {
  const t = token.trim().toLowerCase().replace(/[^a-z-]/g, '');
  if (!t) return null;
  if (/^[a-z]{2}(-[a-z]{2})?$/.test(t)) return t.slice(0, 2);
  if (ISO3[t]) return ISO3[t];
  return WORD_LANG[t] ?? null;
}

function flagLanguages(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/([\u{1F1E6}-\u{1F1FF}])([\u{1F1E6}-\u{1F1FF}])/gu)) {
    const cc = String.fromCharCode(m[1].codePointAt(0)! - 0x1f1e6 + 65, m[2].codePointAt(0)! - 0x1f1e6 + 65);
    if (COUNTRY_LANG[cc]) out.push(COUNTRY_LANG[cc]);
  }
  return out;
}

/** Languages listed after a marker such as "🔊" or "Audio:" up to the next marker or line end. */
function markedLanguages(text: string, markers: RegExp): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(markers)) {
    const rest = text.slice(m.index! + m[0].length).split(/[\n|·•]|💬|🔊|💾|👤|⚙️/u)[0];
    for (const tok of rest.split(/[\s,/+&]+/)) {
      const l = normalizeLang(tok);
      if (l) out.push(l);
    }
  }
  return out;
}

const UNITS: Record<string, number> = { tb: 1024 ** 4, tib: 1024 ** 4, gb: 1024 ** 3, gib: 1024 ** 3, mb: 1024 ** 2, mib: 1024 ** 2 };

export function parseCharacteristics(texts: Array<string | null | undefined>, hints: { videoSize?: number } = {}): StreamCharacteristics {
  const text = texts.filter(Boolean).join('\n');
  const lower = text.toLowerCase();

  let resolution: string | null = null;
  const res = /\b(4320p|2160p|1440p|1080p|1080i|720p|576p|540p|480p|360p|240p)\b/i.exec(text);
  if (res) resolution = res[1].toLowerCase().replace('1080i', '1080p');
  else if (/\b(4k|uhd)\b/i.test(text)) resolution = '2160p';
  else if (/\b(fhd|full ?hd)\b/i.test(text)) resolution = '1080p';
  else if (/\bhd\b/i.test(text)) resolution = '720p';
  else if (/\bsd\b/i.test(text)) resolution = '480p';

  const hdr = /\b(hdr10\+?|hdr|dolby ?vision|dovi)\b/i.test(text);
  const codec = /\b(x265|h\.?265|hevc)\b/i.test(text) ? 'HEVC' : /\bav1\b/i.test(text) ? 'AV1' : /\bvp9\b/i.test(text) ? 'VP9' : /\b(x264|h\.?264|avc)\b/i.test(text) ? 'H.264' : null;

  let sizeBytes: number | null = hints.videoSize && hints.videoSize > 0 ? hints.videoSize : null;
  if (!sizeBytes) {
    const m = /(\d+(?:[.,]\d+)?)\s*(TiB|TB|GiB|GB|MiB|MB)\b/i.exec(text);
    if (m) sizeBytes = Math.round(Number(m[1].replace(',', '.')) * UNITS[m[2].toLowerCase()]);
  }

  const seed = /👤\s*(\d+)/u.exec(text) ?? /\bseed(?:er)?s?\s*[:=]?\s*(\d+)/i.exec(text);
  const seeders = seed ? Number(seed[1]) : null;

  let variant: StreamCharacteristics['variant'] = null;
  if (/\bdual[- ]?audio\b/i.test(text)) variant = 'dual-audio';
  else if (/\bmulti[- ]?(audio|lang)/i.test(text)) variant = 'multi-audio';
  else if (/\b(dub|dubbed|dublado|doblaje)\b/i.test(lower)) variant = 'dub';
  else if (/\b(sub|subbed|softsubs?|hardsubs?|vostfr|raw ?\+ ?subs?)\b/i.test(lower)) variant = 'sub';

  const audio = [...markedLanguages(text, /🔊|\baudio\s*:/giu), ...flagLanguages(text)];
  const subs = markedLanguages(text, /💬|\bsub(?:title)?s?\s*:/giu);
  return {
    resolution, hdr, codec, sizeBytes, seeders, variant,
    audioLanguages: [...new Set(audio)].slice(0, 12),
    subtitleLanguages: [...new Set(subs)].slice(0, 30),
  };
}

/** Stream label: the add-on's name plus the first descriptive line, without control characters. */
export function streamLabel(name?: string, title?: string): string {
  // eslint-disable-next-line no-control-regex -- stripping control characters is the point
  const clean = (s?: string) => (s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  const first = clean((title ?? '').split('\n')[0]);
  const n = clean(name);
  const label = n && first ? `${n} — ${first}` : n || first || 'Stream';
  return label.slice(0, 120);
}
