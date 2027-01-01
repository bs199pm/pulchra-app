import {commandSpan} from './command-trace';
import {reportError} from '@core/services/report-error';
import {AppNotificationService} from './app-notification.service';
import {computed, DestroyRef, effect, inject, Injectable, InjectionToken, signal, untracked} from '@angular/core';
import type {BoardMessage} from '../interfaces/message-board';
import {BotCommandsService, type BotCommand, type BotCommandStatus, type BotCommandSubmission, type SubmittedBotReply, type BotInteractionSubmission} from './bot-commands.service';
import {MessageBoardService} from './message-board.service';
import {MESSAGE_BOARD_NATIVE_CHANGES} from './message-board-native-changes';
import {listenStandardLibrary} from './standard-library-events';
export const BOT_COMMAND_EVENT_LISTEN = new InjectionToken<typeof listenStandardLibrary>('BOT_COMMAND_EVENT_LISTEN', {
  providedIn:'root', factory:()=>listenStandardLibrary,
});

interface Invocation {
  finalReportMs?: number;
  interaction?: boolean;
  submittedAt?: number;
  display?: {scopeId: string; responseID: string; elapsedMs: number; sending: boolean; confirmed: boolean};
  scope: string;
  id: string;
  placeholder: BoardMessage;
  message: BoardMessage;
  responseID: string | null;
  replySeen: boolean;
  dismissing?: boolean;
  submissionError?: string;
  state: 'pending' | 'completed' | 'expired' | 'unconfirmed' | 'failed';
}

/** Session-local command receipts outlive composers. Native status owns the result. */
@Injectable({providedIn: 'root'})
export class BotCommandTimelineService {
  private readonly commands = inject(BotCommandsService);
  private readonly notifications = inject(AppNotificationService);
  private readonly boards = inject(MessageBoardService);
  private readonly invocations = signal<readonly Invocation[]>([]);
  private readonly scope = computed(() => {
    const profile = this.boards.prototype.profile();
    return this.boards.ui.unlocked() && profile?.identity_id && profile.device_id && profile.network_id
      ? `${profile.identity_id}:${profile.device_id}:${profile.network_id}` : null;
  });
  private readonly visible = computed(() => this.invocations().filter(row => row.scope === this.scope()));
  /** Optional activity reporting waits until interactive sends have a result. */
  readonly pending = computed(() => this.visible().some(row => row.state === 'pending' || row.state === 'unconfirmed')
    || this.boards.messages().some(message => message.isOwnMessage && message.state === 'pending'));
  private readonly messageInvocations = computed(() => {
    const byMessage = new Map<string, Invocation>();
    for (const row of this.visible()) {
      for (const id of [row.message.messageID, row.responseID]) {
        if (id && !byMessage.has(id)) byMessage.set(id, row);
      }
    }
    return byMessage;
  });
  private readonly pendingDisplays = computed(() => {
    const byMessage = new Map<string, Invocation>();
    for (const row of this.visible()) {
      if (row.interaction || row.submittedAt === undefined || row.state !== 'completed' || row.display) continue;
      for (const id of [row.message.messageID, row.responseID]) {
        if (id && !byMessage.has(id)) byMessage.set(id, row);
      }
    }
    return byMessage;
  });
  private readonly receiptWatches=new Map<string,AbortController>();
  private generation = 0;
  private loading = false;
  private refreshInFlight?: Promise<void>;
  private refreshRequested = false;
  private readonly expiryTimers = new Map<string, number>();
  private interactions: {scope: string; id: string; original?: string; channelID: string; createdAtMs: number; expires: number}[] = [];

  constructor() {
    const destroy = inject(DestroyRef);
    let scheduled=false;
    const changes = inject(MESSAGE_BOARD_NATIVE_CHANGES).subscribe(() => {
      if (scheduled || !this.scope()) return;
      scheduled=true;
      queueMicrotask(() => {
        scheduled=false;
        if (!destroy.destroyed && this.scope()) void this.refresh();
      });
    });
    let stopDisconnect: (() => void) | undefined;
    void inject(BOT_COMMAND_EVENT_LISTEN)('pulchra-native-disconnected', () => {
      this.generation++;
      this.loading = false;
      this.invocations.update(rows => rows.map(row => ({...row, message: row.placeholder, state: 'unconfirmed'})));
    }).then(stop => {if (destroy.destroyed) stop(); else stopDisconnect = stop;});
    destroy.onDestroy(() => {
      for(const controller of this.receiptWatches.values())controller.abort();this.receiptWatches.clear();
      changes.unsubscribe();
      stopDisconnect?.();
      for (const timer of this.expiryTimers.values()) window.clearTimeout(timer);
    });
    effect(() => {
      const scope = this.scope();
      this.boards.ui.unlockReceipt();
      // Focus verification can renew the session while the retained view stays mounted.
      this.boards.ui.authenticatedTransition?.();
      this.generation++;
      this.loading = false;
      for(const controller of this.receiptWatches.values())controller.abort();this.receiptWatches.clear();
      // Forget response content on lock/community change. Keep receipts so unlock
      // can reauthorize and reconstruct results without resubmitting commands.
      untracked(() => this.invocations.update(rows => rows.map(row => ({...row,
        message: row.placeholder, state: 'pending'}))));
      if (!scope) return;
      untracked(() => void this.refresh());
    });
    effect(() => {
      const ids = new Set(this.boards.messages().map(message => message.messageID));
      const rows = this.visible();
      if (rows.some(row => row.responseID && !row.replySeen && ids.has(row.responseID))) {
        untracked(() => this.invocations.update(all => all.map(row => row.scope === this.scope() && row.responseID && ids.has(row.responseID)
          ? {...row, replySeen: true} : row)));
      }
    });
  }

  track(request: BotCommandSubmission, channelID: string, command: BotCommand): void {
    const scope = this.scope();
    if (!scope || this.invocations().some(row => row.scope === scope && row.id === request.operation_id)) return;
    this.expireLocally(request.operation_id, request.action.expires_at_ms);
    const invoker = this.boards.currentUser();
    const placeholder: BoardMessage = {messageID: `bot-command_${request.operation_id}`, channelID, userID: command.bot,
      message: 'Thinking\u2026', createdAtMs: Date.now(), state: 'pending', validationState: null, localCommandState: 'pending',
      ...(invoker ? {commandInvocation: {userID: invoker.userID, name: command.name}} : {})};
    this.invocations.update(rows => rows.some(row => row.scope === scope && row.id === request.operation_id) ? rows : [...rows,
      {scope, id: request.operation_id, submittedAt: performance.now(), placeholder, message: placeholder, responseID: null, replySeen: false, state: 'pending'}]);
  }

  trackInteraction(request: BotInteractionSubmission, messageID: string): void {
    const scope = this.scope();
    if (!scope || this.interactions.some(row => row.scope === scope && row.id === request.operation_id)) return;
    this.expireLocally(request.operation_id, request.action.expires_at_ms);
    this.interactions.push({scope, id: request.operation_id, expires: request.action.expires_at_ms,
      channelID: request.channel_id, createdAtMs: Date.now(),
      original: this.visible().find(row => row.message.messageID === messageID)?.id});
  }

  async refreshCard(messageID: string, request: BotInteractionSubmission, result: BotCommandStatus) {
    const scope = this.scope(), generation = this.generation, session = this.boards.ui.unlockReceipt();
    if (!scope) return;
    const tracked = this.interactions.find(row => row.scope === scope && row.id === request.operation_id);
    if (tracked) this.finishInteraction(tracked, result);
    // The original receipt stream can deliver the edit before the click receipt.
    // Only read that one private card if its visible revision is still behind.
    const original = this.visible().find(row => row.message.messageID === messageID);
    if (!original || result.reply || result.state !== 'completed'
        || original.message.embed?.revision !== request.action.source.revision) return original?.message.embed;
    const attribution = original.placeholder.commandInvocation;
    const latest = await this.commands.status(original.id, original.interaction ?? false,
      attribution ? {bot: original.placeholder.userID.replace(/^profile05_/, ''), attribution} : undefined);
    if (scope !== this.scope() || generation !== this.generation || session !== this.boards.ui.unlockReceipt()) return;
    if (this.visible().includes(original) && (latest.reply || latest.state === 'dismissed')) this.applyReceipt(original, latest);
    return this.visible().find(row => row.message.messageID === messageID)?.message.embed;
  }

  private finishInteraction(interaction: (typeof this.interactions)[number], result: BotCommandStatus) {
    if (!this.interactions.includes(interaction) || result.state === 'pending') return;
    const {scope, id, original} = interaction;
    this.clearExpiry(id);
    this.interactions = this.interactions.filter(row => row !== interaction);
    if (result.state === 'dismissed') {
      this.invocations.update(rows => rows.filter(row => row.scope !== scope || row.id !== original
        || row.message.messageID !== result.responseID));
    } else if (result.reply && !this.visible().some(row => row.id === id)) {
      const placeholder: BoardMessage = {messageID: `bot-command_${id}`, channelID: interaction.channelID,
        userID: result.reply.bot, message: '', createdAtMs: interaction.createdAtMs, state: 'pending', validationState: null};
      const row: Invocation = {scope, id, interaction: true, placeholder, message: placeholder, responseID: null, replySeen: false, state: 'pending'};
      this.invocations.update(rows => [...rows, row]);
      this.applyReceipt(row, result);
    }
  }

  refresh(): Promise<void> {
    this.refreshRequested = true;
    if (this.refreshInFlight) return this.refreshInFlight;
    // Preserve a notification that arrives while a prior authorized read is in
    // flight. Drain notifications, never repeatedly read on a timer.
    const pending = (async () => {
      do {
        this.refreshRequested = false;
        await this.refreshNow();
      } while (this.refreshRequested);
    })().finally(() => {if (this.refreshInFlight === pending) this.refreshInFlight = undefined;});
    this.refreshInFlight = pending;
    return pending;
  }

  private expireLocally(id: string, expires: number): void {
    const scope = this.scope();
    const timer = window.setTimeout(() => {
      this.expiryTimers.delete(id);
      if (scope !== this.scope()) return;
      const invocation = this.visible().find(row => row.id === id);
      if (invocation && (invocation.state === 'pending' || invocation.state === 'unconfirmed')) {
        this.applyReceipt(invocation, {state: 'expired', responseID: null, reply: null});
      }
    }, Math.max(0, expires - Date.now()) + 1);
    this.expiryTimers.set(id, timer);
  }

  private clearExpiry(id: string): void {
    window.clearTimeout(this.expiryTimers.get(id));
    this.expiryTimers.delete(id);
  }

  canAcknowledge(message: BoardMessage): boolean {
    const row = this.pendingDisplays().get(message.messageID);
    return !!row && !row.display && message.state === 'ready' && !message.localCommandState && (!!message.message.trim() || !!message.embed);
  }

  /** Called only after a ready result has had a focused viewport paint opportunity. */
  displayed(message: BoardMessage): void {
    if (!this.canAcknowledge(message)) return;
    const row = this.pendingDisplays().get(message.messageID);
    if (!row || row.display || !row.message.botReplyScope) return;
    const elapsedMs = Math.round(performance.now() - row.submittedAt!);
    if (elapsedMs < 0 || elapsedMs > 86_400_000) return;
    commandSpan('timeline.first_visible', {invocationId:row.id, responseId:message.messageID, elapsedMs})();
    row.display = {scopeId: row.message.botReplyScope, responseID: message.messageID, elapsedMs, sending: false, confirmed: false};
    if (row.placeholder.commandInvocation?.name === 'morsbot ping') this.invocations.update(rows => [...rows]);
    void this.sendDisplay(row);
  }

  private async sendDisplay(row: Invocation): Promise<void> {
    const display = row.display;
    if (!display || display.sending || display.confirmed || row.scope !== this.scope()) return;
    display.sending = true;
    try {
      await this.commands.displayed(display.scopeId, row.id, display.responseID, display.elapsedMs);
      display.confirmed = true;
    } catch { /* Retry the same frozen observation on the next refresh. */ }
    finally { display.sending = false; }
  }

  async submit(request: BotCommandSubmission, channelID: string, command: BotCommand): Promise<boolean> {
    commandSpan('timeline.submit', {invocationId:request.operation_id})();
    const scope = this.scope();
    if (!scope) return false;
    this.track(request, channelID, command);
    this.invocations.update(rows => rows.map(row => row.scope === scope && row.id === request.operation_id && row.submissionError
      ? {...row, submissionError: undefined, message: row.placeholder, state: 'pending'} : row));
    try {
      const replyScope=await this.commands.submit(request);
      const row=this.visible().find(row=>row.id===request.operation_id);if(row)this.watchReceipt(row,{invocation:row.id,scopeId:replyScope,sourceScopeId:request.channel_id,bot:request.action.bot,expiresAtMs:request.action.expires_at_ms});
      return true;
    } catch (error) {reportError(error,'bot-command-timeline.service.ts:128');
      const message = error instanceof Error && 'status' in error && error.status===503
        ? 'Bot unavailable. Please try again when the bot is online.' : error instanceof Error ? error.message : 'Command could not be sent. Please try again.';
      // Keep the error with this receipt even if the composer was destroyed or
      // the user switched communities. Native events can recover a lost acknowledgement.
      this.invocations.update(rows => rows.map(row => row.scope === scope && row.id === request.operation_id && row.state !== 'completed'
        ? {...row, submissionError: message, state: 'failed',
          message: {...row.placeholder, localCommandState: 'failed', message}} : row));
      return false;
    }
  }

  private applyReceipt(invocation:Invocation,{state,responseID,reply}:BotCommandStatus):void{
    const scope=this.scope();
    if (state !== 'pending') this.clearExpiry(invocation.id);
          commandSpan('timeline.status_applied', {invocationId:invocation.id, responseId:responseID ?? undefined, outcome:state})();
          if (state === 'dismissed') {
            this.invocations.update(rows => rows.filter(row => row.scope !== scope || row.id !== invocation.id));
            return;
          }
          const finalPing = invocation.placeholder.commandInvocation?.name === 'morsbot ping'
            && reply?.body.includes('Total request to first reply visible:') && invocation.submittedAt !== undefined;
          const reportElapsed = finalPing ? invocation.finalReportMs ?? Math.round(performance.now() - invocation.submittedAt!) : undefined;
          this.invocations.update(rows => rows.map(row => row.id !== invocation.id || row.scope !== scope ? row : {...row, state,
            submissionError: undefined, responseID: reply || state === 'failed' ? null : responseID,
            finalReportMs: row.finalReportMs ?? reportElapsed,
            message: reply ? {...row.placeholder, messageID: reply.id, userID: reply.bot, botReplyScope:reply.scopeId, message: reply.body + (reportElapsed === undefined ? '' : `\nFinal report received by your client: ${row.finalReportMs ?? reportElapsed} ms from submission`),
              embed: reply.embed, state: 'ready', validationState: 'committed', localCommandState: undefined,
              ephemeral: true, commandInvocation: reply.commandInvocation}
              : {...row.placeholder, localCommandState: state === 'failed' ? 'failed' : state === 'expired' ? 'expired' : 'pending',
                message: state === 'failed' ? 'The bot could not complete this command.' : state === 'expired' ? "The bot hasn't replied yet." : 'Thinking\u2026'}}));
  }
  private watchReceipt(invocation:Invocation,live?:SubmittedBotReply):void{
    if(this.receiptWatches.has(invocation.id))return;const controller=new AbortController(),scope=this.scope(),generation=this.generation;this.receiptWatches.set(invocation.id,controller);
    void(async()=>{try{
      const attribution=invocation.placeholder.commandInvocation;
      const updates=live?this.commands.watchSubmitted(live,attribution,controller.signal):this.commands.watch(invocation.id,invocation.interaction??false,attribution?{bot:invocation.placeholder.userID,attribution}:undefined,controller.signal);
      for await(const result of updates){
        if(scope!==this.scope()||generation!==this.generation)return;this.applyReceipt(invocation,result);
        // Edits, display confirmations and dismissals arrive on this reply scope.
        if(result.state!=='pending' && !(result.state==='completed' && result.reply && !invocation.interaction))return;
      }
    }catch(error){if(!controller.signal.aborted){reportError(error,'central bot receipt watch');this.invocations.update(rows=>rows.map(row=>row.id===invocation.id&&row.scope===scope?{...row,state:'unconfirmed',message:row.placeholder}:row));}}
    finally{controller.abort();if(this.receiptWatches.get(invocation.id)===controller)this.receiptWatches.delete(invocation.id);}})();
  }

  private async refreshNow(): Promise<void> {
    const scope = this.scope(), generation = this.generation, session = this.boards.ui.unlockReceipt();
    if (!scope || this.loading) return;
    const current = () => scope === this.scope() && generation === this.generation && session === this.boards.ui.unlockReceipt();
    const end = commandSpan('timeline.refresh', {rows:this.visible().length});
    this.loading = true;
    for (const row of this.visible()) void this.sendDisplay(row);
    try {
      // Receipts survive component destruction and lock without retaining form
      // values. Native status distinguishes a separate reply from a card update.
      for (const interaction of this.interactions.filter(row => row.scope === scope)) {
        if (!current()) return;
        try {
          const result = await this.commands.status(interaction.id, true);
          if (!current()) return;
          this.finishInteraction(interaction, result);
        } catch (caughtError) {reportError(caughtError,'bot-command-timeline.service.ts:168');
          if (!current()) return;
          if (Date.now() >= interaction.expires) this.interactions = this.interactions.filter(row => row !== interaction);
        }
      }
      const refreshReceipt = async (invocation: Invocation) => {
        if (!current()) return;
        try {
          const attribution = invocation.placeholder.commandInvocation;
          const {state, responseID, reply} = await this.commands.status(invocation.id, invocation.interaction ?? false,
            attribution ? {bot: invocation.placeholder.userID.replace(/^profile05_/, ''), attribution} : undefined);
          if (!current()) return;
          this.applyReceipt(invocation,{state,responseID,reply});if(state==='pending' || (state==='completed' && reply && !invocation.interaction))this.watchReceipt(invocation);
        } catch (caughtError) {reportError(caughtError,'bot-command-timeline.service.ts:191');
          if (!current()) return;
          this.invocations.update(rows => rows.map(row => row.id !== invocation.id || row.scope !== scope ? row : {...row,
            state: row.submissionError ? 'failed' : 'unconfirmed',
            message: {...row.placeholder, localCommandState: row.submissionError ? 'failed' : 'unconfirmed',
              message: row.submissionError ?? 'Waiting for the bot\u2026'}}));
          if (!invocation.submissionError && caughtError instanceof Error && 'status' in caughtError && caughtError.status === 503) {
            this.watchReceipt(invocation);
          }
        }
      };
      const completed=this.visible().filter(row=>row.state==='completed' && row.message.ephemeral && !this.receiptWatches.has(row.id));
      const checked=new Set<string>();
      const refreshPending=async()=>{
        for(const row of this.visible()){
          if(!current()) return;
          if(row.state==='completed' || checked.has(row.id) || this.receiptWatches.has(row.id)) continue;
          checked.add(row.id);
          await refreshReceipt(row);
        }
      };
      for(const row of completed){
        await refreshPending();
        if(!current())return;
        await refreshReceipt(row);
      }
      await refreshPending();
    } finally {end(); if (current()) this.loading = false;}
  }

  status(channelID: string): {id: string; state: Invocation['state']} | null {
    const row = this.visible().filter(row => row.placeholder.channelID === channelID).at(-1);
    return row ? {id: row.id, state: row.state} : null;
  }

  async dismiss(id: string): Promise<void> {
    const scope = this.scope();
    const reply=this.invocations().find(row=>row.scope===scope && row.message.messageID===id && row.message.ephemeral);
    if(reply) {
      if(reply.dismissing)return;
      // Keep the live receipt in place so a failed dismissal reveals the
      // latest authorized version, including any edits received meanwhile.
      this.invocations.update(rows=>rows.map(row=>row===reply?{...row,dismissing:true}:row));
      try {await this.commands.dismiss(reply.placeholder.channelID,id,reply.id);}
      catch(error) {
        this.invocations.update(rows=>rows.map(row=>row.scope===scope && row.id===reply.id?{...row,dismissing:false}:row));
        reportError(error,'bot-command-timeline.service.ts:dismiss');
        if(this.scope()===scope)this.notifications.sendAppNotification({level:'error',message:'Could not dismiss this reply. Please try again.'});
        return;
      }
      this.receiptWatches.get(reply.id)?.abort();
      this.invocations.update(rows=>rows.filter(row=>row.scope!==scope || row.id!==reply.id));
      return;
    }
    this.invocations.update(rows => rows.filter(row => !(row.scope === scope
      && (row.message.ephemeral || (row.message.localCommandState && row.message.localCommandState !== 'pending'))
      && row.message.messageID === id)));
  }

  timeline(channelID: string): readonly BoardMessage[] {
    if (!this.boards.ui.unlocked()) return [];
    const messages = this.boards.messages().filter(message => message.channelID === channelID);
    // Ordinary central conversations do not require a community bot context.
    if (!this.scope()) return messages;
    const invocations = this.visible().filter(row => !row.dismissing && row.placeholder.channelID === channelID);
    const replies = new Map(messages.map(message => [message.messageID, message]));
    const responseIDs = new Set(invocations.map(row => row.responseID));
    const rows = messages.filter(message => !responseIDs.has(message.messageID)).map(message => ({message, time: message.createdAtMs ?? 0}));
    for (const invocation of invocations) {
      const reply = invocation.responseID ? replies.get(invocation.responseID) : undefined;
      if (invocation.replySeen && !reply) continue;
      let message = reply ? {...reply, commandInvocation: reply.commandInvocation ?? invocation.placeholder.commandInvocation} : invocation.message;
      if (invocation.placeholder.commandInvocation?.name === 'morsbot ping'
        && invocation.display?.responseID === message.messageID && message.state === 'ready'
        && !message.localCommandState && message.message.includes('Waiting for your client to confirm this response is visible.')) {
        message = {...message, message: message.message.replace('Waiting for your client to confirm this response is visible.',
          `Total request to first reply visible: ${invocation.display.elapsedMs} ms\n`)};
      }
      rows.push({message, time: invocation.placeholder.createdAtMs ?? 0});
    }
    return rows.sort((a, b) => a.time - b.time).map(row => row.message);
  }

  key(message: BoardMessage): string {
    return this.messageInvocations().get(message.messageID)?.id ?? message.messageID;
  }
}
