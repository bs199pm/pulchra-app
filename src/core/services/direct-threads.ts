import type {Channel} from './channel.service';

// Keep the native scopes intact. Only an exact peer identity can link DMs.
export function directThreads(channels: readonly Channel[]): Channel[][] {
  const groups = new Map<string, Channel[]>();
  for (const channel of channels) {
    const key = channel.kind === 'dm' && channel.dmType === 'direct' && channel.directPeerUserID
      && channel.currentUserIgnoredAtMessageSequence === undefined
      ? 'peer:' + channel.directPeerUserID : 'scope:' + channel.channelID;
    const group = groups.get(key);
    if (group) group.push(channel);
    else groups.set(key, [channel]);
  }
  // Both clients choose the same destination once requests are accepted.
  return [...groups.values()].map(group => group.sort((a,b) =>
    Number(a.currentUserAccepted === false) - Number(b.currentUserAccepted === false)
    || Number(!!a.awaitingDirectPeer) - Number(!!b.awaitingDirectPeer)
    || (a.channelID < b.channelID ? -1 : a.channelID > b.channelID ? 1 : 0)));
}
