import {reportError} from '@core/services/report-error';
import {Injectable} from '@angular/core';
import {listenStandardLibrary as listen} from './standard-library-events';
type UnlistenFn = () => void;

const SESSION_INVALIDATED_EVENT = 'pulchra://session-invalidated';

/** Delivers authoritative native session revocation while the webview is blurred. */
@Injectable({providedIn: 'root'})
export class SessionInvalidationInbox {
  private unlisten: UnlistenFn | null = null;
  private initialized = false;

  async initialize(receive: (reason?: 'focus_required') => void): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    try {
      this.unlisten = await listen(SESSION_INVALIDATED_EVENT, event => receive(event.payload==='focus_required'?'focus_required':undefined));
    } catch (caughtError) {reportError(caughtError,'session-invalidation-inbox.ts:18');
      receive();
    }
  }

  dispose(): void {
    this.unlisten?.();
    this.unlisten = null;
    this.initialized = false;
  }
}
