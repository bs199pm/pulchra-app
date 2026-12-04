import {communityConnection} from '../runtime/client.mjs';
import {InjectionToken} from '@angular/core';
import type {PostRow} from '@core/interfaces/app-api-0.5';

type VerifiedPosts = (communityId: string, channelId: string, signal: AbortSignal,
  receive: (post: PostRow) => void, disconnected: () => void) => Promise<void>;

/** Presentation notifications directly from the standard-library client. */
export const VERIFIED_POSTS = new InjectionToken<VerifiedPosts>('VERIFIED_POSTS', {
  providedIn: 'root', factory: () => streamVerifiedPosts,
});

async function streamVerifiedPosts(communityId: string, channelId: string, signal: AbortSignal,
  receive: (post: PostRow) => void, disconnected: () => void): Promise<void> {
  while (!signal.aborted) {
    try {
      const connection = await communityConnection(communityId);
      for await (const post of connection.client.message.verified({channelId:channelId.replace(/^channel05_/, ''),signal})) {
        if (signal.aborted) return;
        receive(post as PostRow);
      }
    } catch {
      // This optional stream is best effort. Durable native queries own errors
      // and recovery; losing it must not strand a transient message onscreen.
    } finally {
      disconnected();
    }
    if (signal.aborted) return;
    await new Promise<void>(resolve => {
      const done = () => {clearTimeout(timer); signal.removeEventListener('abort',done); resolve();};
      const timer = setTimeout(done,1000);
      signal.addEventListener('abort',done,{once:true});
    });
  }
}
