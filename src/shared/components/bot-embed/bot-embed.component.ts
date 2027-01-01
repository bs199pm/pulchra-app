import {reportError} from '@core/services/report-error';
import type {EmbedCanvasPointer} from '@core/interfaces/bot-embed-canvas-pointer';
import {ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, Injector, input, signal, untracked, viewChild, ViewContainerRef, ViewEncapsulation} from '@angular/core';
import {EmbedMemberName} from './member-name.component';
import {EmbedMemberAvatar} from './member-avatar.component';
import {EmbedFormattedMessage} from './formatted-message.component';
import {BotCommandTimelineService} from '@core/services/bot-command-timeline.service';
import {BotCommandsService, type BotCommandStatus, type BotCommandSubmission, type BotInteractionSubmission} from '@core/services/bot-commands.service';
import type {BoardMessage} from '@core/interfaces/message-board';
import {BOT_EMBED_STYLES} from '@core/interfaces/bot-embed-renderer';
import {BOT_EMBED_POLICY, botEmbedControls, embedNodeInert, validateBotEmbed, type BotEmbedNode} from '@core/interfaces/bot-embed';
import {createBotEmbedView} from '@core/interfaces/bot-embed-view';
import {createBotEmbedControls} from '@core/interfaces/bot-embed-controls';
import {createEmbedImages} from '@core/interfaces/bot-embed-images';
import {createEmbedAssetReader, embedMemberAvatar} from '@core/interfaces/bot-embed-assets';
import {SDK_REQUEST} from '@core/services/standard-library-bridge';

import {MessageBoardService} from '@core/services/message-board.service';
import {createEmbedPresentation} from '@core/interfaces/bot-embed-presentation';
import {createEmbedScriptController} from '@core/interfaces/bot-embed-script-controller';
import {continuesCanvasScript} from '@core/interfaces/bot-embed-script';
import {BotEmbedViewerService} from '@core/services/bot-embed-viewer.service';
import {embedVisible, hasEmbedVisibility, type EmbedViewer} from '@core/interfaces/bot-embed-visibility';

@Component({
  selector: 'bot-embed',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.ShadowDom,
  host: {'[attr.data-embed-full-width]': 'fullWidth() ? "" : null', '[style.max-height.px]': 'limits.maxHeight'},
  template: `<section aria-label="Bot embed" tabindex="0" [attr.aria-busy]="busy()">@if (concealed()) {<p>{{ message().contentWarning || 'This card contains spoiler images.' }}</p><button type="button" (click)="reveal()">Show card</button>}<div #content></div></section><p role="status">{{ status() }}</p>`,
  styles: BOT_EMBED_STYLES,
})
export class BotEmbed {
  private readonly injector = inject(Injector);
  private readonly components = inject(ViewContainerRef);
  readonly limits = BOT_EMBED_POLICY;
  readonly message = input.required<BoardMessage>();
  protected readonly fullWidth = computed(() => this.message().embed?.attributes?.['data-width'] === 'full');
  readonly status = signal('');
  private scripts?: ReturnType<typeof createEmbedScriptController>;
  private scriptRevision?: string;
  private scriptTree?: BotEmbedNode;
  private readonly revealed = signal('');
  private readonly concealmentKey = computed(() => JSON.stringify([this.identity(), this.message().contentWarning, this.message().spoilerAttachmentIDs]));
  readonly concealed = computed(() => !!(this.message().contentWarning || this.message().spoilerAttachmentIDs?.length)
    && this.revealed() !== this.concealmentKey());
  reveal() {this.revealed.set(this.concealmentKey());}
  private images?: ReturnType<typeof createEmbedImages>;
  private presentation?: ReturnType<typeof createEmbedPresentation>;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly commands = inject(BotCommandsService);
  private readonly content = viewChild<ElementRef<HTMLDivElement>>('content');
  private readonly tree = computed(() => this.message().embed, {equal: (a, b) => JSON.stringify(a) === JSON.stringify(b)});
  private readonly identity = computed(() => `${this.message().channelID}:${this.message().messageID}:${this.message().userID}`);
  private readonly viewerChannel = computed(() => this.tree() && hasEmbedVisibility(this.tree()!) ? this.message().channelID : null);
  private viewer: EmbedViewer | null = null;
  readonly busy = signal(false);
  private attempts = new Map<string, BotCommandSubmission | BotInteractionSubmission>();
  private destroyed = false;
  private instance = 0;
  private receipts = new AbortController();
  private controls?: ReturnType<typeof createBotEmbedControls>;

  private view?: ReturnType<typeof createBotEmbedView>;
  private checked?: BotEmbedNode;
  private optimistic?: {base: BotEmbedNode; restore: () => void};
  private renderedIdentity?: string;
  private queue: {id: string; event: string; action: string; values: BotInteractionSubmission['action']['arguments']; optimistic?: BotEmbedNode}[] = [];

  constructor() {
    effect(onCleanup => {
      const channel = this.viewerChannel();
      if (channel) onCleanup(untracked(() => this.injector.get(BotEmbedViewerService).watch(channel)));
    });
    inject(DestroyRef).onDestroy(() => {this.destroyed = true; this.receipts.abort(); this.disposeScripts(); this.controls?.dispose(); this.view?.dispose(); this.presentation?.dispose(); this.images?.dispose(); this.images = undefined;});
    effect(() => {
      const target = this.content()?.nativeElement, tree = this.message().state === 'ready' && !this.concealed() ? this.tree() : undefined;
      const identity = this.identity();
      const channel = this.viewerChannel();
      this.viewer = channel ? this.injector.get(BotEmbedViewerService).forChannel(channel) : null;
      if (!target) return;
      if (identity !== this.renderedIdentity || !tree) {
        this.optimistic = undefined;
        if (this.message().state !== 'ready') this.revealed.set('');
        this.receipts.abort(); this.receipts = new AbortController(); ++this.instance;
        this.disposeScripts();
        this.busy.set(false); this.status.set('');
        this.controls?.dispose(); this.view?.dispose(); this.presentation?.dispose(); this.images?.dispose(); this.images = undefined; this.presentation = undefined; this.view = undefined; this.checked = undefined; this.queue = []; this.attempts.clear();
        target.replaceChildren(); this.renderedIdentity = identity;
      }
      if (!tree) return;
      try {
        const validated = validateBotEmbed(tree);
        if (this.checked && (this.checked.revision !== validated.revision || this.checked.script_authorized !== validated.script_authorized)) {
          const continuing = continuesCanvasScript(this.checked, validated);
          this.receipts.abort(); this.receipts = new AbortController(); ++this.instance; this.optimistic = undefined;
          this.queue = continuing ? this.queue.filter(item => item.event.startsWith('pointer')) : [];
          this.attempts.clear();
          this.busy.set(false); this.status.set(''); this.controls?.setDisabled(false);
          // A pushed card can supersede an interaction before its receipt arrives.
          // Its keyed buttons survive, but the old request's finally cannot reset them.
          for (const button of botEmbedControls(this.checked).buttons) {
            const element = this.view?.element(button) as HTMLButtonElement | undefined;
            if (element) element.disabled = button.attributes?.['disabled'] !== undefined;
          }
        }
        const checked = validated.script && this.checked && this.checked.revision === validated.revision
          && this.checked.script_authorized === validated.script_authorized ? {...this.checked, viewer_state: validated.viewer_state} : validated;
        if (!this.view) this.render(checked, target.ownerDocument);
        this.checked = checked;
        const dom = this.view!.update(checked);
        if (target.firstChild !== dom) target.replaceChildren(dom);
        this.updatePresentation(checked);
        this.updateScripts(checked);
        untracked(() => {void this.drain();});
      } catch (caughtError) {reportError(caughtError,'bot-embed.component.ts:112');
        this.receipts.abort(); this.receipts = new AbortController(); ++this.instance;
        this.disposeScripts();
        this.busy.set(false);
        this.controls?.dispose(); this.view?.dispose(); this.presentation?.dispose(); this.images?.dispose(); this.images = undefined; this.presentation = undefined; this.view = undefined; this.checked = undefined; this.queue = []; this.attempts.clear();
        target.replaceChildren(); this.status.set('This embed could not be displayed.');
      }
    });
  }

  private async *watchReceipt(attempt: BotCommandSubmission | BotInteractionSubmission) {
    const deadline = new AbortController();
    const signal = AbortSignal.any([this.receipts.signal, deadline.signal]);
    const timer = setTimeout(() => deadline.abort(), Math.max(0, attempt.action.expires_at_ms - Date.now()));
    try {
      yield* this.commands.watch(attempt.operation_id, attempt.action.kind === 'interact', undefined, signal);
    } finally {clearTimeout(timer);}
  }

  private disposeScripts() {this.scripts?.dispose(); this.scripts = undefined; this.scriptRevision = undefined; this.scriptTree = undefined;}
  private applyLocal(tree: BotEmbedNode) {
    this.checked = tree; this.view!.update(tree); this.updatePresentation(tree);
  }
  private startOptimistic(tree?: BotEmbedNode) {
    if (!tree || this.optimistic || !this.checked) return;
    this.optimistic = {base: this.checked, restore: this.controls!.snapshot()};
    this.applyLocal({...tree, viewer_state: this.checked.viewer_state});
  }
  private rollbackOptimistic() {
    const pending = this.optimistic; this.optimistic = undefined;
    if (!pending || !this.checked || this.checked.revision !== pending.base.revision) return;
    this.applyLocal({...pending.base, viewer_state: this.checked.viewer_state}); pending.restore();
  }
  private async confirmInteraction(source: BoardMessage, current: () => boolean, attempt: BotInteractionSubmission, result: BotCommandStatus) {
    const privateTree = await this.injector.get(BotCommandTimelineService).refreshCard(source.messageID, attempt, result);
    if (!current()) return;
    // An acknowledgement pointing back to this public post carries no edit.
    // Viewer visibility still comes from the verified membership stream.
    if (!source.ephemeral && result.state === 'completed' && !result.reply &&
        result.responseID === source.messageID && source.messageID.startsWith('op_')) {
      this.rollbackOptimistic();
      return;
    }
    const updated = source.ephemeral ? privateTree : (await this.commands.embeds(source.channelID, [source.messageID])).get(source.messageID);
    if (!current()) return;
    if (updated) {this.optimistic = undefined; this.applyLocal(validateBotEmbed(updated)); this.updateScripts(this.checked!);}
    else this.rollbackOptimistic();
  }
  private updateScripts(checked: BotEmbedNode) {
    if (!checked.script || checked.script_authorized !== true || this.message().isForwarded) {this.disposeScripts(); return;}
    if (this.scriptRevision === checked.revision) return;
    if (this.scripts && continuesCanvasScript(this.scriptTree, checked)) {
      // Only unsent trusted canvas callbacks survive compatible frame updates.
      // drain() checks their current binding and prepares a fresh-revision request.
      this.queue = this.queue.filter(item => item.event.startsWith('pointer'));
      this.attempts.clear(); this.scriptRevision = checked.revision; return;
    }
    if (this.scriptRevision) {this.queue = []; this.attempts.clear();}
    this.disposeScripts(); this.scriptRevision = checked.revision; this.scriptTree = checked;
    this.status.set('');
    this.scripts = createEmbedScriptController(this.host.nativeElement, checked, {
      tree: () => !this.destroyed && this.message().state === 'ready' && !this.message().isForwarded ? this.checked : undefined,
      values: () => this.controls!.values(this.checked!, true),
      isVisible: node => this.view?.visible(node) === true,
      element: id => {
        const find = (node: BotEmbedNode): BotEmbedNode | undefined => node.id === id ? node : node.children.map(find).find(Boolean);
        const node = this.checked && find(this.checked); return node && this.view?.element(node);
      },
      apply: tree => {this.checked = tree; this.view!.update(tree); this.updatePresentation(tree);},
      error: reason => this.status.set(`This card’s script stopped (${({startup: 'startup failed', policy: 'sandbox policy unavailable', load: 'worker could not load', timeout: 'startup timed out', initialization: 'source initialization failed', execution: 'execution failed or exceeded its limit', update: 'invalid update', callback: 'callback requires a user interaction', render: 'update could not be displayed', input: 'input limit exceeded'})[reason]}).`),
    });
  }

  private updatePresentation(checked: BotEmbedNode) {
    this.presentation ??= createEmbedPresentation(this.host.nativeElement, this.host.nativeElement.shadowRoot!);
    this.presentation.update(checked);
    const hasImages = (n: BotEmbedNode): boolean => !!n.image && !embedMemberAvatar(n) || n.children.some(hasImages);
    if (hasImages(checked) && !this.images) {
      const board = this.injector.get(MessageBoardService), source = untracked(this.message);
      const invoke=this.injector.get(SDK_REQUEST,null);
      const assets=invoke ? createEmbedAssetReader(request=>invoke('asset.get',request)) : undefined;
      this.images = createEmbedImages(
        id => board.loadMedia(source.channelID, `attachment05_${id}`, true).then(value => value?.bytes ?? null),
        id => board.canReadEmbedImage(source.channelID, `attachment05_${id}`),
        assets, kind => {
          if (!board.communityChannels().some(channel => channel.channelID === source.channelID)) return null;
          const community = board.prototype.activeCommunity();
          return (kind === 'community_icon' ? community?.avatar_url : community?.banner_url) ?? null;
        });
    }
    this.images?.update(checked, node => embedMemberAvatar(node) ? undefined : this.view?.element(node));

  }

  private render(node: BotEmbedNode, document: Document): Node {
    // Identity and checked tree drive rebuilds; routine message refreshes must
    // not become an additional effect dependency and erase local drafts.
    const source = untracked(this.message);
    const controls = createBotEmbedControls(document, (query, after) => this.commands.embedChannels(source.channelID, source.userID.replace(/^profile05_/, ''), query, after));
    this.controls = controls;
    const dispatch = (node: BotEmbedNode, event: string, trusted = false, pointer?: EmbedCanvasPointer, fromScript = false, optimistic?: BotEmbedNode) => {
      if (embedNodeInert(this.checked, node) || !this.view?.visible(node)) return;
      if (!fromScript && node.id && this.checked?.script?.events[node.id]?.includes(event)) {
        const stamp = this.instance, revision = this.checked.revision, id = node.id;
        const allowed = (trusted || event !== 'pointercancel') && (!!node.events?.[event] || event === 'click' && !!(node.action || node.command));
        this.scripts?.dispatch(node, event, trusted, allowed ? optimistic => {
          if (stamp !== this.instance || revision !== this.checked?.revision || this.destroyed) return;
          const find = (n: BotEmbedNode): BotEmbedNode | undefined => n.id === id ? n : n.children.map(find).find(Boolean);
          const current = this.checked && find(this.checked);
          if (current) dispatch(current, event, true, pointer, true, optimistic);
        } : undefined, pointer);
        return;
      }
      if (event.startsWith('pointer') && !trusted) return;
      if (node.events?.[event]) {this.enqueue(node, event, optimistic); return;}
      if (event !== 'click' || !node.command && !node.action) return;
      const {fields, buttons} = botEmbedControls(this.checked!);
      const element = this.view!.element(node) as HTMLButtonElement | undefined;
      if (!element) return;
      const attemptKey = node.id ?? `button:${buttons.indexOf(node)}`;
      let attempt = this.attempts.get(attemptKey);
      void (async () => {
        if (this.busy() || this.destroyed || this.message().state !== 'ready' || this.message().isForwarded) return;
        if (this.optimistic && !attempt) {this.status.set('The previous change is not confirmed. Retry that action first.'); return;}
        const key = this.identity(), tree = this.checked, instance = this.instance;
        const current = () => !this.destroyed && this.identity() === key && this.instance === instance
          // Private timeline updates replace objects even when the signed card is unchanged.
          && (this.checked === tree || !!tree?.revision && this.checked?.revision === tree.revision
            && this.checked?.script_authorized === tree.script_authorized);
        let values;
        try {values = attempt?.action?.arguments ?? controls.values(node);}
        catch (error) {reportError(error,'bot-embed.component.ts:222');this.status.set(error instanceof Error ? error.message : 'Check the fields.'); return;}
        this.busy.set(true);
        controls.setDisabled(true);
        element.disabled = true;
        this.status.set('');
        try {
          const source = this.message();
          const author = source.userID.replace(/^profile05_/, '');
          if (node.action) {
            if (!tree?.revision) throw new Error('Card version unavailable.');
            attempt ??= this.commands.prepareInteraction(source.channelID, author,
              {scope_id:source.botReplyScope,post_id: source.messageID.replace(/^post05_/, ''), button: buttons.indexOf(node), revision: tree.revision}, node.action.id, values);
            this.injector.get(BotCommandTimelineService).trackInteraction(attempt as BotInteractionSubmission, source.messageID);
            this.startOptimistic(optimistic);
            await this.commands.submit(attempt);
            if (!current()) return;
            for await (const result of this.watchReceipt(attempt)) {
              if (!current()) return;
              if (result.state === 'completed' || result.state === 'dismissed') {
                await this.confirmInteraction(source, current, attempt as BotInteractionSubmission, result);
                attempt = undefined;
                return;
              }
              if (result.state === 'failed') {
                attempt = undefined; this.rollbackOptimistic(); this.status.set('The bot declined this change.'); return;
              }
              if (result.state === 'expired' || Date.now() >= attempt.action.expires_at_ms) {
                throw new Error('Interaction expired.');
              }
            }
            return;
          }
          const catalog = await this.commands.catalog(source.channelID);
          // Local patches clone the tree, including buttons without authored IDs.
          // Their retained DOM still reflects the current validated inert ancestry.
          if (!current() || !element.isConnected || element.closest('[inert]')) return;
          const command = catalog.commands.find(c => c.bot === author && c.name === node.command);
          if (!catalog.canUse || !command) throw new Error('Command unavailable.');
          if (!attempt) {
            attempt = this.commands.prepare(source.channelID, command, values);
            if (fields.length || tree?.script) attempt.action.embed = {post_id: source.messageID.replace(/^post05_/, ''), button: buttons.indexOf(node)};
          }
          if (attempt.action.kind !== 'invoke') throw new Error('Invalid command submission.');
          this.injector.get(BotCommandTimelineService).track(attempt as BotCommandSubmission, source.channelID, command);
          this.startOptimistic(optimistic);
          await this.commands.submit(attempt);
          if (this.optimistic) {
            if (!current()) return;
            for await (const result of this.watchReceipt(attempt)) {
              if (!current()) return;
              if (result.state === 'completed' || result.state === 'dismissed' || result.state === 'failed') {
                this.rollbackOptimistic(); attempt = undefined;
                if (result.state === 'failed') this.status.set('The bot declined this change.');
                return;
              }
              if (result.state === 'expired' || Date.now() >= attempt.action.expires_at_ms) throw new Error('Interaction unconfirmed.');
            }
            return;
          }
          attempt = undefined;
        } catch (caughtError) {reportError(caughtError,'bot-embed.component.ts:284');
          if (current()) this.status.set(node.action ? 'Save unavailable or not confirmed. You can try again.' : 'Command unavailable or not confirmed. You can try again.');
        } finally {
          // A late receipt belongs to the replaced source, never its new controls.
          if (!current()) attempt = undefined;
          if (instance === this.instance) {element.disabled = false; controls.setDisabled(!!attempt);}
          if (instance === this.instance) {this.busy.set(false); if (attempt) this.attempts.set(attemptKey, attempt); else this.attempts.delete(attemptKey); void this.drain();}
        }
      })();
    };
    this.view = createBotEmbedView(document, controls, dispatch, node => embedVisible(node.visibility, this.viewer, this.checked?.viewer_state), (host, node) => {
      if (embedMemberAvatar(node)) {
        const component = this.components.createComponent(EmbedMemberAvatar);
        host.append(component.location.nativeElement);
        return {update: node => component.setInput('memberID', embedMemberAvatar(node)), dispose: () => component.destroy()};
      }
      if (node.tag === 'member-name') {
        const component = this.components.createComponent(EmbedMemberName);
        host.append(component.location.nativeElement);
        return {update: node => component.setInput('memberID', node.attributes!['data-member-id']), dispose: () => component.destroy()};
      }
      const component = this.components.createComponent(EmbedFormattedMessage);
      host.append(component.location.nativeElement);
      return {update: node => component.setInput('text', node.children.map(child => child.text).join('')), dispose: () => component.destroy()};
    });
    return this.view.update(node);
  }
  private enqueue(node: BotEmbedNode, event: string, optimistic?: BotEmbedNode) {
    if (this.destroyed || this.message().state !== 'ready' || this.message().isForwarded || node.attributes?.['disabled'] || embedNodeInert(this.checked, node) || !this.view?.visible(node)) return;
    const action = node.events?.[event];
    if (!action || !node.id) return;
    const values = this.controls!.values(node, true);
    if ((event === 'input' || event === 'pointermove') && this.queue.at(-1)?.id === node.id && this.queue.at(-1)?.event === event) this.queue.pop();
    if (this.queue.length >= 32) {this.status.set('The bot is busy. Try again shortly.'); return;}
    this.queue.push({id: node.id, event, action: action.id, values, optimistic});
    void this.drain();
  }

  private async drain() {
    if (this.busy() || this.destroyed) return;
    const pending = this.queue.shift();
    if (!pending) return;
    this.busy.set(true);
    const key = this.identity(), source = this.message(), instance = this.instance, revision = this.checked?.revision;
    const current = () => !this.destroyed && instance === this.instance && this.checked?.revision === revision && this.identity() === key && this.message().state === 'ready' && !this.message().isForwarded;
    const find = (node: BotEmbedNode): BotEmbedNode | undefined => node.id === pending.id ? node : node.children.map(find).find(Boolean);
    const node = this.checked && find(this.checked);
    const attemptKey = `${pending.id}:${pending.event}`;
    let attempt = this.attempts.get(attemptKey) as BotInteractionSubmission | undefined;
    try {
      if (!current() || !node || !this.view?.visible(node) || embedNodeInert(this.checked, node) || node.attributes?.['disabled'] || node.events?.[pending.event]?.id !== pending.action) return;
      if (this.optimistic && !attempt) {this.status.set('The previous change is not confirmed. Retry that action first.'); return;}
      this.status.set('');
      attempt ??= this.commands.prepareInteraction(source.channelID, source.userID.replace(/^profile05_/, ''),
        {scope_id:source.botReplyScope,post_id: source.messageID.replace(/^post05_/, ''), button: 0, revision: this.checked!.revision!, element: pending.id, event: pending.event}, pending.action, pending.values);
      this.attempts.set(attemptKey, attempt);
      const timeline = this.injector.get(BotCommandTimelineService);
      timeline.trackInteraction(attempt, source.messageID);
      this.startOptimistic(pending.optimistic);
      await this.commands.submit(attempt);
      if (!current()) return;
      for await (const result of this.watchReceipt(attempt)) {
        if (!current()) return;
        if (result.state === 'completed' || result.state === 'dismissed') {
          await this.confirmInteraction(source, current, attempt as BotInteractionSubmission, result);
          this.attempts.delete(attemptKey);
          return;
        }
        if (result.state === 'failed') {
          this.attempts.delete(attemptKey); this.rollbackOptimistic(); this.status.set('The bot declined this change.'); return;
        }
        if (result.state === 'expired' || Date.now() >= attempt.action.expires_at_ms) {
          throw new Error('Interaction expired.');
        }
      }
    } catch (caughtError) {reportError(caughtError,'bot-embed.component.ts:355');
      if (current()) {
        this.queue = [];
        this.status.set('Save unavailable or not confirmed. You can try again.');
      }
    } finally {if (instance === this.instance) {this.busy.set(false); void this.drain();}}
  }

}
