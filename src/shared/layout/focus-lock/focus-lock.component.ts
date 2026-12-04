import {ChangeDetectionStrategy, Component, input, output, signal} from '@angular/core';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmFieldImports} from '@spartan-ng/helm/field';
import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {HlmSpinnerImports} from '@spartan-ng/helm/spinner';
import type {FocusUnlockPolicy} from '@core/services/authentication-client';

export type FocusLockPhase =
  | 'locked'
  | 'unlocking'
  | 'hello_ready'
  | 'verifying_hello'
  | 'pin'
  | 'pin_rejected'
  | 'hello_failed'
  | 'failed';

@Component({
  selector: 'focus-lock-screen',
  imports: [HlmButtonImports, HlmFieldImports, HlmInputGroupImports, HlmSpinnerImports],
  templateUrl: './focus-lock.component.html',
  styleUrl: './focus-lock.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FocusLockScreen {
  readonly phase = input.required<FocusLockPhase>();
  readonly policy = input<FocusUnlockPolicy>({windows_hello: false, pin: false});
  readonly pinSubmitted = output<string>();
  readonly helloRetry = output<void>();
  readonly retryRequested = output<void>();
  protected readonly pin = signal('');

  protected updatePin(event: Event): void {
    if (!(event.target instanceof HTMLInputElement)) return;
    this.pin.set(event.target.value.replace(/\D/gu, '').slice(0, 12));
  }

  protected submitPin(event: Event): void {
    event.preventDefault();
    const pin = this.pin();
    if (!/^\d{4,12}$/u.test(pin)) return;
    this.pin.set('');
    this.pinSubmitted.emit(pin);
  }
}
