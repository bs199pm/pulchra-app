import {Injectable, signal} from '@angular/core';

/** Temporary editor state; never persisted or shared with other members. */
@Injectable({providedIn: 'root'})
export class CommunityThemePreview {
  readonly current = signal<{communityId: string; color: string} | null>(null);
}
