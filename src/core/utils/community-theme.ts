export const DEFAULT_COMMUNITY_THEME = '#9333ea';

/** Pick the higher WCAG contrast ratio against an opaque sRGB color. */
export function themeForeground(color: string): '#000000' | '#ffffff' {
  const channels = [1, 3, 5].map(offset => {
    const value = parseInt(color.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? '#000000' : '#ffffff';
}

/** One owner-selected accent; surface brightness and semantic colors stay controlled. */
export function communityTheme(color: string | null | undefined): Record<string, string> {
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return {};
  const foreground = themeForeground(color);
  if (color.toLowerCase() === DEFAULT_COMMUNITY_THEME) return {'--primary-foreground': foreground};
  const shade = (lightness: number, chroma: number) => `oklch(from ${color} ${lightness} calc(c * ${chroma}) h)`;
  return {
    '--primary': color, '--primary-foreground': foreground,
    '--background': shade(.115, .09), '--card': shade(.17, .14), '--popover': shade(.18, .16),
    '--secondary': shade(.235, .18), '--muted': shade(.225, .14), '--accent': shade(.27, .3),
    '--foreground': '#ffffff', '--card-foreground': '#ffffff', '--popover-foreground': '#ffffff',
    '--secondary-foreground': '#ffffff', '--muted-foreground': shade(.74, .1), '--accent-foreground': '#ffffff',
    '--border': `oklch(from ${color} .76 calc(c * .48) h / .18)`,
    '--input': `oklch(from ${color} .76 calc(c * .48) h / .28)`,
    '--sidebar': shade(.16, .13), '--sidebar-foreground': '#ffffff',
    '--sidebar-accent': shade(.25, .24), '--sidebar-accent-foreground': '#ffffff',
    '--sidebar-border': `oklch(from ${color} .76 calc(c * .48) h / .18)`,
    '--color-bg-gradient-start': shade(.095, .07), '--color-bg-gradient-mid': shade(.125, .13),
    '--color-bg-gradient-deep': shade(.175, .28), '--color-bg-gradient-end': shade(.255, .52),
    '--brand-highlight': shade(.77, .68),
  };
}
