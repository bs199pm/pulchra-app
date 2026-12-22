import {Component, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import axe from 'axe-core';
import {MessageRow} from './message-row.component';

const identityCreated = vi.fn();
@Component({selector: 'test-identity', template: 'Private identity'})
class Identity {
  constructor() { identityCreated(); }
}
@Component({imports: [MessageRow, Identity], template: `
  <main>
    <ng-template #avatar><test-identity /></ng-template>
    <ng-template #author><test-identity /></ng-template>
    <div messageRow [avatar]="avatar" [author]="author" [authorKind]="kind()"
      [own]="own()" [grouped]="grouped()" [timestampMs]="timestamp()" [expiresAtMs]="expiry()">
      <span message-state>Pending</span><p>Message body</p><button type="button">Attachment</button>
    </div>
  </main>`})
class Host {
  readonly kind = signal<'user' | 'anonymous' | 'blocked'>('anonymous');
  readonly own = signal(true);
  readonly grouped = signal(false);
  readonly expiry = signal<number | undefined>(undefined);
  readonly timestamp = signal<number | undefined>(new Date(2020, 0, 2, 9, 5).getTime());
}

describe('shared board and inbox message row', () => {
  beforeEach(() => identityCreated.mockClear());

  it('keeps the expiry timer beside the timestamp or in the grouped gutter', async () => {
    const fixture = TestBed.createComponent(Host);
    const root = fixture.nativeElement as HTMLElement;
    fixture.componentInstance.expiry.set(Date.now() + 8 * 3600000);
    await fixture.whenStable();
    expect(root.querySelector('.content-top-row .message-expiry')?.textContent?.trim()).toBe('8h');
    expect(root.querySelector('.content-top-row .message-expiry')?.getAttribute('aria-label')).toContain('Disappears');
    fixture.componentInstance.grouped.set(true);
    fixture.componentInstance.expiry.set(Date.now() + 59 * 60000);
    await fixture.whenStable();
    const timer = root.querySelector<HTMLElement>('.user-pfp .message-expiry')!;
    expect(timer.textContent?.trim()).toBe('59m');
    expect(timer.getAttribute('aria-label')).toContain('Disappears');
    expect(timer.tabIndex).toBe(0);
    expect(root.querySelector('.hover-date')).toBeNull();
    fixture.componentInstance.expiry.set(Date.now() + 30000);
    await fixture.whenStable();
    expect(timer.textContent?.trim()).toBe('<1m');
    fixture.componentInstance.expiry.set(undefined);
    await fixture.whenStable();
    expect(root.querySelector('.message-expiry')).toBeNull();
    expect(root.querySelector('.hover-date')).toBeTruthy();
  });

  it('never instantiates profile templates for anonymous or blocked authors', async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Anonymous');
    expect(root.querySelector('.message-self-label')?.textContent).toBe('You');
    expect(root.textContent).not.toContain('Private identity');
    fixture.componentInstance.kind.set('blocked');
    await fixture.whenStable();
    expect(root.textContent).toContain('Blocked user');
    expect(root.querySelector('.message-self-label')).toBeNull();
    expect(identityCreated).not.toHaveBeenCalled();
    fixture.componentInstance.kind.set('user');
    await fixture.whenStable();
    expect(identityCreated).toHaveBeenCalledTimes(2);
  });

  it('keeps the body and attachments when grouping hides the author and moves the timestamp', async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.content-top-row')?.textContent).toContain('Pending');
    expect(root.querySelector('.message-timestamp [aria-hidden]')?.textContent).toBe(new Date(2020, 0, 2, 9, 5).toLocaleString(undefined, {dateStyle: 'short', timeStyle: 'short'}));
    fixture.componentInstance.grouped.set(true);
    await fixture.whenStable();
    expect(root.querySelector('.content-top-row')).toBeNull();
    expect(root.querySelector('.user-pfp time [aria-hidden]')?.textContent).toBe(new Date(2020, 0, 2, 9, 5).toLocaleTimeString(undefined, {timeStyle: 'short'}));
    expect(root.querySelector('.message-content p')?.textContent).toBe('Message body');
    expect(root.querySelector('.message-content button')?.textContent).toBe('Attachment');
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
  });
});
