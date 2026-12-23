import { Injectable, inject } from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import { BehaviorSubject, filter } from 'rxjs';

import { ApiService } from './api.service';

export type CommunicationPermission = 'anyone' | 'followers' | 'nobody';
export type PostsPermission = CommunicationPermission;

export interface UserSettings {
  dmPermission: CommunicationPermission;
  profileChatPermission: CommunicationPermission;
  postsPermission: PostsPermission;
  storiesPermission: CommunicationPermission;
  postSharingEnabled: boolean;
  postViewCountsPublic: boolean;
  followApprovalRequired?: boolean;
}

export type UpdateUserSettingsRequest = Partial<UserSettings>;

const USER_SETTINGS_CACHE_TTL_MILLISECONDS = 10 * 60 * 1000;

@Injectable({
  providedIn: 'root'
})
export class UserSettingsService {
  private readonly apiService = inject(ApiService);
  private readonly settingsSubject = new BehaviorSubject<UserSettings | undefined>(undefined);
  private cachedSettings?: UserSettings;
  private cacheExpiresAt = 0;
  private loadPromise?: Promise<UserSettings>;
  private cacheGeneration = 0;
  constructor() {
    this.apiService.sessionChanged.pipe(takeUntilDestroyed()).subscribe(() => this.clear());
  }

  readonly settingsChanges = this.settingsSubject.pipe(
    filter((settings): settings is UserSettings => settings !== undefined)
  );

  async getOwnUserSettings(force = false): Promise<UserSettings> {
    if (!force && this.cachedSettings && Date.now() < this.cacheExpiresAt) {
      return this.cloneSettings(this.cachedSettings);
    }
    if (this.loadPromise) {
      return this.loadPromise.then(settings => this.cloneSettings(settings));
    }

    const generation = this.cacheGeneration;
    const loadPromise = this.apiService.get<{ settings: unknown }>('/users/me/settings')
      .then(payload => {
        const settings = this.toUserSettings(payload.settings);
        return generation === this.cacheGeneration
          ? this.cacheSettings(settings)
          : settings;
      })
      .finally(() => {
        if (this.loadPromise === loadPromise) {
          this.loadPromise = undefined;
        }
      });
    this.loadPromise = loadPromise;
    return loadPromise.then(settings => this.cloneSettings(settings));
  }

  async updateOwnUserSettings(request: UpdateUserSettingsRequest): Promise<UserSettings> {
    const generation = this.cacheGeneration;
    const payload = await this.apiService.patch<{ settings: unknown }>(
      '/users/me/settings',
      request
    );
    const settings = this.toUserSettings(payload.settings);
    return this.cloneSettings(
      generation === this.cacheGeneration ? this.cacheSettings(settings) : settings
    );
  }

  clear(): void {
    this.cacheGeneration += 1;
    this.cachedSettings = undefined;
    this.cacheExpiresAt = 0;
    this.loadPromise = undefined;
    this.settingsSubject.next(undefined);
  }

  private cacheSettings(settings: UserSettings): UserSettings {
    this.cachedSettings = this.cloneSettings(settings);
    this.cacheExpiresAt = Date.now() + USER_SETTINGS_CACHE_TTL_MILLISECONDS;
    this.settingsSubject.next(this.cloneSettings(settings));
    return settings;
  }

  private cloneSettings(settings: UserSettings): UserSettings {
    return {...settings};
  }

  private toUserSettings(value: unknown): UserSettings {
    if (!value || typeof value !== 'object') {
      throw new Error('User settings API returned invalid settings.');
    }

    const settings = value as Partial<UserSettings>;
    return {
      followApprovalRequired: this.toBoolean(settings.followApprovalRequired ?? false, 'Follow approval preference'),
      dmPermission: this.toCommunicationPermission(
        settings.dmPermission,
        'DM permission'
      ),
      profileChatPermission: this.toCommunicationPermission(
        settings.profileChatPermission,
        'Profile chat permission'
      ),
      postsPermission: this.toCommunicationPermission(
        settings.postsPermission,
        'Posts permission'
      ),
      storiesPermission: this.toCommunicationPermission(
        settings.storiesPermission ?? 'anyone',
        'Stories permission'
      ),
      postSharingEnabled: this.toBoolean(
        settings.postSharingEnabled ?? true,
        'Post sharing preference'
      ),
      postViewCountsPublic: this.toBoolean(
        settings.postViewCountsPublic ?? true,
        'Post view count visibility preference'
      )
    };
  }

  private toCommunicationPermission(
    value: unknown,
    fieldLabel: string
  ): CommunicationPermission {
    if (value === 'anyone' || value === 'followers' || value === 'nobody') {
      return value;
    }
    throw new Error(`${fieldLabel} is invalid.`);
  }

  private toBoolean(value: unknown, fieldLabel: string): boolean {
    if (typeof value !== 'boolean') {
      throw new Error(`${fieldLabel} is invalid.`);
    }
    return value;
  }

}
