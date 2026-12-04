const randomUUID = () => crypto.randomUUID();

/** Select one live presentation surface; retain only bounded, account-scoped click targets. */
export function createNotificationDelivery({native, refresh, saveMute}) {
  const clients = new Map(), notifications = new Map();
  let generation;
  let muteQueue = Promise.resolve();
  function clear() {
    const hadNotifications = notifications.size > 0;
    for (const entry of notifications.values()) entry.close?.();
    notifications.clear();
    if (hadNotifications) for (const client of clients.values()) client.send({event: 'notification-reset'});
  }
  return {
    account(page) {
      if (!page.authenticated || generation !== page.generation) {clear(); generation = page.authenticated ? page.generation : undefined;}
    },
    reset: clear,
    mute(request) {
      const result = muteQueue.then(async () => {
        const {id, scope, duration} = request ?? {};
        if (typeof id !== 'string' || id.length > 100 || !['channel', 'community'].includes(scope)
            || ![0, 900000, 3600000, 28800000, 86400000, 604800000].includes(duration) || !saveMute) return false;
        const entry = await this.read(id);
        if (!entry || entry.target.direct) return false;
        if (!await saveMute(entry, scope, duration, async () => await this.read(id) === entry)) return false;
        if (await this.read(id) !== entry) return false;
        const ids = [];
        for (const [key, item] of notifications) {
          if (item.target.communityID !== entry.target.communityID || item.target.direct
              || scope === 'channel' && item.target.channelID !== entry.target.channelID) continue;
          item.close?.(); notifications.delete(key); ids.push(key);
        }
        for (const client of clients.values()) client.send({event: 'notification-muted', ids, generation});
        return true;
      });
      muteQueue = result.catch(() => {});
      return result;
    },
    connect(send) {
      const id = randomUUID();
      clients.set(id, {send, focused: false, updated: 0});
      return {id, close: () => clients.delete(id)};
    },
    presence(value) {
      const client = clients.get(value?.clientID);
      if (!client || value.generation !== generation || typeof value.focused !== 'boolean'
          || typeof value.direct !== 'boolean' || value.channelID !== null && (typeof value.channelID !== 'string' || value.channelID.length > 100)) return false;
      Object.assign(client, {focused: value.focused, channelID: value.channelID, direct: value.direct, updated: Date.now()});
      return true;
    },
    async deliver(notification) {
      const page = await refresh();
      if (!page.authenticated || notification.generation !== generation || notification.generation !== page.generation) return;
      const active = [...clients.values()].filter(client => client.focused && Date.now() - client.updated < 15000)
        .sort((a,b) => b.updated - a.updated)[0];
      if (active?.channelID === notification.target.channelID && active.direct === notification.target.direct) return;
      const entry = {...notification, created: Date.now()};
      notifications.set(notification.id, entry);
      for (const [id, old] of notifications) {
        if (notifications.size <= 128 && Date.now() - old.created < 15 * 60_000) break;
        old.close?.(); notifications.delete(id);
      }
      if (active) active.send({event: 'notification', notification});
      else if (native) entry.close = native.show(notification);
      else {
        // A plain browser has no native adapter. Keep its existing in-app delivery.
        const client = [...clients.values()].sort((a,b) => b.updated - a.updated)[0];
        client?.send({event: 'notification', notification});
      }
    },
    async read(id) {
      const page = await refresh();
      const entry = notifications.get(id);
      if (!entry || !page.authenticated || entry.generation !== page.generation || Date.now() - entry.created >= 15 * 60_000) return null;
      return entry;
    },
    async activate(id) {
      const entry = await this.read(id);
      if (!entry) return null;
      entry.close?.(); notifications.delete(id);
      return entry.target;
    },
  };
}
