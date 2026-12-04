import {DOCUMENT} from '@angular/common';
import {afterRenderEffect, computed, DestroyRef, Directive, ElementRef, inject, input, signal} from '@angular/core';
import {LoginService} from '../services/login.service';
import {NotificationCountService, type NotificationReference} from '../services/notification-count.service';

/** A brief, focused viewport exposure acknowledges only the referenced notifications. */
@Directive({selector: '[notificationSeen]'})
export class NotificationSeenDirective {
  readonly notificationSeen = input.required<NotificationReference | null>();
  readonly notificationSeenEnabled = input(true);
  private readonly key = computed(() => JSON.stringify(this.notificationSeen()));
  private readonly document = inject(DOCUMENT);
  private readonly visible = signal(false);
  private readonly focused = signal(this.document.hasFocus() && !this.document.hidden);

  constructor() {
    if (typeof IntersectionObserver === 'undefined') return;
    const login = inject(LoginService), notifications = inject(NotificationCountService);
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroy = inject(DestroyRef);
    const focus = () => this.focused.set(this.document.hasFocus() && !this.document.hidden);
    const observer = new IntersectionObserver(entries => this.visible.set(entries.some(entry => entry.isIntersecting
      && entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0)));
    observer.observe(host);
    this.document.addEventListener('visibilitychange', focus);
    this.document.defaultView?.addEventListener('focus', focus);
    this.document.defaultView?.addEventListener('blur', focus);
    destroy.onDestroy(() => {
      observer.disconnect();
      this.document.removeEventListener('visibilitychange', focus);
      this.document.defaultView?.removeEventListener('focus', focus);
      this.document.defaultView?.removeEventListener('blur', focus);
    });
    afterRenderEffect(onCleanup => {
      const key = this.key();
      if (!this.notificationSeenEnabled() || !this.visible() || !this.focused() || !login.authenticated() || key === 'null') return;
      let stop: (() => void) | undefined;
      const timer = setTimeout(() => {stop = notifications.observe(JSON.parse(key) as NotificationReference);}, 400);
      onCleanup(() => {clearTimeout(timer); stop?.();});
    });
  }
}
