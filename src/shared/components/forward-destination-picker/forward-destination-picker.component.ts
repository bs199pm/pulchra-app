import {ChangeDetectionStrategy, Component, computed, input, model, signal, viewChild, ElementRef} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideSearch, lucideCheck, lucideX, lucideUsersRound, lucideHash, lucideChevronDown} from '@ng-icons/lucide';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {ChannelName} from '../channel-name/channel-name.component';
import {UserDisplayComponent} from '../user-display/user-display';
import {CdkOverlayOrigin, CdkConnectedOverlay} from '@angular/cdk/overlay';
import {DestinationChannelIcon} from './destination-channel-icon';

export interface ForwardDestination {
  id: string;
  name: string;
  subtitle: string;
  keywords?: string;
  communityChannel?: boolean;
  communityID?: string;
  userID?: string;
}

let nextPickerID = 0;
@Component({
  selector: 'forward-destination-picker',
  imports: [NgIcon, HlmButtonImports, HlmInputImports, ChannelName, UserDisplayComponent, CdkOverlayOrigin, CdkConnectedOverlay, DestinationChannelIcon],
  providers: [provideIcons({lucideSearch, lucideCheck, lucideX, lucideUsersRound, lucideHash, lucideChevronDown})],
  templateUrl: './forward-destination-picker.component.html',
  styleUrl: './forward-destination-picker.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ForwardDestinationPickerComponent {
  readonly destinations = input<readonly ForwardDestination[]>([]);
  readonly disabled = input(false);
  readonly loading = input(false);
  readonly placeholder = input('Search names or usernames');
  readonly selection = model('');
  readonly query = signal('');
  readonly expanded = signal(false);
  readonly positions = [{originX:'start' as const, originY:'bottom' as const, overlayX:'start' as const, overlayY:'top' as const, offsetY:4},
    {originX:'start' as const, originY:'top' as const, overlayX:'start' as const, overlayY:'bottom' as const, offsetY:-4}];
  closeOnKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.close(); }
    if (event.key === 'Tab') this.close();
  }
  readonly trigger = viewChild<ElementRef<HTMLButtonElement>>('trigger');
  open(): void { if (!this.disabled()) { this.query.set(''); this.activeIndex.set(-1); this.expanded.set(true); } }
  toggle(): void { if (this.expanded()) this.close(); else this.open(); }
  close(): void { this.expanded.set(false); this.trigger()?.nativeElement.focus(); }
  focusSearch(): void { requestAnimationFrame(() => this.search()?.nativeElement.focus()); }
  outsideClick(event: MouseEvent): void {
    if (!this.trigger()?.nativeElement.contains(event.target as Node)) this.expanded.set(false);
  }
  readonly activeIndex = signal(-1);
  readonly search = viewChild<ElementRef<HTMLInputElement>>('search');
  readonly listID = `forward-destinations-${++nextPickerID}`;
  readonly searchTerms = computed(() => this.query().trim().replace(/^[#@]/u, '').toLocaleLowerCase().split(/\s+/u).filter(Boolean));
  readonly resultsOpen = computed(() => this.expanded());
  readonly selected = computed(() => this.destinations().find(item => item.id === this.selection()));
  readonly matches = computed(() => {
    const terms = this.searchTerms();
    if (!terms.length) return this.destinations();
    return this.destinations().filter(item => terms.every(term =>
      `${item.name} ${item.keywords ?? ''}`.toLocaleLowerCase().includes(term)));
  });
  readonly results = computed(() => this.matches().slice(0, 12));
  readonly activeID = computed(() => this.resultsOpen() && this.results()[this.activeIndex()]
    ? `${this.listID}-${this.activeIndex()}` : null);

  changeQuery(value: string): void {
    this.query.set(value); this.activeIndex.set(-1); this.expanded.set(true);
  }
  choose(destination: ForwardDestination): void {
    if (this.disabled()) return;
    this.selection.set(destination.id); this.activeIndex.set(-1); this.close();
  }
  clear(): void { this.changeQuery(''); this.search()?.nativeElement.focus(); }
  keydown(event: KeyboardEvent): void {
    if (this.disabled()) return;
    if (event.key === 'Escape' && this.expanded()) { event.preventDefault(); event.stopPropagation(); this.close(); return; }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); this.expanded.set(true);
      const length = this.results().length;
      if (length) this.activeIndex.set(this.activeIndex() < 0
        ? (event.key === 'ArrowDown' ? 0 : length - 1)
        : (this.activeIndex() + (event.key === 'ArrowDown' ? 1 : -1) + length) % length);
      requestAnimationFrame(() => this.search()?.nativeElement.ownerDocument.getElementById(this.activeID() ?? '')?.scrollIntoView({block: 'nearest'}));
    } else if (event.key === 'Enter' && this.expanded()) {
      event.preventDefault();
      const destination = this.results()[this.activeIndex()] ?? (this.results().length === 1 ? this.results()[0] : undefined);
      if (destination) this.choose(destination);
    }
  }
}
