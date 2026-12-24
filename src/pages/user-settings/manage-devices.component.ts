import {ChangeDetectionStrategy, Component, inject, signal} from '@angular/core';
import {DatePipe} from '@angular/common';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideMonitor, lucideAppWindowMac, lucideTerminal, lucidePencil, lucideLogOut, lucideTrash2} from '@ng-icons/lucide';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {HlmSeparatorImports} from '@spartan-ng/helm/separator';
import {Skeleton} from '@shared/components/skeleton/skeleton';
import {AccountSecurityService} from '@core/services/account-security.service';
import {DeviceAuthorizationService, type ManagedDevice} from '@core/services/device-authorization.service';

const titles = {
  rename:'Rename device', signOut:'Sign out device', signOutOthers:'Sign out all other devices', remove:'Remove device',
};
type Action = keyof typeof titles;

@Component({
  selector:'app-manage-devices',
  changeDetection:ChangeDetectionStrategy.OnPush,
  imports:[DatePipe, NgIcon, HlmButtonImports, HlmDialogImports, HlmInputImports, HlmSeparatorImports, Skeleton],
  providers:[provideIcons({lucideMonitor,lucideAppWindowMac,lucideTerminal,lucidePencil,lucideLogOut,lucideTrash2})],
  templateUrl:'./manage-devices.component.html',
  styles:[`
    :host { display:block }
    h2 { font-size:1rem; font-weight:600 }
    p { font-size:.875rem; line-height:1.5; color:var(--muted-foreground) }
    .row { display:flex; align-items:center; flex-wrap:wrap; gap:.75rem; padding-block:1.25rem }
    .copy { min-width:0; flex:1 1 14rem; overflow-wrap:anywhere }
    .actions { display:flex; align-items:center; flex-wrap:wrap; gap:.5rem }
    .status { font-size:.75rem; border:1px solid var(--border); border-radius:99px; padding:.1rem .5rem }
    .dot { display:inline-block; width:.45rem; height:.45rem; background:var(--muted-foreground); border-radius:50%; margin-right:.3rem }
    .online { background:#51bc5a }
  `]
})
export class ManageDevicesComponent {
  readonly service = inject(DeviceAuthorizationService);
  private readonly security = inject(AccountSecurityService);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly dialog = signal<{action:Action; device?:ManagedDevice; revision:number}|null>(null);
  readonly titles = titles;
  readonly mfa = signal(false);

  ngOnInit() { void this.service.refresh(); }

  name(device:ManagedDevice) {
    return device.label || (device.platform || 'Device') + ' \u00b7 ' + device.id.slice(-6);
  }

  async decide(id:string, approve:boolean) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.service.decide(id,approve);
      await this.service.refresh();
    } catch { this.error.set('Could not update the request. It may have expired.'); }
    finally { this.busy.set(false); }
  }

  async open(action:Action, device?:ManagedDevice) {
    if (this.busy()) return;
    this.error.set('');
    const revision = Number(this.service.list()?.revision);
    if (action === 'remove') {
      this.busy.set(true);
      try { this.mfa.set((await this.security.status()).mfa_enabled); }
      catch { this.error.set('Could not check your security settings.'); return; }
      finally { this.busy.set(false); }
    }
    this.dialog.set({action,device,revision});
  }

  close() {
    if (!this.busy()) { this.dialog.set(null); this.error.set(''); }
  }

  async submit(event:Event) {
    event.preventDefault();
    const dialog = this.dialog();
    if (!dialog || this.busy()) return;
    const {action,device,revision} = dialog;
    const data = new FormData(event.currentTarget as HTMLFormElement);
    this.busy.set(true);
    this.error.set('');
    try {
      await this.service.manage({action,deviceId:device?.id,
        ...(action === 'rename' ? {label:String(data.get('label')).trim()} : {}),
        ...(action === 'remove' ? {revision,requestId:crypto.randomUUID().replaceAll('-',''),
          passphrase:String(data.get('password')),code:data.get('code') as string|null} : {})});
      this.dialog.set(null);
      await this.service.refresh();
    } catch {
      this.error.set(action === 'remove' ? 'Could not remove this device. Check your credentials and refresh the list.' : 'Could not update the device. Please try again.');
    } finally { this.busy.set(false); }
  }
}
