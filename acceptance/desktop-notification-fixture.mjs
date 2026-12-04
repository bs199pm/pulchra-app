import path from 'node:path';
import {writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {_electron as electron} from 'playwright-core';
import executablePath from 'electron';
import {testDirectory, onCleanup} from './test-workspace.mjs';

export async function launchNotificationDesktop(t, {duration = 8000} = {}) {
  const directory = await testDirectory(t, 'desktop-notifications-');
  const root = path.resolve(process.env.PULCHRA_NOTIFICATION_UI ?? fileURLToPath(new URL('../.package-work/ui/browser', import.meta.url)));
  let desktop;
  onCleanup(t, async attempt => {
    await attempt(async () => {if (desktop) await desktop.evaluate(async () => {
      globalThis.notifications.dispose();
    });});
    await attempt(() => desktop?.close());
  });
  const entry = path.join(directory, 'main.mjs');
  await writeFile(entry, `
    import {app, BrowserWindow, protocol} from 'electron';
    import {installUiProtocol} from ${JSON.stringify(new URL('../desktop/ui-protocol.mjs', import.meta.url).href)};
    protocol.registerSchemesAsPrivileged([{scheme:'pulchra-ui',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true,stream:true}}]);
    import {createDesktopNotifications} from ${JSON.stringify(new URL('../desktop/notifications.mjs', import.meta.url).href)};
    import {notificationArtwork,createNotificationArtwork} from ${JSON.stringify(new URL('../src/core/runtime/notification-artwork.mjs', import.meta.url).href)};
    globalThis.notificationArtwork = notificationArtwork;
    globalThis.createNotificationArtwork = createNotificationArtwork;
    app.setPath('userData', ${JSON.stringify(directory)});
    app.on('window-all-closed', () => {});
    void app.whenReady().then(async () => {
    globalThis.events = [];
    globalThis.notifications = createDesktopNotifications({duration:${duration},
      url: () => 'pulchra-ui://app/__notifications',
      installProtocol:protocol=>installUiProtocol({protocol,root:${JSON.stringify(root)},hostOrigin:"'none'"}),
      openDesktop: uri => globalThis.events.push({kind: 'open', uri}),
      mute: request => globalThis.muteNotification ? globalThis.muteNotification(request) : false,
      log: {event: (kind, data) => globalThis.events.push({kind, ...data}),
        error: (kind, error) => globalThis.events.push({kind, error: String(error)})}
    });
    await new BrowserWindow({show:false}).loadURL('about:blank');
    });
  `);
  const env = {...process.env}; delete env.ELECTRON_RUN_AS_NODE;
  desktop = await electron.launch({executablePath, args: [entry], env, timeout: 15000});
  await desktop.firstWindow();
  return desktop;
}
