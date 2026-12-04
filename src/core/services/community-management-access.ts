/** Public directory permissions alone do not grant access to staff workspaces. */
export const MANAGEMENT_SECTIONS = ['invites', 'rules', 'display', 'emojis', 'roles', 'audit', 'reports', 'members', 'storage', 'insights'] as const;

export function canOpenManagementSection(section: string, has: (bit: number) => boolean): boolean {
  const any = (...bits: number[]) => bits.some(has);
  switch (section) {
    case 'invites': return any(12, 13, 14, 15, 16, 17);
    case 'rules': return has(11);
    case 'display': return any(9, 10, 11);
    case 'emojis': return has(10);
    case 'roles': return has(18) && any(19, 20, 21);
    case 'audit': return has(35);
    case 'reports': return any(25, 27, 33, 34);
    case 'members': return has(18) && has(22) && any(20, 29, 30, 31, 32);
    case 'storage': return any(36, 37, 38);
    case 'insights': return has(36);
    default: return false;
  }
}
