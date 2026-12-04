import {
  Directive,
  ElementRef,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  SimpleChanges,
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

import {mergePopoverInputs, optionalBooleanInput,
  type BooleanInput, type NumberInput, type FallbackPlacementsInput} from './popover-inputs';

export type ClickPopoverContent<
  TComponent = unknown,
  TData = unknown,
  TResult = unknown,
> = OverlayContent<TComponent, TData, TResult>;

export interface ClickPopoverConfig<TComponent = unknown, TData = unknown>
  extends Omit<PopoverOverlayConfig<TComponent, TData>, 'anchor'> {
  disabled?: BooleanInput;
}

@Directive({
  selector: '[clickPopover]',
  exportAs: 'clickPopover',
  host: {'(click)': 'onTriggerClick()'},
})
export class ClickPopoverDirective implements OnChanges, OnDestroy {
  private readonly elementRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly overlays = inject(OverlayService);
  private readonly popoverRefSignal = signal<OverlayRef<unknown> | null>(null);

  @Input('clickPopover')
  clickPopover: ClickPopoverContent | null | undefined;

  @Input() clickPopoverConfig: ClickPopoverConfig | null | undefined;
  @Input() clickPopoverData: unknown;
  @Input() clickPopoverInputs: Record<string, unknown> | null | undefined;
  @Input() clickPopoverPanelClass: string | string[] | null | undefined;
  @Input() clickPopoverWidth: string | null | undefined;
  @Input() clickPopoverMinWidth: string | null | undefined;
  @Input() clickPopoverMaxWidth: string | null | undefined;
  @Input() clickPopoverHeight: string | null | undefined;
  @Input() clickPopoverMinHeight: string | null | undefined;
  @Input() clickPopoverMaxHeight: string | null | undefined;
  @Input() clickPopoverAriaLabel: string | null | undefined;
  @Input() clickPopoverParentRef: OverlayParentRef | null | undefined;
  @Input() clickPopoverPlacement: PopoverPlacement | null | undefined;
  @Input() clickPopoverAlignment: PopoverAlignment | null | undefined;
  @Input() clickPopoverFallbackPlacements: FallbackPlacementsInput;
  @Input() clickPopoverOffset: NumberInput;
  @Input() clickPopoverCloseOnOutsideClick: BooleanInput;
  @Input() clickPopoverCloseOnEscape: BooleanInput;
  @Input() clickPopoverMatchAnchorWidth: BooleanInput;
  @Input() clickPopoverBoxShadow: boolean | string | null | undefined;
  @Input() clickPopoverZIndex: NumberInput;
  @Input() clickPopoverDisabled: BooleanInput = false;

  @Output() clickPopoverOpened = new EventEmitter<OverlayRef<unknown>>();
  @Output() clickPopoverClosed = new EventEmitter<unknown>();

  get overlayRef(): OverlayRef<unknown> | null {
    return this.popoverRefSignal();
  }

  get isOpen(): boolean {
    return !!this.overlayRef;
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!this.overlayRef) {
      return;
    }

    if (this.isDisabled() || !this.clickPopoverContent()) {
      this.closePopover();
      return;
    }

    if (changes['clickPopover']) {
      this.closePopover();
      this.openPopover();
    }
  }

  ngOnDestroy(): void {
    this.closePopover();
  }

  onTriggerClick(): void {
    this.togglePopover();
  }

  openPopover(): void {
    const content = this.clickPopoverContent();

    if (this.isDisabled() || this.overlayRef || !content) {
      return;
    }

    const ref = this.overlays.openPopover(content, this.popoverConfig());

    this.popoverRefSignal.set(ref);
    this.clickPopoverOpened.emit(ref);

    ref.afterClosed.subscribe((result) => {
      if (this.overlayRef === ref) {
        this.popoverRefSignal.set(null);
      }

      this.clickPopoverClosed.emit(result);
    });
  }

  closePopover(): void {
    const ref = this.overlayRef;

    if (!ref) {
      return;
    }

    ref.close();

    if (this.overlayRef === ref) {
      this.popoverRefSignal.set(null);
    }
  }

  togglePopover(): void {
    if (this.overlayRef) {
      this.closePopover();
      return;
    }

    this.openPopover();
  }

  private popoverConfig(): PopoverOverlayConfig {
    const { disabled: _disabled, ...popoverConfig } = this.clickPopoverConfig ?? {};
    const config = mergePopoverInputs(this.elementRef, popoverConfig, {
      data: this.clickPopoverData,
      inputs: this.clickPopoverInputs,
      panelClass: this.clickPopoverPanelClass,
      width: this.clickPopoverWidth,
      minWidth: this.clickPopoverMinWidth,
      maxWidth: this.clickPopoverMaxWidth,
      height: this.clickPopoverHeight,
      minHeight: this.clickPopoverMinHeight,
      maxHeight: this.clickPopoverMaxHeight,
      ariaLabel: this.clickPopoverAriaLabel,
      parentRef: this.clickPopoverParentRef,
      placement: this.clickPopoverPlacement,
      alignment: this.clickPopoverAlignment,
      fallbackPlacements: this.clickPopoverFallbackPlacements,
      offset: this.clickPopoverOffset,
      closeOnOutsideClick: this.clickPopoverCloseOnOutsideClick,
      closeOnEscape: this.clickPopoverCloseOnEscape,
      matchAnchorWidth: this.clickPopoverMatchAnchorWidth,
      boxShadow: this.clickPopoverBoxShadow,
      zIndex: this.clickPopoverZIndex,
    });

    return config;
  }

  private clickPopoverContent(): ClickPopoverContent | null {
    return this.clickPopover ?? null;
  }

  private isDisabled(): boolean {
    return (
      optionalBooleanInput(this.clickPopoverDisabled) ??
      optionalBooleanInput(this.clickPopoverConfig?.disabled) ??
      false
    );
  }
}
