import {reportError} from '@core/services/report-error';
import { bootstrapApplication } from '@angular/platform-browser';
import {prepareBrowserHost} from '@core/runtime/central-host.mjs';
const start = async () => {
  await prepareBrowserHost();
  if (window.pulchraNotification) {
    document.documentElement.classList.add('desktop-notifications');
    const {DesktopNotificationWindowComponent} = await import('@shared/components/desktop-notification-window.component');
    return bootstrapApplication(DesktopNotificationWindowComponent);
  }
  const [{AppShell}, {appStandardLibraryConfig}] = await Promise.all([
    import('@shared/layout/app-shell/app-shell.component'), import('@core/providers/app.config.standard-library'),
  ]);
  return bootstrapApplication(AppShell, appStandardLibraryConfig);
};
start()
  .catch((err) => {reportError(err,'main.ts:5');return console.error(err);});
