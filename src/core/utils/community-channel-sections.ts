import type {BoardChannel, BoardChannelGroup} from '../interfaces/message-board';

export function communityChannelSections(channels: readonly BoardChannel[], groups: readonly BoardChannelGroup[]) {
  const sections = groups.map(group => ({key: group.channelGroupID, label: group.name, group, channels: [] as BoardChannel[]}));
  const byGroup = new Map(sections.map(section => [section.key, section]));
  const uncategorized = {key: 'uncategorized', label: 'Uncategorized', group: null, channels: [] as BoardChannel[]};
  for (const channel of channels) {
    const section = byGroup.get(channel.channelGroupID ?? '') ?? uncategorized;
    section.channels.push(channel);
  }
  for (const section of [uncategorized, ...sections]) {
    section.channels.sort((left, right) => (left.position ?? 0) - (right.position ?? 0));
  }
  return [uncategorized, ...sections];
}
