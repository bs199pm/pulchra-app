import {ChangeDetectionStrategy, Component, computed, input, signal} from '@angular/core';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideChevronLeft, lucideChevronRight} from '@ng-icons/lucide';

@Component({
  selector: 'app-table-pagination',
  imports: [HlmButtonImports, NgIcon],
  providers: [provideIcons({lucideChevronLeft, lucideChevronRight})],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    :host { display:block; flex:none; border:1px solid var(--border); border-top:0; border-radius:0 0 .375rem .375rem; background:color-mix(in srgb,var(--muted) 25%,transparent); }
    nav { display:flex; align-items:center; justify-content:flex-end; gap:.25rem; padding:.35rem .6rem; }
    span { padding:0 .5rem; color:var(--muted-foreground); font-size:.875rem; font-variant-numeric:tabular-nums; white-space:nowrap; }
  `],
  template: `<nav [attr.aria-label]="label()">
    <button hlmBtn variant="ghost" size="icon" type="button" aria-label="Previous page" [disabled]="busy() || current() === 0" (click)="page.set(current() - 1)"><ng-icon name="lucideChevronLeft" aria-hidden="true" /></button>
    <span aria-live="polite">{{total() ? startIndex() + 1 : 0}}&ndash;{{endIndex()}} of {{total()}}</span>
    <button hlmBtn variant="ghost" size="icon" type="button" aria-label="Next page" [disabled]="busy() || endIndex() >= total()" (click)="page.set(current() + 1)"><ng-icon name="lucideChevronRight" aria-hidden="true" /></button>
  </nav>`,
})
export class TablePaginationComponent {
  readonly total = input(0);
  readonly label = input('Table pages');
  readonly busy = input(false);
  protected readonly page = signal(0);
  protected readonly current = computed(() => Math.min(this.page(), Math.max(0, Math.ceil(this.total() / 25) - 1)));
  readonly startIndex = computed(() => this.current() * 25);
  readonly endIndex = computed(() => Math.min(this.startIndex() + 25, this.total()));
}
