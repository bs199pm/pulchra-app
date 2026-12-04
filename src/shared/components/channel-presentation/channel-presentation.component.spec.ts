import {Component, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {ChannelService} from '@core/services/channel.service';
import {ChannelNameComponent} from '../channel-name/channel-name';
import {ChannelPresentation} from './channel-presentation.component';

@Component({imports: [ChannelPresentation], template: `
  <div channelPresentation name="General" description="Discussion" [nsfw]="true">
    <img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" alt="Channel icon">
  </div>`})
class ProjectedIconHost {}

describe('shared channel presentation', () => {
  it('preserves projected icons, title, description and NSFW label', async () => {
    const fixture = TestBed.createComponent(ProjectedIconHost);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.channel-icon img')?.getAttribute('alt')).toBe('Channel icon');
    expect(root.querySelector('.channel-title')?.textContent).toBe('General');
    expect(root.querySelector('.channel-info p')?.textContent).toBe('Discussion');
    expect(root.querySelector('.nsfw-tag')?.textContent).toBe('NSFW');
  });

  it('updates unread labels and notch geometry, with mentions taking precedence', async () => {
    const fixture = TestBed.createComponent(ChannelPresentation);
    fixture.componentRef.setInput('notchBadge', true);
    const root = fixture.nativeElement as HTMLElement;
    for (const [count, label, width] of [[1, '1', '18px'], [24, '24', '22px'], [101, '99+', '28px']] as const) {
      fixture.componentRef.setInput('unreadCount', count);
      await fixture.whenStable();
      expect(root.querySelector('.unread-count')?.textContent).toBe(label);
      expect(root.querySelector<HTMLElement>('.channel-icon-container')?.style.getPropertyValue('--badge-width')).toBe(width);
      expect(root.querySelector('.channel-icon--notched')).not.toBeNull();
    }
    fixture.componentRef.setInput('mentioned', true);
    await fixture.whenStable();
    expect(root.querySelector('.mentioned')?.getAttribute('aria-label')).toBe('Mentioned in this channel');
    expect(root.querySelector('.unread-count')).toBeNull();
    fixture.componentRef.setInput('mentioned', false);
    fixture.componentRef.setInput('unreadCount', 0);
    await fixture.whenStable();
    expect(root.querySelector('.unread-count, .mentioned, .channel-icon--notched')).toBeNull();
  });

  it('keeps board compact/read modes and allows hiding the description', async () => {
    const fixture = TestBed.createComponent(ChannelPresentation);
    fixture.componentRef.setInput('description', 'A long description');
    fixture.componentRef.setInput('compact', true);
    fixture.componentRef.setInput('read', true);
    fixture.componentRef.setInput('unreadCount', 2);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.classList.contains('channel-presentation-compact')).toBe(true);
    expect(root.querySelector('.channel-title-read')).not.toBeNull();
    expect(root.querySelector('.channel-icon--notched')).toBeNull();
    expect(root.querySelector<HTMLElement>('.channel-icon-container')?.style.getPropertyValue('--badge-width')).toBe('');
    fixture.componentRef.setInput('showDescription', false);
    await fixture.whenStable();
    expect(root.querySelector('.channel-info p')).toBeNull();
  });

  it('updates personal channel metadata and respects unread visibility without hiding mentions', async () => {
    const metadata = signal({name: 'Personal', description: '', nsfw: false, anonymousMode: false});
    const count = signal(5);
    TestBed.configureTestingModule({providers: [{provide: ChannelService, useValue: {
      getChannelByID: () => metadata(), unreadCountForChannel: () => count(),
    }}]});
    const fixture = TestBed.createComponent(ChannelNameComponent);
    fixture.componentRef.setInput('channelID', '12345678-1234-4123-8123-123456789012');
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.channel-title')?.textContent).toBe('Personal');
    expect(root.querySelector('.unread-count')?.textContent).toBe('5');
    metadata.set({name: 'Renamed', description: 'Updated', nsfw: true, anonymousMode: true});
    count.set(12);
    await fixture.whenStable();
    expect(root.querySelector('.channel-title')?.textContent).toBe('Renamed');
    expect(root.querySelector('.nsfw-tag')).not.toBeNull();
    expect(root.querySelector('.anonymous-tag')?.textContent).toBe('ANON');
    expect(root.querySelector('.unread-count')?.textContent).toBe('12');
    fixture.componentRef.setInput('showUnreadCount', false);
    await fixture.whenStable();
    expect(root.querySelector('.unread-count')).toBeNull();
    fixture.componentRef.setInput('mentioned', true);
    await fixture.whenStable();
    expect(root.querySelector('.mentioned')?.textContent).toBe('@');
    fixture.componentRef.setInput('channelID', undefined);
    fixture.componentRef.setInput('mentioned', false);
    await fixture.whenStable();
    expect(root.querySelector('.channel-title')?.textContent).toBe('');
    expect(root.querySelector('.unread-count, .mentioned')).toBeNull();
  });
});
