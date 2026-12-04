import {TestBed} from '@angular/core/testing';
import {afterEach, describe, expect, it, vi} from 'vitest';
import metadata from '../../../package.json';
import {PULCHRA_APP_VERSION_READER} from './app-version';

describe('application version reader', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses the installed desktop version instead of the source package version', async () => {
    vi.stubGlobal('window', {pulchraDesktop: {updates: {
      state: async () => ({currentVersion: '9.8.7'}),
    }}});
    expect(await TestBed.inject(PULCHRA_APP_VERSION_READER)()).toBe('9.8.7');
  });

  it('uses the installed background version in the browser', async () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('location', {hostname: 'pulchra.mors'});
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({version: '0.1.396'})));
    vi.stubGlobal('fetch', request);
    expect(await TestBed.inject(PULCHRA_APP_VERSION_READER)()).toBe('0.1.396');
    expect(request).toHaveBeenCalledWith('/app-version.json', expect.objectContaining({cache: 'no-store'}));
  });

  it('uses the source package version only when the development bridge has no runtime', async () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', {status: 404})));
    expect(await TestBed.inject(PULCHRA_APP_VERSION_READER)()).toBe(metadata.version);
  });

  it('does not show a development version when installed browser metadata is unavailable', async () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('location', {hostname: 'pulchra.mors'});
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', {status: 404})));
    await expect(TestBed.inject(PULCHRA_APP_VERSION_READER)()).rejects.toThrow('Application version unavailable');
  });

  it('does not substitute an incorrect source version when desktop IPC fails', async () => {
    vi.stubGlobal('window', {pulchraDesktop: {updates: {
      state: async () => {throw new Error('IPC unavailable');},
    }}});
    await expect(TestBed.inject(PULCHRA_APP_VERSION_READER)()).rejects.toThrow('IPC unavailable');
  });
});
