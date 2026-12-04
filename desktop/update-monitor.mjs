import {setTimeout as delay} from 'node:timers/promises';

export const UPDATE_INTERVAL_MS = 30 * 60 * 1000;
export const UPDATE_TIMEOUT_MS = 10 * 1000;
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function compareVersions(left, right) {
  const parse = value => {
    if (typeof value !== 'string' || !versionPattern.test(value)) throw new Error('Invalid update version.');
    const parts = value.split('.').map(Number);
    if (!parts.every(Number.isSafeInteger)) throw new Error('Invalid update version.');
    return parts;
  };
  const a = parse(left), b = parse(right);
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

// The main process owns this state. Network failures cannot invent an update,
// and a previously confirmed required update cannot be cleared by going offline.
export function createUpdateMonitor({currentVersion, loadLatest, readRemembered = async () => null,
  remember = async () => {}, validate, onRequired = async () => {}, onChange = () => {},
  onError = () => {}, intervalMs = UPDATE_INTERVAL_MS, timeoutMs = UPDATE_TIMEOUT_MS,
  schedule = (callback, ms) => setInterval(callback, ms), cancel = clearInterval}) {
  compareVersions(currentVersion, currentVersion);
  let latest = null, pending, timer, stopped = false, revision = 0, checking = false;
  const lifetime = new AbortController();
  const state = () => ({currentVersion, latestVersion: latest?.version ?? null,
    required: latest !== null && compareVersions(latest.version, currentVersion) > 0, checking, revision});
  const emit = () => {revision++; onChange(state());};
  async function accept(value, persist) {
    if (stopped || value === null) return;
    const candidate = validate(value);
    if (latest && compareVersions(candidate.version, latest.version) <= 0) return;
    const wasRequired = state().required;
    latest = candidate;
    emit();
    // Disable normal operations immediately; a failed cache write must not
    // leave an obsolete live session usable for the rest of this process.
    if (!wasRequired && state().required) await onRequired();
    if (persist) await remember(candidate);
  }
  function check() {
    if (stopped) return Promise.resolve(state());
    if (pending) return pending;
    pending = (async () => {
      checking = true; emit();
      const request = new AbortController();
      const signal = AbortSignal.any([request.signal, lifetime.signal]);
      try {
        const timeout = delay(timeoutMs, null, {signal}).then(() => {throw new Error('Update check timed out.');});
        const value = await Promise.race([Promise.resolve().then(() => loadLatest({signal})), timeout]);
        await accept(value, true);
      } catch(error) {if(!stopped)onError('update_check',error);}
      finally {request.abort(); checking = false; pending = null; if (!stopped) emit();}
      return state();
    })();
    return pending;
  }
  return {
    state,
    check,
    downloadUrl: () => state().required ? latest.downloadUrl : null,
    async start() {
      try {await accept(await readRemembered(), false);} catch(error) {if(error.code!=='ENOENT')onError('update_cache',error);}
      if (stopped) return;
      await check();
      if (!stopped && !timer) {timer = schedule(() => void check(), intervalMs); timer?.unref?.();}
    },
    stop() {stopped = true; lifetime.abort(); if (timer) cancel(timer);},
  };
}
