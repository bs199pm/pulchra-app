import {describe, expect, it} from 'vitest';
import {postAge} from './post-feed';

describe('post age', () => {
  const day = 86400;
  const published = 1_800_000_000;
  it.each([
    [-1, 'just now'], [59, 'just now'], [60, '1 min ago'], [300, '5 mins ago'],
    [3600, '1 hr ago'], [7 * 3600, '7 hrs ago'], [day, '1 day ago'], [6 * day, '6 days ago'],
    [7 * day, '1 wk ago'], [29 * day, '4 wks ago'], [30 * day, '1 mth ago'],
    [60 * day, '2 mths ago'], [365 * day, '1 yr ago'], [730 * day, '2 yrs ago'],
  ] as const)('formats %i elapsed seconds as %s', (elapsed, label) => {
    expect(postAge(published, (published + elapsed) * 1000)).toBe(label);
  });
});
