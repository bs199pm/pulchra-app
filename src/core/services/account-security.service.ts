import {centralHost} from '@core/runtime/central-host.mjs';
import {Injectable, inject, signal} from '@angular/core';
import {reportError} from './report-error';
import {SDK_REQUEST} from './standard-library-bridge';
import {jsonByteLength} from './sdk-json';
import {AuthenticationBoundaryError, LOCAL_HOST_ACCOUNT, OBSERVE_ACCOUNT_TRANSITION, type AuthenticationEnrollment} from './authentication-client';
// Existing UI models, not a claim that the central producer implements these operations.
export interface SecurityStatus {mfa_enabled: boolean; windows_hello: boolean; pin: boolean; lock_on_blur: boolean;}
export type SecurityChange =
  | {kind: 'password'; new_passphrase: string}
  | {kind: 'enable_mfa' | 'disable_mfa'}
  | {kind: 'focus'; windows_hello: boolean; pin: string | null};
export type SecurityAction = 'password' | 'mfa' | 'focus' | 'focus-lock' | 'delete-account' | 'transfer-ownership';

@Injectable({providedIn: 'root'})
export class AccountSecurityService {
  private readonly invoke = inject(SDK_REQUEST);
  private readonly hostAccount = inject(LOCAL_HOST_ACCOUNT);
  private readonly observeAccount = inject(OBSERVE_ACCOUNT_TRANSITION);
  private account: string | null = null;
  private generation = 0;
  private readonly focusLock = signal(true);
  readonly lockOnBlur = this.focusLock.asReadonly();

  setAccount(username: string | null): void {
    if (username === this.account) return;
    this.account = username;
    this.generation++;
    this.focusLock.set(true);
    if (username !== null) void this.status().catch(error => reportError(error, 'account-security.load-focus-lock'));
  }

  async status(): Promise<SecurityStatus> {
    const generation = this.generation;
    const value = await this.hostAccount().security();
    return this.acceptStatus(value,generation);
  }

  async setLockOnBlur(enabled:boolean, passphrase:string, code:string|null):Promise<SecurityStatus> {
    const generation=this.generation;
    const value=await this.hostAccount().setLockOnBlur({enabled,passphrase,code});
    if(generation!==this.generation || value.lock_on_blur!==enabled)throw new AuthenticationBoundaryError();
    return this.acceptStatus(value,generation);
  }

  private acceptStatus(value:SecurityStatus,generation:number):SecurityStatus {
    if (!value || Object.keys(value).length !== 4 ||
      !['mfa_enabled', 'windows_hello', 'pin', 'lock_on_blur'].every(key => typeof value[key as keyof SecurityStatus] === 'boolean')) {
      throw new AuthenticationBoundaryError();
    }
    if (generation === this.generation) this.focusLock.set(value.lock_on_blur);
    return value;
  }

  async authorize(passphrase: string, mfa_code: string | null, action: SecurityAction, transfer?:{scopeId:string;revision:number;identityId:string}): Promise<string> {
    const generation = this.generation;
    if(action==='transfer-ownership'&&!transfer)throw new AuthenticationBoundaryError();
    const value = action==='transfer-ownership'?await this.observeAccount(()=>centralHost().community.authorizeTransfer({...transfer!,passphrase,code:mfa_code})):await this.invoke<{authorization: string}>('account.security_authorize', {
      passphrase, mfa_code, action: action.replace('-', '_'),
    });
    if (generation !== this.generation || !value || Object.keys(value).length !== 1 || !/^[a-f0-9]{64}$/.test(value.authorization)) throw new AuthenticationBoundaryError();
    return value.authorization;
  }
  async updateAuthorized(authorization: string, change: SecurityChange): Promise<AuthenticationEnrollment> {
    return this.call('account.security_update', {authorization, change}, true);
  }
  async confirm(code: string): Promise<void> { await this.call('account.security_confirm', {code}); }
  async deleteLocalAccount(passphrase: string, code: string | null): Promise<void> {
    const username = this.account;
    if (!username) throw new AuthenticationBoundaryError();
    const account = this.hostAccount();
    const remove = 'removeLocal' in account && account.removeLocal;
    if (typeof remove !== 'function') throw Object.assign(new Error('Update required'), {code: 'update_required'});
    const value = await this.observeAccount(() => remove({username, passphrase, code}));
    if (!value || typeof value !== 'object' || !('status' in value) || value.status !== 'local_account_removed') {
      throw new AuthenticationBoundaryError();
    }
  }
  async cancel(): Promise<void> { await this.call('account.security_cancel', {}); }

  private async call(command: string, request: unknown, allowEnrollment = false): Promise<AuthenticationEnrollment> {
    if (jsonByteLength(request) > 2048) throw new AuthenticationBoundaryError();
    const value = await this.invoke<AuthenticationEnrollment>(command, request);
    if (value && jsonByteLength(value) <= 4096) {
      if (value.kind === 'configured' && Object.keys(value).length === 1) return value;
      if (allowEnrollment && value.kind === 'mfa_pending' && Object.keys(value).length === 3 &&
        /^[A-Z2-7]{52}$/.test(value.secret) && typeof value.otpauth_uri === 'string' &&
        value.otpauth_uri.startsWith('otpauth://totp/Pulchra:')) return value;
    }
    throw new AuthenticationBoundaryError();
  }
}
