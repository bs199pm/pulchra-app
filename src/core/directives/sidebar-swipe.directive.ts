import {Directive, HostListener, inject} from '@angular/core';
import {HlmSidebarService} from '@spartan-ng/helm/sidebar';

@Directive({selector: '[appSidebarSwipe]'})
export class SidebarSwipe {
  private readonly sidebar = inject(HlmSidebarService);
  private startX: number | null = null;
  @HostListener('touchstart', ['$event']) start(event: TouchEvent): void { this.startX = event.touches[0]?.clientX ?? null; }
  @HostListener('touchend', ['$event']) end(event: TouchEvent): void {
    if (this.startX === null) return;
    const endX = event.changedTouches[0]?.clientX ?? this.startX;
    if (endX - this.startX > 70) this.sidebar.setOpenMobile(true);
    if (this.startX - endX > 70) this.sidebar.setOpenMobile(false);
    this.startX = null;
  }
}
