import {ChangeDetectionStrategy, Component, computed, ElementRef, inject, signal} from '@angular/core';
import {CommunityDownloads} from '@core/services/community-downloads';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
@Component({
  selector: 'community-downloads',
  templateUrl: './community-downloads.component.html',
  styleUrl: './community-downloads.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {'(document:click)': 'outside($event)', '(document:keydown.escape)': 'close()'},
})
export class CommunityDownloadsComponent {
  readonly downloads = inject(CommunityDownloads);
  private readonly prototype = inject(PrototypeCoordinator);
  private readonly element = inject(ElementRef<HTMLElement>);
  readonly expanded = signal(false);
  readonly hovered = signal(false);
  readonly current = computed(() => this.downloads.rows().find(
    row => row.community_id === this.prototype.activeCommunity()?.community_id));
  private readonly syncingRecords = computed(() => this.current()?.records.phase === 'downloading' &&
    this.current()?.media.phase !== 'downloading');
  private readonly progress = computed(() => this.syncingRecords() ? this.current()?.records : this.current()?.media);
  readonly percent = computed(() => {
    const row = this.current();
    if (!row || this.downloads.unavailable()) return null;
    if (row.ready) return 100;
    const progress = this.progress();
    return progress?.total ? Math.floor(100 * progress.completed / progress.total) : null;
  });
  readonly fileCount = computed(() => {
    const media = this.progress();
    if (!media) return '';
    const count = media.total === null ? `${media.completed}` : `${media.completed} of ${media.total}`;
    if (this.syncingRecords()) return `${count} ${(media.total ?? media.completed) === 1 ? 'record' : 'records'} synced`;
    return `${count} ${(media.total ?? media.completed) === 1 ? 'file' : 'files'} downloaded`;
  });
  readonly label = computed(() => {
    const row = this.current();
    if (!row) return 'Community downloads';
    if (this.downloads.unavailable()) return 'Sync status unavailable';
    if (row.waiting) return row.connected ? 'Waiting to retry download' : 'Waiting for connection';
    return `${this.fileCount()}${this.percent() === null ? '' : ` · ${this.percent()}%`}`;
  });
  close(): void { this.expanded.set(false); this.hovered.set(false); }
  outside(event: Event): void {
    if (!this.element.nativeElement.contains(event.target as Node)) this.close();
  }
}
