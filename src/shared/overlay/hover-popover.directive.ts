import {
  Directive,
  ElementRef,
  Input,
  OnChanges,
  OnDestroy,
  effect,
  inject,
  signal,
} from '@angular/core';
import { OverlayRef } from './overlay-ref';
import { OverlayService } from './overlay.service';
import {
  OverlayContent,
  OverlayParentRef,
  PopoverAlignment,
  PopoverOverlayConfig,
  PopoverPlacement,
} from './overlay.types';

import {mergePopoverInputs, optionalBooleanInput, optionalNumberInput,
  type BooleanInput, type NumberInput, type FallbackPlacementsInput} from './popover-inputs';

export type HoverPopoverContent<
  TComponent = unknown,
  TData = unknown,
  TResult = unknown,
> = OverlayContent<TComponent, TData, TResult>;

export interface HoverPopoverConfig<TComponent = unknown, TData = unknown>
  extends Omit<PopoverOverlayConfig<TComponent, TData>, 'anchor' | 'panelPointerLifecycle'> {
  disabled?: BooleanInput;
  showDelay?: NumberInput;
  hideDelay?: NumberInput;
}

@Directive({
  selector: '[hoverPopover]',
  exportAs: 'hoverPopover',
  host: {
    '(pointerenter)': 'onTriggerPointerEnter($event)',
    '(pointerleave)': 'onTriggerPointerExit()',
    '(pointercancel)': 'onTriggerPointerExit()',
  },
})
export class HoverPopoverDirective implements OnChanges, OnDestroy {
  private readonly elementRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly overlays = inject(OverlayService);
  private readonly popoverRefSignal = signal<OverlayRef<unknown> | null>(null);

  @Input('hoverPopover')
  hoverPopover: HoverPopoverContent | null | undefined;

  @Input() hoverPopoverConfig: HoverPopoverConfig | null | undefined;
  @Input() hoverPopoverData: unknown;
  @Input() hoverPopoverInputs: Record<string, unknown> | null | undefined;
  @Input() hoverPopoverPanelClass: string | string[] | null | undefined;
  @Input() hoverPopoverWidth: string | null | undefined;
  @Input() hoverPopoverMinWidth: string | null | undefined;
  @Input() hoverPopoverMaxWidth: string | null | undefined;
  @Input() hoverPopoverHeight: string | null | undefined;
  @Input() hoverPopoverMinHeight: string | null | undefined;
  @Input() hoverPopoverMaxHeight: string | null | undefined;
  @Input() hoverPopoverAriaLabel: string | null | undefined;
  @Input() hoverPopoverParentRef: OverlayParentRef | null | undefined;
  @Input() hoverPopoverPlacement: PopoverPlacement | null | undefined;
  @Input() hoverPopoverAlignment: PopoverAlignment | null | undefined;
  @Input() hoverPopoverFallbackPlacements: FallbackPlacementsInput;
  @Input() hoverPopoverOffset: NumberInput;
  @Input() hoverPopoverCloseOnOutsideClick: BooleanInput;
  @Input() hoverPopoverCloseOnEscape: BooleanInput;
  @Input() hoverPopoverMatchAnchorWidth: BooleanInput;
  @Input() hoverPopoverBoxShadow: boolean | string | null | undefined;
  @Input() hoverPopoverZIndex: NumberInput;
  @Input() hoverPopoverDisabled: BooleanInput = false;
  @Input() hoverPopoverShowDelay: NumberInput;
  @Input() hoverPopoverHideDelay: NumberInput;

  private triggerHovered = false;
  private panelHovered = false;
  private hasOpenDescendants = false;
  private showTimeout: ReturnType<typeof setTimeout> | null = null;
  private hideTimeout: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect(() => {
      const ref = this.popoverRefSignal();
      const entries = this.overlays.entries();
      const hasOpenDescendants =
        !!ref &&
        entries.some(
          (entry) =>
            entry.kind === 'popover' &&
            entry.id !== ref.id &&
            this.overlays.isDescendantOf(entry.id, ref.id)
        );
      const hadOpenDescendants = this.hasOpenDescendants;

      this.hasOpenDescendants = hasOpenDescendants;

      if (hasOpenDescendants) {
        this.clearHideTimeout();
      } else if (hadOpenDescendants) {
        this.scheduleCloseIfInactive();
      }
    });
  }

  get overlayRef(): OverlayRef<unknown> | null {
    return this.popoverRefSignal();
  }

  ngOnChanges(): void {
    if (!this.overlayRef) {
      return;
    }

    if (this.isDisabled() || !this.hoverPopoverContent()) {
      this.closePopover();
      return;
    }

    this.closePopover();

    if (this.triggerHovered || this.panelHovered) {
      this.openPopover();
    }
  }

  ngOnDestroy(): void {
    this.clearShowTimeout();
    this.clearHideTimeout();
    this.closePopover();
  }

  onTriggerPointerEnter(event: PointerEvent): void {
    if (event.pointerType === 'touch') {
      return;
    }

    this.triggerHovered = true;
    this.scheduleOpen();
  }

  onTriggerPointerExit(): void {
    this.triggerHovered = false;
    this.clearShowTimeout();
    this.scheduleCloseIfInactive();
  }

  private onPanelPointerEnter(event: PointerEvent, ref: OverlayRef<unknown>): void {
    if (ref !== this.overlayRef || event.pointerType === 'touch') {
      return;
    }

    this.panelHovered = true;
    this.clearHideTimeout();
  }

  private onPanelPointerLeave(event: PointerEvent, ref: OverlayRef<unknown>): void {
    if (ref !== this.overlayRef) {
      return;
    }

    this.panelHovered = false;
    this.scheduleCloseIfInactive();
  }

  private scheduleOpen(): void {
    this.clearShowTimeout();
    this.clearHideTimeout();

    if (this.isDisabled() || this.overlayRef || !this.hoverPopoverContent()) {
      return;
    }

    const delay = (optionalNumberInput(this.hoverPopoverShowDelay ?? this.hoverPopoverConfig?.showDelay) ?? 0);

    if (delay <= 0) {
      this.openPopover();
      return;
    }

    this.showTimeout = setTimeout(() => {
      this.showTimeout = null;
      this.openPopover();
    }, delay);
  }

  private scheduleCloseIfInactive(): void {
    this.clearHideTimeout();

    if (!this.overlayRef || this.triggerHovered || this.panelHovered || this.hasOpenDescendants) {
      return;
    }

    const delay = (optionalNumberInput(this.hoverPopoverHideDelay ?? this.hoverPopoverConfig?.hideDelay) ?? 0);

    if (delay <= 0) {
      this.closePopover();
      return;
    }

    this.hideTimeout = setTimeout(() => {
      this.hideTimeout = null;
      this.closePopover();
    }, delay);
  }

  private openPopover(): void {
    this.clearShowTimeout();
    this.clearHideTimeout();

    const content = this.hoverPopoverContent();

    if (this.isDisabled() || this.overlayRef || !content) {
      return;
    }

    const ref = this.overlays.openPopover(content, this.popoverConfig());

    this.popoverRefSignal.set(ref);

    ref.afterClosed.subscribe(() => {
      if (this.overlayRef === ref) {
        this.popoverRefSignal.set(null);
      }

      this.panelHovered = false;
      this.hasOpenDescendants = false;
      this.clearHideTimeout();
    });
  }

  private closePopover(): void {
    this.clearHideTimeout();

    const ref = this.overlayRef;

    if (!ref) {
      return;
    }

    ref.close();

    if (this.overlayRef === ref) {
      this.popoverRefSignal.set(null);
    }
  }

  private popoverConfig(): PopoverOverlayConfig {
    const {
      disabled: _disabled,
      showDelay: _showDelay,
      hideDelay: _hideDelay,
      ...popoverConfig
    } = this.hoverPopoverConfig ?? {};
    const config = mergePopoverInputs(this.elementRef, popoverConfig, {
      data: this.hoverPopoverData,
      inputs: this.hoverPopoverInputs,
      panelClass: this.hoverPopoverPanelClass,
      width: this.hoverPopoverWidth,
      minWidth: this.hoverPopoverMinWidth,
      maxWidth: this.hoverPopoverMaxWidth,
      height: this.hoverPopoverHeight,
      minHeight: this.hoverPopoverMinHeight,
      maxHeight: this.hoverPopoverMaxHeight,
      ariaLabel: this.hoverPopoverAriaLabel,
      parentRef: this.hoverPopoverParentRef,
      placement: this.hoverPopoverPlacement,
      alignment: this.hoverPopoverAlignment,
      fallbackPlacements: this.hoverPopoverFallbackPlacements,
      offset: this.hoverPopoverOffset,
      closeOnOutsideClick: this.hoverPopoverCloseOnOutsideClick,
      closeOnEscape: this.hoverPopoverCloseOnEscape,
      matchAnchorWidth: this.hoverPopoverMatchAnchorWidth,
      boxShadow: this.hoverPopoverBoxShadow,
      zIndex: this.hoverPopoverZIndex,
    });

    config.panelPointerLifecycle = {
      pointerEnter: (event, overlayRef) => this.onPanelPointerEnter(event, overlayRef),
      pointerLeave: (event, overlayRef) => this.onPanelPointerLeave(event, overlayRef),
      pointerCancel: (event, overlayRef) => this.onPanelPointerLeave(event, overlayRef),
    };

    return config;
  }

  private hoverPopoverContent(): HoverPopoverContent | null {
    return this.hoverPopover ?? null;
  }

  private isDisabled(): boolean {
    return (
      optionalBooleanInput(this.hoverPopoverDisabled) ??
      optionalBooleanInput(this.hoverPopoverConfig?.disabled) ??
      false
    );
  }

  private clearShowTimeout(): void {
    if (!this.showTimeout) {
      return;
    }

    clearTimeout(this.showTimeout);
    this.showTimeout = null;
  }

  private clearHideTimeout(): void {
    if (!this.hideTimeout) {
      return;
    }

    clearTimeout(this.hideTimeout);
    this.hideTimeout = null;
  }

}
