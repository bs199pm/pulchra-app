export type ChannelPage = 'messages' | 'vc' | 'pins' | 'users' | 'media' | 'settings';
export interface ChannelPageOption {
  id: ChannelPage;
  label: string;
  icon: string;
  disabled?: boolean;
  isEnabled?: () => boolean;
}
export const CHANNEL_PAGES: readonly ChannelPageOption[] = [
  {id: 'messages', label: 'Channel Messages', icon: 'lucideMessagesSquare'},
  {id: 'vc', label: 'Voice Chat', icon: 'lucidePhone'},
  {id: 'pins', label: 'Pinned Messages', icon: 'lucidePin'},
  {id: 'users', label: 'Channel Users', icon: 'lucideUsersRound'},
  {id: 'media', label: 'Channel Media', icon: 'lucideImages'},
  {id: 'settings', label: 'Channel Settings', icon: 'lucideSettings'},
];
export function isChannelPage(value: string | null | undefined): value is ChannelPage {
  return CHANNEL_PAGES.some(page => page.id === value);
}
