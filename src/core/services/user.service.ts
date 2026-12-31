import {parseNameFont, type NameFont} from '../utils/name-fonts';
import {reportError} from './report-error';
import { Injectable, InjectionToken, OnDestroy, Optional, Signal, computed, effect, inject, signal, untracked } from '@angular/core';
import {PresenceVisibilityService} from './presence-visibility.service';
import { DateTime } from 'luxon';
import { Subscription } from 'rxjs';

import { ApiService, centralProfileAppearance, ConversationReadSupersededError, profileRegistrationSeconds } from './api.service';
import { LoginService } from './login.service';
import { RealtimeEvent, RealtimeService } from './realtime.service';
import { Brand } from '../types/brand.types';
import { UUIDv4, type UserID } from '../types/id.types';
import { EpochSecond } from '../types/datetime.types';
import { toUUID, toUUIDv4 } from '../utils/uuid.utils';
import {centralHost} from '@core/runtime/central-host.mjs';
import {newRequestId} from '@pulchra/standard-library/browser';
import {centralConnectionRevision} from './standard-library-bridge';


import {defaultAvatarColor, parseProfileColor} from '../utils/profile-color';
import {parseNameGradientLayers, type NameGradientLayer} from '../utils/name-gradient';
import {
  epochSecondToDateTime,
  epochSecondToISO,
  nowEpochSecond,
  toEpochSecond
} from '../utils/datetime.utils';

export type DisplayName = Brand<string, 'display-name'>;
export type Username = Brand<string, 'user-name'>;
export type { UserID };

export interface UserProfilePicture {
  backgroundColor: string;
  imageMediaID?: UUIDv4;
}

export type ProfileBackgroundSize = 'cover' | 'contain' | 'auto';

export const PROFILE_BACKDROP_BLUR = { default: 24, max: 48 } as const;

export interface UserProfileTheme {
  storyRing?: {start: string; end: string; angle?: number};
  accentColor: string;
  secondaryAccentColor: string;
  controlTextColor?: string;
  pageBackgroundMediaID?: UUIDv4;
  pageBackgroundColor: string;
  pageBackgroundPosition: string;
  pageBackgroundSize: ProfileBackgroundSize;
  pageBackgroundOverlay: string;
  contentBackground: string;
  contentBlurPx?: number;
}

export interface UserProfileRole {
  readonly role: string;
  readonly displayName: string;
}

export type DisplayNameEffect = 'solid' | 'gradient';
export type DisplayNameGradientType = 'horizontal' | 'vertical' | 'radial' | 'conic';

export const DISPLAY_NAME_STYLE_LIMITS = {
  effectOffset: {min: -6, max: 6, default: 0},
  animationSpeed: { min: -10, max: 10, default: 5 },
  outlineWidth: { min: 1, max: 8, default: 4 },
  glowRadius: { min: 2, max: 24, default: 14 },
  glowIntensity: { min: 10, max: 100, default: 75 },
  letterSpacing: { min: -2, max: 6, default: 0 },
} as const;

interface DisplayNameDecorations {
  glowOffsetX?: number;
  glowOffsetY?: number;
  outlineOffsetX?: number;
  outlineOffsetY?: number;

  font?: NameFont;
  letterSpacing: number;
  glowColor?: string;
  glowRadius?: number;
  glowIntensity?: number;
  outlineColor?: string;
  outlineWidth?: number;
}

export type DisplayNameStyle =
  | SolidDisplayNameStyle
  | GradientDisplayNameStyle;

export interface SolidDisplayNameStyle extends DisplayNameDecorations {
  effect: 'solid';
  colorStop1: string;
}

export interface GradientDisplayNameStyle extends DisplayNameDecorations {
  effect: 'gradient';
  type: DisplayNameGradientType;
  animationSpeed: number;
  colorStop1: string;
  colorStop2: string;
  colorStop3?: string;
  layers?: NameGradientLayer[];
  animated?: boolean;
}

export interface User {
  presenceVisible?: boolean;
  typingIndicator?: string;
  userID: UserID;
  username: Username;
  displayName: DisplayName;
  creationTimestamp: EpochSecond | null;

  profilePicture: UserProfilePicture;
  displayNameStyle?: DisplayNameStyle;
  description?: string;
  profileTheme?: UserProfileTheme;
  roles?: readonly UserProfileRole[];
}

export type PublicUserProfile = User;
export type PublicUserProfileField = Exclude<keyof PublicUserProfile, 'roles'>;

export interface ListUserProfilesRequest {
  limit?: number;
  cursor?: string;
  fields?: readonly PublicUserProfileField[];
  usernameContains?: string;
  nameContains?: string;
}

export interface ListUserProfilesResponse {
  items: Partial<PublicUserProfile>[];
  cursor: string | null;
}

export interface CreateUserProfileRequest {
  username?: string;
  displayName?: string;
  profilePicture?: {
    backgroundColor?: string;
    imageMediaID?: string;
  };
  displayNameStyle?: DisplayNameStyle;
  description?: string;
  profileTheme?: UserProfileTheme;
  fields?: readonly PublicUserProfileField[];
}

export interface UpdateUserProfileRequest {
  presenceVisible?: boolean;
  typingIndicator?: string;
  displayName?: string;
  profilePicture?: {
    backgroundColor?: string;
    imageMediaID?: string | null;
  };
  displayNameStyle?: DisplayNameStyle | null;
  description?: string | null;
  profileTheme?: UserProfileTheme;
  clearFields?: readonly (
    | 'displayNameStyle'
    | 'profilePicture.imageMediaID'
    | 'description'
  )[];
  fields?: readonly PublicUserProfileField[];
}

export const DEFAULT_PROFILE_PICTURE_BACKGROUND_COLOR = '#64748b';
const PUBLIC_PROFILE_CACHE_TTL_MILLISECONDS = 5 * 60 * 1000;
export const USER_PROFILE_HOST=new InjectionToken<() => ReturnType<typeof centralHost>['identity']>('USER_PROFILE_HOST',{providedIn:'root',factory:()=>()=>centralHost().identity});
@Injectable({
  providedIn: 'root'
})
export class UserService implements OnDestroy {
  readonly apiService = inject(ApiService);
  private readonly publicProfiles=inject(USER_PROFILE_HOST);
  private readonly loginService = inject(LoginService);
  private readonly usersSignal = signal<User[]>([]);
  private readonly realtimeEventSubscription = new Subscription();
  private myUserLoadPromise?: Promise<User | null>;
  private readonly profileValidatedAt = new Map<UserID, number>();
  private readonly profileReadRevisions = new Map<UserID, number>();
  private readonly profileLoadPromises = new Map<
    string,
    Promise<Partial<PublicUserProfile>>
  >();
  private cacheGeneration = 0;

  readonly users = this.usersSignal.asReadonly();
  readonly myUser = signal<User | null>(null);
  readonly myUserLoading = signal(false);
  readonly myUserError = signal<string | null>(null);

  readonly userCount = computed(() => this.usersSignal().length);

  constructor(@Optional() realtimeService?: RealtimeService) {
    const presenceVisibility = inject(PresenceVisibilityService);
    effect(() => {
      const user = this.myUser();
      presenceVisibility.visible.set(user ? user.presenceVisible !== false : null);
    });
    effect(()=>{
      if(centralConnectionRevision()===0)return;
      untracked(()=>{this.clearUsers();if(this.loginService.authenticated())void this.loadMyUser();});
    });

    if (realtimeService) {
      this.realtimeEventSubscription.add(
        realtimeService.onEvent('user.updated').subscribe(event => {
          this.applyRealtimeUserUpdate(event);
        })
      );
      this.realtimeEventSubscription.add(
        realtimeService.onEvent('user.blocked').subscribe(event => {
          const payload = event.payload;
          if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            return;
          }
          const relationship = payload as Record<string, unknown>;
          if (
            relationship['interactionBlocked'] === true
            && typeof relationship['userID'] === 'string'
          ) {
            try {
              this.removeUser(toUUID(relationship['userID']));
            } catch (caughtError) {reportError(caughtError,'user.service.ts:208');
              return;
            }
          }
        })
      );
    }

    this.realtimeEventSubscription.add(this.apiService.sessionChanged.subscribe(() => {
      this.clearUsers();
      if (this.loginService.authenticated()) void this.loadMyUser();
    }));
    this.realtimeEventSubscription.add(this.loginService.authStateChanges.subscribe(isAuthenticated => {
      if (isAuthenticated) {
        void this.loadMyUser();
        return;
      }

      if (!this.loginService.sessionActive()) this.clearUsers();
    }));
  }

  ngOnDestroy(): void {
    this.realtimeEventSubscription.unsubscribe();
  }

  createUser(params: {
    presenceVisible?: boolean;
    typingIndicator?: string;
    userID: string;
    username: string;
    displayName: string;
    creationTimestamp?: number | DateTime | null;
    displayNameStyle?: DisplayNameStyle;
    description?: string;
    profileTheme?: UserProfileTheme;
    roles?: readonly UserProfileRole[];
    profilePicture?: {
      backgroundColor?: string;
      imageMediaID?: string;
    };
  }): User {
    const user = {
      ...(params.typingIndicator !== undefined ? {typingIndicator: params.typingIndicator} : {}),
      ...(params.presenceVisible !== undefined ? {presenceVisible: params.presenceVisible} : {}),
      userID: toUUID(params.userID),
      creationTimestamp: params.creationTimestamp === null ? null : params.creationTimestamp !== undefined
        ? toEpochSecond(params.creationTimestamp) as EpochSecond
        : nowEpochSecond() as EpochSecond,
      username: this.toUsername(params.username),
      displayName: this.toDisplayName(params.displayName),
      profilePicture: this.toUserProfilePicture(params.profilePicture, params.userID),
      ...(params.displayNameStyle !== undefined
        ? { displayNameStyle: this.toDisplayNameStyle(params.displayNameStyle) }
        : {}),
      ...(params.description !== undefined
        ? { description: this.toProfileDescription(params.description) }
        : {}),
      ...(params.profileTheme !== undefined
        ? { profileTheme: this.toUserProfileTheme(params.profileTheme) }
        : {}),
      ...(params.roles !== undefined
        ? { roles: this.toUserProfileRoles(params.roles) }
        : {})
    } satisfies User;

    this.validateUser(user);

    return user;
  }

  addUser(user: User): void {
    this.validateUser(user);

    if (this.usersSignal().some(existingUser => existingUser.userID === user.userID)) {
      throw new Error(`User already exists: ${user.userID}`);
    }

    this.usersSignal.update(users => [...users, user]);
  }

  upsertUser(user: User): void {
    this.validateUser(user);

    this.usersSignal.update(users => {
      const existingIndex = users.findIndex(
        existingUser => existingUser.userID === user.userID
      );

      if (existingIndex === -1) {
        return [...users, user];
      }

      return users.map(existingUser =>
        existingUser.userID === user.userID
          ? user
          : existingUser
      );
    });
  }

  removeUser(userID: UserID): void {
    this.profileReadRevisions.set(userID, (this.profileReadRevisions.get(userID) ?? 0) + 1);
    for (const key of this.profileLoadPromises.keys()) {
      if (key.startsWith(`${userID}:`)) this.profileLoadPromises.delete(key);
    }
    this.profileValidatedAt.delete(userID);
    this.usersSignal.update(users =>
      users.filter(user => user.userID !== userID)
    );
  }

  getUserByID(userID: UserID): User | undefined {
    return this.usersSignal().find(user => user.userID === userID);
  }

  searchCachedUsers(nameContains: string): User[] {
    const normalizedQuery = nameContains.trim().toLowerCase();

    if (!normalizedQuery) {
      return [];
    }

    return this.usersSignal().filter(user =>
      user.username.includes(normalizedQuery)
      || user.displayName.toLowerCase().includes(normalizedQuery)
    );
  }

  userByID(userID: UserID): Signal<User | undefined> {
    const normalizedUserID = toUUID(userID);

    return computed(() => this.getUserByID(normalizedUserID));
  }

  async listUserProfiles(
    request: ListUserProfilesRequest = {}
  ): Promise<ListUserProfilesResponse> {
    const query = this.toProfileQueryString(request);
    const payload = await this.apiService.get<{
      items: unknown[];
      cursor: string | null;
    }>(`/users${query}`);
    const items = payload.items.map(profile => this.toPublicUserProfilePatch(profile));

    items.forEach(profile => this.cacheUserProfile(
      profile,
      request.fields === undefined
    ));

    return {
      items,
      cursor: payload.cursor
    };
  }

  private lastProfileSearch: ListUserProfilesResponse['items'] = [];

  async searchUserProfiles(
    nameContains: string,
    request: Omit<ListUserProfilesRequest, 'nameContains'> = {}
  ): Promise<ListUserProfilesResponse> {
    const page = await this.listUserProfiles({...request, nameContains});
    this.lastProfileSearch = page.items;
    return page;
  }

  async resolveProfileUsername(value: string): Promise<string | undefined> {
    const username = value.toLowerCase();
    if (!/^[a-z0-9_]{3,32}$/.test(username)) return undefined;
    // A suggestion already came from the verified directory. Do not resolve
    // arbitrary cached contacts (which may be unlisted) as public usernames.
    const match = this.lastProfileSearch.find(item => item.username === username);
    if (match?.userID && this.getUserByID(match.userID)?.username === username &&
        Date.now() - (this.profileValidatedAt.get(match.userID) ?? 0) < PUBLIC_PROFILE_CACHE_TTL_MILLISECONDS) {
      return match.userID;
    }
    const own = this.myUser() ?? (this.loginService.account()?.toLowerCase() === username
      ? await this.loadMyUser() : null);
    if (own?.username === username) return own.userID;
    let cursor: string | undefined;
    do {
      const page = await this.listUserProfiles({usernameContains: username, cursor});
      const exact = page.items.find(profile => profile.username === username);
      if (exact) return exact.userID;
      if (!page.cursor || page.cursor === cursor) return undefined;
      cursor = page.cursor;
    } while (cursor);
    return undefined;
  }

  async loadUsersFromApi(
    request: Omit<ListUserProfilesRequest, 'fields'> = {}
  ): Promise<User[]> {
    const users: User[] = [];
    let cursor: string | undefined = request.cursor;

    do {
      const response = await this.listUserProfiles({
        ...request,
        cursor,
        fields: undefined
      });

      users.push(
        ...response.items.map(profile => this.toUserFromProfile(profile))
      );
      cursor = response.cursor ?? undefined;
    } while (cursor);

    this.usersSignal.set(users);
    const validatedAt = Date.now();
    users.forEach(user => this.profileValidatedAt.set(user.userID, validatedAt));

    return users;
  }

  async loadUserSummaries(userIDs: readonly string[]): Promise<User[]> {
    const ids=[...new Set(userIDs.map(id=>toUUID(id)))];
    const generation=this.cacheGeneration;
    // Keep the other slots moving when a peer is slow or unavailable.
    const pending=ids.values();
    let failure: {error: unknown} | undefined;
    const load=async()=>{
      for(const id of pending){
        try {await this.getUserProfile(id);}
        catch(error){failure ??= {error};}
        if(generation!==this.cacheGeneration)throw new ConversationReadSupersededError();
      }
    };
    await Promise.all(Array.from({length:Math.min(ids.length,4)},load));
    if(failure)throw failure.error;
    return ids.map(id=>this.getUserByID(id)).filter((user):user is User=>user!==undefined);
  }

  async getUserProfile(
    userID: string,
    fields?: readonly PublicUserProfileField[],
    options: {force?: boolean} = {},
  ): Promise<Partial<PublicUserProfile>> {
    const normalizedUserID = toUUID(userID);
    const cachedUser = this.getUserByID(normalizedUserID);
    const cachedAt = this.profileValidatedAt.get(normalizedUserID) ?? 0;
    if (
      !options.force && cachedUser
      && (
        cachedUser.userID === this.myUser()?.userID
        || Date.now() - cachedAt < PUBLIC_PROFILE_CACHE_TTL_MILLISECONDS
      )
    ) {
      return this.profileFromCachedUser(cachedUser, fields);
    }
    const loadKey = `${normalizedUserID}:${fields ? [...fields].sort().join(',') : '*'}`;
    const existingLoad = this.profileLoadPromises.get(loadKey);
    if (existingLoad && !options.force) {
      return existingLoad;
    }
    if (options.force) this.profileReadRevisions.set(normalizedUserID, (this.profileReadRevisions.get(normalizedUserID) ?? 0) + 1);
    const readRevision = this.profileReadRevisions.get(normalizedUserID) ?? 0;
    const generation=this.cacheGeneration;
    const loadPromise=this.publicProfiles().get(normalizedUserID)
      .then(value=>{
        if(generation!==this.cacheGeneration||readRevision!==(this.profileReadRevisions.get(normalizedUserID)??0))throw new ConversationReadSupersededError();
        if(value.identityId!==normalizedUserID||!value.keyBindingVerified)throw new Error('Invalid verified public identity.');
        // Appearance is part of the verified public profile; validate it with the retained presentation parsers.
        const profile=this.toPublicUserProfilePatch({userID:value.identityId,username:value.username,
          displayName:value.displayName,description:value.bio,
          creationTimestamp:profileRegistrationSeconds(value) ?? this.getUserByID(normalizedUserID)?.creationTimestamp ?? null,
          profilePicture:{},...centralProfileAppearance(value.appearance)});
        this.cacheUserProfile(profile,true);
        return fields?Object.fromEntries(fields.filter(field=>profile[field]!==undefined).map(field=>[field,profile[field]])):profile;
      }).catch(error=>{
        if(generation===this.cacheGeneration&&readRevision===(this.profileReadRevisions.get(normalizedUserID)??0)&&(error as {status?:number})?.status===403)this.removeUser(normalizedUserID);
        throw error;
      })
      .finally(() => {
        if (this.profileLoadPromises.get(loadKey) === loadPromise) {
          this.profileLoadPromises.delete(loadKey);
        }
      });
    this.profileLoadPromises.set(loadKey, loadPromise);
    return loadPromise;
  }

  async loadMyUser(): Promise<User | null> {
    if (this.myUser()) {
      return this.myUser();
    }
    if (!this.loginService.authenticated()) return null;
    if (this.myUserLoadPromise) {
      return this.myUserLoadPromise;
    }

    const generation = this.cacheGeneration;
    const loadPromise = this.loadMyUserFromApi(generation).finally(() => {
      if (this.myUserLoadPromise === loadPromise) {
        this.myUserLoadPromise = undefined;
      }
    });

    this.myUserLoadPromise = loadPromise;

    return loadPromise;
  }

  async createOwnUserProfile(
    request: CreateUserProfileRequest = {}
  ): Promise<Partial<PublicUserProfile>> {
    const payload = await this.apiService.post<{ profile: unknown }>(
      '/users',
      request
    );

    const profile = this.toPublicUserProfilePatch(payload.profile);
    this.setMyUserFromProfile(profile);

    return profile;
  }

  async updateOwnUserProfile(request: UpdateUserProfileRequest): Promise<Partial<PublicUserProfile>> {
    const payload = await this.apiService.patch<{ profile: unknown }>(
      '/users/me',
      request
    );

    const profile = this.toPublicUserProfilePatch(payload.profile);
    this.setMyUserFromProfile(profile);

    return profile;
  }

  updateUserProfilePicture(
    userID: UserID,
    profilePicture: UserProfilePicture
  ): User {
    return this.updateUser(userID, user => ({
      ...user,
      profilePicture: this.toUserProfilePicture(profilePicture, userID)
    }));
  }

  updateUserProfilePictureBackgroundColor(
    userID: UserID,
    backgroundColor: string
  ): User {
    return this.updateUser(userID, user => ({
      ...user,
      profilePicture: {
        ...user.profilePicture,
        backgroundColor: this.toProfilePictureBackgroundColor(backgroundColor)
      }
    }));
  }

  setUserProfilePictureImage(userID: UserID, imageMediaID: string): User {
    return this.updateUser(userID, user => ({
      ...user,
      profilePicture: {
        ...user.profilePicture,
        imageMediaID: toUUIDv4(imageMediaID)
      }
    }));
  }

  clearUserProfilePictureImage(userID: UserID): User {
    return this.updateUser(userID, user => ({
      ...user,
      profilePicture: {
        backgroundColor: user.profilePicture.backgroundColor
      }
    }));
  }

  updateUserDisplayNameStyle(
    userID: UserID,
    displayNameStyle: DisplayNameStyle
  ): User {
    return this.updateUser(userID, user => ({
      ...user,
      displayNameStyle: this.toDisplayNameStyle(displayNameStyle)
    }));
  }

  clearUserDisplayNameStyle(userID: UserID): User {
    return this.updateUser(userID, user => {
      const { displayNameStyle: _displayNameStyle, ...userWithoutStyle } = user;

      return userWithoutStyle;
    });
  }

  clearUsers(): void {
    this.cacheGeneration += 1;
    this.myUserLoadPromise = undefined;
    this.usersSignal.set([]);
    this.myUser.set(null);
    this.myUserLoading.set(false);
    this.myUserError.set(null);
    this.lastProfileSearch = [];
    this.profileValidatedAt.clear();
    this.profileReadRevisions.clear();
    this.profileLoadPromises.clear();
  }

  validateUser(user: User): void {
    toUUID(user.userID);
    if(user.creationTimestamp!==null)toEpochSecond(user.creationTimestamp);
    this.toUsername(user.username);
    this.toDisplayName(user.displayName);
    this.validateUserProfilePicture(user.profilePicture);

    if (user.displayNameStyle !== undefined) {
      this.toDisplayNameStyle(user.displayNameStyle);
    }

    if (user.description !== undefined) {
      this.toProfileDescription(user.description);
    }

    if (user.profileTheme !== undefined) {
      this.toUserProfileTheme(user.profileTheme);
    }

    if (user.roles !== undefined) {
      this.toUserProfileRoles(user.roles);
    }
  }

  toUsername(value: string): Username {
    const normalizedValue = value.trim().toLowerCase();

    if (!normalizedValue) {
      throw new Error('Username cannot be empty.');
    }

    if (normalizedValue.length < 3) {
      throw new Error('Username cannot be shorter than 3 characters.');
    }

    if (normalizedValue.length > 40) {
      throw new Error('Username cannot be longer than 40 characters.');
    }

    if (!/^[a-z0-9._-]+$/.test(normalizedValue)) {
      throw new Error('Username can only contain letters, numbers, dots, underscores, and hyphens.');
    }

    return normalizedValue as Username;
  }

  toDisplayName(value: string): DisplayName {
    const trimmedValue = value.trim();

    if (!trimmedValue) {
      throw new Error('Display name cannot be empty.');
    }

    if (trimmedValue.length > 80) {
      throw new Error('Display name cannot be longer than 80 characters.');
    }

    return trimmedValue as DisplayName;
  }

  toDisplayNameStyle(value: DisplayNameStyle): DisplayNameStyle {
    if (!value) {
      throw new Error('Display name style is required.');
    }

    switch (value.effect) {
      case 'solid':
        return {
          effect: value.effect,
          colorStop1: this.toDisplayNameStyleColor(value.colorStop1, 'colorStop1'),
          ...this.toDisplayNameDecorations(value)
        };

      case 'gradient':
        if (value.animated !== undefined && typeof value.animated !== 'boolean') {
          throw new Error('Invalid gradient animation setting.');
        }
        return {
          effect: value.effect,
          ...(value.layers !== undefined ? {layers: parseNameGradientLayers(value.layers)} : {}),
          ...(value.animated !== undefined ? {animated: value.animated} : {}),
          type: this.toDisplayNameGradientType(value.type),
          animationSpeed: this.toDisplayNameStyleNumber(
            value.animationSpeed,
            'animationSpeed',
            DISPLAY_NAME_STYLE_LIMITS.animationSpeed,
          ),
          colorStop1: this.toDisplayNameStyleColor(value.colorStop1, 'colorStop1'),
          colorStop2: this.toDisplayNameStyleColor(value.colorStop2, 'colorStop2'),
          ...(value.colorStop3 !== undefined
            ? {
              colorStop3: this.toDisplayNameStyleColor(value.colorStop3, 'colorStop3')
            }
            : {}),
          ...this.toDisplayNameDecorations(value)
        };

      default:
        throw new Error(
          `Unsupported display name style effect. Received: ${(value as DisplayNameStyle).effect}`
        );
    }
  }

  userCreationTimestampToDateTime(
    timestamp: EpochSecond,
    zone = 'utc'
  ): DateTime {
    return epochSecondToDateTime(timestamp, zone);
  }

  userCreationTimestampToISO(timestamp: EpochSecond): string {
    return epochSecondToISO(timestamp);
  }

  userCreationTimestampToDisplay(
    timestamp: EpochSecond,
    format: Intl.DateTimeFormatOptions = DateTime.DATETIME_MED,
    zone = 'local'
  ): string {
    return epochSecondToDateTime(timestamp, zone).toLocaleString(format);
  }

  private updateUser(userID: UserID, updater: (user: User) => User): User {
    const normalizedUserID = toUUID(userID);
    const existingUser = this.getUserByID(normalizedUserID);

    if (!existingUser) {
      throw new Error(`User does not exist: ${normalizedUserID}`);
    }

    const updatedUser = updater(existingUser);
    this.validateUser(updatedUser);

    this.usersSignal.update(users =>
      users.map(user =>
        user.userID === normalizedUserID
          ? updatedUser
          : user
      )
    );

    return updatedUser;
  }

  private async loadMyUserFromApi(generation: number): Promise<User | null> {
    this.myUserLoading.set(true);
    this.myUserError.set(null);

    try {
      const host = centralHost();
      // Presence stays private until the authenticated profile has loaded.
      // A busy host during unlock must not leave it unknown for the whole session.
      const readProfile = async () => {
        for (const delay of [500, 1500, 4000]) {
          try { return await host.account.profile(); }
          catch (error) {
            if ((error as {status?: number})?.status !== 503) throw error;
            await new Promise(resolve => setTimeout(resolve, delay));
            if (generation !== this.cacheGeneration) return null;
          }
        }
        return host.account.profile();
      };
      const own = await readProfile();
      if (!own) return null;
      if(generation!==this.cacheGeneration)return null;
      if(own.phase==='not_enrolled'){this.myUser.set(null);return null;}
      if(own.identityId==null||own.registeredAtUnixMs==null||!['absent','present'].includes(own.avatarState))throw new Error('Own profile presentation is pending verified metadata.');
      let snapshot = own;
      if (own.phase === 'unpublished') {
        try {
          await host.profile.setPublic({
            requestId: newRequestId(), revision: 0, username: own.username.toLowerCase(),
            displayName: own.username, bio: '', listed: true
          });
        } catch (error) {
          // Another session may have published first. Read the signed profile either way.
          reportError(error, 'Publishing initial account profile');
        }
        if (generation !== this.cacheGeneration) return null;
        const published = await readProfile();
        if (!published) return null;
        snapshot = published;
        if (generation !== this.cacheGeneration) return null;
        if (snapshot.identityId !== own.identityId || snapshot.phase !== 'published') {
          throw new Error('Your public profile has not finished publishing.');
        }
      }
      const publicProfile=snapshot.phase==='published'?snapshot.profile:null;
      if(snapshot.phase==='published'&&(!publicProfile||!publicProfile.keyBindingVerified||publicProfile.identityId!==own.identityId))throw new Error('Invalid own public profile.');
      const profile=this.toPublicUserProfilePatch({userID:own.identityId,username:publicProfile?.username??own.username,
        displayName:publicProfile?.displayName??own.username,creationTimestamp:Math.floor(own.registeredAtUnixMs/1000),
        profilePicture:{},...centralProfileAppearance(publicProfile?.appearance),...(publicProfile?.bio?{description:publicProfile.bio}:{})});
      if (generation !== this.cacheGeneration) {
        return null;
      }
      const user = this.setMyUserFromProfile(profile);

      return user;
    } catch (error) {reportError(error,'user.service.ts:779');
      if (generation === this.cacheGeneration) {
        this.myUser.set(null);
        this.myUserError.set(this.toErrorMessage(error));
      }

      return null;
    } finally {
      if (generation === this.cacheGeneration) {
        this.myUserLoading.set(false);
      }
    }
  }

  private toProfileQueryString(request: ListUserProfilesRequest): string {
    const query = new URLSearchParams();

    if (request.limit !== undefined) {
      query.set('limit', String(request.limit));
    }

    if (request.cursor) {
      query.set('cursor', request.cursor);
    }

    if (request.fields?.length) {
      query.set('fields', request.fields.join(','));
    }

    if (request.usernameContains !== undefined) {
      query.set('usernameContains', request.usernameContains);
    }

    if (request.nameContains !== undefined) {
      query.set('nameContains', request.nameContains);
    }

    const serialized = query.toString();
    return serialized ? `?${serialized}` : '';
  }

  private toPublicUserProfilePatch(value: unknown): Partial<PublicUserProfile> {
    if (!value || typeof value !== 'object') {
      throw new Error('User profile API returned an invalid profile.');
    }

    const profile = value as Partial<PublicUserProfile>;
    if (profile.presenceVisible !== undefined && typeof profile.presenceVisible !== 'boolean') {
      throw new Error('User profile API returned invalid presence visibility.');
    }
    const displayNameStyle = this.toPublicDisplayNameStyle(profile.displayNameStyle);
    const roles = profile.roles !== undefined
      ? this.toUserProfileRoles(profile.roles)
      : undefined;

    return {
      ...(profile.typingIndicator !== undefined ? {typingIndicator: profile.typingIndicator as string} : {}),
      ...(profile.presenceVisible !== undefined ? {presenceVisible: profile.presenceVisible} : {}),
      ...(profile.userID !== undefined ? { userID: toUUID(profile.userID as string) } : {}),
      ...(profile.username !== undefined
        ? { username: this.toUsername(profile.username as string) }
        : {}),
      ...(profile.displayName !== undefined
        ? { displayName: this.toDisplayName(profile.displayName as string) }
        : {}),
      ...(profile.creationTimestamp !== undefined
        ? { creationTimestamp: profile.creationTimestamp===null?null:toEpochSecond(profile.creationTimestamp as number) as EpochSecond }
        : {}),
      ...(profile.profilePicture !== undefined
        ? { profilePicture: this.toUserProfilePicture(profile.profilePicture, profile.userID) }
        : {}),
      ...(displayNameStyle !== undefined
        ? { displayNameStyle }
        : {}),
      ...(profile.description !== undefined
        ? { description: this.toProfileDescription(profile.description as string) }
        : {}),
      ...(profile.profileTheme !== undefined
        ? { profileTheme: this.toUserProfileTheme(profile.profileTheme) }
        : {}),
      ...(roles !== undefined ? { roles } : {})
    };
  }

  private toPublicDisplayNameStyle(value: unknown): DisplayNameStyle | undefined {
    if (value === undefined || value === null) {
      return undefined;
    }

    try {
      return this.toDisplayNameStyle(value as DisplayNameStyle);
    } catch (caughtError) {reportError(caughtError,'user.service.ts:869');
      // Display-name decoration is optional. Older profiles should still load
      // even when their saved decoration no longer matches the current schema.
      return undefined;
    }
  }

  private setMyUserFromProfile(profile: Partial<PublicUserProfile>): User {
    const user = this.toUserFromProfile({
      ...(this.myUser() ?? {}),
      ...profile,
      ...(profile.profilePicture !== undefined
        ? { profilePicture: profile.profilePicture }
        : {}),
      ...(profile.displayNameStyle !== undefined
        ? { displayNameStyle: profile.displayNameStyle }
        : {}),
      ...(profile.description !== undefined
        ? { description: profile.description }
        : {}),
      ...(profile.profileTheme !== undefined
        ? { profileTheme: profile.profileTheme }
        : {})
    });

    this.myUser.set(user);
    this.upsertUser(user);
    this.profileValidatedAt.set(user.userID, Date.now());

    return user;
  }

  private cacheUserProfile(
    profile: Partial<PublicUserProfile>,
    completeProfile: boolean
  ): void {
    const userID = profile.userID;

    if (!userID) {
      return;
    }

    const existingUser = this.getUserByID(userID);
    const cachedProfile = completeProfile
      ? {
        ...profile,
        ...(profile.roles === undefined && existingUser?.roles !== undefined
          ? { roles: existingUser.roles }
          : {})
      }
      : {
        ...(existingUser ?? {}),
        ...profile
      };

    if (!this.isCompleteUserProfile(cachedProfile)) {
      return;
    }

    const user = this.toUserFromProfile(cachedProfile);
    this.upsertUser(user);
    this.profileValidatedAt.set(user.userID, Date.now());

    if (this.myUser()?.userID === user.userID) {
      this.myUser.set(user);
    }
  }

  cacheUserProfilesFromApi(values: readonly unknown[]): User[] {
    return values.map(value => {
      const profile = this.toPublicUserProfilePatch(value);
      if (!this.isCompleteUserProfile(profile)) {
        throw new Error('User summary API returned an incomplete user summary.');
      }
      const user = this.toUserFromProfile({
        ...(this.getUserByID(profile.userID) ?? {}),
        ...profile
      });
      this.upsertUser(user);
      return user;
    });
  }

  private profileFromCachedUser(
    user: User,
    fields?: readonly PublicUserProfileField[]
  ): Partial<PublicUserProfile> {
    const profile: PublicUserProfile = {
      ...user,
      profilePicture: { ...user.profilePicture },
      ...(user.displayNameStyle ? { displayNameStyle: { ...user.displayNameStyle } } : {}),
      ...(user.profileTheme ? { profileTheme: { ...user.profileTheme } } : {}),
      ...(user.roles ? { roles: user.roles.map(role => ({ ...role })) } : {})
    };
    if (!fields) {
      return profile;
    }
    return Object.fromEntries(
      fields.filter(field => profile[field] !== undefined)
        .map(field => [field, profile[field]])
    ) as Partial<PublicUserProfile>;
  }

  private applyRealtimeUserUpdate(event: RealtimeEvent): void {
    if (!event.payload || typeof event.payload !== 'object' || Array.isArray(event.payload)) {
      return;
    }

    try {
      const profile = this.toPublicUserProfilePatch(
        (event.payload as Record<string, unknown>)['profile']
      );
      if (profile.userID) {
        this.profileReadRevisions.set(profile.userID, (this.profileReadRevisions.get(profile.userID) ?? 0) + 1);
      }
      this.cacheUserProfile(profile, true);
    } catch (caughtError) {reportError(caughtError,'user.service.ts:985');
      // Ignore malformed realtime payloads without disrupting future updates.
    }
  }

  private isCompleteUserProfile(
    profile: Partial<PublicUserProfile>
  ): profile is PublicUserProfile {
    return profile.userID !== undefined
      && profile.username !== undefined
      && profile.displayName !== undefined
      && profile.creationTimestamp !== undefined
      && profile.profilePicture !== undefined;
  }

  private toUserFromProfile(profile: Partial<PublicUserProfile>): User {
    const missingFields = [
      ['userID', profile.userID],
      ['username', profile.username],
      ['displayName', profile.displayName],
      ['creationTimestamp', profile.creationTimestamp],
      ['profilePicture', profile.profilePicture]
    ]
      .filter(([, value]) => value === undefined)
      .map(([field]) => field);

    if (missingFields.length) {
      throw new Error(`User profile API returned an incomplete profile: ${missingFields.join(', ')}.`);
    }

    return this.createUser({
      ...(profile.typingIndicator !== undefined ? {typingIndicator: profile.typingIndicator as string} : {}),
      ...(profile.presenceVisible !== undefined ? {presenceVisible: profile.presenceVisible} : {}),
      userID: profile.userID as UserID,
      username: profile.username as Username,
      displayName: profile.displayName as DisplayName,
      creationTimestamp: profile.creationTimestamp as EpochSecond | null,
      profilePicture: profile.profilePicture,
      ...(profile.displayNameStyle !== undefined
        ? { displayNameStyle: profile.displayNameStyle }
        : {}),
      ...(profile.description !== undefined
        ? { description: profile.description }
        : {}),
      ...(profile.profileTheme !== undefined
        ? { profileTheme: profile.profileTheme }
        : {}),
      ...(profile.roles !== undefined
        ? { roles: profile.roles }
        : {})
    });
  }

  private toProfileDescription(value: string): string {
    if (typeof value !== 'string') {
      throw new Error('Profile description must be a string.');
    }

    if (new TextEncoder().encode(value).length > 2048 || /[\u0000-\u001f\u007f-\u009f]/.test(value)) {
      throw new Error('Profile description exceeds the central profile limits.');
    }
    return value;
  }

  private toUserProfileRoles(value: unknown): readonly UserProfileRole[] {
    if (!Array.isArray(value)) {
      throw new Error('User profile roles must be an array.');
    }

    const seenRoles = new Set<string>();
    return value.map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new Error('User profile API returned an invalid role.');
      }

      const record = item as Record<string, unknown>;
      const role = typeof record['role'] === 'string' ? record['role'].trim() : '';
      const displayName = typeof record['displayName'] === 'string'
        ? record['displayName'].trim()
        : '';

      if (!role || !displayName || seenRoles.has(role)) {
        throw new Error('User profile API returned an invalid role.');
      }

      seenRoles.add(role);
      return { role, displayName };
    });
  }

  private toUserProfileTheme(value: UserProfileTheme): UserProfileTheme {
    if (!value || typeof value !== 'object') {
      throw new Error('Profile theme is required.');
    }

    return {
      accentColor: this.toHexColor(value.accentColor, 'Profile theme accent color'),
      ...(value.storyRing ? {storyRing: {
        start: this.toHexColor(value.storyRing.start, 'Story ring start color'),
        end: this.toHexColor(value.storyRing.end, 'Story ring end color'),
        ...(typeof value.storyRing.angle === 'number' && Number.isFinite(value.storyRing.angle)
          ? {angle: Math.max(0, Math.min(360, value.storyRing.angle))} : {}),
      }} : {}),
      ...(value.controlTextColor ? {controlTextColor: this.toHexColor(value.controlTextColor, 'Button and input text color')} : {}),
      secondaryAccentColor: this.toHexColor(
        value.secondaryAccentColor,
        'Profile theme secondary accent color'
      ),
      ...(value.pageBackgroundMediaID !== undefined
        ? { pageBackgroundMediaID: toUUIDv4(value.pageBackgroundMediaID) }
        : {}),
      pageBackgroundColor: this.toHexColor(
        value.pageBackgroundColor,
        'Profile theme page background color'
      ),
      pageBackgroundPosition: this.toProfileThemeString(
        value.pageBackgroundPosition,
        'pageBackgroundPosition'
      ),
      pageBackgroundSize: this.toProfileBackgroundSize(value.pageBackgroundSize),
      pageBackgroundOverlay: this.toProfileThemeString(
        value.pageBackgroundOverlay,
        'pageBackgroundOverlay'
      ),
      contentBlurPx: typeof value.contentBlurPx === 'number' && Number.isFinite(value.contentBlurPx)
        ? Math.max(0, Math.min(PROFILE_BACKDROP_BLUR.max, Math.round(value.contentBlurPx)))
        : PROFILE_BACKDROP_BLUR.default,
      contentBackground: this.toProfileThemeString(
        value.contentBackground,
        'contentBackground'
      )
    };
  }

  private toProfileBackgroundSize(value: string): ProfileBackgroundSize {
    const normalizedValue = value.trim().toLowerCase();

    switch (normalizedValue) {
      case 'cover':
      case 'contain':
      case 'auto':
        return normalizedValue;
      default:
        throw new Error(`Unsupported profile background size. Received: ${value}`);
    }
  }

  private toProfileThemeString(value: string, fieldName: string): string {
    if (typeof value !== 'string') {
      throw new Error(`Profile theme ${fieldName} must be a string.`);
    }

    const trimmedValue = value.trim();
    if (!trimmedValue) {
      throw new Error(`Profile theme ${fieldName} cannot be empty.`);
    }
    if (trimmedValue.length > 4096) {
      throw new Error(`Profile theme ${fieldName} cannot be longer than 4096 characters.`);
    }

    return trimmedValue;
  }

  private toUserProfilePicture(
    value?: {
      backgroundColor?: string;
      imageMediaID?: string;
    }, identity?: string
  ): UserProfilePicture {
    const backgroundColor = this.toProfilePictureBackgroundColor(
      value?.backgroundColor ?? (identity?.startsWith('pid_') ? defaultAvatarColor(identity) : DEFAULT_PROFILE_PICTURE_BACKGROUND_COLOR)
    );

    return value?.imageMediaID !== undefined
      ? {
        backgroundColor,
        imageMediaID: toUUIDv4(value.imageMediaID)
      }
      : { backgroundColor };
  }

  private validateUserProfilePicture(profilePicture: UserProfilePicture): void {
    if (!profilePicture) {
      throw new Error('Profile picture is required.');
    }

    this.toProfilePictureBackgroundColor(profilePicture.backgroundColor);

    if (profilePicture.imageMediaID !== undefined) {
      toUUIDv4(profilePicture.imageMediaID);
    }
  }

  private toProfilePictureBackgroundColor(value: string): string {
    return this.toHexColor(value, 'Profile picture background color');
  }

  private toDisplayNameStyleColor(value: string, fieldName: string): string {
    return this.toHexColor(value, `Display name style ${fieldName}`);
  }

  private toDisplayNameDecorations(value: DisplayNameDecorations): DisplayNameDecorations {
    if (
      value.glowColor === undefined &&
      (value.glowRadius !== undefined || value.glowIntensity !== undefined || value.glowOffsetX !== undefined || value.glowOffsetY !== undefined)
    ) {
      throw new Error('Display name style glowColor is required for glow controls.');
    }
    if (value.outlineColor === undefined && (value.outlineWidth !== undefined || value.outlineOffsetX !== undefined || value.outlineOffsetY !== undefined)) {
      throw new Error('Display name style outlineColor is required for outlineWidth.');
    }

    return {
      ...(value.glowOffsetX !== undefined ? {glowOffsetX: this.toDisplayNameStyleNumber(value.glowOffsetX, 'glowOffsetX', DISPLAY_NAME_STYLE_LIMITS.effectOffset)} : {}),
      ...(value.glowOffsetY !== undefined ? {glowOffsetY: this.toDisplayNameStyleNumber(value.glowOffsetY, 'glowOffsetY', DISPLAY_NAME_STYLE_LIMITS.effectOffset)} : {}),
      ...(value.outlineOffsetX !== undefined ? {outlineOffsetX: this.toDisplayNameStyleNumber(value.outlineOffsetX, 'outlineOffsetX', DISPLAY_NAME_STYLE_LIMITS.effectOffset)} : {}),
      ...(value.outlineOffsetY !== undefined ? {outlineOffsetY: this.toDisplayNameStyleNumber(value.outlineOffsetY, 'outlineOffsetY', DISPLAY_NAME_STYLE_LIMITS.effectOffset)} : {}),
      ...(value.font !== undefined ? {font: parseNameFont(value.font)} : {}),
      letterSpacing: this.toDisplayNameStyleNumber(
        value.letterSpacing,
        'letterSpacing',
        DISPLAY_NAME_STYLE_LIMITS.letterSpacing,
      ),
      ...(value.glowColor !== undefined
        ? {
            glowColor: this.toDisplayNameStyleColor(value.glowColor, 'glowColor'),
            glowRadius: this.toDisplayNameStyleNumber(
              value.glowRadius,
              'glowRadius',
              DISPLAY_NAME_STYLE_LIMITS.glowRadius,
            ),
            glowIntensity: this.toDisplayNameStyleNumber(
              value.glowIntensity,
              'glowIntensity',
              DISPLAY_NAME_STYLE_LIMITS.glowIntensity,
            )
          }
        : {}),
      ...(value.outlineColor !== undefined
        ? {
            outlineColor: this.toDisplayNameStyleColor(value.outlineColor, 'outlineColor'),
            outlineWidth: this.toDisplayNameStyleNumber(
              value.outlineWidth,
              'outlineWidth',
              DISPLAY_NAME_STYLE_LIMITS.outlineWidth,
            )
          }
        : {})
    };
  }

  private toDisplayNameStyleNumber(
    value: number | undefined,
    fieldName: string,
    limits: { readonly min: number; readonly max: number },
  ): number {
    if (
      typeof value !== 'number' ||
      !Number.isInteger(value) ||
      value < limits.min ||
      value > limits.max
    ) {
      throw new Error(
        `Display name style ${fieldName} must be an integer between ${limits.min} and ${limits.max}. Received: ${value}`,
      );
    }
    return value;
  }

  private toDisplayNameGradientType(value: string): DisplayNameGradientType {
    if (typeof value !== 'string') {
      throw new Error(`Unsupported display name gradient type. Received: ${value}`);
    }

    const normalizedValue = value.trim().toLowerCase();

    switch (normalizedValue) {
      case 'horizontal':
      case 'vertical':
      case 'radial':
      case 'conic':
        return normalizedValue;

      default:
        throw new Error(`Unsupported display name gradient type. Received: ${value}`);
    }
  }

  private toHexColor(value: string, fieldLabel: string): string {
    const normalizedValue = parseProfileColor(value);
    if (normalizedValue !== null) return normalizedValue;
    throw new Error(`${fieldLabel} must be a valid color.`);
  }

  private toErrorMessage(error: unknown): string {
    if (error instanceof Error && error.message) {
      return error.message;
    }

    return 'Unable to load the current user profile.';
  }
}
