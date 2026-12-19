import {TestBed} from '@angular/core/testing';
import {signal} from '@angular/core';
import {provideRouter} from '@angular/router';
import {UserService} from '@core/services/user.service';
import {PresenceService} from '@core/services/presence.service';
import {AccountPresenceService} from '@core/services/account-presence.service';
import {BlockService} from '@core/services/block.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {ApiService} from '@core/services/api.service';
import {COMMUNITY_CATALOG_HOST} from '@core/services/sdk-prototype-client';
import {missingStandardLibraryIntegration} from '@core/services/standard-library-bridge';
import axe from 'axe-core';
import {ForwardDestinationPickerComponent} from './forward-destination-picker.component';

describe('forward destination search', () => {
  it('renders the styled user name under the avatar without a direct message caption', async () => {
    const user = {userID:'pid_'+'a'.repeat(52), displayName:'Rubie', username:'rubie', displayNameStyle:{
      effect:'gradient', type:'horizontal', colorStop1:'#123456', colorStop2:'#abcdef', animationSpeed:8, letterSpacing:0,
    }};
    TestBed.configureTestingModule({providers:[provideRouter([]),
      {provide:UserService,useValue:{myUser:()=>null,getUserByID:()=>user}},
      {provide:PresenceService,useValue:{statusForUser:()=> 'online'}},
      {provide:AccountPresenceService,useValue:{}},
      {provide:BlockService,useValue:{isInteractionBlocked:()=>false}},
    ]});
    const fixture = TestBed.createComponent(ForwardDestinationPickerComponent);
    fixture.componentRef.setInput('grid', true);
    fixture.componentRef.setInput('destinations', [{id:'dm',userID:user.userID,name:user.displayName,subtitle:'Direct message'}]);
    await fixture.whenStable();
    const tile = fixture.nativeElement.querySelector('.destination-tile');
    expect(tile.querySelector('.pfp')).not.toBeNull();
    const name = tile.querySelector('.display-name--styled .display-name-fill');
    expect(name.textContent).toBe('Rubie');
    expect(tile.textContent).not.toContain('Direct message');
    name.click();
    expect(fixture.componentInstance.selection()).toBe('dm');
    fixture.destroy();
  });

  it('opens and selects post destinations without triggering the unavailable feature banner', async () => {
    const file = {
      download: vi.fn(async () => ({availableLocally:true})),
      content: vi.fn(async () => ({mimeType:'image/webp',contentBase64:'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA'})),
    };
    TestBed.configureTestingModule({providers:[
      {provide:ApiService, useValue:{sessionToken:()=> 'session'}},
      {provide:COMMUNITY_CATALOG_HOST, useValue:()=>({file})},
    ]});
    const fixture = TestBed.createComponent(ForwardDestinationPickerComponent);
    const community = {communityID:'scope_art', communityChannel:true, subtitle:'Art', communityAvatarUrl:'data:image/webp;base64,AAAA'};
    fixture.componentRef.setInput('grid', true);
    fixture.componentRef.setInput('destinations', [
      {...community, id:'community_scope_art/scope_general', name:'General'},
      {...community, id:'community_scope_art/scope_gallery', name:'Gallery', iconFileID:'still'},
    ]);
    await fixture.whenStable();
    expect(missingStandardLibraryIntegration()).toBeNull();
    const options = document.querySelectorAll<HTMLButtonElement>('.destination-tile');
    expect(options).toHaveLength(2);
    expect(options[1].querySelector('.tile-community span')?.textContent).toBe('Art');
    expect(options[1].querySelector('.tile-community community-avatar img')?.getAttribute('src')).toBe(community.communityAvatarUrl);
    expect(options[1].querySelector('destination-channel-icon + span')?.textContent).toBe('Gallery');
    expect(options[0].querySelector('destination-channel-icon ng-icon')).not.toBeNull();
    expect(options[1].querySelector('destination-channel-icon img')).not.toBeNull();
    expect(file.download.mock.calls).toEqual([['still']]);
    options[1].click();
    await fixture.whenStable();
    expect(options[1].getAttribute('aria-pressed')).toBe('true');
    expect(fixture.componentInstance.selection()).toBe('community_scope_art/scope_gallery');
    expect(missingStandardLibraryIntegration()).toBeNull();
    fixture.destroy();
  });
  it('fills the initial grid with skeletons but leaves unused search slots blank', async () => {
    const fixture = TestBed.createComponent(ForwardDestinationPickerComponent);
    fixture.componentRef.setInput('grid', true);
    fixture.componentRef.setInput('loading', true);
    const root: HTMLElement = fixture.nativeElement;
    const skeletons = () => root.querySelectorAll('.destination-skeleton[aria-hidden="true"]');
    await fixture.whenStable();
    expect(skeletons()).toHaveLength(9);
    expect(skeletons()[0].querySelectorAll('app-skeleton[data-shape="circle"]')).toHaveLength(1);
    expect(skeletons()[0].querySelectorAll('app-skeleton[data-shape="text"]')).toHaveLength(2);
    fixture.componentRef.setInput('destinations', [{id:'1', name:'Chat', subtitle:'Group DM'}]);
    await fixture.whenStable();
    expect(skeletons()).toHaveLength(8);
    fixture.componentInstance.changeQuery('Chat');
    await fixture.whenStable();
    expect(root.querySelectorAll('.destination-tile')).toHaveLength(1);
    expect(skeletons()).toHaveLength(0);
    fixture.componentInstance.changeQuery('missing');
    await fixture.whenStable();
    expect(skeletons()).toHaveLength(0);
    fixture.componentRef.setInput('loading', false);
    fixture.componentInstance.clear();
    await fixture.whenStable();
    expect(skeletons()).toHaveLength(0);
    fixture.destroy();
  });
  it('shows nine tiles and searches beyond them as the user types', async () => {
    const fixture = TestBed.createComponent(ForwardDestinationPickerComponent);
    fixture.componentRef.setInput('grid', true);
    fixture.componentRef.setInput('destinations', Array.from({length: 15}, (_, i) =>
      ({id:String(i), name:`Chat ${i}`, subtitle:'Group DM'})));
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    const search = root.querySelector('input')!;
    expect(root.querySelectorAll('.destination-tile')).toHaveLength(9);
    search.value = 'Chat 14';
    search.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    const tiles = root.querySelectorAll<HTMLButtonElement>('.destination-tile');
    expect(tiles).toHaveLength(1);
    tiles[0].click();
    expect(fixture.componentInstance.selection()).toBe('14');
    search.value = 'nothing';
    search.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(fixture.componentInstance.selection()).toBe('');
    expect(root.textContent).toContain('No matching destinations');
    root.querySelector<HTMLButtonElement>('[aria-label="Clear search"]')!.click();
    await fixture.whenStable();
    expect(root.querySelectorAll('.destination-tile')).toHaveLength(9);
    fixture.destroy();
  });

  it('retains the channel icon, name, and NSFW badge after selection', async () => {
    const destination = {id: 'channel', name: 'Another channel', subtitle: 'Channel', communityChannel: true};
    TestBed.configureTestingModule({providers: [{provide: MessageBoardService, useValue: {
      boardChannels: signal([{channelID: destination.id, name: destination.name, nsfw: true, mediaID: 'channel-icon'}]),
      selectedChannel: signal(null), connected: signal(true), unreadCountForChannel: () => 0,
      loadMedia: vi.fn(async () => null),
    }}]});
    const fixture = TestBed.createComponent(ForwardDestinationPickerComponent);
    fixture.componentRef.setInput('destinations', [destination]);
    fixture.componentInstance.changeQuery('Another');
    await fixture.whenStable();
    const root = document.body;
    expect(root.querySelector('[role=option] channel-name media-display')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[role=option]')!.click();
    await fixture.whenStable();
    const selected = root.querySelector<HTMLElement>('.destination-trigger')!;
    expect(selected.querySelector('channel-name media-display')).not.toBeNull();
    expect(selected.querySelector('.channel-title')?.textContent).toBe(destination.name);
    expect(selected.querySelector('.nsfw-tag')?.textContent).toBe('NSFW');
    expect(selected.querySelector('ng-icon[name="lucideChevronDown"]')).not.toBeNull();
    expect(root.querySelector('[role=listbox]')).toBeNull();
    fixture.componentInstance.clear();
    await fixture.whenStable();
    expect(root.querySelector('.destination-trigger')?.textContent).toContain(destination.name);
    fixture.destroy();
  });
  it('matches names and usernames, not destination type labels', async () => {
    const fixture = TestBed.createComponent(ForwardDestinationPickerComponent);
    fixture.componentRef.setInput('destinations', [
      {id:'general',name:'general',subtitle:'Channel'},
      {id:'anon',name:'Anon Channel',subtitle:'Channel'},
      {id:'another',name:'Another channel',subtitle:'Channel'},
      {id:'alice',name:'Alice',keywords:'alice123',subtitle:'Direct message'},
    ]);
    fixture.componentInstance.changeQuery('an');
    await fixture.whenStable();
    expect(fixture.componentInstance.results().map(item=>item.id)).toEqual(['anon','another']);
    fixture.componentInstance.changeQuery('direct');
    expect(fixture.componentInstance.results()).toEqual([]);
    fixture.componentInstance.changeQuery('@ALICE123');
    expect(fixture.componentInstance.results().map(item=>item.id)).toEqual(['alice']);
    fixture.destroy();
  });
  it('bounds suggestions, searches all names and usernames, and selects with the keyboard', async () => {
    const fixture = TestBed.createComponent(ForwardDestinationPickerComponent);
    fixture.nativeElement.setAttribute('role', 'dialog');
    fixture.nativeElement.setAttribute('aria-label', 'Forward message');
    fixture.componentRef.setInput('destinations', Array.from({length: 40}, (_, i) => ({id: String(i), name: `Conversation ${i}`, subtitle: 'Group DM', keywords: i === 39 ? 'alice' : ''})));
    await fixture.whenStable();
    const root: HTMLElement = document.body;
    expect(root.querySelector('input')).toBeNull();
    expect(root.querySelector('.destination-trigger')?.getAttribute('aria-expanded')).toBe('false');
    fixture.componentInstance.open(); await fixture.whenStable();
    const input = root.querySelector('input')!;
    input.value = '   '; input.dispatchEvent(new Event('input')); await fixture.whenStable();
    expect(root.querySelectorAll('[role=option]')).toHaveLength(12);
    expect(root.textContent).not.toContain('No matching destinations');
    input.value = 'Conversation'; input.dispatchEvent(new Event('input')); await fixture.whenStable();
    expect(root.querySelectorAll('[role=option]')).toHaveLength(12);
    input.value = 'alice'; input.dispatchEvent(new Event('input')); await fixture.whenStable();
    expect(root.querySelectorAll('[role=option]')).toHaveLength(1);
    // JSDOM has no layout/scroll implementation; the native WebView does.
    root.querySelector<HTMLElement>('[role=option]')!.scrollIntoView = vi.fn();
    input.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown'})); await fixture.whenStable();
    expect(input.getAttribute('aria-activedescendant')).toBe(root.querySelector('[role=option]')!.id);
    input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter'})); await fixture.whenStable();
    expect(fixture.componentInstance.selection()).toBe('39');
    expect(root.querySelector('.destination-trigger')?.getAttribute('aria-expanded')).toBe('false');
    expect(root.querySelector('.destination-trigger')?.textContent).toContain('Conversation 39');
    fixture.componentInstance.open(); await fixture.whenStable();
    fixture.componentInstance.changeQuery('different'); await fixture.whenStable();
    expect(fixture.componentInstance.selection()).toBe('39');
    expect(root.textContent).toContain('No matching destinations');
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    fixture.destroy();
  });
});
