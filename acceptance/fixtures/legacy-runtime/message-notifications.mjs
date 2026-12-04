const randomUUID = () => crypto.randomUUID();
import {SDK_BINDING} from './sdk-binding.mjs';

const silent = warning => typeof warning === 'string' && warning.startsWith('silent:mentions:v1:');
const muted = until => until === 0 || Number.isFinite(until) && until > Date.now();

const withAttachments = (text, count) => text && count > 0 ? `[${count} attachment${count === 1 ? '' : 's'}]\n\n${text}` : text;

export function notificationMarkdown(body, fallback, attachments = 0) {
  // Replace both forms in one pass so the generated [Spoiler] label is not
  // interpreted as a new opening tag that conceals the rest of the message.
  const text = (body ?? '').replace(/\|\|[\s\S]*?(?:\|\||$)|\[spoiler\][\s\S]*?(?:\[\/spoiler\]|$)/giu, '[Spoiler]')
    .trim().slice(0, 2000);
  return withAttachments(text, attachments) || fallback;
}

export function notificationPreview(body, attachments = 0) {
  const text = notificationMarkdown(body, '')
    .replace(/<@&[^>]+>/gu, '@role').replace(/<@[^>]+>/gu, '@user').replace(/<#[^>]+>/gu, '#channel')
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/gu, '$1')
    .replace(/\[\/?(?:shake|wave|explode|bloom|fg(?::[^\]]+)?|bg(?::[^\]]+)?)\]/giu, '')
    .replace(/[*`~]/gu, '').replace(/^#{1,6} /gmu, '').trim().slice(0, 240);
  return withAttachments(text, attachments)
    || (attachments ? attachments === 1 ? 'Sent an attachment' : `Sent ${attachments} attachments` : 'Sent a message');
}

/** Account-owned incoming-message policy. Neither delivery channel runs its own copy. */
export function createMessageNotifications({open, community, deliver, reset, onError}) {
  let account, epoch = 0, startedAt = Date.now(), running = false, stopped = false, pendingBoards = false;
  let session, subscription, revision = '0';
  const direct = new Set(), seen = new Set();
  const remember = key => {if (seen.has(key)) return false; seen.add(key); if (seen.size > 2048) seen.delete(seen.values().next().value); return true;};
  async function cancelSubscription() {
    const connection = session, id = subscription;
    subscription = undefined;
    if (!id || !connection || connection.signal.aborted) return;
    try {await call(connection.client, 'cancel', 'cancel_request', {target: {kind: 'subscription', args: {subscription_id: id}}});}
    catch (error) {if (!connection.signal.aborted) onError('notification_cancel', error);}
  }
  function clear() {
    if (!stopped) void cancelSubscription();
    epoch++; startedAt = Date.now(); seen.clear(); direct.clear(); pendingBoards = true;
    session = undefined; subscription = undefined; revision = '0'; reset();
  }
  const social = async (method, path, body = null, query = {}) => {
    const reply = await (await open()).request('social.request', {contract: 'pulchra-social/1', operation_id: randomUUID(), method, path, body, query});
    if (reply.status !== 200) throw new Error(`Notification read failed: ${reply.status}`);
    return reply.body;
  };
  async function sender(id) {
    if (!id) return undefined;
    const result = await social('POST', '/users/batch', {userIDs: [id]});
    return result.items?.[0];
  }
  async function blocked(id) {return !!id && (await social('GET', `/users/${id}/block`)).block?.interactionBlocked === true;}
  async function presentation(body, preview, {profiles = [], channels = [], client, attachments = 0} = {}) {
    const markdown = notificationMarkdown(body, preview, attachments);
    const mentions = {users: {}, channels: {}, roles: {}};
    // Resolve only labels present in this bounded preview, using the sender's community scope.
    const ids = [...new Set([...markdown.matchAll(/<@((?:profile05_)[0-9a-f]{64}|[0-9a-f-]{36})>/giu)].map(match => match[1]))].slice(0, 24);
    const accountIDs = ids.map(id => id.startsWith('profile05_') ? profiles.find(profile => profile.identity_id === id.slice(10))?.account_profile_id : id).filter(Boolean);
    let users = [];
    if (accountIDs.length) try {users = (await social('POST', '/users/batch', {userIDs: [...new Set(accountIDs)]})).items ?? [];}
    catch { /* A missing label must not suppress the message. */ }
    for (const id of ids) {
      const profile = profiles.find(profile => 'profile05_' + profile.identity_id === id);
      const user = users.find(user => user.userID === (profile?.account_profile_id ?? id));
      const name = user?.displayName ?? profile?.username;
      if (name) mentions.users[id] = name;
    }
    for (const channel of channels) if (markdown.includes(`<#${channel.channel_id}>`)) mentions.channels[channel.channel_id] = channel.name;
    if (client && /<@&[0-9a-f]{64}>/iu.test(markdown)) try {
      const roles = await client.permission.admin({kind: 'list_roles'});
      for (const role of roles.rows ?? []) if (markdown.includes(`<@&${role.id}>`)) mentions.roles[role.id] = role.name;
    } catch { /* Preserve the formatter's unavailable-label fallback. */ }
    return {markdown, mentions};
  }
  async function emit(data, target, generation) {
    if (!stopped && generation === epoch && account?.authenticated) await deliver({id: randomUUID(), generation: account.generation, data, target});
  }
  async function drainDirect(channelID, generation) {
    const {channel} = await social('GET', `/channels/${channelID}`);
    if (!channel || channel.kind !== 'dm' || channel.currentUserAccepted === false) return;
    const page = await social('GET', `/channels/${channelID}/messages`, null, {limit: 20});
    const own = (await social('GET', '/users/me')).profile.userID;
    for (const message of [...page.items].sort((a,b) => a.timestamp - b.timestamp)) {
      if (generation !== epoch) return;
      if (!remember(`dm:${message.messageID}`) || message.isOwnMessage || message.isBlocked || message.isEdited || message.silentMentions
          || Number(message.timestamp) * 1000 < startedAt - 1000 || !message.isAnonymous && message.userID === own || await blocked(message.userID)) continue;
      const author = message.isAnonymous ? undefined : await sender(message.userID);
      const forwarded = message.forwardedMessage;
      const body = message.message?.trim() || (forwarded?.originalIsBlocked ? 'Forwarded message' : forwarded?.message ?? '');
      const attachments = message.attachmentIDs?.length ?? forwarded?.attachmentIDs?.length ?? 0;
      const formatted = await presentation(channel.nsfw ? '' : body, notificationPreview(body, attachments), {attachments});
      const current = (await social('GET', `/channels/${channelID}`)).channel;
      if (!current || current.currentUserAccepted === false || await blocked(message.userID)) continue;
      const preview = current.nsfw ? 'New message in an NSFW conversation' : notificationPreview(body, attachments);
      await emit({displayName: message.isAnonymous ? 'Anonymous' : author?.displayName ?? author?.username ?? 'Unknown user',
        channelName: current.name, direct: current.dmType !== 'group', anonymous: !!message.isAnonymous,
        userID: message.isAnonymous ? undefined : message.userID, sender: author,
        preview, ...(current.nsfw ? {markdown: preview, mentions: {}} : formatted)},
      {direct: true, channelID, messageID: message.messageID}, generation);
    }
  }
  async function call(client, method, kind, value) {
    const reply = await client.message[method]({contract: 'app-api/0.5', message: {kind, args: {value}}});
    if (reply.message.kind === 'error') throw new Error('Community notification read unavailable');
    return reply.message.args.value;
  }
  const query = async (client, value) => (await call(client, 'query', 'query_request', {query: value})).args.value;
  async function drainBoards(generation) {
    const host = await open();
    const catalog = await host.request('community.list');
    if (!catalog.some(item => item.active)) return;
    const connected = await community();
    if (generation !== epoch) return;
    if (session !== connected || !subscription) {
      if (session) {await cancelSubscription(); reset();}
      if (generation !== epoch || connected.signal.aborted) return;
      const info = await call(connected.client, 'handshake', 'handshake_request', SDK_BINDING);
      if (generation !== epoch || connected.signal.aborted) return;
      if (typeof info?.state_revision !== 'string' || !/^(0|[1-9][0-9]{0,19})$/.test(info.state_revision)
          || ['schema_sha256','wire_registry_sha256','store_schema_root_sha256'].some(key=>info.binding?.[key]!==SDK_BINDING[key])) {
        throw new Error('Community notification checkpoint unavailable');
      }
      // History predating startup never creates notifications. Start at the
      // native checkpoint and retain every commit after it, including those
      // arriving before the first subscription read completes.
      session = connected; subscription = `subscription_notifications-${randomUUID()}`; revision = info.state_revision;
    }
    const currentSession = session;
    const batch = await call(session.client, 'events', 'subscribe_request', {subscription_id: subscription, after_revision: revision, maximum_events: 64});
    if (generation !== epoch || currentSession !== session || currentSession.signal.aborted) return;
    const resync = batch.events.some(({event}) => event.kind === 'resync_required');
    if (resync) {await cancelSubscription(); pendingBoards = true; return;}
    const ids = new Set(batch.events.flatMap(({event}) => event.kind === 'projection_changed'
      ? event.args.resources.filter(resource => resource.domain === 4 && resource.change_kind === 1).map(resource => resource.entity_id.replace(/^post05_/, '')) : []));
    if (ids.size) {
      const preferences = await social('GET', '/users/me/preferences/channel-notifications');
      if (!preferences.mutes) throw new Error('Notification preferences unavailable');
      if (!muted(preferences.communityMutes?.[session.communityId])) {
        const channels = [];
        let cursor = null;
        do {
          const page = await query(session.client, {kind: 'channels', args: {page: {cursor, limit: 100}}});
          channels.push(...page.rows); cursor = page.next_cursor ?? null;
        } while (cursor && channels.length < 1000 && generation === epoch);
        const own = session.client.authorId;
        for (const channel of channels) {
          if (!ids.size || generation !== epoch) break;
          if (channel.internal || muted(preferences.mutes[channel.channel_id])) continue;
          const page = await query(session.client, {kind: 'posts', args: {channel_id: channel.channel_id, page: {cursor: null, limit: 100}}});
          for (const post of [...page.rows].reverse()) {
            const id = post.post_id.replace(/^post05_/, '');
            if (!ids.delete(id) || !remember(`board:${id}`) || silent(post.content_warning) || post.revision !== '1'
                || Number(post.created_at_ms) < startedAt || post.author_profile_id.replace(/^profile05_/, '') === own) continue;
            const snapshot = await session.client.community.realtimeSnapshot();
            const profile = snapshot.find(item => item.identity_id === post.author_profile_id.replace(/^profile05_/, ''));
            const accountID = profile?.account_profile_id;
            if (await blocked(accountID)) continue;
            const author = await sender(accountID);
            const displayName = author?.displayName ?? profile?.username ?? 'Community member';
            const preview = channel.nsfw ? 'New message in an NSFW channel' : notificationPreview(post.body, post.attachments.length);
            const formatted = await presentation(channel.nsfw ? '' : post.body, preview, {profiles: snapshot, channels, client: currentSession.client, attachments: post.attachments.length});
            const currentPreferences = await social('GET', '/users/me/preferences/channel-notifications');
            if (!currentPreferences.mutes) throw new Error('Notification preferences unavailable');
            if (currentSession.signal.aborted || generation !== epoch || muted(currentPreferences.mutes[channel.channel_id])
                || muted(currentPreferences.communityMutes?.[currentSession.communityId]) || await blocked(accountID)) continue;
            await emit({displayName, channelName: channel.name,
              communityName: catalog.find(item => item.community_id === currentSession.communityId)?.community_name,
              communityArtworkRevision: catalog.find(item => item.community_id === currentSession.communityId)?.branding_revision,
              direct: false, anonymous: false, userID: accountID,
              sender: author ?? {displayName, username: displayName},
              preview, ...formatted},
            {direct: false, communityID: currentSession.communityId, channelID: post.channel_id, messageID: post.post_id}, generation);
          }
        }
      }
    }
    for (const event of batch.events) if (BigInt(event.revision) > BigInt(revision)) revision = event.revision;
    pendingBoards ||= batch.events.length === 64;
  }
  async function drain() {
    if (running || stopped || !account?.authenticated) return;
    running = true;
    try {
      while (!stopped && account?.authenticated && (direct.size || pendingBoards)) {
        const generation = epoch;
        if (pendingBoards) {
          pendingBoards = false;
          try {await drainBoards(generation);} catch (error) {onError('notification_community', error);}
        }
        const channel = direct.values().next().value;
        if (channel) {
          direct.delete(channel);
          try {await drainDirect(channel, generation);} catch (error) {onError('notification_direct', error);}
        }
      }
    } finally {running = false;}
  }
  return {
    account(page) {
      if (page.generation !== account?.generation || page.authenticated !== account?.authenticated) clear();
      account = page;
      if (page.authenticated) for (const batch of page.events) for (const event of batch.events ?? []) {
        if (['direct.inbox.changed', 'message.created'].includes(event.type) && typeof event.channelID === 'string' && direct.size < 64) direct.add(event.channelID);
      }
      void drain();
    },
    changed(topics) {if (topics & 2) pendingBoards = true; void drain();},
    stop() {stopped = true; clear();},
  };
}
