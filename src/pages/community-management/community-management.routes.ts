import {ConfirmationService} from '@shared/components/confirmation/confirmation.service';
import {inject} from '@angular/core';
import {CanDeactivateFn, Router, Routes} from '@angular/router';
import {MANAGEMENT_ACCESS_REDIRECT} from './community-management-context';
import type {CommunityReportDetailComponent} from './community-report-detail.component';
const leaveReport: CanDeactivateFn<CommunityReportDetailComponent> = component => inject(Router).currentNavigation()?.extras.info === MANAGEMENT_ACCESS_REDIRECT || component.canLeave();
const pendingChanges: CanDeactivateFn<{hasUnsavedChanges(): boolean; isPending?(): boolean} | null> = component => inject(Router).currentNavigation()?.extras.info === MANAGEMENT_ACCESS_REDIRECT || !component || (!component.isPending?.() && (!component.hasUnsavedChanges() || inject(ConfirmationService).confirm('Discard your unsaved community settings changes?', {title: 'Discard changes?', action: 'Discard changes', destructive: true})));
export const COMMUNITY_MANAGEMENT_ROUTES: Routes = [
  {path: 'insights', title: 'Community Insights - Pulchra', loadComponent: () => import('./community-insights.component').then(m => m.CommunityInsightsComponent)},
  {path: '', pathMatch: 'full', redirectTo: 'invites'},
  {path: 'invites', canDeactivate: [pendingChanges], title: 'Invite Management - Pulchra', loadComponent: () => import('./community-invites.component').then(m => m.CommunityInvitesComponent)},
  {path: 'rules', canDeactivate: [pendingChanges], title: 'Rules & Terms - Pulchra', loadComponent: () => import('./community-rules.component').then(m => m.CommunityRulesComponent)},
  {path: 'display', canDeactivate: [pendingChanges], title: 'Display & Accessibility - Pulchra', loadComponent: () => import('./community-display.component').then(m => m.CommunityDisplayComponent)},
  {path: 'emojis', canDeactivate: [pendingChanges], title: 'Emojis & Soundbites - Pulchra', loadComponent: () => import('./community-emojis.component').then(m => m.CommunityEmojisComponent)},
  {path: 'audit', title: 'Community History - Pulchra', loadComponent: () => import('./community-audit.component').then(m => m.CommunityAuditComponent)},
  {path: 'roles/channels', data: {accessKind: 'channel'}, canDeactivate: [pendingChanges], title: 'Channel Access - Pulchra', loadComponent: () => import('./community-access.component').then(m => m.CommunityAccessComponent)},
  {path: 'roles/channels/:channelId', data: {accessKind: 'channel', accessEditor: true}, canDeactivate: [pendingChanges], title: 'Edit Channel Access - Pulchra', loadComponent: () => import('./community-access.component').then(m => m.CommunityAccessComponent)},
  {path: 'roles/categories', data: {accessKind: 'category'}, canDeactivate: [pendingChanges], title: 'Category Access - Pulchra', loadComponent: () => import('./community-access.component').then(m => m.CommunityAccessComponent)},
  {path: 'roles/categories/:categoryId', data: {accessKind: 'category', accessEditor: true}, canDeactivate: [pendingChanges], title: 'Edit Category Access - Pulchra', loadComponent: () => import('./community-access.component').then(m => m.CommunityAccessComponent)},
  {path: 'roles/new', data: {roleEditor: true}, canDeactivate: [pendingChanges], title: 'Create role - Pulchra', loadComponent: () => import('./community-roles.component').then(m => m.CommunityRolesComponent)},
  {path: 'roles/:roleId', data: {roleEditor: true}, canDeactivate: [pendingChanges], title: 'Role details - Pulchra', loadComponent: () => import('./community-roles.component').then(m => m.CommunityRolesComponent)},
  {path: 'roles', canDeactivate: [pendingChanges], title: 'Roles & Access - Pulchra', loadComponent: () => import('./community-roles.component').then(m => m.CommunityRolesComponent)},
  {path: 'members', canDeactivate: [pendingChanges], title: 'User Management - Pulchra', loadComponent: () => import('./community-members.component').then(m => m.CommunityMembersComponent)},
  {path: 'reports/definitions', canDeactivate: [pendingChanges], title: 'Punishment Configurations - Pulchra', loadComponent: () => import('./community-moderation-definitions.component').then(m => m.CommunityModerationDefinitionsComponent)},
  {path: 'reports/types', data: {reportTypes: true}, canDeactivate: [pendingChanges], title: 'Report Types - Pulchra', loadComponent: () => import('./community-moderation-definitions.component').then(m => m.CommunityModerationDefinitionsComponent)},
  {path: 'reports/punishments', canDeactivate: [pendingChanges], title: 'Punishments - Pulchra', loadComponent: () => import('./community-punishments.component').then(m => m.CommunityPunishmentsComponent)},
  {path: 'reports/appeals', canDeactivate: [pendingChanges], title: 'Appeal Review - Pulchra', loadComponent: () => import('./community-appeals.component').then(m => m.CommunityAppealsComponent)},
  {path: 'reports/:reportId', canDeactivate: [leaveReport], title: 'Report details - Pulchra', loadComponent: () => import('./community-report-detail.component').then(m => m.CommunityReportDetailComponent)},
  {path: 'reports', title: 'Reports & Punishments - Pulchra', loadComponent: () => import('./community-reports.component').then(m => m.CommunityReportsComponent)},
  {path: 'storage', canDeactivate: [pendingChanges], title: 'Storage & Networking - Pulchra', loadComponent: () => import('./community-storage.component').then(m => m.CommunityStorageComponent)},
  {path: '**', redirectTo: 'invites'},
];
