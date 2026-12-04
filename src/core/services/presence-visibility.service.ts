import {Injectable, signal} from '@angular/core';

/** Hydrated from the authenticated profile; null means it has not loaded yet. */
@Injectable({providedIn: 'root'})
export class PresenceVisibilityService {
  readonly visible = signal<boolean | null>(null);
}
