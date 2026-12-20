import {prepareServerControls} from './server-controls.mjs';
import {connectCentralHost} from '@pulchra/standard-library/browser';

let connection;
let browserCredentials;
let switchedCredentials;
export function reconnectDesktopHost(){
  switchedCredentials=window.pulchraDesktop.currentHost();
  connection?.disconnect();
  connection=undefined;
}
export async function prepareBrowserHost(){
  if(window.pulchraDesktop?.hostToken)return;
  if(location.protocol!=='https:'||location.hostname!=='pulchra.mors')return;
  await bootstrapBrowser();
  await prepareServerControls(centralHost,bootstrapBrowser);
}
async function bootstrapBrowser(){
  const response=await fetch('/browser/bootstrap',{method:'POST',headers:{'X-Pulchra-Bootstrap':'1'},credentials:'omit',cache:'no-store',redirect:'error'});
  if(!response.ok)throw Error('Local browser connection is unavailable.');
  const value=await response.json();
  if(value.endpoint!==location.origin||typeof value.token!=='string'||!/^[0-9a-f]{64}$/.test(value.token))throw Error('Invalid local browser connection.');
  if(browserCredentials?.token!==value.token)disconnectHost();
  browserCredentials=value;
}
export function hostCredentials(){
  if(switchedCredentials)return switchedCredentials;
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
  window.addEventListener('pagehide', disconnectHost, {once:true});
  return connection;
}

function disconnectHost(){
  connection?.disconnect();
  connection=undefined;
}
