export function playUiSound(name: 'notification' | 'vc-join' | 'vc-leave'): void;
export function callRosterSounds(identityId: string, play?: typeof playUiSound): (participants: readonly {identityId: string}[]) => void;
