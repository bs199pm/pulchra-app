import {communityTheme, themeForeground} from './community-theme';

describe('community theme', () => {
  it('selects readable text for bright and dark accents', () => {
    for (const color of ['#ffffff', '#ffff00', '#22c55e', '#00ffff']) expect(themeForeground(color)).toBe('#000000');
    for (const color of ['#000000', '#0000ff', '#9333ea', '#123456']) expect(themeForeground(color)).toBe('#ffffff');
  });
  it('keeps semantic colors independent and rejects arbitrary CSS', () => {
    expect(communityTheme('url(example)')).toEqual({});
    const palette = communityTheme('#22c55e');
    expect(palette['--primary']).toBe('#22c55e');
    expect(palette['--primary-foreground']).toBe('#000000');
    expect(palette['--destructive']).toBeUndefined();
    expect(palette['--permission-allow']).toBeUndefined();
  });
});
