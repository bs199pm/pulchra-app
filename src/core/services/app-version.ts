import {InjectionToken} from '@angular/core';
import metadata from '../../../package.json';

export type AppVersionReader = () => Promise<string>;

export const PULCHRA_APP_VERSION_READER = new InjectionToken<AppVersionReader>(
  'PULCHRA_APP_VERSION_READER',
  {factory: () => async () => {
    const desktopUpdates = globalThis.window?.pulchraDesktop?.updates;
    if (desktopUpdates) return (await desktopUpdates.state()).currentVersion;
    if (globalThis.location?.hostname === 'pulchra.mors') {
      const response = await fetch('/app-version.json', {cache: 'no-store', credentials: 'omit', redirect: 'error'});
      if (!response.ok) throw new Error('Application version unavailable');
      const value: unknown = (await response.json()).version;
      if (typeof value !== 'string' || !/^\d+\.\d+\.\d+$/.test(value)) throw new Error('Application version unavailable');
      return value;
    }
    return metadata.version;
  }},
);
