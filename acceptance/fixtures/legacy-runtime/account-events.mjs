import {delay} from '../../../src/core/runtime/browser-utils.mjs';

/** One consumer of the native account event queue, shared by background work and UI clients. */
export function createAccountEvents({onAccount, onChanged, onError}) {
  const listeners = new Set();
  let owner, controller, latest, refresh;
  const tasks = new Set();
  const publish = frame => {for (const receive of listeners) receive(frame);};
  const readAccount = () => {
    if (refresh) return refresh;
    const current = owner, signal = controller.signal;
    const request = current.request('account.events').then(page => {
      if (current !== owner || signal.aborted) throw new Error('Account event owner changed');
      latest = page;
      onAccount(page);
      publish({event: 'account', page});
      return page;
    }).finally(() => {if (refresh === request) refresh = undefined;});
    return refresh = request;
  };
  async function run(host, signal) {
    while (!signal.aborted) {
      const iteration = new AbortController();
      const changes = host.changes({signal: AbortSignal.any([signal, iteration.signal])})[Symbol.asyncIterator]();
      let next;
      const prefetch = () => {next = changes.next(); next.catch(() => {});};
      prefetch();
      let checkAt = 0;
      try {
        while (!signal.aborted) {
          let timer;
          const change = await Promise.race([next, new Promise(resolve => {
            timer = setTimeout(() => resolve(null), Math.max(0, checkAt - Date.now()));
          })]).finally(() => clearTimeout(timer));
          if (signal.aborted || change?.done) break;
          const topics = change?.value.topics ?? 0;
          if (change) prefetch();
          if (topics & 1) {
            await readAccount();
            checkAt = Date.now() + 5000;
          } else if (Date.now() >= checkAt) {
            // Periodic account storage must not hold data-free message hints.
            // Account transitions still finish their read before publication;
            // every message read independently checks native authorization.
            if (!refresh) {
              const background = readAccount().catch(error => {
                if (!signal.aborted) {
                  onError('account_events', error);
                  iteration.abort();
                }
              }).finally(() => tasks.delete(background));
              tasks.add(background);
            }
            checkAt = Date.now() + 5000;
          }
          if (signal.aborted) break;
          if (latest?.authenticated && (topics & 16)) {
            const state = await host.request('setup.poll');
            if (!signal.aborted) publish({event: 'setup', state});
          }
          if (signal.aborted) break;
          if (topics) {publish({event: 'changed', topics}); onChanged(topics);}
        }
      } catch (error) {if (!signal.aborted && !iteration.signal.aborted) onError('account_events', error);}
      finally {iteration.abort(); await next.catch(() => {}); await changes.return?.().catch(() => {});}
      if (!signal.aborted) await delay(1000, undefined, {signal}).catch(() => {});
    }
  }
  return {
    attach(host) {
      if (owner === host) return;
      controller?.abort(); owner = host; latest = undefined; refresh = undefined;
      controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, host.signal]);
      const running = run(host, signal);
      tasks.add(running);
      void running.catch(error => {if (!signal.aborted) onError('account_events', error);}).finally(() => tasks.delete(running));
    },
    subscribe(receive) {
      listeners.add(receive);
      if (latest) receive({event: 'account', page: {...latest, events: [], resync_required: true}});
      return () => listeners.delete(receive);
    },
    refresh: readAccount,
    async stop() {controller?.abort(); await Promise.allSettled(tasks); listeners.clear();},
  };
}
