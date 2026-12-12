import { describe, expect, it } from 'vitest';
import { buildQuery } from './api';

describe('buildQuery', () => {
  it('skips empty values and joins arrays', () => {
    expect(buildQuery({ q: 'night', type: ['MOVIE', 'TV'], genre: [], playable: true, page: 2, x: undefined, y: '' })).toBe('?q=night&type=MOVIE%2CTV&playable=true&page=2');
    expect(buildQuery({})).toBe('');
  });
});
