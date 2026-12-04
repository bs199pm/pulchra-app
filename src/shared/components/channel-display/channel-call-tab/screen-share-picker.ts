import {ChangeDetectionStrategy, Component, Injectable, inject, signal, computed} from '@angular/core';
import {BrnDialogRef, injectBrnDialogContext} from '@spartan-ng/brain/dialog';
import {HlmDialogImports, HlmDialogService} from '@spartan-ng/helm/dialog';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {firstValueFrom} from 'rxjs';
import type {ScreenShareSources} from '@core/interfaces/desktop';
import {reportError} from '@core/services/report-error';

@Component({
  selector: 'screen-share-picker',
  imports: [HlmDialogImports, HlmButtonImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <hlm-dialog-header>
      <h2 hlmDialogTitle>Share your screen</h2>
      <p hlmDialogDescription>Choose a screen or window to share with the call.</p>
    </hlm-dialog-header>
    <div class="source-tabs" aria-label="Source type">
      <button hlmBtn type="button" [variant]="kind() === 'screen' ? 'secondary' : 'ghost'" [attr.aria-pressed]="kind() === 'screen'" (click)="changeKind('screen')">Screens</button>
      <button hlmBtn type="button" [variant]="kind() === 'window' ? 'secondary' : 'ghost'" [attr.aria-pressed]="kind() === 'window'" (click)="changeKind('window')">Windows</button>
    </div>
    <div class="source-grid" role="group" aria-label="Available sources">
      @for (source of visible(); track source.id) {
        <button type="button" class="source-card" [class.selected]="selected() === source.id" [attr.aria-pressed]="selected() === source.id" [title]="source.name" (click)="selected.set(source.id)">
          <span class="source-preview">
            @if (source.thumbnail) { <img [src]="source.thumbnail" [alt]="source.name + ' preview'" /> }
            @else { <span>Preview unavailable</span> }
          </span>
          <span class="source-name">{{ source.name }}</span>
        </button>
      } @empty { <p class="source-empty">No {{ kind() === 'screen' ? 'screens' : 'windows' }} available.</p> }
    </div>
    <hlm-dialog-footer>
      <button hlmBtn type="button" variant="outline" (click)="dialog.close(null)">Cancel</button>
      <button hlmBtn type="button" [disabled]="!selected()" (click)="dialog.close(selected())">Share</button>
    </hlm-dialog-footer>
  `,
  styles: `
    :host { display: grid; gap: 1rem; min-width: 0; }
    .source-tabs { display: flex; gap: .25rem; border-bottom: 1px solid var(--border); padding-bottom: .5rem; }
    .source-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem; max-height: 50vh; min-height: 12rem; overflow-y: auto; padding: .25rem; align-content: start; }
    .source-card { min-width: 0; border: 2px solid var(--border); border-radius: var(--radius); padding: .5rem; background: var(--card); color: var(--foreground); text-align: left; cursor: pointer; }
    .source-card:hover { background: var(--accent); }
    .source-card.selected, .source-card:focus-visible { border-color: var(--primary); outline: 2px solid var(--primary); outline-offset: 2px; }
    .source-preview { display: flex; align-items: center; justify-content: center; aspect-ratio: 16 / 9; border-radius: .35rem; overflow: hidden; background: var(--background); color: var(--muted-foreground); font-size: .85rem; }
    .source-preview img { width: 100%; height: 100%; object-fit: contain; }
    .source-name { display: block; margin-top: .5rem; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: .875rem; font-weight: 500; }
    .source-empty { color: var(--muted-foreground); grid-column: 1 / -1; }
    @media (max-width: 480px) { .source-grid { grid-template-columns: 1fr; } }
  `,
})
export class ScreenSharePicker {
  readonly data = injectBrnDialogContext<ScreenShareSources>();
  readonly dialog = inject<BrnDialogRef<string | null>>(BrnDialogRef);
  readonly kind = signal<'screen' | 'window'>(this.data.sources.some(source => source.kind === 'screen') ? 'screen' : 'window');
  readonly selected = signal<string | null>(null);
  readonly visible = computed(() => this.data.sources.filter(source => source.kind === this.kind()));
  changeKind(kind: 'screen' | 'window'): void { this.kind.set(kind); this.selected.set(null); }
}

@Injectable({providedIn: 'root'})
export class ScreenSharePickerService {
  private readonly dialogs = inject(HlmDialogService);
  private stopIndicator: (() => void) | undefined;
  stop(): void { this.stopIndicator?.(); this.stopIndicator = undefined; }
  async capture(constraints: DisplayMediaStreamOptions): Promise<MediaStream> {
    const api = window.pulchraDesktop?.screenShare;
    if (!api) return navigator.mediaDevices.getDisplayMedia(constraints);
    let requestId: string | undefined;
    let dialog: BrnDialogRef<string | null> | undefined;
    const stop = api.onSources(data => {
      requestId = data.requestId;
      dialog = this.dialogs.open<string | null, ScreenShareSources>(ScreenSharePicker, {
        context: data, contentClass: 'w-[min(44rem,calc(100vw-2rem))] max-w-none sm:max-w-none',
        closeOnOutsidePointerEvents: false,
      });
      void firstValueFrom(dialog.closed$, {defaultValue: null})
        .then(source => api.select(data.requestId, source ?? null))
        .catch(error => reportError(error, 'call.screen-share-picker'));
    });
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia(constraints);
      if (requestId) {
        const id = requestId;
        const indicator = (active: boolean) => { void api.indicator(id, active).catch(error => reportError(error, 'call.screen-share-indicator')); };
        this.stopIndicator = () => indicator(false);
        indicator(true);
        stream.getVideoTracks()[0]?.addEventListener('ended', () => indicator(false), {once: true});
      }
      return stream;
    }
    finally { stop(); dialog?.forceClose(null); }
  }
}
