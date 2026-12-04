import {connectCentralHost} from '@pulchra/standard-library/browser';

let connection;
let browserCredentials;
export async function prepareBrowserHost(){
  if(window.pulchraDesktop?.hostToken)return;
  if(location.protocol!=='https:'||location.hostname!=='pulchra.mors')return;
  const response=await fetch('/browser/bootstrap',{method:'POST',headers:{'X-Pulchra-Bootstrap':'1'},credentials:'omit',cache:'no-store',redirect:'error'});
  if(!response.ok)throw Error('Local browser connection is unavailable.');
  const value=await response.json();
  if(value.endpoint!==location.origin||typeof value.token!=='string'||!/^[0-9a-f]{64}$/.test(value.token))throw Error('Invalid local browser connection.');
  browserCredentials=value;
}
export function hostCredentials(){
  const desktop=window.pulchraDesktop;
  return desktop?.hostToken?{endpoint:desktop.hostOrigin,token:desktop.hostToken}:browserCredentials;
}
/** One SDK connection to the independent local host. Desktop preload or the
 * same-origin HTTPS bootstrap supplies an in-memory local credential.
 */
export function centralHost() {
  if (connection && !connection.signal.aborted) return connection;
  const bootstrap = hostCredentials();
  if (!bootstrap?.endpoint || !bootstrap?.token) {
    throw Object.assign(new Error('Local host bootstrap is unavailable.'), {code: 'integration_missing'});
  }
  connection = connectCentralHost(bootstrap);
  window.addEventListener('pagehide', () => {
    connection?.disconnect();
    connection = undefined;
  }, {once: true});
  return connection;
}
