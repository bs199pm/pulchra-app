import {TestBed} from '@angular/core/testing';
import {describe, expect, it, vi} from 'vitest';
import {postAge, PostCaption} from './post-feed';

it.runIf(typeof ResizeObserver !== 'undefined')('expands only overflowing captions and resets after an edit', async () => {
  const fixture = TestBed.createComponent(PostCaption);
  const root: HTMLElement = fixture.nativeElement;
  root.style.width = '240px';
  const toggle = () => root.querySelector('button');
  fixture.componentRef.setInput('text', 'A short caption');
  await fixture.whenStable();
  expect(toggle()).toBeNull();

  fixture.componentRef.setInput('text', 'A longer caption that wraps naturally. '.repeat(5));
  await vi.waitFor(() => expect(toggle()?.textContent?.trim()).toBe('…'));
  const preview = root.querySelector<HTMLElement>('.preview')!;
  const height = preview.clientHeight;
  expect(height).toBeCloseTo(2 * parseFloat(getComputedStyle(preview).lineHeight), 0);
  toggle()!.click();
  await fixture.whenStable();
  expect(preview.clientHeight).toBeGreaterThan(height);
  fixture.componentRef.setInput('text', 'One\nTwo\nThree');
  await fixture.whenStable();
  expect(preview.clientHeight).toBe(height);
  fixture.componentRef.setInput('text', 'One\nTwo');
  await vi.waitFor(() => expect(toggle()).toBeNull());
});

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
