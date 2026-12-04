import {DOCUMENT} from '@angular/common';
import {DestroyRef, effect, inject, Injectable} from '@angular/core';
import {NotificationCountService} from './notification-count.service';
import {LoginService} from './login.service';
import {reportError} from './report-error';

/** Shares the taskbar's inbox state, including when the page is hidden or shielded. */
@Injectable({providedIn: 'root'})
export class NotificationFaviconService {
  private readonly document = inject(DOCUMENT);
  private readonly destroy = inject(DestroyRef);

  constructor() {
    const icon = this.document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    const counts=inject(NotificationCountService),login=inject(LoginService);
    effect(()=>this.document.defaultView?.pulchraDesktop?.setUnread?.(login.authenticated() && counts.unread()>0));
    if (!icon) return;
    const original = icon.getAttribute('href')!;
    const type = icon.type;
    let unread = false;
    let image: Promise<string> | undefined;
    const restore = () => {icon.setAttribute('href', original); icon.type = type;};
    const update = (next: boolean) => {
      if (next === unread || this.destroy.destroyed) return;
      unread = next;
      if (!unread) {restore(); return;}
      image ??= this.badgedIcon(new URL(original, this.document.baseURI).href);
      void image.then(url => {
        if (unread && !this.destroy.destroyed) {icon.type = 'image/png'; icon.href = url;}
      }).catch(error => {image = undefined; reportError(error, 'notifications.favicon');});
    };
    effect(()=>update(login.authenticated() && counts.unread()>0));
    this.destroy.onDestroy(restore);
  }

  private async badgedIcon(source: string): Promise<string> {
    const image = this.document.createElement('img');
    image.src = source;
    await image.decode();
    const canvas = this.document.createElement('canvas');
    canvas.width = canvas.height = 32;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Favicon canvas unavailable');
    context.drawImage(image, 0, 0, 32, 32);
    context.fillStyle = '#ef4444';
    context.beginPath();
    context.arc(27, 5, 4, 0, Math.PI * 2);
    context.fill();
    return canvas.toDataURL('image/png');
  }
}
