import {ChangeDetectionStrategy, Component, input, signal} from '@angular/core';
import {NgTemplateOutlet} from '@angular/common';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideEye, lucideEyeOff, lucideServer} from '@ng-icons/lucide';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import type {ServerEntry} from '@core/interfaces/desktop';
import {serverControls} from '@core/runtime/server-controls.mjs';

@Component({
  selector: 'server-configuration-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButtonImports, HlmDialogImports, NgIcon, NgTemplateOutlet],
  providers: [provideIcons({lucideEye, lucideEyeOff, lucideServer})],
  template: `
    @let count = 1 + (entry().mirrors?.length ?? 0);
    <section class="my-1 grid max-w-xs gap-3 rounded-xl border bg-card p-3 text-card-foreground">
      <div class="flex min-w-0 items-center gap-3">
        <span class="grid size-10 shrink-0 place-items-center text-white">
          <ng-icon name="lucideServer" size="20px" aria-hidden="true" />
        </span>
        <div class="min-w-0">
          <div class="truncate font-semibold">{{ entry().nickname }}</div>
          <div class="text-xs text-muted-foreground">Server configuration &middot; {{ count }} {{ count === 1 ? 'connection' : 'connections' }}</div>
        </div>
      </div>
      <button hlmBtn type="button" variant="outline" (click)="review()">Review configuration</button>
    </section>
    <hlm-dialog [state]="proposal() ? 'open' : 'closed'" [disableClose]="saving()"
      (stateChanged)="close($event)">
      <hlm-dialog-content *hlmDialogPortal class="max-h-[90dvh] overflow-y-auto sm:max-w-md" [showCloseButton]="!saving()">
        <hlm-dialog-header class="-mx-4 border-b px-4 pb-4 pe-10">
          <h2 hlmDialogTitle>Review server configuration</h2>
          <p hlmDialogDescription>Check the addresses before saving. Your active server will stay the same.</p>
        </hlm-dialog-header>
        @if (proposal(); as proposed) {
          <div class="grid min-w-0 gap-3">
            <div class="flex items-center justify-between gap-2">
              <h3 class="font-medium">Connections</h3>
              <button hlmBtn type="button" variant="ghost" size="sm" (click)="revealed.set(!revealed())">
                <ng-icon [name]="revealed() ? 'lucideEyeOff' : 'lucideEye'" aria-hidden="true" />
                {{ revealed() ? 'Hide addresses' : 'Show addresses' }}
              </button>
            </div>
            @if (current(); as saved) {
              <ng-container *ngTemplateOutlet="details; context: {$implicit: saved, label: 'Currently saved'}" />
            }
            <ng-container *ngTemplateOutlet="details; context: {$implicit: proposed, label: 'Shared configuration'}" />
          </div>
          @if (status()) {
            <p class="text-sm text-muted-foreground" role="status">{{ status() }}</p>
          } @else {
            <hlm-dialog-footer>
              <button hlmBtn type="button" variant="ghost" [disabled]="saving()" (click)="proposal.set(null)">
                {{ current() ? 'Keep existing' : 'Cancel' }}
              </button>
              <button hlmBtn type="button" [disabled]="saving()" (click)="apply()">{{ saving() ? 'Applying...' : 'Apply' }}</button>
            </hlm-dialog-footer>
          }
        }
      </hlm-dialog-content>
    </hlm-dialog>
    <ng-template #details let-server let-label="label">
      <div class="min-w-0 divide-y rounded-lg border text-sm">
        <div class="bg-muted/30 px-3 py-2">
          <div class="text-xs text-muted-foreground">{{ label }}</div>
          <div class="font-semibold [overflow-wrap:anywhere]">{{ server.nickname }}</div>
        </div>
        @for (route of [server.url, ...(server.mirrors ?? [])]; track $index) {
          <div class="flex items-baseline justify-between gap-3 px-3 py-2">
            <span class="shrink-0 text-muted-foreground">{{ $first ? 'Primary' : 'Mirror ' + $index }}</span>
            @if (revealed()) {
              <bdi class="text-right [overflow-wrap:anywhere]" dir="ltr">{{ route }}</bdi>
            } @else {
              <span aria-hidden="true" class="tracking-widest text-muted-foreground">&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;</span>
              <span class="sr-only">Address hidden</span>
            }
          </div>
        }
      </div>
    </ng-template>
  `,
})
export class ServerConfigurationCard {
  readonly entry = input.required<ServerEntry>();
  protected readonly proposal = signal<ServerEntry | null>(null);
  protected readonly current = signal<ServerEntry | undefined>(undefined);
  protected readonly status = signal('');
  protected readonly saving = signal(false);
  protected readonly revealed = signal(false);

  protected close(state: string) {
    if (state === 'closed' && !this.saving()) this.proposal.set(null);
  }

  protected async review() {
    const proposed = this.entry();
    this.revealed.set(false);
    this.current.set(undefined);
    this.proposal.set(proposed);
    const controls = serverControls();
    if (!controls?.serverList || !controls.serverChange) {
      this.status.set('Server configuration is unavailable on this installation.');
      return;
    }
    this.status.set('Checking saved servers...');
    try {
      const entries = await controls.serverList();
      if (this.proposal() !== proposed) return;
      const saved = entries.find(entry => entry.url === proposed.url);
      this.current.set(saved);
      this.status.set(saved && this.sameSettings(saved, proposed) ? 'This configuration is already saved.' : '');
    } catch {
      this.status.set('Could not load saved servers. Close and try again.');
    }
  }

  private sameSettings(a: ServerEntry | undefined, b: ServerEntry | undefined) {
    return a?.nickname === b?.nickname && JSON.stringify(a?.mirrors ?? []) === JSON.stringify(b?.mirrors ?? []);
  }

  protected async apply() {
    const proposed = this.proposal();
    const controls = serverControls();
    if (!proposed || this.saving() || this.status() || !controls?.serverList || !controls.serverChange) return;
    this.saving.set(true);
    try {
      const saved = (await controls.serverList()).find(entry => entry.url === proposed.url);
      if (!this.sameSettings(saved, this.current()) || this.entry() !== proposed) {
        this.status.set('The configuration changed. Close and review it again.');
        return;
      }
      const entries = await controls.serverChange('save', proposed.url, proposed.nickname, proposed.mirrors);
      if (!entries?.some(entry => entry.url === proposed.url)) throw new Error('Server not saved');
      this.status.set('Server configuration saved.');
    } catch {
      this.status.set('Could not save this configuration. Check the addresses and try again.');
    } finally {
      this.saving.set(false);
    }
  }
}
