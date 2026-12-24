export const DEFAULT_STORY_RING = {start: '#9040ef', end: '#d9aeff', angle: 40};
export const VIEWED_STORY_RING = 'color-mix(in srgb, var(--muted-foreground) 45%, transparent)';

export function storyRingGradient(ring?: {start: string; end: string; angle?: number} | null): string {
  const {start, end, angle = DEFAULT_STORY_RING.angle} = ring ?? DEFAULT_STORY_RING;
  return `linear-gradient(${angle}deg, ${start} 15%, ${end} 100%)`;
}
