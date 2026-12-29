import {ChangeDetectionStrategy, Component, computed, DestroyRef, inject, input, OnInit, resource, signal} from '@angular/core';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmFieldImports} from '@spartan-ng/helm/field';
import {HlmSwitchImports} from '@spartan-ng/helm/switch';
import {COMMUNITY_CATALOG_HOST, readCatalogImage} from '@core/services/sdk-prototype-client';
import {ApiService} from '@core/services/api.service';
import {NsfwWarningPreferencesService} from '@core/services/nsfw-warning-preferences.service';

interface WarningCommunity {
  communityID: string;
  name: string;
  channels: {channelID: string; name: string; icon: string | null}[];
}

@Component({
  selector: 'warning-exception-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {'aria-hidden': 'true'},
  styles: `
    :host { display: inline-grid; place-items: center; vertical-align: middle; width: 1.5rem; height: 1.5rem;
      overflow: hidden; border-radius: .375rem; background: var(--muted); margin-inline-end: .375rem; }
    img { width: 100%; height: 100%; object-fit: cover; }
  `,
  template: `@if (image.value(); as url) { <img [src]="url" alt="" /> } @else { {{ fallback() }} }`,
})
export class WarningExceptionIcon {
  readonly community = input<string>();
  readonly file = input<string | null>();
  readonly fallback = input('#');
  private readonly host = inject(COMMUNITY_CATALOG_HOST);
  private readonly api = inject(ApiService);
  readonly image = resource({
    params: () => ({community: this.community(), file: this.file(), session: this.api.sessionToken()}),
    loader: async ({params, abortSignal}) => {
      if (!params.session || (!params.community && !params.file)) return null;
      const host = this.host();
      const current = () => {
        abortSignal.throwIfAborted();
        if (params.session !== this.api.sessionToken()) throw new Error('Session changed');
      };
      try {
        const appearance = params.community ? await host.community.appearance(params.community) : null;
        current();
        const file = appearance?.details.avatarStillFileId ?? appearance?.details.avatarFileId ?? params.file;
        if (!file) return null;
        const image = await readCatalogImage(host, file, current);
        return image.kind === 'available' ? image.data_url : null;
      } catch { return null; }
    },
  });
}

@Component({
  selector: 'app-content-warning-settings',
  imports: [WarningExceptionIcon, HlmButtonImports, HlmFieldImports, HlmSwitchImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; }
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
            <warning-exception-icon [community]="group.communityID" [fallback]="group.name.slice(0, 1)" />{{ group.name }} <span class="text-sm font-normal text-muted-foreground">({{ group.channels.length }})</span>
          </summary>
          <div class="mt-4 grid gap-3">
            @for (channel of group.channels; track channel.channelID) {
              <div class="flex flex-wrap items-center justify-between gap-3">
                <span class="min-w-0 break-words"><warning-exception-icon [file]="channel.icon" />{{ channel.name }}</span>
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
        <p role="alert" class="text-sm text-muted-foreground">Some saved channels couldn't be identified. Their warning settings have been kept.</p>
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
  private readonly host = inject(COMMUNITY_CATALOG_HOST);
  private readonly destroyRef = inject(DestroyRef);
  private retryDelay = 2000;
  private retryTimer?: number;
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
    this.destroyRef.onDestroy(() => window.clearTimeout(this.retryTimer));
    void this.loadChannels();
  }

  async loadChannels(): Promise<void> {
    if (this.loading()) return;
    const session = this.api.sessionToken();
    const current = () => !this.destroyRef.destroyed && session === this.api.sessionToken();
    this.loading.set(true);
    this.loadError.set(false);
    try {
      if (!await this.preferences.load() || !current() || !this.preferences.preferences().channelIDs.length) return;
      const remaining = new Set(this.preferences.preferences().channelIDs);
      const host = this.host();
      const {communities} = await host.community.list();
      const groups: WarningCommunity[] = [];
      // Old exceptions only contain channel IDs. A partial catalog cannot
      // distinguish a departed community from one that is still syncing.
      let complete = true;
      for (const community of communities) {
        if (!current() || !remaining.size) break;
        if (community.kind === 'unknown') complete = false;
        if (community.kind !== 'community') continue;
        if (community.status !== 'accepted' || !community.name || community.metadataState === 'pending') {
          complete = false;
          continue;
        }
        const channels: WarningCommunity['channels'] = [];
        let after = 0;
        try {
          while (current() && remaining.size) {
            const page = await host.channel.list({parentScopeId: community.scopeId, after});
            for (const channel of page.channels) {
              if (remaining.delete(channel.scopeId) && channel.keyStatus === 'available') {
                channels.push({channelID: channel.scopeId, name: channel.name, icon: channel.iconStillFileId ?? channel.iconFileId ?? null});
              }
            }
            if (!page.hasMore) break;
            if (page.next <= after) throw new Error('Channel catalog cursor did not advance.');
            after = page.next;
          }
        } catch (error) {
          complete = false;
          if (current() && (error as {status?: number})?.status !== 403) this.loadError.set(true);
        }
        if (channels.length) groups.push({communityID: community.scopeId, name: community.name, channels});
      }
      if (current()) this.catalog.set({session, communities: groups});
      if (current() && complete && remaining.size) {
        await this.preferences.update({removeChannelIDs: remaining});
      }
    } catch (error) {
      if (current() && (error as {status?: number})?.status !== 403) this.loadError.set(true);
    } finally {
      this.loading.set(false);
      if (current() && this.loadError() && this.unavailable().length) {
        window.clearTimeout(this.retryTimer);
        this.retryTimer = window.setTimeout(() => { if (current()) void this.loadChannels(); }, this.retryDelay);
        this.retryDelay = Math.min(this.retryDelay * 2, 30000);
      }
    }
  }
}
