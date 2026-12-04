import { ElementRef, Injector, TemplateRef, Type } from '@angular/core';
import { OverlayRef } from './overlay-ref';

export type OverlayContent<TComponent = unknown, TData = unknown, TResult = unknown> =
  | Type<TComponent>
  | TemplateRef<OverlayTemplateContext<TData, TResult>>;

export type OverlayContentType = 'component' | 'template';
export type OverlayKind = 'dialog' | 'popover' | 'prompt' | 'tooltip';

export type DialogPosition =
  | 'center'
  | 'top'
  | 'bottom'
  | 'left'
  | 'right'
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right';

export type PopoverPlacement = 'top' | 'bottom' | 'left' | 'right';
export type PopoverAlignment = 'start' | 'center' | 'end';
export type PromptPosition = DialogPosition;

export type PopoverAnchor =
  | HTMLElement
  | ElementRef<HTMLElement>
  | DOMRect
  | (() => HTMLElement | ElementRef<HTMLElement> | DOMRect | null);

export type OverlayParentRef = { id: string } | string;

export interface OverlayTemplateContext<TData = unknown, TResult = unknown> {
  $implicit: TData | undefined;
  data: TData | undefined;
  overlayRef: OverlayRef<TResult>;
  close: (result?: TResult) => void;
}

export interface OverlayPanelPointerLifecycle<TResult = unknown> {
  pointerEnter?: (event: PointerEvent, overlayRef: OverlayRef<TResult>) => void;
  pointerLeave?: (event: PointerEvent, overlayRef: OverlayRef<TResult>) => void;
  pointerCancel?: (event: PointerEvent, overlayRef: OverlayRef<TResult>) => void;
}

export interface OverlayPanelOptions<TComponent = unknown, TData = unknown> {
  data?: TData;
  inputs?: Partial<TComponent>;
  panelClass?: string | string[];
  width?: string;
  minWidth?: string;
  maxWidth?: string;
  height?: string;
  minHeight?: string;
  maxHeight?: string;
  ariaLabel?: string;
  panelPointerLifecycle?: OverlayPanelPointerLifecycle;
}

export interface DialogBackdropConfig {
  darken?: boolean;
  opacity?: number;
  blur?: boolean | number;
}

export interface DialogOverlayConfig<TComponent = unknown, TData = unknown>
  extends OverlayPanelOptions<TComponent, TData> {
  position?: DialogPosition;
  hasBackdrop?: boolean;
  backdrop?: DialogBackdropConfig | false;
  backdropSpotlightAnchor?: PopoverAnchor;
  closeOnBackdrop?: boolean;
  closeOnOutsideClick?: boolean;
  closeOnEscape?: boolean;
  backdropClass?: string | string[];
  viewportMargin?: number;
  offsetX?: number;
  offsetY?: number;
  zIndex?: number;
}

export interface PopoverOverlayConfig<TComponent = unknown, TData = unknown>
  extends OverlayPanelOptions<TComponent, TData> {
  anchor: PopoverAnchor;
  hasBackdrop?: boolean;
  backdrop?: DialogBackdropConfig | false;
  backdropClass?: string | string[];
  backdropSpotlightAnchor?: PopoverAnchor;
  closeOnBackdrop?: boolean;
  parentRef?: OverlayParentRef;
  placement?: PopoverPlacement;
  alignment?: PopoverAlignment;
  fallbackPlacements?: PopoverPlacement[] | false;
  offset?: number;
  closeOnOutsideClick?: boolean;
  closeOnEscape?: boolean;
  matchAnchorWidth?: boolean;
  boxShadow?: boolean | string;
  zIndex?: number;
}

export interface PromptOverlayConfig<TComponent = unknown, TData = unknown>
  extends OverlayPanelOptions<TComponent, TData> {
  visibleWhen?: () => boolean;
  position?: PromptPosition;
  viewportMargin?: number;
  offsetX?: number;
  offsetY?: number;
  closeOnEscape?: boolean;
  zIndex?: number;
}

export interface TooltipOverlayConfig<TComponent = unknown, TData = unknown>
  extends OverlayPanelOptions<TComponent, TData> {
  anchor: PopoverAnchor;
  position?: PopoverPlacement;
  placement?: PopoverPlacement;
  alignment?: PopoverAlignment;
  fallbackPositions?: PopoverPlacement[] | false;
  fallbackPlacements?: PopoverPlacement[] | false;
  offset?: number;
  closeOnOutsideClick?: boolean;
  closeOnEscape?: boolean;
  zIndex?: number;
}

export type TooltipContent<TComponent = unknown, TData = unknown, TResult = void> =
  | string
  | OverlayContent<TComponent, TData, TResult>;

export interface OverlayEntry<TData = any, TResult = any> {
  id: string;
  parentId?: string;
  kind: OverlayKind;
  content: OverlayContent<unknown, TData, TResult>;
  contentType: OverlayContentType;
  ref: OverlayRef<TResult>;
  injector: Injector;
  templateContext: OverlayTemplateContext<TData, TResult>;
  config:
    | DialogOverlayConfig<unknown, TData>
    | PopoverOverlayConfig<unknown, TData>
    | PromptOverlayConfig<unknown, TData>
    | TooltipOverlayConfig<unknown, TData>;
}
