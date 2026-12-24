import {computed, DestroyRef, effect, inject, Injectable, signal} from '@angular/core';
import {newRequestId} from '@pulchra/standard-library/browser';
import {ApiService} from '../api.service';
import {AppNotificationService} from '../app-notification.service';
import {ActiveStories} from './active-stories';
import {PostService} from './post.service';
import type {StorySelection} from './story-media';

interface Upload {
  id: string;
  session: string;
  selection: StorySelection;
  controller: AbortController;
  thumbnail?: string;
  prepared?: File;
}

@Injectable({providedIn:'root'})
export class StoryUpload {
  private readonly api = inject(ApiService);
  private readonly posts = inject(PostService);
  private readonly stories = inject(ActiveStories, {optional:true});
  private readonly notifications = inject(AppNotificationService);
  private readonly job = signal<Upload | null>(null);
  private readonly status = signal('');
  readonly label = this.status.asReadonly();
  readonly thumbnail = computed(() => this.job()?.thumbnail);
  readonly failed = signal(false);
  readonly detailsOpen = signal(false);

  constructor() {
    effect(() => {
      const job = this.job();
      if (job && job.session !== this.api.sessionToken()) this.clear();
    });
    inject(DestroyRef).onDestroy(() => this.clear());
  }

  start(selection: StorySelection): void {
    if (this.job()) {
      this.detailsOpen.set(true);
      return;
    }
    const job: Upload = {
      id:newRequestId(), session:this.api.sessionToken(), selection, controller:new AbortController(),
      thumbnail: selection.file.type.startsWith('image/') ? URL.createObjectURL(selection.file) : undefined,
    };
    this.job.set(job);
    void this.publish(job);
  }

  retry(): void {
    const job = this.job();
    if (job && this.failed() && job.session === this.api.sessionToken()) void this.publish(job);
  }

  private async publish(job: Upload): Promise<void> {
    this.failed.set(false);
    const {signal} = job.controller;
    try {
      if (!job.prepared) {
        this.status.set('Preparing');
        const {prepareStoryMedia} = await import('./story-media');
        job.prepared = await prepareStoryMedia(job.selection, signal, percent => {
          if (!signal.aborted) this.status.set('Encoding ' + percent + '%');
        });
      }
      if (signal.aborted || job.session !== this.api.sessionToken()) return;
      this.status.set('0%');
      await this.posts.publishStory(job.id, job.prepared, signal, percent => {
        if (!signal.aborted) this.status.set(percent >= 100 ? 'Publishing' : percent + '%');
      });
      if (signal.aborted || job.session !== this.api.sessionToken()) return;
      this.clear();
      this.stories?.refresh();
      this.notifications.sendAppNotification({level:'success', message:'Your story is ready.'});
    } catch {
      if (signal.aborted || job.session !== this.api.sessionToken()) return;
      this.failed.set(true);
      this.status.set('Retry story');
      this.notifications.sendAppNotification({level:'error', message:'Could not post your story. Retry from the header.'});
    }
  }

  clear(): void {
    const job = this.job();
    job?.controller.abort();
    if (job?.thumbnail) URL.revokeObjectURL(job.thumbnail);
    this.job.set(null);
    this.detailsOpen.set(false);
    this.failed.set(false);
    this.status.set('');
  }
}
