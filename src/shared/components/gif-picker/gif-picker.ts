import {ChangeDetectionStrategy, Component, DestroyRef, Injectable, computed, effect, inject, output, signal} from '@angular/core';
import {centralHost} from '@core/runtime/central-host.mjs';
import {isKlipyMedia} from '@core/utils/gif-links';
import {subscribeFrames} from '@core/runtime/client.mjs';
import {centralConnectionRevision} from '@core/services/standard-library-bridge';

type Page = Awaited<ReturnType<ReturnType<typeof centralHost>['gifs']['browse']>>;

function field(value: unknown, key: string): unknown {
  return value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;
}

function rows(delivery: unknown): unknown[] {
  const data = field(delivery, 'data');
  const entries = Array.isArray(data) ? data : field(data, 'data') ?? field(data, 'categories');
  if (!Array.isArray(entries)) throw Error('Invalid GIF response');
  return entries;
}

// Choose only provider-supplied renditions. Keep an unavailable slot for
// unsupported rows so duplicates and subsequent positions remain intact.
function presentation(row: unknown) {
  const file = field(row, 'file');
  const rendition = (size: string) => field(field(field(file, size), 'gif'), 'url');
  const url = ['md','sm','hd','xs'].map(rendition).find(isKlipyMedia);
  const preview = ['xs','sm'].map(rendition).find(isKlipyMedia) ?? url;
  const title = field(row, 'title');
  return {url, preview, title: typeof title === 'string' && title ? title : 'GIF'};
}

@Injectable({providedIn:'root'})
export class GifDiscovery {
  readonly enabled = signal(false);
  private readonly session = signal<object | undefined>(undefined);

  constructor() {
    inject(DestroyRef).onDestroy(subscribeFrames(frame => {
      if (frame.event === 'session-unavailable') this.session.set(undefined);
      if (frame.event === 'account-state') {
        this.session.set(frame.state.phase === 'authenticated' ? frame.state : undefined);
      }
    }));
    effect(cleanup => {
      centralConnectionRevision();
      this.enabled.set(false);
      if (this.session() === undefined) return;
      const controller = new AbortController();
      cleanup(() => controller.abort());
      void this.browse('status', '', controller.signal).then(page => {
        if (!controller.signal.aborted) this.enabled.set(page.enabled);
      }).catch(() => {}); // Older hosts have no GIF endpoint.
    });
  }

  async browse(operation: string, query: string, signal: AbortSignal): Promise<Page> {
    return centralHost().gifs.browse({operation,query},{signal});
  }
}

@Component({
  selector:'gif-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template:`
    <input type="search" aria-label="Search KLIPY" placeholder="Search KLIPY" maxlength="64"
      [value]="query()" (input)="query.set($any($event.target).value)" />
    <div class="categories">
      <button type="button" (click)="query.set('')">Trending</button>
      @for (name of categories(); track $index) {
        <button type="button" (click)="query.set(name)">{{ name }}</button>
      }
    </div>
    @if (notice()) { <p role="status">{{ notice() }}</p> }
    <div class="results">
      @for (item of results(); track $index) {
        @if (item.url && item.preview) {
          <button type="button" (click)="selected.emit(item.url)" [attr.aria-label]="'Insert ' + item.title">
            <img [src]="item.preview" [alt]="item.title" referrerpolicy="no-referrer" />
          </button>
        } @else {
          <button type="button" disabled>GIF unavailable</button>
        }
      }
    </div>
    <small>Powered by KLIPY</small>
  `,
  styles:`
    :host {display:grid;gap:.6rem;padding:.75rem;background:var(--popover);color:var(--popover-foreground)}
    input,.categories button {background:var(--muted);padding:.45rem .65rem;border-radius:.5rem}
    .categories {display:flex;gap:.25rem;overflow:auto;white-space:nowrap}
    .results {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.3rem;max-height:min(45vh,320px);overflow:auto}
    .results button {height:100px;background:var(--muted);border-radius:.45rem;overflow:hidden}
    button:hover {background:var(--accent)}
    img {width:100%;height:100%;object-fit:contain}
    small {text-align:end;color:var(--muted-foreground)}
  `
})
export class GifPicker {
  readonly selected = output<string>();
  readonly query = signal('');
  readonly categories = signal<string[]>([]);
  private readonly delivery = signal<Page['delivery']>(null);
  readonly results = computed(() => {
    const page = this.delivery();
    return page === null ? [] : rows(page).map(presentation);
  });
  readonly notice = signal('');
  private readonly discovery = inject(GifDiscovery);

  constructor() {
    const controller = new AbortController();
    inject(DestroyRef).onDestroy(() => controller.abort());
    void this.discovery.browse('categories','',controller.signal)
      .then(page => {
        if (!page.enabled || controller.signal.aborted) return;
        this.categories.set(rows(page.delivery).map(row => field(row,'category') ?? field(row,'name'))
          .filter((name): name is string => typeof name === 'string' && !!name));
      }).catch(() => {});
    effect(cleanup => {
      const query = this.query().trim();
      const request = new AbortController();
      this.delivery.set(null);
      this.notice.set('Loading GIFs...');
      const timer = setTimeout(() => void this.load(query, request.signal), query ? 300 : 0);
      cleanup(() => {
        clearTimeout(timer);
        request.abort();
      });
    });
  }

  private async load(query:string, signal:AbortSignal) {
    try {
      const page = await this.discovery.browse(query ? 'search' : 'trending', query, signal);
      signal.throwIfAborted();
      if (!page.enabled) {this.discovery.enabled.set(false); return;}
      this.notice.set(rows(page.delivery).length ? '' : 'No GIFs found.');
      this.delivery.set(page.delivery);
    } catch {
      if (!signal.aborted) {
        this.notice.set('GIFs are temporarily unavailable.');
      }
    }
  }
}
