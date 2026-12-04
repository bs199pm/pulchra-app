/** Account activity reaches every joined community; selection only scopes channel location. */
export function createCommunityPresence({open, community, onError}) {
  const clients = new Map();
  let account, epoch = 0, stopped = false, pending = false, running, retry = false;
  const published = new Map();
  const rank = {offline:0, away:1, online:2, busy:3};
  async function reconcile() {
    if (!account?.authenticated || stopped) return;
    // A connected renderer sends its initial presence after authentication.
    // Do not queue an Away write immediately before that Online/Busy update.
    if (!published.size && clients.size && ![...clients.values()].some(Boolean)) return;
    const generation = epoch;
    const catalog = await (await open()).request('community.list');
    const joined = catalog.filter(item=>item.admission_state==='active');
    const liveIDs = new Set(joined.map(item=>item.community_id));
    for (const id of published.keys()) if (!liveIDs.has(id)) published.delete(id);
    const active = [...clients.values()].filter(Boolean);
    const best = active.sort((a,b)=>rank[b.presence]-rank[a.presence] || b.updated-a.updated)[0];
    const presence = best?.presence ?? 'away';
    const failures = [];
    for (const item of joined) {
      if (generation !== epoch || stopped) return;
      try {
        const session = await community(item.community_id);
        if (generation !== epoch || stopped) return;
        if (session.signal.aborted || session.communityId !== item.community_id) continue;
        const previous = published.get(item.community_id);
        const last_active_at_unix_ms = Math.max(previous?.session === session ? previous.last_active_at_unix_ms ?? 0 : 0, ...active.map(value=>value.lastActiveAt ?? 0)) || null;
        const channel_id = ['online','busy'].includes(presence) && best?.communityID===item.community_id ? best.channelID : null;
        if (previous?.session === session && previous.presence === presence && previous.channel_id === channel_id && previous.last_active_at_unix_ms === last_active_at_unix_ms) continue;
        await session.client.community.updatePresence({presence, ...(last_active_at_unix_ms ? {last_active_at_unix_ms} : {}), ...(channel_id ? {channel_id:channel_id.replace(/^channel05_/, '')} : {})});
        if (generation === epoch && !stopped && !session.signal.aborted) published.set(item.community_id,{session,presence,channel_id,last_active_at_unix_ms});
      } catch(error) {failures.push(error);}
    }
    if (failures.length) throw new AggregateError(failures,'Community presence publication failed');
  }
  function schedule() {
    if (stopped) return Promise.resolve();
    pending = true;
    if (!running) running = (async()=>{
      while (pending && !stopped) {
        pending = false;
        try {await reconcile();retry=false;}
        catch (error) {retry=true;if (!stopped) onError('community_presence',error);}
      }
    })().finally(()=>{running=undefined;});
    return running;
  }
  return {
    reset() {epoch++;account=undefined;published.clear();for (const id of clients.keys()) clients.set(id,null);},
    account(page) {
      if (account?.generation !== page.generation || account?.authenticated !== page.authenticated) {
        this.reset();account=page;void schedule();
      } else if (retry) void schedule();
    },
    changed(topics) {if (topics & 17) void schedule();},
    connect(id) {clients.set(id,null);return ()=>{clients.delete(id);void schedule();};},
    update(value) {
      if (!account?.authenticated || !clients.has(value?.clientID) || value.generation !== account.generation
          || value.lastActiveAt != null && (!Number.isSafeInteger(value.lastActiveAt) || value.lastActiveAt <= 0 || value.lastActiveAt > Date.now() + 5000)
          || !Object.hasOwn(rank,value.presence) || value.communityID !== null && (typeof value.communityID !== 'string' || value.communityID.length > 192)
          || value.channelID !== null && (typeof value.channelID !== 'string' || !/^channel05_[0-9a-f]{64}$/.test(value.channelID))) return false;
      clients.set(value.clientID,{communityID:value.communityID,presence:value.presence,channelID:value.channelID,lastActiveAt:value.lastActiveAt ?? null,updated:Date.now()});
      void schedule();return true;
    },
    settled:()=>running ?? Promise.resolve(),
    async stop() {stopped=true;epoch++;clients.clear();await running;},
  };
}
