import {afterNextRender, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, signal} from '@angular/core';
import {MessageNotificationToast, type MessageNotificationToastData} from './message-notification-toast/message-notification-toast.component';
import {playUiSound} from '@core/runtime/ui-sounds.mjs';

interface DesktopNotification {id: string; data: MessageNotificationToastData; closing: boolean;}
export interface DesktopNotificationApi {
  onChange(receive: (items: DesktopNotification[]) => void): () => void;
  ready(): void;
  resize(height: number): void;
  action(id: string, action: 'open' | 'dismiss' | 'finished'): void;
  hover(value: boolean): void;
  hold(id: string, value: boolean): void;
  mute(id: string, scope: 'channel' | 'community', duration: number): Promise<boolean>;
}
declare global {interface Window {pulchraNotification?: DesktopNotificationApi;}}

@Component({
  selector: 'app-root',
  imports: [MessageNotificationToast],
  template: `@for (item of items(); track item.id) {
    <app-message-notification-toast [class.closing]="item.closing" [attr.inert]="item.closing ? '' : null"
      (animationend)="finished($event, item)" [data]="item.data" [onActivate]="activate(item.id)" [onDismiss]="dismiss(item.id)" [onMute]="mute(item.id)" [onHold]="hold(item.id)" />
  }`,
  styles: `
    :host { position: absolute; bottom: 0; left: 0; display: grid; gap: 10px; padding: 8px; width: 100%; box-sizing: border-box; }
    app-message-notification-toast { animation: notification-in 220ms ease-out both; }
    app-message-notification-toast.closing { animation: notification-out 180ms ease-in both; pointer-events: none; }
    @keyframes notification-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
    @keyframes notification-out { from { opacity: 1; transform: none; } to { opacity: 0; transform: translateX(8px); } }
    @media (prefers-reduced-motion: reduce) {
      app-message-notification-toast, app-message-notification-toast.closing { animation-duration: 1ms; transform: none !important; }
    }
  `,
  host: {'(mouseenter)': 'api.hover(true)', '(mouseleave)': 'api.hover(false)'},
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DesktopNotificationWindowComponent {
  readonly api = window.pulchraNotification!;
  readonly items = signal<DesktopNotification[]>([]);
  readonly activate = (id: string) => () => this.api.action(id, 'open');
  readonly dismiss = (id: string) => () => this.api.action(id, 'dismiss');
  readonly mute = (id: string) => (scope: 'channel' | 'community', duration: number) => this.api.mute(id, scope, duration);
  readonly hold = (id: string) => (value: boolean) => this.api.hold(id, value);
  finished(event: AnimationEvent, item: DesktopNotification) {
    if (item.closing && event.target === event.currentTarget) this.api.action(item.id, 'finished');
  }
  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroy = inject(DestroyRef);
    destroy.onDestroy(this.api.onChange(items => {
      const previous = new Set(this.items().map(item => item.id));
      if (items.some(item => !item.closing && !previous.has(item.id))) playUiSound('notification');
      this.items.set(items);
    }));
    afterNextRender(() => {
      const observer = new ResizeObserver(() => this.api.resize(Math.ceil(host.getBoundingClientRect().height)));
      observer.observe(host); destroy.onDestroy(() => observer.disconnect());
      this.api.ready();
    });
  }
}
