import {TestBed} from '@angular/core/testing';
import {Subject} from 'rxjs';
import {COMMUNITY_CATALOG_HOST} from '@core/services/sdk-prototype-client';
import {ApiService} from '@core/services/api.service';
import {NsfwWarningPreferencesService} from '@core/services/nsfw-warning-preferences.service';
import {ContentWarningSettingsComponent} from './content-warning-settings.component';

const first = `scope_${'a'.repeat(52)}`;
const saved = `scope_${'b'.repeat(51)}a`;
describe('content warning settings', () => {
  it('removes saved exceptions after the last community is gone and preserves the global setting', async () => {
    const api = {sessionToken: () => 'alice', sessionChanged: new Subject<void>(),
      get: vi.fn().mockResolvedValue({disableAll:true, channelIDs:[first, saved]}), put: vi.fn().mockResolvedValue({})};
    const host = {community:{list:async () => ({communities:[]})}};
    TestBed.configureTestingModule({providers:[{provide:ApiService, useValue:api}, {provide:COMMUNITY_CATALOG_HOST,useValue:()=>host}]});
    const fixture = TestBed.createComponent(ContentWarningSettingsComponent);
    await fixture.whenStable();
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    expect(api.put).toHaveBeenCalledExactlyOnceWith('/users/me/preferences/nsfw-warnings',{disableAll:true,channelIDs:[]});
    expect(fixture.nativeElement.textContent).toContain('No channel exceptions.');
  });

  it('retains channels awaiting keys on later pages while cleaning up departed communities', async () => {
    const api = {sessionToken: () => 'alice', sessionChanged: new Subject<void>(),
      get: vi.fn().mockResolvedValue({disableAll:false, channelIDs:[first, saved]}), put: vi.fn().mockResolvedValue({})};
    const host = {community:{list:async () => ({communities:[{scopeId:'photos', kind:'community', status:'accepted', name:'Photos'}]})},
      channel:{list:async ({after}:{after:number}) => after === 0 ? {channels:[],next:1,hasMore:true}
        : {channels:[{scopeId:saved,keyStatus:'pending'}],hasMore:false}}};
    TestBed.configureTestingModule({providers:[{provide:ApiService, useValue:api}, {provide:COMMUNITY_CATALOG_HOST,useValue:()=>host}]});
    const fixture = TestBed.createComponent(ContentWarningSettingsComponent);
    await fixture.whenStable();
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    expect(api.put).toHaveBeenCalledExactlyOnceWith('/users/me/preferences/nsfw-warnings',{disableAll:false,channelIDs:[saved]});
    expect(fixture.nativeElement.textContent).not.toContain(first);
    expect(fixture.nativeElement.textContent).toContain(saved);
  });

  it('groups same-named channels by community and restores only the chosen warning', async () => {
    const api = {sessionToken: () => 'alice', sessionChanged: new Subject<void>(),
      get: vi.fn().mockResolvedValue({disableAll: false, channelIDs: [first, saved]}), put: vi.fn().mockResolvedValue({})};
    const image = 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA';
    const host = {file: {
      download: vi.fn(async () => ({availableLocally:true})),
      content: vi.fn(async () => ({mimeType:'image/webp',contentBase64:image.split(',')[1]})),
    }, community: {appearance: async (id:string) => ({details:{avatarFileId:id === 'art' ? 'art-avatar' : null}}), list: async () => ({communities:['art','blocked','photos'].map(id => ({
      scopeId:id, kind:'community', status:'accepted', name:id === 'art' ? 'Art community' : 'Photography community'
    }))})}, channel: {list: async ({parentScopeId,after}: {parentScopeId:string;after:number}) => {
      if (parentScopeId === 'blocked') throw Object.assign(new Error('Access denied'), {status:403});
      if (parentScopeId === 'photos' && after === 0) return {channels:[],next:1,hasMore:true};
      return {channels:[{scopeId:parentScopeId === 'art' ? first : saved, keyStatus:'available',name:'Artwork',iconStillFileId:parentScopeId === 'art' ? 'art-channel' : null}],hasMore:false};
    }}};
    TestBed.configureTestingModule({providers: [{provide: ApiService, useValue: api},{provide:COMMUNITY_CATALOG_HOST,useValue:()=>host}]});
    const fixture = TestBed.createComponent(ContentWarningSettingsComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const preferences = TestBed.inject(NsfwWarningPreferencesService);
    await vi.waitFor(() => expect(root.querySelectorAll('details')).toHaveLength(2));
    expect(api.get.mock.calls).toEqual([['/users/me/preferences/nsfw-warnings']]);
    expect(root.querySelectorAll('summary')[0].textContent).toContain('Art community');
    expect(root.querySelectorAll('summary')[1].textContent).toContain('Photography community');
    expect(root.querySelectorAll('details[open]')).toHaveLength(0);
    const art = root.querySelector('details')!;
    art.querySelector('summary')!.click();
    await vi.waitFor(() => {
      expect(art.querySelector('summary img')?.getAttribute('src')).toBe(image);
      expect(art.querySelector('.mt-4 img')?.getAttribute('src')).toBe(image);
    });
    expect(host.file.content).toHaveBeenCalledWith('art-avatar');
    expect(host.file.content).toHaveBeenCalledWith('art-channel');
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

  it('can restore a warning when its community rejects the channel lookup', async () => {
    const api = {sessionToken: () => 'alice', sessionChanged: new Subject<void>(),
      get: vi.fn().mockResolvedValue({disableAll:false, channelIDs:[saved]}), put: vi.fn().mockResolvedValue({})};
    const host = {community:{list:async () => ({communities:[{scopeId:'photos', kind:'community', status:'accepted', name:'Photos'}]})},
      channel:{list:vi.fn().mockRejectedValue(Object.assign(new Error('Access denied'), {status:403}))}};
    TestBed.configureTestingModule({providers:[{provide:ApiService, useValue:api}, {provide:COMMUNITY_CATALOG_HOST,useValue:()=>host}]});
    const fixture = TestBed.createComponent(ContentWarningSettingsComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    await vi.waitFor(() => expect(root.querySelector('details')).toBeTruthy());
    const details = root.querySelector('details')!;
    expect(details.textContent).toContain('Unavailable channels (1)');
    expect(api.put).not.toHaveBeenCalled();
    details.open = true;
    details.querySelector('button')!.click();
    await fixture.whenStable();
    expect(api.put).toHaveBeenCalledWith('/users/me/preferences/nsfw-warnings',{disableAll:false,channelIDs:[]});
    expect(root.textContent).toContain('No channel exceptions.');
  });

  it('keeps unresolved exceptions available and retries the community lookup', async () => {
    const api = {sessionToken: () => 'alice', sessionChanged: new Subject<void>(),
      get: vi.fn().mockResolvedValue({disableAll: false, channelIDs: [saved]}), put: vi.fn().mockResolvedValue({})};
    const host = {community:{list:vi.fn().mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue({
      communities:[{scopeId:'photos',kind:'community',status:'accepted',name:'Photography community'}]
    })},channel:{list:async () => ({channels:[{scopeId:saved,keyStatus:'available',name:'Photos'}],hasMore:false})}};
    TestBed.configureTestingModule({providers: [{provide: ApiService, useValue: api},{provide:COMMUNITY_CATALOG_HOST,useValue:()=>host}]});
    const fixture = TestBed.createComponent(ContentWarningSettingsComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    await vi.waitFor(() => expect(root.querySelector('summary')?.textContent).toContain('Unavailable channels (1)'));
    expect(root.textContent).toContain(saved);
    await vi.waitFor(() => expect(host.community.list).toHaveBeenCalledTimes(2), {timeout:5000});
    await fixture.whenStable();
    expect(root.querySelector('summary')?.textContent).toContain('Photography community');
    expect(root.textContent).not.toContain('Unavailable channels');
  });
});
