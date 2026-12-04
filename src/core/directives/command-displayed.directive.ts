import {DOCUMENT} from '@angular/common';
import {afterRenderEffect, DestroyRef, Directive, ElementRef, inject, input, signal} from '@angular/core';
import type {BoardMessage} from '../interfaces/message-board';
import {BotCommandTimelineService} from '../services/bot-command-timeline.service';
import {commandSpan, commandTrace} from '../services/command-trace';

/** Observe the submitting client's first visible render, rather than native publication. */
@Directive({selector: '[commandDisplayed]'})
export class CommandDisplayedDirective {
  readonly commandDisplayed = input.required<BoardMessage>();
  readonly commandDisplayedEnabled = input(true);
  private readonly document = inject(DOCUMENT);
  private readonly visible = signal(false);
  private readonly focused = signal(this.document.hasFocus() && !this.document.hidden);

  constructor() {
    const timeline = inject(BotCommandTimelineService);
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroy = inject(DestroyRef), view = this.document.defaultView;
    if (!view || typeof IntersectionObserver === 'undefined') return;
    const focus = () => this.focused.set(this.document.hasFocus() && !this.document.hidden);
    const observer = new IntersectionObserver(entries => this.visible.set(entries.some(entry => entry.isIntersecting
      && entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0)));
    observer.observe(host);
    this.document.addEventListener('visibilitychange', focus);
    view.addEventListener('focus', focus);
    view.addEventListener('blur', focus);
    destroy.onDestroy(() => {
      observer.disconnect();
      this.document.removeEventListener('visibilitychange', focus);
      view.removeEventListener('focus', focus);
      view.removeEventListener('blur', focus);
    });
    afterRenderEffect(onCleanup => {
      const message = this.commandDisplayed();
      const tracePaint = commandTrace.active && !!message.commandInvocation && message.state === 'ready';
      if (!this.commandDisplayedEnabled() || (!timeline.canAcknowledge(message) && !tracePaint)
        || !this.visible() || !this.focused()) return;
      let frame = view.requestAnimationFrame(() => {
        frame = view.requestAnimationFrame(() => {
          if (this.commandDisplayedEnabled() && this.visible() && this.document.hasFocus() && !this.document.hidden) {
            if (tracePaint) commandSpan('timeline.reply_paint', {invocationId:timeline.key(message), responseId:message.messageID})();
            timeline.displayed(message);
          }
        });
      });
      onCleanup(() => view.cancelAnimationFrame(frame));
    });
  }
}
