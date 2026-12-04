import {centralInviteUri, parseCentralInvite} from './central-invite-uri';

const invite = {inviteId: 'invite_' + 'a'.repeat(52), scopeId: 'scope_' + 'a'.repeat(52),
  serverUrl: 'https://central.example', networkId: '01'.repeat(32), previewCapability: btoa('b'.repeat(32)), token: btoa('a'.repeat(32))};
const encode = (value: unknown) => 'https://pulchra.mors/join/central-v1.' +
  btoa(JSON.stringify(value)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

describe('central invitation links', () => {
  it('round trips the issuer capability without contacting or changing deployment', () => {
    expect(parseCentralInvite(centralInviteUri(invite))).toEqual(invite);
    const local = {...invite, serverUrl: 'http://127.0.0.1:42100'};
    expect(parseCentralInvite(centralInviteUri(local))).toEqual(local);
  });
  it('rejects malformed capabilities, old peer links and extra fields', () => {
    const uri = centralInviteUri(invite);
    for (const invalid of [uri + '#fragment', uri + '?token=extra', uri + '=',
      uri.replace('pulchra.mors/', 'pulchra.mors.evil/'), 'https://pulchra.mors/join/legacy',
      encode({...invite, version: 2}), encode({...invite, version: 1, contentKey: 'secret'}),
      encode({...invite, version: 1, token: btoa('a'.repeat(31))}),
      encode({...invite, version: 1, scopeId: 'community_' + 'a'.repeat(32)}),
      encode({...invite, version: 1, serverUrl: 'https://user:password@central.example'}),
      encode({...invite, version: 1, serverUrl: 'https://central.example/path'}),
      encode({...invite, version: 1, serverUrl: 'javascript:alert(1)'})]) {
      expect(() => parseCentralInvite(invalid)).toThrow('Invalid central invitation');
    }
  });
});
