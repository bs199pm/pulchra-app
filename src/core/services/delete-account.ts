import {newRequestId, type connectCentralHost} from '@pulchra/standard-library/browser';

type Host = ReturnType<typeof connectCentralHost>;
type Credentials = Parameters<Host['account']['removeLocal']>[0];

type Deletion = {identityId: string; revision: number; requestId: string};
const requests = new Map<string, Deletion>();

function revisionOf(value: string): number {
  const revision = Number(value);
  if (!Number.isSafeInteger(revision) || revision < 1) throw Error('Invalid revision');
  return revision;
}

export async function deleteAccount(host: Host, credentials: Credentials) {
  const {username, passphrase, code} = credentials;
  const {account} = host;
  const before = await account.info();
  if (before.username !== username) throw Error('Account changed');
  const auth = await account.authenticate({username, passphrase, mfa_code: code});
  if (auth.kind !== 'authenticated' || (await account.info()).identityFingerprint !== before.identityFingerprint) {
    throw Error('Account verification failed');
  }

  // Only the exact signed request can recover a lost acknowledgment after revocation.
  const key = before.identityFingerprint;
  try {
    let pending = requests.get(key);
    if (!pending) {
      const devices = await host.device.list();
      const {communities} = await host.community.list();
      for (const {scopeId, kind} of communities) {
        // A newly joined community can still be marked unknown until first sync.
        if (kind !== 'community' && kind !== 'unknown') continue;
        await host.message.sync(scopeId, {catchUp:true});
        const authority = await host.community.ownership(scopeId);
        const input = {scopeId, revision:revisionOf(authority.revision), requestId:newRequestId()};
        const owner = authority.owner === devices.identityId;
        const result = owner && !authority.successor
          ? await host.community.delete(input)
          : await host.community.leave({...input, successorIdentity:owner ? authority.successor : null});
        if (result.revision !== String(input.revision + 1)) throw Error('Departure unconfirmed');
      }
      pending = {identityId:devices.identityId, revision:revisionOf(devices.revision), requestId:newRequestId()};
      requests.set(key, pending);
    }
    const {requestId, revision, identityId} = pending;
    const receipt = await account.deleteRemote({requestId, revision});
    if (receipt.status !== 'deleted' || receipt.identityId !== identityId || receipt.revision !== String(revision + 1)) {
      throw Error('Invalid deletion receipt');
    }
  } catch (cause) {
    if ((cause as {code?:string})?.code === 'rejected') requests.delete(key);
    throw Error('Server deletion unconfirmed', {cause});
  }
  if ((await account.info()).identityFingerprint !== before.identityFingerprint ||
      (await account.remove()).status !== 'local_account_removed') {
    throw Error('Local removal unconfirmed');
  }
  requests.delete(key);
}
