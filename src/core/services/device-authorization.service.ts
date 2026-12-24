import {Injectable, inject, signal} from '@angular/core';
import {LOCAL_HOST_ACCOUNT, OBSERVE_ACCOUNT_TRANSITION} from './authentication-client';

type Account = ReturnType<typeof import('@core/runtime/central-host.mjs').centralHost>['account'];
type Vault = Awaited<ReturnType<Account['vault']>>;
export type DeviceList = Extract<Vault, {status:'devices'}>;
export type ManagedDevice = DeviceList['devices'][number];

@Injectable({providedIn: 'root'})
export class DeviceAuthorizationService {
  private readonly account = inject(LOCAL_HOST_ACCOUNT);
  private readonly transition = inject(OBSERVE_ACCOUNT_TRANSITION);

  readonly list = signal<DeviceList|null>(null);
  readonly requests = signal<Extract<Vault,{status:'settings'}>['requests']>([]);
  readonly unavailable = signal(false);
  readonly configured = signal(false);
  private generation = 0;
  private refreshId = 0;

  monitor(notify: (message:string)=>void): () => void {
    const generation = ++this.generation;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const before = this.list();
      const pending = this.requests();
      await this.refresh();
      if (generation !== this.generation) return;
      const after = this.list();
      if (before && after && after.devices.some(d => !d.current && !before.devices.some(old => old.id === d.id))) {
        notify('A new device signed in. Review it in Manage devices.');
      }
      if (this.requests().some(r => !pending.some(p => p.id === r.id))) {
        notify('New sign-in request. Check the code in Manage devices.');
      }
      timer = setTimeout(poll, 15000);
    };
    timer = setTimeout(poll, 1500);
    return () => {
      clearTimeout(timer);
      ++this.generation;
      ++this.refreshId;
      this.list.set(null);
      this.requests.set([]);
      this.configured.set(false);
      this.unavailable.set(false);
    };
  }

  async refresh(): Promise<void> {
    const seq = ++this.refreshId;
    try {
      const list = await this.account().vault({action:'devices'});
      if (seq !== this.refreshId) return;
      if (list.status !== 'devices') throw new Error('Unavailable');
      const settings = await this.settings();
      if (seq !== this.refreshId) return;
      this.list.set(list);
      this.requests.set(settings.requests);
      this.configured.set(settings.configured);
      this.unavailable.set(false);
    } catch {
      if (seq === this.refreshId) this.unavailable.set(true);
    }
  }

  async manage(input: Parameters<Account['vault']>[0]) {
    if ((await this.account().vault(input)).status !== 'saved') throw new Error('Device update failed');
  }

  async settings() {
    const result = await this.account().vault({action: 'status'});
    if (result.status !== 'settings') throw new Error('Settings unavailable');
    return result;
  }

  async initialize(passphrase: string, code: string|null): Promise<void> {
    const settings = await this.settings().catch(async error => {
      if (error?.status !== 403) throw error;
      await this.manage({action:'resume',passphrase,code});
      return this.settings();
    });
    if (!settings.configured) {
      await this.account().vault({action: 'initialize', required: true, passphrase, code});
    }
  }

  async configure(required: boolean, passphrase: string, code: string|null): Promise<void> {
    await this.account().vault({action: 'configure', required, passphrase, code});
  }

  async decide(requestId: string, approve: boolean): Promise<void> {
    await this.account().vault({action: approve ? 'approve' : 'deny', requestId});
  }

  login(username: string, passphrase: string, code: string|null) {
    return this.transition(() => this.account().vault({action: 'login', username, passphrase, code}));
  }

  finish(requestId: string) {
    return this.transition(() => this.account().vault({action: 'finish', requestId}));
  }
}
