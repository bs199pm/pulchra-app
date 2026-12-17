import {Injectable, inject, signal} from '@angular/core';
import {ApiService} from '../api.service';
import type {PostAudience} from './post.service';

interface ComposerModel {
  nsfw?: boolean;
  spoilered?: boolean;
  description: string;
  audience: PostAudience;
}

export interface ComposerFile {
  id: string;
  file: File;
  previewUrl: string;
  processing?: boolean;
  progressLabel?: string;
  uploadPercent?: number;
  failed?: boolean;
  tooLarge?: boolean;
}

@Injectable({providedIn: 'root'})
export class PostComposerState {
  readonly files = signal<readonly ComposerFile[]>([]);
  readonly model = signal<ComposerModel>({description: '', audience: 'anyone'});
  readonly upload = signal<AbortController | null>(null);
  readonly committing = signal(false);
  readonly saving = signal(false);
  readonly failed = signal(false);
  readonly revision = signal(0);
  writes: Promise<void> = Promise.resolve();
  edited = false;

  constructor() {
    inject(ApiService).sessionChanged.subscribe(() => {
      this.upload()?.abort();
      this.upload.set(null);
      this.committing.set(false);
      this.saving.set(false);
      this.reset();
      this.edited = false;
    });
  }

  reset(audience: PostAudience = 'anyone'): void {
    this.files().forEach(item => URL.revokeObjectURL(item.previewUrl));
    this.files.set([]);
    this.model.set({description: '', audience});
    this.failed.set(false);
    this.edited = true;
    this.revision.update(value => value + 1);
  }
}
