import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {expect, it, vi} from 'vitest';
import {PROTOTYPE_CLIENT} from '@core/interfaces/prototype-api';
import {CommunityNavigation} from '@core/services/community-navigation';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UserService} from '@core/services/user.service';
import {DiscoverySearch} from './discovery-search';

it('shows joined community pictures or initials without a membership subtitle', () => {
  const avatar = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
  const openCommunity = vi.fn();
  TestBed.configureTestingModule({providers: [
    provideRouter([]),
    {provide: CommunityNavigation, useValue: {openCommunity}},
    {provide: UserService, useValue: {}},
    {provide: PROTOTYPE_CLIENT, useValue: {}},
    {provide: PrototypeCoordinator, useValue: {
      busy: () => false, publicSearchBusy: () => false, communities: () => [
        {community_id: 'one', community_name: 'Sharps', admission_state: 'active', avatar_url: avatar},
        {community_id: 'two', community_name: 'Gardens', admission_state: 'active'},
      ],
    }},
  ]});
  const fixture = TestBed.createComponent(DiscoverySearch);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const input = root.querySelector('input')!;
  input.value = 's';
  input.dispatchEvent(new Event('input'));
  fixture.detectChanges();
  const rows = root.querySelectorAll<HTMLButtonElement>('details button');
  expect(rows[0].querySelector('img')?.getAttribute('src')).toBe(avatar);
  expect(rows[0].textContent?.trim()).toBe('Sharps');
  expect(rows[1].querySelector('community-avatar')?.textContent?.trim()).toBe('G');
  rows[0].click();
  expect(openCommunity).toHaveBeenCalledWith('one');
});
