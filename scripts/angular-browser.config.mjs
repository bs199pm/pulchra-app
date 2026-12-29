import {playwright} from '@vitest/browser-playwright';

export default {
  test: {
    // Leave CPU available for WebCodecs and animation frames.
    maxWorkers: 3,
    browser: {
      enabled: true,
      headless: true,
      provider: playwright({
        launchOptions: {
          channel: process.platform === 'win32' ? 'msedge' : undefined,
          args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
        },
      }),
      instances: [{browser: 'chromium'}],
    },
  },
};
