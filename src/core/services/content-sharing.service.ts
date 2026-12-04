import {centralHost} from '@core/runtime/central-host.mjs';
import {newRequestId} from '@pulchra/standard-library/browser';
import {ApiService} from './api.service';
import { Injectable, inject } from '@angular/core';

import type { ProfilePost } from './posts/post.service';
import type { Message } from './message.service';
import { MessageService } from './message.service';
import {PostShareDestinations} from './posts/post-share-destinations';

export type ShareableContent =
  | { readonly kind: 'message'; readonly message: Message }
  | { readonly kind: 'post'; readonly post: ProfilePost };

export interface ShareContentRequest {
  readonly destinationChannelID: string;
  readonly message?: string;
}

@Injectable({ providedIn: 'root' })
export class ContentSharingService {
  private readonly api=inject(ApiService);
  private readonly pending=new Map<string,string>();
  private readonly messages = inject(MessageService);
  private readonly destinations = inject(PostShareDestinations);

  async share(content: ShareableContent, request: ShareContentRequest): Promise<Message | true> {
    if (content.kind === 'message') {
      const messageID = content.message.messageID;
      if (!messageID) {
        throw new Error('Only delivered messages can be forwarded.');
      }
      return this.messages.forwardMessageInApi(
        content.message.channelID,
        messageID,
        request,
      );
    }

    if (!content.post.sharingEnabled) {
      throw new Error('This post cannot be shared.');
    }

    const session=this.api.sessionToken(),scopeId=content.post.scopeId;
    if(!scopeId)throw Error('The post scope is unavailable. Refresh the gallery.');
    const destination=request.destinationChannelID.startsWith('community_')?this.destinations.scope(request.destinationChannelID):request.destinationChannelID;
    const key=JSON.stringify([session,scopeId,destination,request.message??'']);
    if(!this.pending.has(key)){if(this.pending.size>=32)throw Error('Too many pending shares.');this.pending.set(key,newRequestId());}
    await centralHost().post.share({scopeId,requestId:this.pending.get(key)!});
    if(session!==this.api.sessionToken())throw Error('The account session changed.');
    const result=await this.messages.createMessageInApi(destination,{
      sharedPostID:content.post.postID,sharedPostOwnerID:content.post.userID,message:request.message??'Shared a post',
    });
    if(session!==this.api.sessionToken())throw Error('The account session changed.');
    this.pending.delete(key);return result;
  }
}
