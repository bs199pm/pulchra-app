import {reportError} from '@core/services/report-error';
import {computed, inject, Injectable, signal} from '@angular/core';
import type {BoardMessage} from '@core/interfaces/message-board';
import {centralHost} from '@core/runtime/central-host.mjs';
import {newRequestId} from '@pulchra/standard-library/browser';
import {ApiService} from './api.service';
import {MessageBoardService} from './message-board.service';
import {ChannelService} from './channel.service';
import {UserService} from './user.service';
import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import type {ForwardDestination} from '../../shared/components/forward-destination-picker/forward-destination-picker.component';

@Injectable({providedIn: 'root'})
export class MessageForwardingService {
  private readonly boards = inject(MessageBoardService);
  private readonly channels = inject(ChannelService);
  private readonly users = inject(UserService);
  private readonly api = inject(ApiService);
  private readonly prototype = inject(PrototypeCoordinator);
  readonly loading = signal(false);
  readonly loadError = signal('');
  readonly directDestinations = computed<readonly ForwardDestination[]>(() => this.channels.dmChannels()
    .filter(channel => !channel.anonymousMode && channel.currentUserAccepted !== false
      && channel.currentUserPermissions?.includes('message.create'))
    .map(channel => {
      const userID = channel.directPeerUserID ?? undefined;
      const user = userID ? this.users.getUserByID(userID) : undefined;
      return {id: channel.channelID, name: user?.displayName || user?.username || channel.name,
        subtitle: channel.dmType === 'group' ? 'Group DM' : 'Direct message', userID,
        keywords: user?.username ?? ''};
    }));
  readonly destinations = computed<readonly ForwardDestination[]>(() => [
    ...this.boards.forwardChannels().map(channel => ({id: channel.channelID, name: channel.name,
      subtitle: this.prototype.activeCommunity()?.community_name ?? 'Community',
      keywords: this.prototype.activeCommunity()?.community_name ?? '', communityChannel: true})), ...this.directDestinations(),
  ]);

  async refresh(): Promise<void> {
    if (this.loading()) return;
    this.loading.set(true); this.loadError.set('');
    try {
      await Promise.all([this.boards.ensureChannelCatalog(), this.channels.refreshDirectChannels()]);
      await this.users.loadUserSummaries(this.directDestinations().flatMap(destination => destination.userID ? [destination.userID] : []));
    }
    catch (caughtError) {reportError(caughtError,'message-forwarding.ts:42'); this.loadError.set('Could not load direct messages. You can retry or choose a channel.'); }
    finally { this.loading.set(false); }
  }

  /** Send an opaque reference; current source authorization still controls its content. */
  async forwardMessage(message: BoardMessage, destinationID: string,
    attempt: {session?: string; requestId?:string; binding?:string}): Promise<void> {
    if (!this.destinations().some(destination => destination.id === destinationID)) throw new Error('This destination is no longer available.');
    if(message.state!=='ready'||message.isForwarded)throw new Error('Choose an original, available message.');
    const session=this.api.sessionToken(),source=JSON.stringify([message.channelID,message.messageID,destinationID]);
    if(attempt.session!==undefined&&attempt.session!==session)throw new Error('Your account changed. Open the forward dialog again.');
    if(attempt.binding!==undefined&&attempt.binding!==source)throw new Error('The forward destination or source changed. Open the forward dialog again.');
    attempt.session=session;attempt.binding=source;attempt.requestId??=newRequestId();
    await centralHost().forward.send({requestId:attempt.requestId,sourceScopeId:message.channelID,sourceOperationId:message.messageID,targetScopeId:destinationID});
    if(session!==this.api.sessionToken())throw new Error('Your account changed. Open the forward dialog again.');
  }
}
