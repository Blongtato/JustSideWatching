import { describe, expect, it } from 'vitest';
import { formatDuration, formatRuntime, isCompleted, normalizeTitle } from './format.js';
import { registerSchema, catalogQuerySchema } from './schemas.js';

describe('format helpers', () => {
  it('formats runtimes and durations', () => {
    expect(formatRuntime(135)).toBe('2h 15m');
    expect(formatRuntime(42)).toBe('42m');
    expect(formatDuration(3725)).toBe('1:02:05');
    expect(formatDuration(65)).toBe('1:05');
  });
  it('normalizes titles for duplicate detection', () => {
    expect(normalizeTitle('The Lighthouse & Sea!')).toBe(normalizeTitle('lighthouse and sea'));
    expect(normalizeTitle('Pokémon')).toBe('pokemon');
  });
  it('applies the 90% completion threshold', () => {
    expect(isCompleted(89, 100)).toBe(false);
    expect(isCompleted(90, 100)).toBe(true);
    expect(isCompleted(10, 0)).toBe(false);
  });
});

describe('schemas', () => {
  it('validates registration', () => {
    expect(registerSchema.safeParse({ username: 'Ok_User', email: 'A@B.CO', password: 'password1' }).success).toBe(true);
    expect(registerSchema.safeParse({ username: 'no spaces', email: 'a@b.co', password: 'password1' }).success).toBe(false);
    expect(registerSchema.safeParse({ username: 'abc', email: 'a@b.co', password: 'short' }).success).toBe(false);
  });
  it('parses comma separated catalog filters', () => {
    const q = catalogQuerySchema.parse({ type: 'MOVIE,ANIME_FILM', playable: 'true', page: '2' });
    expect(q.type).toEqual(['MOVIE', 'ANIME_FILM']);
    expect(q.playable).toBe(true);
    expect(q.page).toBe(2);
  });
});
