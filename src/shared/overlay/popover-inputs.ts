import type {PopoverOverlayConfig, PopoverPlacement} from './overlay.types';

export type BooleanInput = boolean | string | null | undefined;
export type NumberInput = number | string | null | undefined;
export type FallbackPlacementsInput = PopoverPlacement[] | false | string | null | undefined;
type CoercedKey = 'fallbackPlacements' | 'offset' | 'zIndex' | 'closeOnOutsideClick' | 'closeOnEscape' | 'matchAnchorWidth';
type PopoverInputs = {
  [K in keyof Omit<PopoverOverlayConfig, 'anchor' | CoercedKey>]?: PopoverOverlayConfig[K] | null;
} & {
  fallbackPlacements?: FallbackPlacementsInput;
  offset?: NumberInput;
  zIndex?: NumberInput;
  closeOnOutsideClick?: BooleanInput;
  closeOnEscape?: BooleanInput;
  matchAnchorWidth?: BooleanInput;
};

/** Missing attributes retain the configured value; explicit false, zero and empty data override it. */
export function mergePopoverInputs(
  anchor: PopoverOverlayConfig['anchor'],
  base: Omit<PopoverOverlayConfig, 'anchor'>,
  inputs: PopoverInputs,
): PopoverOverlayConfig {
  const normalized = {
    ...inputs,
    fallbackPlacements: fallbackPlacementsInput(inputs.fallbackPlacements),
    offset: optionalNumberInput(inputs.offset),
    zIndex: optionalNumberInput(inputs.zIndex),
    closeOnOutsideClick: optionalBooleanInput(inputs.closeOnOutsideClick),
    closeOnEscape: optionalBooleanInput(inputs.closeOnEscape),
    matchAnchorWidth: optionalBooleanInput(inputs.matchAnchorWidth),
  };
  return {...base, ...Object.fromEntries(Object.entries(normalized).filter(([, value]) => value != null)), anchor};
}

export function optionalBooleanInput(value: BooleanInput): boolean | undefined {
  if (value == null) return undefined;
  return typeof value === 'boolean' ? value : value === '' || value.toLowerCase() !== 'false';
}

export function optionalNumberInput(value: NumberInput): number | undefined {
  if (value == null || (typeof value === 'string' && !value.trim())) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function fallbackPlacementsInput(value: FallbackPlacementsInput): PopoverPlacement[] | false | undefined {
  if (value === false || Array.isArray(value)) return value;
  if (typeof value !== 'string') return undefined;
  const placements = value.split(',').map(placement => placement.trim().toLowerCase())
    .filter((placement): placement is PopoverPlacement =>
      placement === 'top' || placement === 'bottom' || placement === 'left' || placement === 'right');
  return placements.length ? placements : undefined;
}
