import { Directive, HostListener, inject, signal } from '@angular/core';
import { HlmSidebarService } from '@spartan-ng/helm/sidebar';

const SWIPE_THRESHOLD = 40;
const HORIZONTAL_BIAS = 0.6;
const MAX_OFFSET = 288;
const DIRECTION_LOCK_DISTANCE = 6;
const VERTICAL_CANCEL_DISTANCE = 28;
const VERTICAL_CANCEL_BIAS = 1.8;

@Directive({
  selector: '[appSidebarSwipe]',
  host: {
    '[style.transform]': "'translateX(' + swipeOffset() + 'px)'",
    '[style.transition]': "swipeOffset() === 0 ? 'transform 140ms ease-out' : 'none'",
    '[style.will-change]': "swipeOffset() === 0 ? null : 'transform'"
  }
})
export class SidebarSwipe {
  readonly swipeOffset = signal(0);

  private readonly sidebarService = inject(HlmSidebarService);
  private pointerID: number | null = null;
  private startX = 0;
  private startY = 0;
  private lastX = 0;
  private lastY = 0;
  private startedOpen = false;
  private directionLocked = false;

  @HostListener('document:pointerdown', ['$event'])
  onSwipeStart(event: PointerEvent): void {
    if (
      !this.sidebarService.isMobile()
      || event.pointerType !== 'touch'
      || !event.isPrimary
      || event.button !== 0
      || this.isIgnoredTarget(event.target)
    ) {
      return;
    }

    this.pointerID = event.pointerId;
    this.startX = event.clientX;
    this.startY = event.clientY;
    this.lastX = event.clientX;
    this.lastY = event.clientY;
    this.startedOpen = this.sidebarService.openMobile();
    this.directionLocked = false;
    this.swipeOffset.set(0);
  }

  @HostListener('document:pointermove', ['$event'])
  onSwipeMove(event: PointerEvent): void {
    if (event.pointerId !== this.pointerID) {
      return;
    }

    this.lastX = event.clientX;
    this.lastY = event.clientY;
    const deltaX = event.clientX - this.startX;
    const deltaY = event.clientY - this.startY;
    const horizontalDistance = Math.abs(deltaX);
    const verticalDistance = Math.abs(deltaY);

    if (!this.directionLocked) {
      if (
        verticalDistance >= VERTICAL_CANCEL_DISTANCE
        && verticalDistance > horizontalDistance * VERTICAL_CANCEL_BIAS
      ) {
        this.reset();
        return;
      }

      if (
        horizontalDistance < DIRECTION_LOCK_DISTANCE
        || horizontalDistance < verticalDistance * HORIZONTAL_BIAS
      ) {
        return;
      }

      this.directionLocked = true;
    }

    const directionalOffset = this.startedOpen
      ? Math.min(0, deltaX)
      : Math.max(0, deltaX);

    if (directionalOffset === 0) {
      return;
    }

    this.swipeOffset.set(Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, directionalOffset)));

    if (event.cancelable) {
      event.preventDefault();
    }
  }

  @HostListener('document:pointerup', ['$event'])
  onSwipeEnd(event: PointerEvent): void {
    if (event.pointerId === this.pointerID) {
      this.finish(event.clientX, event.clientY);
    }
  }

  @HostListener('document:pointercancel', ['$event'])
  onSwipeCancel(event: PointerEvent): void {
    if (event.pointerId === this.pointerID) {
      this.finish(this.lastX, this.lastY);
    }
  }

  private finish(clientX: number, clientY: number): void {
    const deltaX = clientX - this.startX;
    const deltaY = clientY - this.startY;
    const isHorizontalSwipe = this.directionLocked
      && Math.abs(deltaX) >= SWIPE_THRESHOLD
      && Math.abs(deltaX) >= Math.abs(deltaY) * HORIZONTAL_BIAS;

    if (isHorizontalSwipe) {
      if (!this.startedOpen && deltaX > 0) {
        this.sidebarService.setOpenMobile(true);
      } else if (this.startedOpen && deltaX < 0) {
        this.sidebarService.setOpenMobile(false);
      }
    }

    this.reset();
  }

  private reset(): void {
    this.pointerID = null;
    this.directionLocked = false;
    this.swipeOffset.set(0);
  }

  private isIgnoredTarget(target: EventTarget | null): boolean {
    return target instanceof Element && !!target.closest(
      'input, textarea, select, [contenteditable="true"], [data-sidebar-swipe-ignore]'
    );
  }
}
