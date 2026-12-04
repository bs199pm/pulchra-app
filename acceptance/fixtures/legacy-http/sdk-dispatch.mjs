// Only these SDK operations are exposed to the renderer. Names are the SDK's
// own method names, not a second API translated by per-operation wrappers.
export const controlOperations = new Set([
  'session.resume',
  'account.security', 'account.security_authorize', 'account.security_update', 'account.security_confirm', 'account.security_cancel', 'account.delete',
  'account.prepare', 'account.events', 'account.status', 'account.enroll',
  'account.confirm', 'account.authenticate', 'account.hello', 'account.focus_policy',
  'account.focus_verify', 'account.keep_alive', 'account.lock', 'account.add', 'profile.state',
  'community.list', 'community.select', 'community.leave', 'community.ownership_status', 'community.transfer_ownership', 'community.add', 'community.create',
  'setup.inspect', 'setup.preview_invite', 'setup.search', 'setup.inspect_public', 'setup.confirm', 'setup.poll',
  'setup.requests', 'setup.cancel_request', 'setup.cancel', 'setup.import_relay', 'setup.export_relay', 'network.status',
  'network.downloads', 'network.diagnostics', 'network.start', 'network.configure_peer',
  'network.connect', 'network.disconnect', 'network.prepare_relay', 'network.sync',
  'media.begin', 'media.chunk', 'media.read', 'media.preview', 'social.read_media', 'social.request',
  'core.binding', 'core.handshake', 'core.command', 'core.query', 'core.subscribe',
  'core.next_event_batch', 'core.cancel',
]);

export const communityOperations = new Set([
  'asset.communitySoundbites', 'asset.channelIconImages', 'asset.roleIconImages', 'asset.get', 'asset.communityEmojis',
  'message.handshake', 'message.command', 'message.query', 'message.events', 'message.cancel',
  'message.setTyping', 'call.request', 'community.botAdministration', 'community.branding',
  'community.usage', 'community.invites', 'community.joins', 'community.updatePresence', 'community.realtimeSnapshot',
  'permission.administration', 'channel.anonymousBoard', 'channel.settings', 'channel.sidebar', 'command.request',
]);

export class IntegrationMissingError extends Error {
  constructor(command) {
    super(`The renderer cannot call SDK operation ${command}.`);
    this.code = 'integration_missing';
    this.command = command;
  }
}

export async function dispatch(session, command, request, {communityId, options} = {}) {
  if (!communityOperations.has(command)) throw new IntegrationMissingError(command);
  if (!session || session.signal.aborted) {
    throw Object.assign(new Error('Sign in to the host before requesting this operation.'), {code: 'session_required'});
  }
  // Pin explicitly scoped UI work to the selected session, including native
  // administration envelopes, which already carry their own community ID.
  const administrationId = command === 'permission.administration' ? request?.message?.value?.community_id : undefined;
  const requiresScope = ['community.branding', 'community.invites', 'community.joins', 'community.botAdministration'].includes(command);
  if (requiresScope && communityId !== session.communityId ||
      communityId !== undefined && communityId !== session.communityId ||
      command === 'permission.administration' && administrationId !== session.communityId) {
    throw Object.assign(new Error('Select the authenticated community before requesting this operation.'), {code: 'community_mismatch'});
  }
  const [domain, method] = command.split('.');
  try {
    return await session.client[domain][method](request, options);
  } finally {
    // Admission can replace genesis. Obtain a fresh connection on the next
    // request, without ever replaying this potentially committed mutation.
    if (command === 'community.joins' && request?.kind === 'review') session.stop?.();
  }
}
