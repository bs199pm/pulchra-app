import {newRequestId} from '@pulchra/standard-library/browser';
import {PostService} from '@core/services/posts/post.service';
import {prepareStoryMedia} from './story-media';
import {ChangeDetectionStrategy, Component, DestroyRef, computed, inject, output, signal, viewChild} from '@angular/core';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideImagePlus, lucideImageUp} from '@ng-icons/lucide';
import {PostVideoEditor} from '@shared/components/profile-posts/post-video-editor';
import {ACCEPTED_VIDEO_MIME_TYPES} from '@core/services/media.service';
import {IMAGE_INPUT_ACCEPT, imageInputType, prepareImageInput} from '@core/utils/image-input';
import {NativeFileDialogDirective} from '@shared/directives/native-file-dialog.directive';

@Component({
  selector: 'app-story-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButtonImports, HlmDialogImports, HlmTooltipImports, NativeFileDialogDirective, NgIcon, PostVideoEditor],
  providers: [provideIcons({lucideImagePlus, lucideImageUp})],
  template: `
    <hlm-dialog-header class="picker-header">
      <h2 hlmDialogTitle>Add to your story</h2>
      @if (photoUrl() || video()) {
        <button hlmBtn type="button" variant="ghost" size="icon-sm" class="absolute end-10 top-2"
          [disabled]="busy()" aria-label="Change photo or video" hlmTooltip="Change photo or video" (click)="picker.click()">
          <ng-icon name="lucideImageUp" aria-hidden="true" />
        </button>
      }
    </hlm-dialog-header>
    <input #picker type="file" appNativeFileDialog hidden [accept]="accept" (change)="select(picker)" />
    @if (video(); as file) {
      @for (source of [file]; track source) {
        <post-video-editor [file]="source" [inlineTrim]="true" [maxSeconds]="60" />
      }
    } @else if (photoUrl(); as url) {
      <img [src]="url" alt="Story preview" (error)="failed()" />
    } @else {
      <button type="button" class="choose" [disabled]="busy()" (click)="picker.click()">
        <ng-icon name="lucideImagePlus" size="28" />
        {{ busy() ? 'Checking media…' : 'Choose photo or video' }}
      </button>
    }
    @if (error()) { <p role="alert" class="text-destructive text-sm">{{ error() }}</p> }
    <hlm-dialog-footer class="flex-row items-center justify-end">
      <button hlmBtn type="button" [disabled]="busy() || !(photoUrl() || clip())" (click)="publish()">
        {{ posting() ? 'Posting...' : 'Post story' }}
      </button>
    </hlm-dialog-footer>
  `,
  styles: `
    :host { display:grid; grid-template: auto minmax(0, 1fr) / minmax(0, 1fr); gap:1rem; min-width:0; min-height:0; }
    .picker-header { padding-inline-end:4rem; }
    img, .choose { width:100%; height:100%; min-height:0; object-fit:contain; border-radius:var(--radius); }
    .choose {
      display:grid; place-content:center; justify-items:center; gap:.75rem;
      border:1px dashed var(--border); font-size:.875rem; transition:background-color .15s;
    }
    .choose:hover { background:var(--accent); }
  `,
})
export class StoryPickerComponent {
  protected readonly accept = [IMAGE_INPUT_ACCEPT, ...ACCEPTED_VIDEO_MIME_TYPES, '.mov'].join(',');
  protected readonly photoUrl = signal('');
  protected readonly video = signal<File | null>(null);
  protected readonly editor = viewChild(PostVideoEditor);
  readonly clip = computed(() => {
    const editor = this.editor();
    if (!editor?.valid() || editor.previewError()) return null;
    return {file: editor.file(), start: editor.start(), end: editor.end()};
  });
  protected readonly error = signal('');
  protected readonly busy = signal(false);
  private readonly destroy = inject(DestroyRef);

  constructor() {
    this.destroy.onDestroy(() => { this.controller.abort(); this.clearPreview(); });
  }

  readonly posted = output<void>();
  protected readonly posting = signal(false);
  private readonly posts = inject(PostService);
  private readonly controller = new AbortController();
  private photo?: File;
  private requestId = newRequestId();

  protected async publish(): Promise<void> {
    const selection = this.clip() ?? (this.photo && {file:this.photo});
    if (this.busy() || !selection) return;
    this.busy.set(true);
    this.posting.set(true);
    this.error.set('');
    try {
      const file = await prepareStoryMedia(selection, this.controller.signal);
      await this.posts.publishStory(this.requestId, file, this.controller.signal);
      if (!this.destroy.destroyed) this.posted.emit();
    } catch {
      this.error.set('Could not post your story. Try again.');
    } finally {
      this.posting.set(false);
      this.busy.set(false);
    }
  }

  protected async select(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    if (!file || this.busy()) return;
    const single = input.files?.length === 1;
    input.value = '';
    this.clearPreview();
    this.error.set('');
    const photo = imageInputType(file.name, file.type);
    const type = file.type || (/\.mov$/i.test(file.name) ? 'video/quicktime' : '');
    if (!single || (!photo && !ACCEPTED_VIDEO_MIME_TYPES.some(mime => mime === type))) {
      this.error.set('Choose one supported photo or video.');
      return;
    }
    this.busy.set(true);
    try {
      if (photo) {
        const media = await prepareImageInput(file);
        if (!this.destroy.destroyed) { this.photo = media; this.photoUrl.set(URL.createObjectURL(media)); }
      } else {
        this.video.set(file.type ? file : new File([file], file.name, {type}));
      }
    } catch {
      this.failed();
    } finally {
      this.busy.set(false);
    }
  }

  protected failed(): void {
    this.clearPreview();
    this.error.set('Couldn’t open this file. Choose another photo or video.');
  }

  private clearPreview(): void {
    if (this.photoUrl()) URL.revokeObjectURL(this.photoUrl());
    this.photo = undefined;
    this.requestId = newRequestId();
    this.photoUrl.set('');
    this.video.set(null);
  }
}
