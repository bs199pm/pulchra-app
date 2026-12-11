import {Injectable} from '@angular/core';
import type {} from '@core/interfaces/desktop';

const JOIN_LINK = /^https:\/\/pulchra\.mors\/join\/(?:central-v1\.[A-Za-z0-9_-]+|#[A-Za-z0-9_-]{21}[AQgw]|[a-z0-9-]{3,32})$/u;
const PROFILE_LINK = /^https:\/\/pulchra\.mors\/a\/u\/[a-z0-9_]{3,32}(?:\?tab=(?:posts|chat))?$/u;
const NOTIFICATION_LINK = /^pulchra:\/\/notification\/[0-9a-f-]{36}$/u;
const MAX_JOIN_LINK_LENGTH = 12 * 1024;

export function sharedLinkKind(uri: string): 'invite' | 'profile' | undefined {
  if (uri.length <= MAX_JOIN_LINK_LENGTH && JOIN_LINK.test(uri)) return 'invite';
  if (PROFILE_LINK.test(uri)) return 'profile';
  return undefined;
}

@Injectable({providedIn: 'root'})
export class DeepLinkInbox {
  private initialized = false;
  private stop?:()=>void;
  private receive?: (uri: string) => void;

  async initialize(receive: (uri: string) => void): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    this.receive = receive;
    this.stop=window.pulchraDesktop?.onOpenLink(value=>this.deliver(value,receive));
    const location = new URL(window.location.href);
    // Runtime-selected browser ports do not change the canonical sharing URL.
    const path = location.pathname === '/join' && location.hash ? '/join/' : location.pathname;
    const shared = 'https://pulchra.mors' + path + location.hash;
    if (!location.search && (JOIN_LINK.test(shared)||PROFILE_LINK.test(shared))) {
      this.deliver(shared, receive);
    }
    const value = location.searchParams.get('open');
    if (value) this.deliver(value, receive);
  }

  dispose(): void {
    this.stop?.();this.stop=undefined;
    this.receive = undefined;
    this.initialized = false;
  }

  open(uri: string): void {
    if (this.receive) this.deliver(uri, this.receive);
  }

  private deliver(value: string, receive: (uri: string) => void): void {
    const uri = value.trim();
    if (NOTIFICATION_LINK.test(uri) || sharedLinkKind(uri)) receive(uri);
  }
}
