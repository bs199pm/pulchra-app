import {reportError} from '@core/services/report-error';
import {computed, DestroyRef, inject, Injectable, Injector, signal} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {ApiService} from './api.service';

const PATH = '/users/me/preferences/pinned-channels';
const CHANNEL_ID = /^scope_[a-z2-7]{51}[aq]$/;
interface PinnedChannels {channelIDs: readonly string[];}
const DEFAULTS: PinnedChannels = {channelIDs: []};

/** Private account preferences, persisted in protected local host storage. */
@Injectable({providedIn: 'root'})
export class PinnedChannelsService {
  // LoginService reads MessageBoardService; resolve the API only after that
  // service has been constructed and is ready to load account preferences.
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private listening = false;
  private get api(): ApiService { return this.injector.get(ApiService); }
  private readonly values = signal<PinnedChannels>(DEFAULTS);
  private session: string | null = null;
  private generation = 0;
  private read: Promise<boolean> | null = null;
  readonly ready = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly preferences = computed(() => this.ready() && this.session === this.api.sessionToken() ? this.values() : DEFAULTS);

  isPinned(channelID: string): boolean { return this.preferences().channelIDs.includes(channelID); }

  toggle(channelID: string): Promise<boolean> {
    const ids = this.preferences().channelIDs;
    return this.save(this.isPinned(channelID) ? ids.filter(id => id !== channelID) : [...ids, channelID]);
  }

  async reorder(channelIDs: readonly string[]): Promise<boolean> {
    const visible = new Set(channelIDs);
    // Keep pins from other communities in their existing slots.
    let index = 0;
    return this.save(this.preferences().channelIDs.map(id => visible.has(id) ? channelIDs[index++] : id));
  }

  load(): Promise<boolean> {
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
      const preferences = value as Partial<PinnedChannels>;
      if (!Array.isArray(preferences.channelIDs)
        || preferences.channelIDs.length > 1024 || new Set(preferences.channelIDs).size !== preferences.channelIDs.length
        || preferences.channelIDs.some(id => typeof id !== 'string' || !CHANNEL_ID.test(id))) throw new Error('Invalid preferences');
      this.values.set({channelIDs: [...preferences.channelIDs]});
      this.ready.set(true);
      return true;
    }).catch((caughtError) => {reportError(caughtError,'pinned-channels.service.ts:45');
      if (this.current(generation)) this.error.set('Could not load pinned channels. Please retry.');
      return false;
    }).finally(() => { if (this.current(generation)) this.read = null; });
    return this.read;
  }

  private async save(channelIDs: readonly string[]): Promise<boolean> {
    if (!this.ready() || this.saving() || this.session !== this.api.sessionToken()
      || channelIDs.some(id => !CHANNEL_ID.test(id)) || new Set(channelIDs).size !== channelIDs.length) return false;
    if (channelIDs.length > 1024) { this.error.set('Too many pinned channels. Unpin a channel first.'); return false; }
    const next = {channelIDs: [...channelIDs]};
    const generation = this.generation;
    this.saving.set(true);
    this.error.set('');
    try {
      await this.api.put(PATH, next);
      if (!this.current(generation)) return false;
      this.values.set(next);
      return true;
    } catch (caughtError) {reportError(caughtError,'pinned-channels.service.ts:81');
      if (this.current(generation)) this.error.set('Could not save pinned channels. Please try again.');
      return false;
    } finally { if (this.current(generation)) this.saving.set(false); }
  }

  private current(generation: number): boolean {
    return generation === this.generation && this.session === this.api.sessionToken();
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
