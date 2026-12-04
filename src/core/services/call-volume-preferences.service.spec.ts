
import {TestBed} from '@angular/core/testing';
import {CALL_VOLUME_STORE, CallVolumePreferencesService, type CallVolumeStore} from './call-volume-preferences.service';

const tick = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
describe('CallVolumePreferencesService', () => {
  afterEach(() => TestBed.resetTestingModule());
  it('keeps session volumes isolated without invoking the removed call bridge', async () => {
    const store = TestBed.inject(CALL_VOLUME_STORE);
    expect(await store.read('listener', 'participant')).toBe(100);
    await store.write('listener', 'participant', 0);
    expect(await store.read('listener', 'participant')).toBe(0);
    expect(await store.read('another-listener', 'participant')).toBe(100);
  });
  it('retains each person separately across service restarts and isolates listener accounts', async () => {
    const saved = new Map<string, number>();
    const store: CallVolumeStore = {
      read: async (owner, person) => saved.get(`${owner}:${person}`) ?? 100,
      write: async (owner, person, value) => { saved.set(`${owner}:${person}`, value); },
    };
    const create = () => {
      TestBed.configureTestingModule({providers: [{provide: CALL_VOLUME_STORE, useValue: store}]});
      return TestBed.inject(CallVolumePreferencesService);
    };
    let service = create();
    service.setVolume('me', 'quiet-person', 200);
    service.setVolume('me', 'loud-person', 0);
    await tick();
    TestBed.resetTestingModule(); service = create();
    expect(service.ready('me', 'quiet-person')).toBe(false);
    service.volume('me', 'loud-person'); service.volume('another-account', 'quiet-person');
    await tick();
    expect(service.volume('me', 'quiet-person')).toBe(200);
    expect(service.volume('me', 'loud-person')).toBe(0);
    expect(service.volume('another-account', 'quiet-person')).toBe(100);
    service.setVolume('me', 'loud-person', 100); await tick();
    expect(saved.get('me:loud-person')).toBe(100);
  });
  it('keeps audio gated when a saved level cannot be read until the listener chooses a level', async () => {
    TestBed.configureTestingModule({providers: [{provide: CALL_VOLUME_STORE, useValue: {
      read: async () => { throw new Error('locked'); }, write: async () => undefined,
    }}]});
    const service = TestBed.inject(CallVolumePreferencesService);
    expect(service.ready('me', 'bob')).toBe(false); await tick();
    expect(service.ready('me', 'bob')).toBe(false); expect(service.loadFailed('me', 'bob')).toBe(true);
    service.setVolume('me', 'bob', 50);
    expect(service.ready('me', 'bob')).toBe(true); expect(service.loadFailed('me', 'bob')).toBe(false);
  });
  it('does not let a slow load overwrite a newer slider choice; serializes saves and reports failures', async () => {
    let resolveRead!: (value: number) => void;
    let resolveWrite!: () => void;
    const writes: number[] = [];
    const store: CallVolumeStore = {
      read: () => new Promise(resolve => { resolveRead = resolve; }),
      write: async (_owner, _person, value) => {
        writes.push(value);
        if (writes.length === 1) await new Promise<void>(resolve => { resolveWrite = resolve; });
        else throw new Error('disk unavailable');
      },
    };
    TestBed.configureTestingModule({providers: [{provide: CALL_VOLUME_STORE, useValue: store}]});
    const service = TestBed.inject(CallVolumePreferencesService);
    service.volume('me', 'person'); service.setVolume('me', 'person', 150); service.setVolume('me', 'person', 0);
    await tick(); expect(writes).toEqual([150]);
    resolveRead(50); resolveWrite(); await tick();
    expect(writes).toEqual([150, 0]); expect(service.volume('me', 'person')).toBe(0);
    expect(service.saveFailed('me', 'person')).toBe(true);
  });
});
