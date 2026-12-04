import {CommunityRoleCatalogService, type RoleCatalogEntry} from './community-role-catalog.service';
import {TestBed} from '@angular/core/testing';
import {signal} from '@angular/core';
import {CommunityRoleIconsService, highestIconRole} from './community-role-icons.service';
import {isRoleIcon} from '../interfaces/role-icon';
import type {CommunityMember, CommunityRole} from '../interfaces/community-admin-api';

const pixels = 'AAAARFJJRkY8AAAAV0VCUFZQOCAwAAAA0AEAnQEqEAAQAAFAIiWgAnS6AfgAA7AA/vRRH/5+Z3bi/qt/+wz/rzL68y/7BYAA';
const role = (id: string, position: number, icon_image: string | null = pixels): CommunityRole =>
  ({id, position, icon_image, kind: 'custom', name: id, description: '', color: null,
    permissions: '1', mentionable: false, display_separately: false, revision: '1'});
const member: CommunityMember = {id: 'person', display_name: 'Person', state: 'active', can_assign_roles: false,
  assignments: ['low', 'high', 'highest'].map(role_id => ({role_id, revision: '1'}))};


describe('Community role icons', () => {
  it('chooses the highest assigned role with an icon and follows removal, reordering and membership state', () => {
    const low = role('low', 1), high = role('high', 2), highest = role('highest', 3, null);
    expect(highestIconRole([highest, low, high, role('unassigned', 100)], member)?.id).toBe('high');
    expect(highestIconRole([low, {...high, icon_image: null}, highest], member)?.id).toBe('low');
    expect(highestIconRole([{...low, position: 4}, high, highest], member)?.id).toBe('low');
    expect(highestIconRole([high], {...member, assignments: []})).toBeUndefined();
    expect(highestIconRole([high], {...member, state: 'removed'})).toBeUndefined();
  });

  it('rejects active formats and noncanonical or oversized pixel data', async () => {
    expect(isRoleIcon(pixels)).toBe(true);
    for (const value of [pixels.slice(1), pixels + '0', 'G'.repeat(8192), '<svg/>', 'https://example.com/icon'])
      expect(isRoleIcon(value)).toBe(false);

  });

  it('shares the authorized catalog and clears badges when the projection clears', () => {
    const rows = signal<readonly RoleCatalogEntry[]>([]);
    TestBed.configureTestingModule({providers:[{provide:CommunityRoleCatalogService,useValue:{roles:rows}}]});
    const service=TestBed.inject(CommunityRoleIconsService);
    expect(service.presentationAvailable()).toBe(true);
    rows.set([{id:'role',name:'Member',position:1,permissions:'1',revision:'1',members:['person']}]);
    expect(service.presentationAvailable()).toBe(false);
    expect(service.forMember('person')).toBeNull();
    rows.set([{...rows()[0],icon_image:pixels,display_separately:true}]);
    expect(service.presentationAvailable()).toBe(true);
    expect(service.forMember('person')?.roleId).toBe('role');
    expect(service.groupForMember('person')?.name).toBe('Member');
    expect(service.forMember('outsider')).toBeNull();
    rows.set([]);
    expect(service.forMember('person')).toBeNull();
    expect(service.groupForMember('person')).toBeNull();
    TestBed.resetTestingModule();
  });
});
