import {reportError} from '@core/services/report-error';
import {computed, effect, inject, Injectable, signal, untracked} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {CommunityAccessEvents} from './community-access-events';
import {CommunityRoleCatalogService} from './community-role-catalog.service';
import {BotCommandsService} from './bot-commands.service';
import {MessageBoardService} from './message-board.service';
import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import {UiCoordinator} from './orchestration/ui-coordinator';
import type {EmbedViewer} from '../interfaces/bot-embed-visibility';

/** One native snapshot per watched channel, invalidated by existing access events. */
@Injectable({providedIn: 'root'})
export class BotEmbedViewerService {
  private readonly commands = inject(BotCommandsService);
  private readonly catalog = inject(CommunityRoleCatalogService);
  private readonly boards = inject(MessageBoardService);
  private readonly prototype = inject(PrototypeCoordinator);
  private readonly ui = inject(UiCoordinator);
  private readonly watched = signal(new Map<string, number>());
  private readonly channels = computed(() => [...this.watched().keys()].sort().join(','));
  private readonly epoch = signal(0);
  private readonly scope = computed(() => {
    const p = this.prototype.profile(), community = this.prototype.activeCommunity()?.community_id;
    return this.ui.unlocked() && p?.state === 'ready' && community
      ? `${community}:${p.identity_id}:${p.device_id}:${p.network_id}:${this.ui.unlockReceipt()}` : null;
  });
  private readonly snapshots = signal<{scope: string | null; rows: ReadonlyMap<string, EmbedViewer>}>({scope: null, rows: new Map()});

  constructor() {
    inject(CommunityAccessEvents).changes.pipe(takeUntilDestroyed()).subscribe(() => {
      this.snapshots.set({scope: null, rows: new Map()}); this.epoch.update(v => v + 1);
    });
    effect(onCleanup => {
      if (this.scope() && this.channels()) untracked(() => onCleanup(this.boards.watchManagementAccess()));
    });
    effect(onCleanup => {
      const scope = this.scope(), channels = this.channels(), epoch = this.epoch();
      const controller = new AbortController();
      onCleanup(() => controller.abort());
      this.snapshots.set({scope, rows: new Map()});
      if (!scope || !channels) return;
      // Start with the community change. viewer() checks the role revision
      // against channel access and catches up without waiting for owner metadata.
      const refresh = this.catalog.refreshEpoch();
      for (const channel of channels.split(',')) void untracked(() => this.commands.viewer(channel,this.prototype.activeCommunity()?.community_id,controller.signal)).then(viewer => {
        if (!controller.signal.aborted && viewer && this.scope() === scope && this.epoch() === epoch && this.channels() === channels
            && this.catalog.refreshEpoch() === refresh)
          this.snapshots.update(s => ({scope, rows: new Map(s.rows).set(channel, viewer)}));
      }).catch(error => {if (!controller.signal.aborted) reportError(error,'bot-embed-viewer.service.ts:40');});
    });
  }

  watch(channel: string): () => void {
    this.watched.update(values => new Map(values).set(channel, (values.get(channel) ?? 0) + 1));
    return () => this.watched.update(values => {
      const next = new Map(values), count = (next.get(channel) ?? 1) - 1;
      if (count) next.set(channel, count); else next.delete(channel);
      return next;
    });
  }

  forChannel(channel: string): EmbedViewer | null {
    const snapshot = this.snapshots(), scope = this.scope();
    return scope && snapshot.scope === scope ? snapshot.rows.get(channel) ?? null : null;
  }
}
