import {InjectionToken, signal, type WritableSignal} from '@angular/core';

// The sidebar can hide the badge while the visible board is waiting to commit its read receipt.
export const VISIBLE_CHANNEL_AT_LATEST = new InjectionToken<WritableSignal<string | null>>('Visible channel at latest message', {
  providedIn: 'root', factory: () => signal<string | null>(null),
});

export const MESSAGE_PAGE_EDGE_PX = 120;

export interface MessageReadingPosition {
  followedLatest: boolean;
  anchor: {id: string; offset: number} | null;
}

export interface MessageScrollPosition {
  scrollHeight: number;
  scrollTop: number;
}

/** Viewport behavior shared by boards, DMs, and profiles. Fetching and read receipts stay in their adapters. */
export class MessageViewport<ID extends string = string> {
  readonly highlightedMessageID = signal<ID | null>(null);
  readonly atBottom = signal(true);
  readonly showJumpToLatest = signal(false);
  readonly newMessageCount = signal(0);
  followedLatest = true;
  smoothScrollTarget: number | null = null;
  targetAnchor: ID | null = null;
  private lastMessageID: ID | null = null;
  private anchor: {id: string; offset: number} | null = null;
  private highlightTimer?: ReturnType<typeof setTimeout>;
  private promptIdleTimer?: ReturnType<typeof setTimeout>;
  private lastScrollTop?: number;
  private downwardScrollStartedAt?: number;

  constructor(
    private readonly followThreshold = 48,
    private readonly oversized: 'start' | 'center' = 'start',
    private readonly jumpPrompt: 'away-from-bottom' | 'downward-intent' = 'away-from-bottom',
  ) {}

  reset(target: ID | null = null): void {
    this.targetAnchor = null;
    this.anchor = null;
    this.lastMessageID = null;
    this.followedLatest = !target;
    this.smoothScrollTarget = null;
    this.atBottom.set(!target);
    this.resetPrompt();
    this.newMessageCount.set(0);
    this.clearHighlight();
  }

  readingPosition(): MessageReadingPosition {
    return {followedLatest: this.followedLatest, anchor: this.anchor && {...this.anchor}};
  }

  resume(position: MessageReadingPosition): void {
    this.followedLatest = position.followedLatest;
    this.atBottom.set(position.followedLatest);
    this.anchor = position.anchor;
  }

  updatePosition(area: HTMLElement, atLatest = true): void {
    const distance = distanceFromMessageBottom(area);
    this.followedLatest = atLatest && distance <= this.followThreshold;
    if (distance <= 1) this.smoothScrollTarget = null;
    this.atBottom.set(this.followedLatest);
    this.updatePrompt(area.scrollTop);
    if (this.followedLatest) this.newMessageCount.set(0);
    const top = area.getBoundingClientRect().top;
    const row = [...area.querySelectorAll<HTMLElement>('[data-message-id]')]
      .find(element => element.getBoundingClientRect().bottom > top);
    this.anchor = row ? {id: row.dataset['messageId']!, offset: row.getBoundingClientRect().top - top} : null;
  }

  observeMessages(ids: readonly ID[]): void {
    const previous = this.lastMessageID === null ? -1 : ids.indexOf(this.lastMessageID);
    const arrived = previous >= 0 ? ids.length - previous - 1 : 0;
    if (!this.followedLatest && this.smoothScrollTarget === null && arrived > 0) {
      this.newMessageCount.update(count => count + arrived);
    }
    this.lastMessageID = ids.at(-1) ?? null;
  }

  showTarget(area: HTMLElement, id: ID, keepAnchored = true): boolean {
    const row = findMessageElement(area, id);
    if (!row) return false;
    this.targetAnchor = keepAnchored ? id : null;
    this.smoothScrollTarget = null;
    area.scrollTop = centeredMessageTop(area, row, this.oversized);
    this.highlight(id);
    return true;
  }

  restoreTarget(area: HTMLElement): boolean {
    const row = this.targetAnchor && findMessageElement(area, this.targetAnchor);
    if (!row) return false;
    const top = centeredMessageTop(area, row, this.oversized);
    if (Math.abs(area.scrollTop - top) > 1) area.scrollTop = top;
    return true;
  }

  restore(area: HTMLElement): void {
    if (this.restoreTarget(area)) return;
    if (this.smoothScrollTarget !== null) this.scrollToLatest(area, true);
    else if (this.followedLatest) this.scrollToLatest(area);
    else {
      const row = this.anchor && findMessageElement(area, this.anchor.id);
      if (row && this.anchor) area.scrollTop += row.getBoundingClientRect().top - area.getBoundingClientRect().top - this.anchor.offset;
    }
  }

  scrollToLatest(area: HTMLElement, smooth = false): void {
    const reducedMotion = area.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const target = Math.max(0, area.scrollHeight - area.clientHeight);
    if (smooth && !reducedMotion && target - area.scrollTop > 1) {
      if (this.smoothScrollTarget === target) return;
      this.smoothScrollTarget = target;
      area.scrollTo({top: target, behavior: 'smooth'});
    } else {
      this.smoothScrollTarget = null;
      area.scrollTop = area.scrollHeight;
    }
  }

  jumpToLatest(area: HTMLElement, smooth = false): void {
    this.targetAnchor = null;
    this.clearHighlight();
    this.resetPrompt();
    this.followedLatest = true;
    this.smoothScrollTarget = null;
    this.scrollToLatest(area, smooth);
  }

  capturePosition(area: HTMLElement): MessageScrollPosition {
    return {scrollHeight: area.scrollHeight, scrollTop: area.scrollTop};
  }

  restorePosition(area: HTMLElement, position: MessageScrollPosition): void {
    area.scrollTop = position.scrollTop + area.scrollHeight - position.scrollHeight;
  }

  highlight(id: ID): void {
    clearTimeout(this.highlightTimer);
    this.highlightedMessageID.set(id);
    this.highlightTimer = setTimeout(() => this.highlightedMessageID.set(null), 4000);
  }

  clearHighlight(): void {
    clearTimeout(this.highlightTimer);
    this.highlightedMessageID.set(null);
  }

  private updatePrompt(scrollTop: number): void {
    if (this.jumpPrompt === 'away-from-bottom') {
      this.showJumpToLatest.set(!this.followedLatest && this.smoothScrollTarget === null);
      return;
    }
    const previous = this.lastScrollTop;
    this.lastScrollTop = scrollTop;
    if (this.followedLatest || this.smoothScrollTarget !== null || previous === undefined || scrollTop <= previous) {
      this.resetPrompt(scrollTop);
      return;
    }
    this.downwardScrollStartedAt ??= Date.now();
    clearTimeout(this.promptIdleTimer);
    this.promptIdleTimer = setTimeout(() => {
      this.downwardScrollStartedAt = undefined;
      this.showJumpToLatest.set(false);
    }, 5000);
    this.showJumpToLatest.set(Date.now() - this.downwardScrollStartedAt >= 600);
  }

  resetPrompt(scrollTop?: number): void {
    clearTimeout(this.promptIdleTimer);
    this.lastScrollTop = scrollTop;
    this.downwardScrollStartedAt = undefined;
    this.showJumpToLatest.set(false);
  }

  destroy(): void { this.clearHighlight(); this.resetPrompt(); }
}

export function findMessageElement(area: HTMLElement | undefined, id: string): HTMLElement | undefined {
  return Array.from(area?.querySelectorAll<HTMLElement>('[data-message-id]') ?? [])
    .find(element => element.dataset['messageId'] === id);
}

export function distanceFromMessageBottom(area: HTMLElement): number {
  return area.scrollHeight - area.scrollTop - area.clientHeight;
}

/** Boards align oversized messages to their start; personal target navigation centers them. */
export function centeredMessageTop(area: HTMLElement, row: HTMLElement, oversized: 'start' | 'center'): number {
  const rect = row.getBoundingClientRect();
  const padding = (area.clientHeight - rect.height) / 2;
  return Math.max(0, area.scrollTop + rect.top - area.getBoundingClientRect().top
    - (oversized === 'start' ? Math.max(0, padding) : padding));
}
