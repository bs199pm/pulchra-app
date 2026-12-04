import {Injectable, signal} from '@angular/core';

// The focus shield destroys private views, but does not end the active call.
// Keep its presentation choices for the lifetime of that call instead.
@Injectable({providedIn: 'root'})
export class CallViewState {
  readonly focusedPeerKey = signal<string | null>(null);
  readonly pageIndex = signal(0);

  reset(): void {
    this.focusedPeerKey.set(null);
    this.pageIndex.set(0);
  }
}
