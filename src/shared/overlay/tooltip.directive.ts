import {
  Directive,
  ElementRef,
  HostListener,
  Input,
  OnChanges,
  OnDestroy,
  TemplateRef,
  inject,
} from '@angular/core';
import { OverlayRef } from './overlay-ref';
import { OverlayService } from './overlay.service';
import {
  OverlayTemplateContext,
  PopoverPlacement,
  TooltipContent,
} from './overlay.types';

type TooltipPositionInput = PopoverPlacement | PopoverPlacement[] | string | null | undefined;
type TooltipTemplate = TemplateRef<OverlayTemplateContext<unknown, void>>;

const TOOLTIP_POSITIONS: PopoverPlacement[] = ['top', 'bottom', 'left', 'right'];

@Directive({
  selector: '[tooltip]',
})
export class TooltipDirective implements OnChanges, OnDestroy {
  private readonly elementRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly overlays = inject(OverlayService);

  @Input('tooltip') tooltip: TooltipContent<unknown, unknown, void> | null | undefined;
  @Input() tooltipTemplate: TooltipTemplate | null | undefined;
  @Input('position') position: TooltipPositionInput = 'top';
  @Input() tooltipPosition: TooltipPositionInput;
  @Input() tooltipDisabled: boolean | string | null | undefined = false;
  @Input() tooltipOffset: number | string | null | undefined = 8;
  @Input() tooltipShowDelay: number | string | null | undefined = 0;
  @Input() tooltipHideDelay: number | string | null | undefined = 0;

  private tooltipRef: OverlayRef<void> | null = null;
  private showTimeout: ReturnType<typeof setTimeout> | null = null;
  private hideTimeout: ReturnType<typeof setTimeout> | null = null;

  ngOnChanges(): void {
    if (!this.tooltipRef) {
      return;
    }

    if (this.isDisabled() || !this.tooltipContent()) {
      this.closeTooltip();
      return;
    }

    this.closeTooltip();
    this.openTooltip();
  }

  ngOnDestroy(): void {
    this.clearShowTimeout();
    this.clearHideTimeout();
    this.closeTooltip();
  }

  @HostListener('pointerenter', ['$event'])
  onPointerEnter(event: PointerEvent): void {
    if (event.pointerType === 'touch') {
      return;
    }

    this.scheduleOpen();
  }

  @HostListener('pointerleave')
  @HostListener('pointercancel')
  onPointerExit(): void {
    this.clearShowTimeout();
    this.scheduleClose();
  }

  private scheduleOpen(): void {
    this.clearShowTimeout();
    this.clearHideTimeout();

    if (this.isDisabled() || this.tooltipRef) {
      return;
    }

    const delay = this.numberInput(this.tooltipShowDelay, 0);

    if (delay <= 0) {
      this.openTooltip();
      return;
    }

    this.showTimeout = setTimeout(() => this.openTooltip(), delay);
  }

  private scheduleClose(): void {
    this.clearHideTimeout();

    if (!this.tooltipRef) {
      return;
    }

    const delay = this.numberInput(this.tooltipHideDelay, 0);

    if (delay <= 0) {
      this.closeTooltip();
      return;
    }

    this.hideTimeout = setTimeout(() => this.closeTooltip(), delay);
  }

  private openTooltip(): void {
    this.clearHideTimeout();

    const content = this.tooltipContent();

    if (this.isDisabled() || !content || this.tooltipRef) {
      return;
    }

    const placements = this.tooltipPlacements();
    const ref = this.overlays.openTooltip(content, {
      anchor: this.elementRef,
      position: placements[0],
      fallbackPositions: placements.slice(1),
      offset: this.numberInput(this.tooltipOffset, 8),
    });

    this.tooltipRef = ref;
    this.elementRef.nativeElement.setAttribute('aria-describedby', ref.id);

    ref.afterClosed.subscribe(() => {
      if (this.tooltipRef === ref) {
        this.tooltipRef = null;
        this.elementRef.nativeElement.removeAttribute('aria-describedby');
      }
    });
  }

  private closeTooltip(): void {
    this.clearHideTimeout();
    this.tooltipRef?.close();
    this.tooltipRef = null;
    this.elementRef.nativeElement.removeAttribute('aria-describedby');
  }

  private tooltipContent(): TooltipContent<unknown, unknown, void> | null {
    if (this.tooltipTemplate) {
      return this.tooltipTemplate;
    }

    if (typeof this.tooltip === 'string') {
      const text = this.tooltip.trim();
      return text ? text : null;
    }

    return this.tooltip ?? null;
  }

  private tooltipPlacements(): PopoverPlacement[] {
    const configuredPosition = this.tooltipPosition ?? this.position;
    const parsedPositions = Array.isArray(configuredPosition)
      ? configuredPosition
      : this.parsePlacementList(configuredPosition);
    const positions = parsedPositions.filter((placement, index) =>
      TOOLTIP_POSITIONS.includes(placement) && parsedPositions.indexOf(placement) === index
    );

    return positions.length > 0 ? positions : ['top'];
  }

  private parsePlacementList(value: TooltipPositionInput): PopoverPlacement[] {
    if (typeof value !== 'string') {
      return [];
    }

    return value
      .split(',')
      .map((placement) => placement.trim().toLowerCase())
      .filter((placement): placement is PopoverPlacement =>
        TOOLTIP_POSITIONS.includes(placement as PopoverPlacement)
      );
  }

  private isDisabled(): boolean {
    return this.tooltipDisabled === '' || this.tooltipDisabled === true || this.tooltipDisabled === 'true';
  }

  private numberInput(value: number | string | null | undefined, fallback: number): number {
    if (typeof value === 'number') {
      return Number.isFinite(value) ? value : fallback;
    }

    if (typeof value !== 'string' || !value.trim()) {
      return fallback;
    }

    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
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
