import {TestBed} from '@angular/core/testing';
import {WEBRTC_PLATFORM} from './calls-v1';
import {NativeDialogTracker} from '@core/services/native-dialog-tracker';

describe('WebRTC capture permission dialogs', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    TestBed.resetTestingModule();
  });

  for (const method of ['getUserMedia', 'getDisplayMedia'] as const) {
    it(`keeps the app unshielded during ${method} permission and restores focus protection after denial`, async () => {
      let deny!: (error: Error) => void;
      const capture = new Promise<MediaStream>((_resolve, reject) => { deny = reject; });
      vi.stubGlobal('navigator', {mediaDevices: {[method]: () => capture}});
      const dialogs = TestBed.inject(NativeDialogTracker);
      const platform = TestBed.inject(WEBRTC_PLATFORM);

      const pending = platform[method]({audio: true, video: true});
      expect(dialogs.blurExempt()).toBe(true);
      deny(new Error('Permission denied'));
      await expect(pending).rejects.toThrow('Permission denied');
      expect(dialogs.blurExempt()).toBe(false);
    });
  }
});
