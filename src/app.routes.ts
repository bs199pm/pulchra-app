import {inject} from '@angular/core';
import {ConfirmationService} from '@shared/components/confirmation/confirmation.service';
import { Routes } from '@angular/router';
import {pendingPostReorderGuard} from '@core/guards/pending-post-reorder.guard';

export const routes: Routes = [
  // DeepLinkInbox retains the invitation through account creation/sign-in.
  {path: 'join/:code', title: 'Community invitation - Pulchra', loadComponent: () =>
    import('@pages/community-invite-preview/community-invite-preview.component').then(module => module.CommunityInvitePreview)},
  {path: 'join', title: 'Community invitation - Pulchra', loadComponent: () =>
    import('@pages/community-invite-preview/community-invite-preview.component').then(module => module.CommunityInvitePreview)},
  // The shell owns the account screen and keeps protected outlets unmounted.
  {path: 'login', title: 'Sign in - Pulchra', children: []},
  {
    path: 'notifications',
    title: 'Notifications - Pulchra',
    loadComponent: () => import('@pages/notifications/notifications.component').then(module => module.NotificationsComponent),
  },
  {path: 'my-feed', pathMatch: 'full', redirectTo: 'profile'},
  {
    path: 'a/dm',
    title: 'Messages - Pulchra',
    loadComponent: () => import('@pages/messages/messages').then(module => module.MessagesComponent),
  },
  {
    path: 'profile',
    title: 'My profile - Pulchra',
    loadComponent: () => import('@pages/profile/own-profile').then(module => module.OwnProfileComponent),
  },
  {
    path: 'a/u/:username/settings',
    title: 'Profile settings - Pulchra',
    loadComponent: () => import('@pages/user-settings/user-settings').then(module => module.UserSettingsComponent),
  },
  {
    path: 'a/u/:userID',
    title: 'Profile - Pulchra',
    canDeactivate: [pendingPostReorderGuard],
    loadComponent: () => import('@pages/profile/user-profile').then(module => module.UserProfileComponent),
  },
  {
    path: '',
    pathMatch: 'full',
    redirectTo: 'community-hub',
  },
  {
    path: 'status',
    title: 'Status - Pulchra',
    loadComponent: () => import('@pages/dashboard/dashboard.component').then((module) => module.Dashboard),
  },
  {
    path: 'a/c/:communityId',
    title: 'Message boards - Pulchra',
    loadComponent: () => import('@pages/message-boards/message-boards.component').then(module => module.MessageBoards),
  },
  {
    path: 'message-boards',
    title: 'Message boards - Pulchra',
    loadComponent: () =>
      import('@pages/message-boards/message-boards.component').then(
        (module) => module.MessageBoards,
      ),
  },
  {path: 'a/home', pathMatch: 'full', redirectTo: 'message-boards'},
  {path: 'content', pathMatch: 'full', redirectTo: 'message-boards'},
  {path: 'community-management/:communityId', redirectTo: 'a/c/:communityId/community-management'},
  {
    path: 'a/c/:communityId/community-management',
    title: 'Manage community - Pulchra',
    loadComponent: () => import('@pages/community-management/community-management.component').then((module) => module.CommunityManagementComponent),
    loadChildren: () => import('@pages/community-management/community-management.routes').then(module => module.COMMUNITY_MANAGEMENT_ROUTES),
  },
  {path: 'community-notices/:communityId', title: 'Community notices - Pulchra',
    canDeactivate: [(component: {hasUnsavedChanges(): boolean} | null) => !component?.hasUnsavedChanges() || inject(ConfirmationService).confirm('Discard your unsaved appeal?', {title: 'Discard changes?', action: 'Discard changes', destructive: true})],
    loadComponent: () => import('@pages/community-management/community-notices.component').then(m => m.CommunityNoticesComponent)},
  {
    path: 'community-management',
    title: 'Manage community - Pulchra',
    loadComponent: () => import('@pages/community-management/community-management.component').then((module) => module.CommunityManagementComponent),
  },
  {
    path: 'administration',
    title: 'Administration - Pulchra',
    loadComponent: () => import('@pages/administration/administration.component').then((module) => module.Administration),
  },
  {
    path: 'network',
    title: 'Network - Pulchra',
    loadComponent: () => import('@pages/network/network.component').then((module) => module.Network),
  },
  {
    path: 'create-community',
    title: 'Create a community - Pulchra',
    // The protected shell may have already unmounted this outlet.
    canDeactivate: [(component: {canLeave(): boolean} | null) => component?.canLeave() ?? true],
    loadComponent: () => import('@pages/create-community/create-community.component').then(module => module.CreateCommunity),
  },
  {
    path: 'community-hub',
    title: 'Community hub - Pulchra',
    loadComponent: () => import('@pages/prototype/prototype.component').then((module) => module.Prototype),
  },
  {
    path: 'community-invite',
    title: 'Community invite - Pulchra',
    loadComponent: () =>
      import('@pages/community-invite-preview/community-invite-preview.component').then(
        (module) => module.CommunityInvitePreview,
      ),
  },
  {path: 'prototype', pathMatch: 'full', redirectTo: 'community-hub'},
  {path: '**', redirectTo: 'message-boards'},
];
