import {reportError} from '@core/services/report-error';
import {DestroyRef, inject, Injectable, signal} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {ApiService} from './api.service';

const PATH = '/users/me/preferences/channel-notifications';
const SCOPE_ID = /^scope_[a-z2-7]{51}[aq]$/;
const MAX_DATE = 8_640_000_000_000_000;
export const NOTIFICATION_MUTE_DURATIONS = [
  {label: 'For 15 minutes', duration: 15 * 60_000},
  {label: 'For 1 hour', duration: 3600_000},
  {label: 'For 8 hours', duration: 8 * 3600_000},
  {label: 'For 1 day', duration: 86400_000},
  {label: 'For 1 week', duration: 7 * 86400_000},
  {label: 'Until I turn it back on', duration: 0},
] as const;

/** Private, durable account preferences in the native store. Zero means indefinite. */
@Injectable({providedIn: 'root'})
export class ChannelNotificationPreferencesService {
  private readonly api = inject(ApiService);
  private readonly values = signal<ReadonlyMap<string, number>>(new Map());
  private readonly clock = signal(0);
  private session: string | null = null;
  private generation = 0;
  private read: Promise<boolean> | null = null;
  private timer?: ReturnType<typeof setTimeout>;
  readonly ready = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');

  constructor() {
    this.api.sessionChanged.pipe(takeUntilDestroyed()).subscribe(() => this.reset());
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  mutedUntil(channelID: string): number | undefined {
    this.clock();
    if (this.session !== this.api.sessionToken() || !this.ready()) return undefined;
    const until = this.values().get(channelID);
    return until === 0 || until !== undefined && until > Date.now() ? until : undefined;
  }

  isMuted(channelID: string): boolean { return this.mutedUntil(channelID) !== undefined; }
  isCommunityMuted(communityID: string): boolean { return this.mutedUntil(communityID) !== undefined; }

  refresh(): Promise<boolean> { this.reset(); return this.load(); }

  load(): Promise<boolean> {
    const session = this.api.sessionToken();
    if (this.session !== session) this.reset();
    this.session = session;
    if (this.ready()) return Promise.resolve(true);
    if (this.read) return this.read;
    const generation = this.generation;
    this.error.set('');
    this.read = this.api.get<{mutes: Record<string, number>}>(PATH).then(value => {
      if (!this.current(generation)) return false;
      if (!value || !value.mutes || typeof value.mutes !== 'object' || Array.isArray(value.mutes)) throw new Error('Invalid preferences');
      if (Object.keys(value).some(key => key !== 'mutes')) throw new Error('Invalid preferences');
      const entries = Object.entries(value.mutes);
      if (entries.some(([id]) => !SCOPE_ID.test(id))) throw new Error('Invalid preferences');
      if (entries.length > 1024 || entries.some(([, until]) =>
        !Number.isSafeInteger(until) || until < 0 || until > MAX_DATE)) throw new Error('Invalid preferences');
      this.values.set(new Map(entries));
      this.ready.set(true);
      this.scheduleExpiry();
      return true;
    }).catch((caughtError) => {reportError(caughtError,'channel-notification-preferences.service.ts:55');
      if (this.current(generation)) this.error.set('Could not load notification settings. Please retry.');
      return false;
    }).finally(() => { if (this.current(generation)) this.read = null; });
    return this.read;
  }

  setMute(channelID: string, duration: number | null): Promise<boolean> {
    return SCOPE_ID.test(channelID) ? this.updateMute(channelID, duration) : Promise.resolve(false);
  }

  setCommunityMute(communityID: string, duration: number | null): Promise<boolean> {
    return SCOPE_ID.test(communityID) ? this.updateMute(communityID, duration) : Promise.resolve(false);
  }

  private async updateMute(channelID: string, duration: number | null): Promise<boolean> {
    if (!this.ready() || this.saving() || this.session !== this.api.sessionToken()
      || duration !== null && (!Number.isSafeInteger(duration) || duration < 0 || duration > 7 * 86400_000)) return false;
    const generation = this.generation;
    const previous = this.values();
    const now = Date.now();
    const next = new Map([...previous].filter(([, until]) => until === 0 || until > now));
    if (duration === null) next.delete(channelID);
    else next.set(channelID, duration === 0 ? 0 : now + duration);
    if (next.size > 1024) { this.error.set('Too many muted channels and communities. Remove another mute first.'); return false; }
    this.values.set(next);
    this.saving.set(true);
    this.error.set('');
    this.scheduleExpiry();
    try {
      await this.api.put(PATH, {mutes: Object.fromEntries(next)});
      return this.current(generation);
    } catch (caughtError) {reportError(caughtError,'channel-notification-preferences.service.ts:104');
      if (this.current(generation)) {
        this.values.set(previous);
        this.scheduleExpiry();
        this.error.set('Could not save notification settings. Please try again.');
      }
      return false;
    } finally { if (this.current(generation)) this.saving.set(false); }
  }

  private current(generation: number): boolean {
    return generation === this.generation && this.session === this.api.sessionToken();
  }

  private scheduleExpiry(): void {
    clearTimeout(this.timer);
    const now = Date.now();
    const expiry = Math.min(...[...this.values().values()].filter(until => until > now));
    if (Number.isFinite(expiry)) this.timer = setTimeout(() => {
      this.clock.update(value => value + 1);
      this.scheduleExpiry();
    }, Math.min(expiry - now, 2_147_483_647));
  }

  private reset(): void {
    this.generation++;
    clearTimeout(this.timer);
    this.session = null;
    this.read = null;
    this.values.set(new Map());
    this.ready.set(false);
    this.saving.set(false);
    this.error.set('');
  }
}
