import {ChangeDetectionStrategy, Component, computed, inject, OnInit, signal} from '@angular/core';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmFieldImports} from '@spartan-ng/helm/field';
import {HlmSwitchImports} from '@spartan-ng/helm/switch';
import {ApiService} from '@core/services/api.service';
import {NsfwWarningPreferencesService} from '@core/services/nsfw-warning-preferences.service';

interface WarningCommunity {
  communityID: string;
  name: string;
  channels: {channelID: string; name: string}[];
}

@Component({
  selector: 'app-content-warning-settings',
  imports: [HlmButtonImports, HlmFieldImports, HlmSwitchImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; max-width: 48rem; margin-inline: auto; }
    .warning-settings { display: grid; gap: 1.5rem; }
    h2, h3, p { margin: 0; }
    h2 + p, h3 + p { margin-top: .25rem; }
    .warning-toggle { justify-content: space-between; gap: 1rem; }
    .warning-exceptions { display: grid; gap: 1rem; border-top: 1px solid var(--border); padding-top: 1.5rem; }
    .warning-empty { padding-block: .75rem; }
    summary:focus-visible { outline: 1px solid var(--ring); outline-offset: -1px; box-shadow: 0 0 0 3px color-mix(in oklab, var(--ring) 50%, transparent); border-radius: var(--radius); }
  `,
  template: `
    <section class="warning-settings" aria-labelledby="content-warning-heading">
      <div>
        <h2 id="content-warning-heading" class="text-base font-semibold">Content warnings</h2>
        <p class="text-sm text-muted-foreground">Saved automatically for your account on this device.</p>
      </div>
      @if (preferences.error()) {
        <p role="alert" class="text-sm text-destructive">{{ preferences.error() }}</p>
        @if (!preferences.ready()) {
          <button hlmBtn type="button" variant="outline" (click)="loadChannels()">Retry loading settings</button>
        }
      }
      <div hlmField orientation="horizontal" class="warning-toggle">
        <label hlmFieldLabel for="settings-nsfw-disable-all">Disable all NSFW warnings</label>
        <hlm-switch inputId="settings-nsfw-disable-all" [checked]="preferences.preferences().disableAll"
          [disabled]="!preferences.ready() || preferences.saving()"
          (checkedChange)="preferences.update({disableAll: $event})" />
      </div>
      <section class="warning-exceptions" aria-labelledby="warning-exceptions-heading">
      <div>
        <h3 id="warning-exceptions-heading" class="font-semibold">Channel exceptions</h3>
        <p class="text-sm text-muted-foreground">Channels where you've turned warnings off.</p>
      </div>
      @if (preferences.preferences().disableAll) {
        <p class="text-sm text-muted-foreground">All warnings are disabled. Channel choices apply when the switch above is off.</p>
      }
      @if (loading()) {
        <p role="status" class="text-sm text-muted-foreground">Loading community breakdown…</p>
      }
      @for (group of groups(); track group.communityID) {
        <details class="rounded-lg border border-border p-4">
          <summary class="cursor-pointer break-words font-medium">
            {{ group.name }} <span class="text-sm font-normal text-muted-foreground">({{ group.channels.length }})</span>
          </summary>
          <div class="mt-4 grid gap-3">
            @for (channel of group.channels; track channel.channelID) {
              <div class="flex flex-wrap items-center justify-between gap-3">
                <span class="min-w-0 break-words">{{ channel.name }}</span>
                <button hlmBtn type="button" variant="outline" [id]="'warning-' + channel.channelID"
                  [attr.aria-label]="'Turn warnings back on for ' + channel.name + ' in ' + group.name"
                  [disabled]="!preferences.ready() || preferences.saving()"
                  (click)="preferences.update({channelID: channel.channelID, disableChannel: false})">
                  Restore warning
                </button>
              </div>
            }
          </div>
        </details>
      }
      @if (preferences.ready() && !preferences.preferences().channelIDs.length) {
        <p class="warning-empty text-sm text-muted-foreground">No channel exceptions.</p>
      }
      @if (loadError() || (!loading() && unavailable().length)) {
        <p role="alert" class="text-sm text-muted-foreground">Some saved channels couldn't be identified. They may be unavailable or belong to a community you've left.</p>
        <button hlmBtn type="button" variant="outline" (click)="loadChannels()" [disabled]="loading()">Retry loading channels</button>
      }
      @if (!loading() && unavailable().length) {
        <details class="rounded-lg border border-border p-4">
          <summary class="cursor-pointer font-medium">Unavailable channels ({{ unavailable().length }})</summary>
          <div class="mt-4 grid gap-3">
            @for (channelID of unavailable(); track channelID) {
              <div class="flex flex-wrap items-center justify-between gap-3">
                <span class="min-w-0 break-all text-sm text-muted-foreground">{{ channelID }}</span>
                <button hlmBtn type="button" variant="outline" [disabled]="preferences.saving()"
                  [attr.aria-label]="'Turn warnings back on for ' + channelID"
                  (click)="preferences.update({channelID, disableChannel: false})">Restore warning</button>
              </div>
            }
          </div>
        </details>
      }
      </section>
      <p role="status" class="text-sm text-muted-foreground">{{ preferences.saving() ? 'Saving…' : '' }}</p>
    </section>
  `,
})
export class ContentWarningSettingsComponent implements OnInit {
  readonly preferences = inject(NsfwWarningPreferencesService);
  private readonly api = inject(ApiService);
  private readonly catalog = signal<{session: string; communities: WarningCommunity[]} | null>(null);
  readonly loading = signal(false);
  readonly loadError = signal(false);
  readonly groups = computed(() => {
    const saved = new Set(this.preferences.preferences().channelIDs);
    const catalog = this.catalog();
    if (catalog?.session !== this.api.sessionToken()) return [];
    return catalog.communities.map(group => ({...group, channels: group.channels.filter(channel => saved.has(channel.channelID))}))
      .filter(group => group.channels.length).sort((a, b) => a.name.localeCompare(b.name));
  });
  readonly unavailable = computed(() => {
    const known = new Set(this.groups().flatMap(group => group.channels.map(channel => channel.channelID)));
    return this.preferences.preferences().channelIDs.filter(id => !known.has(id));
  });

  ngOnInit(): void {
    void this.loadChannels();
  }

  async loadChannels(): Promise<void> {
    if (this.loading()) return;
    this.loading.set(true);
    this.loadError.set(false);
    try {
      if (!await this.preferences.load() || !this.preferences.preferences().channelIDs.length) return;
      const session = this.api.sessionToken();
      const result = await this.api.get<{communities: WarningCommunity[]}>('/users/me/preferences/nsfw-warnings/channels');
      if (session === this.api.sessionToken()) this.catalog.set({session, communities: result.communities});
    } catch {
      this.loadError.set(true);
    } finally {
      this.loading.set(false);
    }
  }
}
