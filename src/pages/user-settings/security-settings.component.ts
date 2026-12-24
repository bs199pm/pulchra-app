import {DeviceAuthorizationService} from '@core/services/device-authorization.service';
import {AuthenticatorQr} from '@shared/components/authenticator-qr';
import {ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal} from '@angular/core';
import {form, FormField, maxLength} from '@angular/forms/signals';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {HlmFieldImports} from '@spartan-ng/helm/field';
import {HlmSeparatorImports} from '@spartan-ng/helm/separator';
import {HlmSwitchImports} from '@spartan-ng/helm/switch';
import {Skeleton} from '@shared/components/skeleton/skeleton';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {PasswordRequirements} from '@shared/components/password-requirements/password-requirements';
import {newPasswordValid} from '@core/utils/password-requirements';
import {AccountSecurityService, SecurityAction, SecurityChange, SecurityStatus} from '@core/services/account-security.service';
import {PULCHRA_AUTHENTICATION_CLIENT, type AuthenticationEnrollment} from '@core/services/authentication-client';

const emptyFields = () => ({password: '', code: '', newPassword: '', repeatPassword: '', confirmation: '', pin: '', deletion: '', usePin: false, hello: false});
@Component({
  selector: 'app-security-settings',
  imports: [AuthenticatorQr, PasswordRequirements, Skeleton, FormField, HlmDialogImports, HlmButtonImports, HlmInputImports, HlmFieldImports, HlmSeparatorImports, HlmSwitchImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './security-settings.component.html',
  styleUrl: './security-settings.component.css',
})
export class SecuritySettingsComponent implements OnInit, OnDestroy {
  private readonly security = inject(AccountSecurityService);
  private readonly authentication = inject(PULCHRA_AUTHENTICATION_CLIENT);
  private destroyed = false;
  readonly status = signal<SecurityStatus | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  readonly windowsDesktop = window.pulchraDesktop?.platform === 'win32';
  readonly helloAvailable = signal(false);
  readonly action = signal<Exclude<SecurityAction, 'delete-account'> | null>(null);
  readonly verifying = signal<SecurityAction | 'devices' | null>(null);
  readonly verificationError = signal('');
  private readonly authorization = signal<string | null>(null);
  readonly requestedFocusLock = signal(true);
  readonly enrollment = signal<Extract<AuthenticationEnrollment, {kind: 'mfa_pending'}> | null>(null);
  readonly fields = signal(emptyFields());
  readonly form = form(this.fields, fields => {
    maxLength(fields.code, 6); maxLength(fields.confirmation, 6); maxLength(fields.pin, 12);
    maxLength(fields.deletion, 6);
  });
  readonly passwordValid = computed(() => newPasswordValid(this.fields().newPassword, this.fields().repeatPassword));
  readonly canSave = computed(() => {
    const fields = this.fields();
    return !this.busy() && this.authorization() !== null &&
      (this.action() !== 'password' || this.passwordValid()) &&
      (this.action() !== 'focus' || !fields.usePin || /^\d{4,12}$/.test(fields.pin));
  });
  readonly canVerify = computed(() => !this.busy() && !!this.fields().password &&
    (this.verifying() !== 'delete-account' || this.fields().deletion === 'DELETE') &&
    (!this.status()?.mfa_enabled || /^\d{6}$/.test(this.fields().code)));
  private readonly devices = inject(DeviceAuthorizationService);
  readonly deviceSettings = signal<Awaited<ReturnType<DeviceAuthorizationService['settings']>> | null>(null);
  readonly deviceError = signal(false);
  async ngOnInit(): Promise<void> { await this.load(); await this.refreshDevices(); }
  async refreshDevices(): Promise<void> {
    try {
      this.deviceSettings.set(await this.devices.settings());
      this.deviceError.set(false);
    } catch { this.deviceError.set(true); }
  }
  async load(): Promise<void> {
    this.busy.set(true); this.error.set('');
    try {
      this.status.set(await this.security.status());
      this.helloAvailable.set(this.windowsDesktop && (await this.authentication.windowsHelloAvailability()).kind === 'available');
    } catch { this.error.set('Security settings could not be loaded. Please try again.'); }
    finally { this.busy.set(false); }
  }
  editFocusLock(enabled: boolean): void {
    this.requestedFocusLock.set(enabled);
    this.edit('focus-lock');
  }
  edit(action: SecurityAction | 'devices'): void {
    if (this.busy()) return;
    this.authorization.set(null);
    this.fields.set({...emptyFields(), usePin: this.status()?.pin ?? false, hello: this.status()?.windows_hello ?? false});
    this.verifying.set(action); this.verificationError.set(''); this.error.set(''); this.success.set('');
  }
  async verify(event: Event): Promise<void> {
    event.preventDefault();
    const action = this.verifying();
    if (!action || !this.canVerify()) return;
    const {password, code} = this.fields();
    this.fields.update(fields => ({...fields, password:'', code:''}));
    this.busy.set(true); this.verificationError.set('');
    try {
      if (action === 'devices') {
        const settings = this.deviceSettings();
        if (!settings || this.deviceError()) return;
        await this.devices.configure(!settings.configured || !settings.required, password, this.status()?.mfa_enabled ? code : null);
        this.verifying.set(null);
        this.success.set('Device authorization updated.');
        await this.refreshDevices();
        return;
      }
      if (action === 'delete-account') {
        await this.security.deleteAccount(password, this.status()?.mfa_enabled ? code : null);
        this.fields.set(emptyFields());
        this.verifying.set(null);
        window.location.assign('/login');
        return;
      }
      if(action==='focus-lock'){
        const status=await this.security.setLockOnBlur(this.requestedFocusLock(),password,this.status()?.mfa_enabled ? code : null);
        if(this.destroyed)return;
        this.status.set(status);
        this.verifying.set(null);
        this.success.set('Security settings updated.');
        return;
      }
      const authorization = await this.security.authorize(password, this.status()?.mfa_enabled ? code : null, action);
      if (this.destroyed || this.verifying() !== action) { await this.security.cancel(); return; }
      this.authorization.set(authorization);
      this.action.set(action); this.verifying.set(null);
    } catch (error) {
      const rejected=error instanceof Error && 'code' in error && error.code==='rejected';
      if (action === 'delete-account' && !rejected) {
        this.verificationError.set('Pulchra could not confirm account deletion. Some community changes may already have taken effect. Check your connection and try again.');
        return;
      }
      this.verificationError.set(action==='focus-lock' && !rejected ? 'The lock setting could not be saved. Please try again.'
        : this.status()?.mfa_enabled ? 'Verification failed. Check your password and authentication code, then try again.'
        : 'Verification failed. Check your current password and try again.');
    }
    finally { this.busy.set(false); }
  }
  closeVerification(): void {
    if (this.busy() || this.verifying() === null) return;
    this.verifying.set(null); this.fields.set(emptyFields()); this.verificationError.set('');
  }
  async cancel(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      if (this.enrollment() || this.authorization()) await this.security.cancel();
      this.authorization.set(null);
      this.enrollment.set(null); this.action.set(null); this.fields.set(emptyFields()); this.error.set('');
    } catch { this.error.set('Setup could not be cancelled. Please try again.'); }
    finally { this.busy.set(false); }
  }
  async save(event: Event): Promise<void> {
    event.preventDefault();
    const authorization = this.authorization();
    if (!this.canSave() || !authorization) return;
    this.authorization.set(null);
    const fields = this.fields();
    let change: SecurityChange;
    switch (this.action()) {
      case 'password': change = {kind: 'password', new_passphrase: fields.newPassword}; break;
      case 'mfa': change = {kind: this.status()?.mfa_enabled ? 'disable_mfa' : 'enable_mfa'}; break;
      case 'focus': change = {kind: 'focus', windows_hello: fields.hello, pin: fields.usePin ? fields.pin : null}; break;
      default: return;
    }
    this.busy.set(true); this.error.set(''); this.success.set('');
    try {
      const result = await this.security.updateAuthorized(authorization, change);
      this.fields.set(emptyFields());
      if (this.destroyed) { if (result.kind === 'mfa_pending') await this.security.cancel(); return; }
      if (result.kind === 'mfa_pending') this.enrollment.set(result);
      else await this.saved();
    } catch {
      const retry = this.action();
      this.action.set(null);
      this.fields.set(emptyFields());
      this.verifying.set(retry);
      this.verificationError.set('The change was not saved. Verify again to continue; your authorization may have expired.');
    }
    finally { this.busy.set(false); }
  }
  async confirm(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy() || !/^\d{6}$/.test(this.fields().confirmation)) return;
    this.busy.set(true); this.error.set('');
    try { await this.security.confirm(this.fields().confirmation); this.enrollment.set(null); await this.saved(); }
    catch { this.error.set('The code was not accepted or setup expired. Try a fresh code, or cancel and start again.'); }
    finally { this.fields.update(fields => ({...fields, confirmation: ''})); this.busy.set(false); }
  }
  private async saved(): Promise<void> {
    this.action.set(null); this.fields.set(emptyFields());
    this.success.set('Security settings updated.');
    try { this.status.set(await this.security.status()); }
    catch { this.status.set(null); this.error.set('Your change was saved, but settings could not be refreshed. Please reload.'); }
  }
  ngOnDestroy(): void {
    this.destroyed = true;
    const mustCancel = this.enrollment() !== null || this.authorization() !== null;
    this.authorization.set(null);
    this.fields.set(emptyFields());
    if (mustCancel) void this.security.cancel().catch(() => {});
    this.enrollment.set(null);
  }
}
