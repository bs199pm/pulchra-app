import {ChangeDetectionStrategy, Component, DestroyRef, inject, input, output, signal} from '@angular/core';
import {FormControl, ReactiveFormsModule} from '@angular/forms';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {AccountSecurityService} from '@core/services/account-security.service';
import {CommunityOwnership, CommunityOwnershipService} from '@core/services/community-ownership.service';

@Component({
  selector: 'app-ownership-transfer-dialog',
  imports: [ReactiveFormsModule, HlmDialogImports, HlmButtonImports, HlmInputImports],
  templateUrl: './ownership-transfer-dialog.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OwnershipTransferDialog {
  readonly communityId = input.required<string>();
  readonly memberId = input.required<string>();
  readonly memberName = input.required<string>();
  readonly ownership = input.required<CommunityOwnership>();
  readonly closed = output<boolean>();
  private readonly security = inject(AccountSecurityService);
  private readonly service = inject(CommunityOwnershipService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly password = new FormControl('', {nonNullable: true});
  protected readonly code = new FormControl('', {nonNullable: true});
  protected readonly confirmation = new FormControl('', {nonNullable: true});
  protected readonly mfa = signal(false);
  protected readonly ready = signal(false);
  protected readonly verified = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  private authorization = '';

  constructor() {
    void this.security.status().then(status => {
      if (!this.destroyRef.destroyed) {this.mfa.set(status.mfa_enabled); this.ready.set(true);}
    }).catch(() => {if (!this.destroyRef.destroyed) this.error.set('Security settings could not load. Close this dialog and try again.');});
    this.destroyRef.onDestroy(() => this.clear());
  }

  protected canVerify(): boolean {return this.ready() && !this.busy() && !!this.password.value && (!this.mfa() || /^\d{6}$/.test(this.code.value));}
  protected cancel(): void {
    if (this.busy()) return;
    this.clear(); this.closed.emit(false);
  }
  protected async verify(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.ready() || this.busy() || !this.password.value || this.mfa() && !/^\d{6}$/.test(this.code.value)) return;
    this.busy.set(true); this.error.set(null);
    try {
      const authorization = await this.security.authorize(this.password.value, this.mfa() ? this.code.value : null, 'transfer-ownership', {scopeId:this.communityId(),identityId:this.memberId(),revision:this.transferRevision()});
      if (this.destroyRef.destroyed) return;
      this.authorization = authorization; this.verified.set(true);
    } catch {
      if (!this.destroyRef.destroyed) this.error.set('Password or authentication code was not accepted.');
    } finally {
      this.password.reset(); this.code.reset();
      if (!this.destroyRef.destroyed) this.busy.set(false);
    }
  }
  protected async transfer(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy() || !this.verified() || this.confirmation.value !== 'TRANSFER') return;
    this.busy.set(true); this.error.set(null);
    const authorization = this.authorization; this.authorization = '';
    try {
      await this.service.transfer(this.communityId(), this.memberId(), this.ownership(), authorization, this.confirmation.value);
      if (!this.destroyRef.destroyed) this.closed.emit(true);
    } catch {
      if (!this.destroyRef.destroyed) {
        this.verified.set(false); this.confirmation.reset();
        this.error.set('Ownership transfer could not be confirmed. Close this dialog, refresh the member list, and try again.');
      }
    } finally {if (!this.destroyRef.destroyed) this.busy.set(false);}
  }
  private transferRevision():number{const value=this.ownership().governance_revision,n=Number(value);if(!Number.isSafeInteger(n)||n<1||String(n)!==value)throw Error('Invalid transfer revision');return n;}
  private clear(): void {this.authorization = ''; this.password.reset(); this.code.reset(); this.confirmation.reset();}
}
