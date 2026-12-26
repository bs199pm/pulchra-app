import {describe, expect, it} from 'vitest';
import type {Channel} from './channel.service';
import {directThreads} from './direct-threads';

function dm(channelID: string, overrides: Record<string, unknown> = {}): Channel {
  return {kind:'dm', dmType:'direct', channelID, directPeerUserID:'peer',
    currentUserAccepted:true, ...overrides} as Channel;
}

describe('directThreads', () => {
  it('selects the same joined destination regardless of discovery order', () => {
    const joined = dm('c');
    const other = dm('d');
    const outgoing = dm('a', {awaitingDirectPeer:true});
    const incoming = dm('b', {currentUserAccepted:false});
    const channels = [other, outgoing, incoming, joined];
    for (const order of [channels, channels.slice().reverse()]) {
      expect(directThreads(order)).toEqual([[joined, other, outgoing, incoming]]);
    }
    expect(incoming.currentUserAccepted).toBe(false);
  });

  it('keeps ignored, unidentified, group and different-peer conversations separate', () => {
    const channels = [dm('a'), dm('b', {directPeerUserID:'other'}),
      dm('c', {currentUserIgnoredAtMessageSequence:0}), dm('d', {dmType:'group'}),
      dm('e', {directPeerUserID:undefined}), dm('f', {directPeerUserID:undefined})];
    expect(directThreads(channels)).toEqual(channels.map(channel => [channel]));
  });
});
