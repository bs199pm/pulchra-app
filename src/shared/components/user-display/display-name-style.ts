import {nameFontStyles} from '@core/utils/name-fonts';
import {
  type DisplayNameStyle,
  type GradientDisplayNameStyle,
} from '@core/services/user.service';
import {nameGradientAnimation, nameGradientBackground} from '@core/utils/name-gradient';

export interface DisplayNameStyleLayers {
  composite?: Record<string, string>;
  container: Record<string, string>;
  fill: Record<string, string>;
  outline: Record<string, string> | null;
}

// Saved decoration values describe a 16px name. Use em so the browser scales
// every layer with its actual font, including responsive and inherited sizes.
const relativeLength = (value: number): string => `${value / 16}em`;

export function displayNameStyleLayers(
  style: DisplayNameStyle | null | undefined,
  animate = false,
): DisplayNameStyleLayers | null {
  if (!style) {
    return null;
  }

  let composite: Record<string, string> | undefined;
  let fill: Record<string, string>;

  switch (style.effect) {
    case 'solid':
      fill = {
        color: style.colorStop1,
      };
      break;

    case 'gradient': {
      const inheritedSpeed = (style.animated ?? !style.layers) ? style.animationSpeed : 0;
      const background = style.layers ? nameGradientBackground(style.layers, animate ? inheritedSpeed : undefined) : {};
      fill = {
        'background-image': gradientBackground(style, animate && inheritedSpeed !== 0),
        'background-size': '200% 200%',
        'background-position': '50% 50%',
        'background-repeat': 'no-repeat',
        'background-clip': 'text',
        '-webkit-background-clip': 'text',
        color: 'transparent',
        '-webkit-text-fill-color': 'transparent',
        ...background,
        animation: !animate ? 'none' : style.layers ? nameGradientAnimation(style.layers, inheritedSpeed)
          : inheritedSpeed !== 0 ? `display-name-gradient-loop ${12 - Math.abs(inheritedSpeed)}s linear infinite${inheritedSpeed < 0 ? ' reverse' : ''}` : 'none',
      };
      if (style.layers && style.layers.length > 1) composite = {...background, animation: fill['animation']};
      break;
    }
  }

  const container: Record<string, string> = {
    ...nameFontStyles(style.font),
    'letter-spacing': relativeLength(style.letterSpacing),
    '--outline-width': relativeLength(style.outlineWidth ?? 0),
    '--effect-bleed': relativeLength(Math.max(
      8,
      (style.glowRadius ?? 0) + Math.max(Math.abs(style.glowOffsetX ?? 0), Math.abs(style.glowOffsetY ?? 0)),
      (style.outlineWidth ?? 0) + Math.max(Math.abs(style.outlineOffsetX ?? 0), Math.abs(style.outlineOffsetY ?? 0)),
    )),
  };

  if (
    style.glowColor &&
    style.glowRadius !== undefined &&
    style.glowIntensity !== undefined
  ) {
    const glowColor =
      `color-mix(in srgb, ${style.glowColor} ${style.glowIntensity}%, transparent)`;
    const innerRadius = Math.round(style.glowRadius * 0.4 * 100) / 100;
    // A displaced glow uses one shadow so chained filters cannot double its offset.
    container['filter'] = style.glowOffsetX || style.glowOffsetY
      ? `drop-shadow(${relativeLength(style.glowOffsetX ?? 0)} ${relativeLength(style.glowOffsetY ?? 0)} ${relativeLength(style.glowRadius)} ${glowColor})`
      :
      `drop-shadow(0 0 ${relativeLength(innerRadius)} ${glowColor}) ` +
      `drop-shadow(0 0 ${relativeLength(style.glowRadius)} ${glowColor})`;
  }

  const outline =
    style.outlineColor && style.outlineWidth !== undefined
      ? {
          ...(style.outlineOffsetX || style.outlineOffsetY ? {transform: `translate(${relativeLength(style.outlineOffsetX ?? 0)}, ${relativeLength(style.outlineOffsetY ?? 0)})`} : {}),
          color: 'transparent',
          '-webkit-text-fill-color': 'transparent',
          '-webkit-text-stroke': `${relativeLength(style.outlineWidth)} ${style.outlineColor}`,
        }
      : null;

  return { container, fill, outline, composite };
}

/** Align actual CSS animations, including ones restarted after being hidden. */
export function synchronizeDisplayNameAnimation(event: AnimationEvent): void {
  const element = event.currentTarget;
  if (!(element instanceof HTMLElement) || event.target !== element || event.pseudoElement
    || !/^display-name-gradient-loop(?:-[0-4])?$/.test(event.animationName)) return;
  for (const animation of element.getAnimations()) {
    if (animation instanceof CSSAnimation && animation.animationName === event.animationName) animation.startTime = 0;
  }
}

function gradientBackground(style: GradientDisplayNameStyle, animate: boolean): string {
  const colorStops = [style.colorStop1, style.colorStop2, style.colorStop3].filter(
    (colorStop): colorStop is string => colorStop !== undefined,
  );
  // Close the palette so shifting a full period produces the same image.
  const stops = [...colorStops, colorStops[0]].map((color, index) =>
    `${color} ${animate ? `calc(var(--display-name-gradient-phase) + ${index * 100 / colorStops.length}%)`
      : `${index * 100 / colorStops.length}%`}`,
  ).join(', ');

  switch (style.type) {
    case 'horizontal':
      return `repeating-linear-gradient(to right, ${stops})`;
    case 'vertical':
      return `repeating-linear-gradient(to bottom, ${stops})`;
    case 'radial':
      return `repeating-radial-gradient(circle, ${stops})`;
    case 'conic':
      return `repeating-conic-gradient(from 90deg, ${stops})`;
  }
}
