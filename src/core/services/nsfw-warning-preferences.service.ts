import {reportError} from '@core/services/report-error';
import {computed, DestroyRef, inject, Injectable, Injector, signal} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {ApiService} from './api.service';

const PATH = '/users/me/preferences/nsfw-warnings';
const CHANNEL_ID = /^scope_[a-z2-7]{51}[aq]$/;
interface WarningPreferences {disableAll: boolean; channelIDs: readonly string[];}
const DEFAULTS: WarningPreferences = {disableAll: false, channelIDs: []};

/** Private account preferences, persisted by the protected local host. */
@Injectable({providedIn: 'root'})
export class NsfwWarningPreferencesService {
  // LoginService reads MessageBoardService; resolve the API only after that
  // service has been constructed and is ready to load account preferences.
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private listening = false;
  private get api(): ApiService { return this.injector.get(ApiService); }
  private readonly values = signal<WarningPreferences>(DEFAULTS);
  private session: string | null = null;
  private generation = 0;
  private read: Promise<boolean> | null = null;
  readonly ready = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly preferences = computed(() => this.ready() && this.session === this.api.sessionToken() ? this.values() : DEFAULTS);

  skipsWarning(channelID: string): boolean {
    const value = this.preferences();
    return value.disableAll || value.channelIDs.includes(channelID);
  }

  load(): Promise<boolean> {
    if (this.destroyRef.destroyed) return Promise.resolve(false);
    if (!this.listening) {
      this.api.sessionChanged.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.reset());
      this.listening = true;
    }
    const session = this.api.sessionToken();
    if (this.session !== session) this.reset();
    this.session = session;
    if (this.ready()) return Promise.resolve(true);
    if (this.read) return this.read;
    const generation = this.generation;
    this.error.set('');
    this.read = this.api.get<unknown>(PATH).then(value => {
      if (!this.current(generation)) return false;
      if (!value || typeof value !== 'object') throw new Error('Invalid preferences');
      const preferences = value as Partial<WarningPreferences>;
      if (typeof preferences.disableAll !== 'boolean' || !Array.isArray(preferences.channelIDs)
        || preferences.channelIDs.length > 1024 || new Set(preferences.channelIDs).size !== preferences.channelIDs.length
        || preferences.channelIDs.some(id => typeof id !== 'string' || !CHANNEL_ID.test(id))) throw new Error('Invalid preferences');
      this.values.set({disableAll: preferences.disableAll, channelIDs: [...preferences.channelIDs]});
      this.ready.set(true);
      return true;
    }).catch((caughtError) => {reportError(caughtError,'nsfw-warning-preferences.service.ts:45');
      if (this.current(generation)) this.error.set('Could not load content warning settings. Please retry.');
      return false;
    }).finally(() => { if (this.current(generation)) this.read = null; });
    return this.read;
  }

  async update(change: {disableAll?: boolean; channelID?: string; disableChannel?: boolean; removeChannelIDs?: ReadonlySet<string>}): Promise<boolean> {
    if (this.destroyRef.destroyed || !this.ready() || this.saving() || this.session !== this.api.sessionToken()
      || change.channelID !== undefined && !CHANNEL_ID.test(change.channelID)) return false;
    const previous = this.values();
    const ids = new Set(previous.channelIDs);
    change.removeChannelIDs?.forEach(id => ids.delete(id));
    if (change.channelID !== undefined && change.disableChannel !== undefined) {
      if (change.disableChannel) ids.add(change.channelID);
      else ids.delete(change.channelID);
    }
    if (ids.size > 1024) { this.error.set('Too many channel exceptions. Remove an exception first.'); return false; }
    const next = {disableAll: change.disableAll ?? previous.disableAll, channelIDs: [...ids]};
    const generation = this.generation;
    this.saving.set(true);
    this.error.set('');
    try {
      await this.api.put(PATH, next);
      if (!this.current(generation)) return false;
      this.values.set(next);
      return true;
    } catch (caughtError) {reportError(caughtError,'nsfw-warning-preferences.service.ts:81');
      if (this.current(generation)) this.error.set('Could not save content warning settings. Please try again.');
      return false;
    } finally { if (this.current(generation)) this.saving.set(false); }
  }

  private current(generation: number): boolean {
    return !this.destroyRef.destroyed && generation === this.generation && this.session === this.api.sessionToken();
  }

  private reset(): void {
    this.generation++;
    this.session = null;
    this.read = null;
    this.values.set(DEFAULTS);
    this.ready.set(false);
    this.saving.set(false);
    this.error.set('');
  }
}
