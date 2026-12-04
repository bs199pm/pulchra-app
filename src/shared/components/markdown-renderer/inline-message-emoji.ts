import {ChangeDetectionStrategy, Component, computed, input, signal} from '@angular/core';
import {Skeleton} from '../skeleton/skeleton';

@Component({
  selector: 'inline-message-emoji',
  imports: [Skeleton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {'[attr.title]': 'label()'},
  template: `
    @if (!ready()) {<app-skeleton [animated]="!failed()" />}
    <img class="markdown-emoji" [attr.data-emoji-slug]="slug()" [attr.src]="source() || null"
      [alt]="label()" draggable="false" [style.visibility]="ready() ? 'visible' : 'hidden'"
      (load)="loaded($event)" (error)="failedSource.set(source())" />
  `,
  styles: `
    :host {position:relative; display:inline-block; width:1.25em; height:1.25em; vertical-align:-0.25em;}
    app-skeleton, img {position:absolute; inset:0; width:100%; height:100%;}
    app-skeleton {--skeleton-radius:.2em;}
    img {object-fit:contain;}
  `,
})
export class InlineMessageEmoji {
  readonly slug = input('');
  readonly label = input('');
  readonly resolve = input<() => string | undefined>(() => undefined);
  readonly source = computed(() => this.resolve()() ?? '');
  private readonly loadedSource = signal<string | null>(null);
  readonly failedSource = signal<string | null>(null);
  readonly ready = computed(() => !!this.source() && this.loadedSource() === this.source());
  readonly failed = computed(() => this.failedSource() === this.source());

  async loaded(event: Event): Promise<void> {
    const image = event.target as HTMLImageElement;
    const source = this.source();
    try {
      await image.decode();
      if (source === this.source() && image.naturalWidth > 0) this.loadedSource.set(source);
    } catch {
      if (source === this.source()) this.failedSource.set(source);
    }
  }
}
