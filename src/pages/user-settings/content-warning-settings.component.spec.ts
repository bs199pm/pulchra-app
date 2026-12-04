import {TestBed} from '@angular/core/testing';
import {Subject} from 'rxjs';
import {ApiService} from '@core/services/api.service';
import {NsfwWarningPreferencesService} from '@core/services/nsfw-warning-preferences.service';
import {ContentWarningSettingsComponent} from './content-warning-settings.component';

const first = `channel05_${'a'.repeat(64)}`;
const saved = `channel05_${'b'.repeat(64)}`;
describe('content warning settings', () => {
  it('groups same-named channels by community and restores only the chosen warning', async () => {
    const api = {sessionToken: () => 'alice', sessionChanged: new Subject<void>(),
      get: vi.fn().mockImplementation(async (path: string) => path.endsWith('/channels') ? {communities: [
        {communityID: 'art', name: 'Art community', channels: [{channelID: first, name: 'Artwork'}]},
        {communityID: 'photos', name: 'Photography community', channels: [{channelID: saved, name: 'Artwork'}]},
      ]} : {disableAll: false, channelIDs: [first, saved]}), put: vi.fn().mockResolvedValue({})};
    TestBed.configureTestingModule({providers: [{provide: ApiService, useValue: api}]});
    const fixture = TestBed.createComponent(ContentWarningSettingsComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const preferences = TestBed.inject(NsfwWarningPreferencesService);
    await vi.waitFor(() => expect(root.querySelectorAll('details')).toHaveLength(2));
    expect(root.querySelectorAll('summary')[0].textContent).toContain('Art community');
    expect(root.querySelectorAll('summary')[1].textContent).toContain('Photography community');
    expect(root.querySelectorAll('details[open]')).toHaveLength(0);
    expect(root.textContent).toContain('Artwork');
    expect(root.textContent).not.toContain('Other channel');
    expect(root.querySelectorAll('hlm-switch')).toHaveLength(1);
    expect(root.querySelectorAll('button[id^="warning-"]')).toHaveLength(2);
    root.querySelector<HTMLElement>('#settings-nsfw-disable-all')!.click();
    await fixture.whenStable();
    expect(preferences.preferences()).toEqual({disableAll: true, channelIDs: [first, saved]});
    root.querySelector<HTMLElement>(`#warning-${saved}`)!.click();
    await fixture.whenStable();
    expect(preferences.preferences()).toEqual({disableAll: true, channelIDs: [first]});
    expect(root.querySelector(`#warning-${saved}`)).toBeNull();
    expect(root.querySelectorAll('details')).toHaveLength(1);
    expect(root.textContent).not.toContain('Photography community');
    root.querySelector<HTMLElement>('#settings-nsfw-disable-all')!.click();
    await fixture.whenStable();
    expect(preferences.skipsWarning(saved)).toBe(false);
    expect(preferences.skipsWarning(first)).toBe(true);
    api.put.mockRejectedValueOnce(new Error('disk full'));
    root.querySelector<HTMLElement>(`#warning-${first}`)!.click();
    await fixture.whenStable();
    expect(preferences.skipsWarning(first)).toBe(true);
    expect(root.querySelector('[role=alert]')?.textContent).toContain('Could not save');
    root.querySelector<HTMLElement>(`#warning-${first}`)!.click();
    await fixture.whenStable();
    expect(preferences.skipsWarning(first)).toBe(false);
    expect(api.put).toHaveBeenLastCalledWith('/users/me/preferences/nsfw-warnings', {disableAll: false, channelIDs: []});
    expect(root.querySelectorAll('button[id^="warning-"]')).toHaveLength(0);
    expect(root.textContent).toContain("No channel exceptions.");
  });

  it('keeps unresolved exceptions available and retries the community lookup', async () => {
    const api = {sessionToken: () => 'alice', sessionChanged: new Subject<void>(),
      get: vi.fn().mockResolvedValueOnce({disableAll: false, channelIDs: [saved]})
        .mockRejectedValueOnce(new Error('unavailable'))
        .mockResolvedValueOnce({communities: [{communityID: 'photos', name: 'Photography community',
          channels: [{channelID: saved, name: 'Photos'}]}]}), put: vi.fn().mockResolvedValue({})};
    TestBed.configureTestingModule({providers: [{provide: ApiService, useValue: api}]});
    const fixture = TestBed.createComponent(ContentWarningSettingsComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    await vi.waitFor(() => expect(root.querySelector('summary')?.textContent).toContain('Unavailable channels (1)'));
    expect(root.textContent).toContain(saved);
    await fixture.componentInstance.loadChannels();
    await fixture.whenStable();
    expect(root.querySelector('summary')?.textContent).toContain('Photography community');
    expect(root.textContent).not.toContain('Unavailable channels');
  });
});
