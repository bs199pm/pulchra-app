import {afterNextRender, ChangeDetectionStrategy, Component, DestroyRef, inject, signal} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideFingerprint, lucideTriangleAlert} from '@ng-icons/lucide';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import type {ServerTrustChoice, ServerTrustPrompt} from '@core/interfaces/desktop';
import {serverControls} from '@core/runtime/server-controls.mjs';

@Component({
  selector: 'server-trust-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmDialogImports, HlmButtonImports, NgIcon],
  providers: [provideIcons({lucideFingerprint, lucideTriangleAlert})],
  template: `
    @if (prompt(); as review) {
      <hlm-dialog state="open" autoFocus="#trust-cancel" (stateChanged)="$event === 'closed' && answer('cancel')">
        <hlm-dialog-content *hlmDialogPortal class="app-theme sm:max-w-md max-h-[90dvh] overflow-y-auto" [showCloseButton]="false">
          <hlm-dialog-header>
            <h2 hlmDialogTitle class="flex items-center gap-2">
              @if (review.kind === 'changed' || review.kind === 'reset') {
                <ng-icon name="lucideTriangleAlert" class="text-destructive" aria-hidden="true" />
              } @else {
                <ng-icon name="lucideFingerprint" class="text-primary" aria-hidden="true" />
              }
              {{ titles[review.kind] }}
            </h2>
            <p hlmDialogDescription class="break-words">
              @if (review.name) { <strong class="block text-foreground">{{ review.name }}</strong> }
              {{ review.address }}
            </p>
          </hlm-dialog-header>
          @if (review.kind === 'changed') {
            <p role="alert" class="font-medium text-destructive">Pulchra blocked this connection. The server presented a different identity. No account credentials were sent to it.</p>
          }
          @if (review.previous) {
            <div>Trusted SHA-256 fingerprint<code>{{ formatted(review.previous) }}</code></div>
          }
          @if (review.fingerprint) {
            <div>
              {{ review.kind === 'changed' ? 'Presented' : review.kind === 'first' ? 'Server' : 'Trusted' }} SHA-256 fingerprint
              <code>{{ formatted(review.fingerprint) }}</code>
            </div>
          } @else {
            <p>No trusted fingerprint yet. Select this server to verify its primary address before signing in.</p>
          }
          @switch (review.kind) {
            @case ('first') {
              <p>Compare this fingerprint with the server operator through another channel. Trusting it allows Pulchra to sign in through this server and matching mirrors.</p>
            }
            @case ('changed') {
              <p>Verify the change with the server operator through another channel before resetting trust in Server configuration.</p>
            }
            @case ('reset') {
              <p>This forgets the fingerprint and disconnects the server if active. Your account stays on this device. Verify the new fingerprint independently before trusting it.</p>
            }
          }
          @if (copyStatus()) { <p role="status">{{ copyStatus() }}</p> }
          <hlm-dialog-footer>
            <button hlmBtn variant="outline" id="trust-cancel" type="button" (click)="answer('cancel')">
              {{ review.kind === 'first' || review.kind === 'reset' ? 'Cancel' : 'Close' }}
            </button>
            @switch (review.kind) {
              @case ('first') { <button hlmBtn type="button" (click)="answer('trust')">Trust server</button> }
              @case ('identity') {
                @if (review.fingerprint) {
                  <button hlmBtn type="button" variant="secondary" (click)="copy(review)">Copy fingerprint</button>
                  <button hlmBtn type="button" variant="destructive" (click)="answer('review-reset')">Reset trust?</button>
                }
              }
              @case ('reset') { <button hlmBtn type="button" variant="destructive" (click)="answer('reset')">Reset trust</button> }
            }
          </hlm-dialog-footer>
        </hlm-dialog-content>
      </hlm-dialog>
    }
  `,
  styles: `
    code { display:block; margin-top:.375rem; padding:.625rem; border-radius:var(--radius);
      background:var(--muted); font-size:.8125rem; line-height:1.65; text-wrap:balance; user-select:text; }
    [hlmDialogDescription] { overflow-wrap:anywhere; }
  `,
})
export class ServerTrustDialog {
  protected readonly titles = {first:'Trust this server?', identity:'Server identity', changed:'Server identity changed', reset:'Reset server trust?'};
  protected readonly prompt = signal<ServerTrustPrompt | null>(null);
  protected readonly copyStatus = signal('');
  private finish?: (choice:ServerTrustChoice)=>void;

  constructor() {
    const destroy = inject(DestroyRef);
    let stop: (()=>void) | undefined;
    // Wait for the shell to paint. A hidden browser tab must not prompt on startup.
    afterNextRender(() => {
      let frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          stop = serverControls()?.onServerTrust?.(review => new Promise<ServerTrustChoice>(resolve => {
            if (this.finish) return resolve('cancel');
            this.finish = resolve;
            this.copyStatus.set('');
            this.prompt.set(review);
          }));
        });
      });
      destroy.onDestroy(() => cancelAnimationFrame(frame));
    });
    destroy.onDestroy(() => { stop?.(); this.answer('cancel'); });
  }

  protected formatted(value:string) {
    return value.toUpperCase().match(/.{4}/g)?.join(' ');
  }

  protected async copy(review:ServerTrustPrompt) {
    if (!review.fingerprint) return;
    let status = 'Fingerprint copied.';
    try { await navigator.clipboard.writeText(review.fingerprint); }
    catch { status = 'Could not copy. Select the fingerprint to copy it manually.'; }
    if (this.prompt() === review) this.copyStatus.set(status);
  }

  protected answer(choice:ServerTrustChoice) {
    this.prompt.set(null);
    this.finish?.(choice);
    this.finish = undefined;
  }
}
