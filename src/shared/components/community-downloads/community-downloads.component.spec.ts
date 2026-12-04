import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {CommunityDownloads, type DownloadView, validDownloads} from '@core/services/community-downloads';
import {CommunityDownloadsComponent} from './community-downloads.component';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';

describe('Community downloads', () => {
  const row: DownloadView = {community_id: 'community_' + 'a'.repeat(32), name: 'Sharps', connected: true,
    records: {phase: 'downloading', completed: 12, total: 24},
    media: {phase: 'downloading', completed: 2, total: 8}, ready: false, waiting: false, percent: 50};
  it('shows only file progress and supports keyboard dismissal', async () => {
    const rows = signal<DownloadView[]>([row]);
    const activeCommunity = signal<{community_id: string} | null>({community_id: row.community_id});
    TestBed.configureTestingModule({providers: [
      {provide: CommunityDownloads, useValue: {rows, unavailable: () => false}},
      {provide: PrototypeCoordinator, useValue: {activeCommunity}},
    ]});
    const fixture = TestBed.createComponent(CommunityDownloadsComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const button = root.querySelector('button')!;
    expect(button.getAttribute('aria-label')).toMatch(/2 of 8 files downloaded .*25%/);
    button.click(); await fixture.whenStable();
    expect(root.querySelector('section')!.hidden).toBe(false);
    expect(root.querySelector('section')!.textContent?.replace(/\s+/g, '')).toBe('2of8filesdownloaded25%');
    expect(root.querySelector('[role=progressbar]')!.getAttribute('aria-valuenow')).toBe('25');
    rows.set([{...row, media: {...row.media, total: null}, percent: null}]);
    await fixture.whenStable();
    expect(root.querySelector('[role=progressbar]')!.getAttribute('aria-valuenow')).toBeNull();
    expect(root.querySelector('.spinning')).not.toBeNull();
    rows.set([{...row, media: {phase:'idle',completed:0,total:null}}]);
    await fixture.whenStable();
    expect(root.querySelector('button')!.getAttribute('aria-label')).toMatch(/12 of 24 records synced .*50%/);
    rows.set([{...row, records: {phase: 'complete', completed: 24, total: 24}, percent: null}]);
    await fixture.whenStable();
    expect(root.textContent).not.toContain('You can start chatting');
    expect(root.textContent).not.toContain('Sharps');
    document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
    await fixture.whenStable();
    expect(root.querySelector('section')!.hidden).toBe(true);
    rows.set([{...row, connected: false, waiting: true}]); await fixture.whenStable();
    expect(button.getAttribute('aria-label')).toBe('Waiting for connection');
    expect(root.querySelector('.spinning')).toBeNull();
    activeCommunity.set({community_id: 'community_' + 'b'.repeat(32)});
    await fixture.whenStable();
    expect(root.querySelector('button')).toBeNull();
    activeCommunity.set({community_id: row.community_id});
    await fixture.whenStable();
    expect(root.querySelector('button')).not.toBeNull();
    rows.set([]); await fixture.whenStable();
    expect(root.querySelector('button')).toBeNull();
  });
  it('rejects impossible counts and duplicated community snapshots', () => {
    expect(validDownloads([row])).toBe(true);
    expect(validDownloads([{...row, records: {...row.records, total: 4}}])).toBe(false);
    expect(validDownloads([{...row, media: {...row.media, completed: -1}}])).toBe(false);
    expect(validDownloads([row, row])).toBe(false);
  });
});
