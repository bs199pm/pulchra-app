import {computed, inject, Injectable} from '@angular/core';
import {CommunityRoleCatalogService} from './community-role-catalog.service';
import {roleIconUrl} from '../interfaces/role-icon';
import type {CommunityMember, CommunityRole} from '../interfaces/community-admin-api';

export interface MemberRoleGroup {id: string; name: string; position: number; iconUrl: string | null}
export interface RoleIconBadge {roleId: string; name: string; url: string; animatedUrl?: string}

export function highestIconRole(roles: readonly CommunityRole[], member: CommunityMember): CommunityRole | undefined {
  if (member.state !== 'active') return undefined;
  const assigned = new Set(member.assignments.map(value => value.role_id));
  return roles.filter(role => role.icon_image && (role.kind === 'everyone' || assigned.has(role.id)))
    .sort((a, b) => b.position - a.position)[0];
}

/** Reuses the authorized role projection; no separate administration/member scan. */
@Injectable({providedIn: 'root'})
export class CommunityRoleIconsService {
  private readonly catalog = inject(CommunityRoleCatalogService);
  // Incomplete presentation must not be treated as verified absence.
  readonly presentationAvailable = computed(() => this.catalog.roles().every(role =>
    role.icon_image !== undefined && role.display_separately !== undefined));

  assignedRoles(identity: string) {
    return this.catalog.roles().filter(role => role.id !== 'protected:1' && role.members.includes(identity))
      .sort((a,b) => b.position - a.position);
  }

  forMember(identity: string): RoleIconBadge | null {
    const role = this.catalog.roles().filter(role => role.icon_image &&
      (role.id === 'protected:1' || role.members.includes(identity)))
      .sort((a,b) => b.position-a.position)[0];
    const url = roleIconUrl(role?.icon_image);
    return role && url ? {roleId:role.id,name:role.name,url,
      animatedUrl:roleIconUrl(role.icon_image,true) ?? undefined} : null;
  }

  readonly everyoneGroup = computed<MemberRoleGroup | null>(() => {
    const role = this.catalog.roles().find(role => role.id === 'protected:1');
    return role && role.display_separately !== undefined
      ? {id:role.id,name:role.name,position:-1,iconUrl:roleIconUrl(role.icon_image)} : null;
  });

  groupForMember(identity: string): MemberRoleGroup | null {
    const role = this.catalog.roles().filter(role => role.display_separately &&
      role.id !== 'protected:1' && role.members.includes(identity))
      .sort((a,b) => b.position-a.position)[0];
    return role ? {id:role.id,name:role.name,position:role.position,iconUrl:roleIconUrl(role.icon_image)} : null;
  }
}
