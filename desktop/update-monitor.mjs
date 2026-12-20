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
// and a previously confirmed available update cannot be cleared by going offline.
export function createUpdateMonitor({currentVersion, loadLatest, readRemembered = async () => null,
  remember = async () => {}, validate, download, install, onChange = () => {},
  onError = () => {}, intervalMs = UPDATE_INTERVAL_MS, timeoutMs = UPDATE_TIMEOUT_MS,
  schedule = (callback, ms) => setInterval(callback, ms), cancel = clearInterval}) {
  compareVersions(currentVersion, currentVersion);
  let latest = null, pending, timer, stopped = false, revision = 0, checking = false;
  let installOnClose=false,checkResult=null;
  let phase='idle',progress=0,error=null,downloaded=null,operation=null;
  const lifetime = new AbortController();
  const state = () => ({currentVersion, latestVersion: latest?.version ?? null, publishedAt: latest?.publishedAt ?? null,
    available: latest !== null && compareVersions(latest.version, currentVersion) > 0, checking, checkResult, revision,phase,progress,error,installOnClose});
  const emit = () => {revision++; onChange(state());};
  async function accept(value, persist) {
    if (stopped || value === null) return;
    const candidate = validate(value);
    if (latest?.version === candidate.version && !latest.publishedAt && candidate.publishedAt) {
      // Older cache entries have the installer details but no publication date.
      latest = {...latest, publishedAt: candidate.publishedAt};
      emit();
      if (persist) await remember(latest);
      return;
    }
    if (latest && compareVersions(candidate.version, latest.version) <= 0) return;
    if (compareVersions(candidate.version,currentVersion)<=0 || ['downloading','downloaded','installing'].includes(phase)) return;
    latest = candidate;phase='available';error=null;
    emit();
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
        checkResult = value === null ? 'failed' : 'success';
      } catch(error) {checkResult = 'failed'; if(!stopped)onError('update_check',error);}
      finally {request.abort(); checking = false; pending = null; if (!stopped) emit();}
      return state();
    })();
    return pending;
  }
  return {
    state,
    check,
    download() {
      if(operation)return operation;
      if(stopped||!state().available||phase==='downloaded'||phase==='installing')return Promise.resolve(state());
      phase='downloading';progress=0;error=null;emit();
      operation=(async()=>{
        try {
          downloaded=await Promise.resolve().then(()=>download(latest,{signal:lifetime.signal,onProgress:value=>{
            const next=Math.max(0,Math.min(100,Math.floor(value)));
            if(!stopped&&next!==progress){progress=next;emit();}
          }}));
          phase='downloaded';progress=100;
        } catch(caught) {phase='available';error='Download failed. Please try again.';onError('update_download',caught);}
        finally {operation=null;if(!stopped)emit();}
        return state();
      })();
      return operation;
    },
    setInstallOnClose(enabled) {
      if (typeof enabled !== 'boolean' || phase !== 'downloaded') throw Error('No downloaded update.');
      installOnClose=enabled;emit();
    },
    async restart({relaunch=true}={}) {
      if(phase!=='downloaded'||!downloaded)throw Error('No downloaded update.');
      installOnClose=false;phase='installing';error=null;emit();
      try {await install(downloaded,latest,{relaunch});}
      catch(caught){
        phase='downloaded';
        error=caught?.code==='MAC_INSTALL_LOCATION' || (process.platform==='darwin' && ['EROFS','EACCES','EPERM'].includes(caught?.code))
          ? 'Pulchra could not update the installed app. Quit Pulchra and run Pulchra Setup from the latest Mac disk image.'
          : 'Could not restart to update. Please try again.';
        emit();onError('update_install',caught);throw caught;
      }
    },
    async start() {
      try {await accept(await readRemembered(), false);} catch(error) {if(error.code!=='ENOENT')onError('update_cache',error);}
      if (stopped) return;
      await check();
      if (!stopped && !timer) {timer = schedule(() => void check(), intervalMs); timer?.unref?.();}
    },
    stop() {stopped = true; lifetime.abort(); if (timer) cancel(timer);},
  };
}
