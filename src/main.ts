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
  .catch((err) => {
    reportError(err,'main.ts:5');
    const notice = document.createElement('main');
    notice.setAttribute('role', 'alert');
    const heading = document.createElement('h1');
    heading.textContent = 'Pulchra could not start';
    notice.append(heading);
    if (err?.code === 'integration_missing' && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
      const message = document.createElement('p');
      message.textContent = 'This development preview cannot connect to your account. Open the local Pulchra host to sign in.';
      const link = document.createElement('a');
      link.href = 'https://pulchra.mors/';
      link.textContent = 'Open Pulchra';
      notice.append(message, link);
    }
    document.body.replaceChildren(notice);
  });
