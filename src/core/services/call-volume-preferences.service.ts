import {reportError} from '@core/services/report-error';
import {inject, Injectable, InjectionToken, signal} from '@angular/core';


export interface CallVolumeStore {
  read(listenerID: string, participantID: string): Promise<number>;
  write(listenerID: string, participantID: string, percent: number): Promise<void>;
}
export const CALL_VOLUME_STORE = new InjectionToken<CallVolumeStore>('CALL_VOLUME_STORE', {
  providedIn: 'root', factory: () => {
    // Call volume is presentation state for this app session. The central SDK
    // has no call-volume persistence endpoint; do not invoke the retired bridge.
    const values = new Map<string, number>();
    const key = (listener: string, person: string) => JSON.stringify([listener, person]);
    return {
      async read(listener, person) { return values.get(key(listener, person)) ?? 100; },
      async write(listener, person, percent) { values.set(key(listener, person), callVolumePercent(percent)); },
    };
  },
});

export function callVolumePercent(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(200, Math.round(value))) : 100;
}
interface Entry { value: number; loaded: boolean; loadFailed: boolean; saveFailed: boolean; version: number; writes: Promise<void> }

/** Session-local presentation preferences, never sent to peers. */
@Injectable({providedIn: 'root'})
export class CallVolumePreferencesService {
  private readonly store = inject(CALL_VOLUME_STORE);
  private readonly values = new Map<string, Entry>();
  private readonly revision = signal(0);
  saveFailed(listenerID: string | null, participantID: string): boolean {
    this.revision();
    return this.entry(listenerID, participantID)?.saveFailed ?? false;
  }

  volume(listenerID: string | null, participantID: string): number {
    this.revision();
    return this.entry(listenerID, participantID)?.value ?? 100;
  }
  ready(listenerID: string | null, participantID: string): boolean {
    this.revision();
    return this.entry(listenerID, participantID)?.loaded ?? false;
  }
  loadFailed(listenerID: string | null, participantID: string): boolean {
    this.revision();
    return this.entry(listenerID, participantID)?.loadFailed ?? false;
  }
  setVolume(listenerID: string | null, participantID: string, percent: number): void {
    const entry = this.entry(listenerID, participantID);
    if (!entry || !listenerID) return;
    const value = callVolumePercent(percent);
    entry.value = value; entry.loaded = true; entry.loadFailed = false; entry.saveFailed = false;
    const version = ++entry.version;
    this.revision.update(value => value + 1);
    // Serial writes prevent an older slider position overwriting the final choice.
    entry.writes = entry.writes.then(() => this.store.write(listenerID, participantID, value))
      .then(() => { if (entry.version === version) { entry.saveFailed = false; this.revision.update(value => value + 1); } })
      .catch((caughtError) => {reportError(caughtError,'call-volume-preferences.service.ts:64'); if (entry.version === version) { entry.saveFailed = true; this.revision.update(value => value + 1); } });
  }
  private entry(listenerID: string | null, participantID: string): Entry | null {
    if (!listenerID || !participantID || listenerID.length > 256 || participantID.length > 256) return null;
    const key = JSON.stringify([listenerID, participantID]);
    let entry = this.values.get(key);
    if (!entry) {
      entry = {value: 100, loaded: false, loadFailed: false, saveFailed: false, version: 0, writes: Promise.resolve()};
      this.values.set(key, entry);
      const retained = entry;
      void this.store.read(listenerID, participantID).then(value => {
        if (retained.version === 0) { retained.value = callVolumePercent(value); retained.loaded = true; }
      }).catch((caughtError) => {reportError(caughtError,'call-volume-preferences.service.ts:76'); if (retained.version === 0) retained.loadFailed = true; }).finally(() => {
        this.revision.update(value => value + 1);
      });
    }
    return entry;
  }
}
