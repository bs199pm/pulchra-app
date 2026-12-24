import {ActiveStories} from '@core/services/posts/active-stories';
import {StoryUpload} from '@core/services/posts/story-upload';
import {ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, output, signal, viewChild} from '@angular/core';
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
      <p hlmDialogDescription>Share a photo or video for 24 hours.</p>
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
        Post story
      </button>
    </hlm-dialog-footer>
  `,
  styles: `
    :host { display:grid; grid-template: auto minmax(0, 1fr) / minmax(0, 1fr); gap:1rem; min-width:0; min-height:0; }
    .picker-header { margin-inline:-1rem; padding:0 5rem 1rem 1rem; border-bottom:1px solid var(--border); }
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
    this.destroy.onDestroy(() => { this.clearPreview(); });
  }

  readonly submitted = output<void>();
  private readonly upload = inject(StoryUpload);
  private photo?: File;

  protected publish(): void {
    const selection = this.clip() ?? (this.photo && {file:this.photo});
    if (this.busy() || !selection) return;
    this.busy.set(true);
    this.upload.start(selection);
    this.submitted.emit();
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
    this.photoUrl.set('');
    this.video.set(null);
  }
}

@Component({
  selector: 'app-story-picker-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmDialogImports, StoryPickerComponent],
  template: `
    <hlm-dialog [state]="pickerOpen() ? 'open' : 'closed'" (stateChanged)="pickerOpen.set($event === 'open')">
      <hlm-dialog-content *hlmDialogPortal class="story-dialog">
        <app-story-picker (submitted)="pickerOpen.set(false)" />
      </hlm-dialog-content>
    </hlm-dialog>
  `,
  styles: `
    :host { display:contents; }
    .story-dialog {
      width:min(48rem, 100dvw);
      max-width:100dvw;
      height:calc(100dvh - var(--desktop-titlebar-height, 0px));
      grid-template: minmax(0, 1fr) / minmax(0, 1fr);
      border-radius:0;
    }
  `,
})
export class StoryPickerDialog {
  private readonly stories = inject(ActiveStories);
  protected readonly pickerOpen = signal(false);

  constructor() {
    effect(() => {
      if (!this.stories.settled()) this.pickerOpen.set(false);
    });
  }

  private readonly upload = inject(StoryUpload);

  open(): void {
    if (this.upload.label()) this.upload.detailsOpen.set(true);
    else this.pickerOpen.set(true);
  }
}
