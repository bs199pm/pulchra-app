import {describe, expect, it, vi} from 'vitest';
import {UserService} from './user.service';

describe('Username profile routing', () => {
  it('resolves the exact username across pages and resolves the owner without discovery', async () => {
    const loadMyUser = vi.fn().mockResolvedValue({userID: 'owner', username: 'person'});
    const listUserProfiles = vi.fn()
      .mockResolvedValueOnce({items: [{userID: 'wrong', username: 'other', displayName: 'alice'}], cursor: 'next'})
      .mockResolvedValueOnce({items: [{userID: 'correct', username: 'alice'}], cursor: null});
    const service = {myUser:()=>null,loginService:{account:()=> 'person'},loadMyUser, listUserProfiles, lastProfileSearch: []} as unknown as UserService;
    const resolve = (name: string) => UserService.prototype.resolveProfileUsername.call(service, name);
    expect(await resolve('ALICE')).toBe('correct');
    expect(loadMyUser).not.toHaveBeenCalled();
    expect(listUserProfiles).toHaveBeenLastCalledWith({usernameContains: 'alice', cursor: 'next'});
    listUserProfiles.mockClear();
    expect(await resolve('person')).toBe('owner');
    expect(listUserProfiles).not.toHaveBeenCalled();
    listUserProfiles.mockResolvedValue({items: [], cursor: null});
    expect(await resolve('missing')).toBeUndefined();
    expect(await resolve('../settings')).toBeUndefined();
    expect(await resolve('pid_' + 'a'.repeat(52))).toBeUndefined();
  });
});
