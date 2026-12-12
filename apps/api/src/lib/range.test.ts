import { describe, expect, it } from 'vitest';
import { parseRange } from './range.js';

describe('parseRange', () => {
  it('handles full, bounded, open-ended and suffix ranges', () => {
    expect(parseRange(undefined, 100)).toEqual({ kind: 'full' });
    expect(parseRange('bytes=0-9', 100)).toEqual({ kind: 'partial', start: 0, end: 9 });
    expect(parseRange('bytes=90-', 100)).toEqual({ kind: 'partial', start: 90, end: 99 });
    expect(parseRange('bytes=-5', 100)).toEqual({ kind: 'partial', start: 95, end: 99 });
    expect(parseRange('bytes=50-500', 100)).toEqual({ kind: 'partial', start: 50, end: 99 });
  });
  it('rejects unsatisfiable or malformed ranges', () => {
    expect(parseRange('bytes=100-', 100).kind).toBe('unsatisfiable');
    expect(parseRange('bytes=9-1', 100).kind).toBe('unsatisfiable');
    expect(parseRange('items=0-1', 100).kind).toBe('unsatisfiable');
    expect(parseRange('bytes=-', 100).kind).toBe('unsatisfiable');
    expect(parseRange('bytes=-0', 100).kind).toBe('unsatisfiable');
  });
});
