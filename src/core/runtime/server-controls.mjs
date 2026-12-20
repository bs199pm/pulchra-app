import {dailyHistory} from './server-history.mjs';

let browser;
export function serverControls() {
  return window.pulchraDesktop ?? browser;
}

// The Host already owns browser authentication. Only managed installations
// expose a catalog. Fixed-URL launches keep their configured connection.
export async function prepareServerControls(host, bootstrap) {
  const request = async (action, fields = {}) => (await host().servers({action,...fields})).result;
  let catalog = await request('list');
  if (!catalog) return;
  const serverList = async () => {
    catalog = await request('list');
    return catalog.entries;
  };

  let present;
  async function serverChange(action, url, nickname, mirrors, route = '') {
    const ticket = crypto.randomUUID().replaceAll('-','');
    // Switching replaces the process serving this page. Never replay the
    // mutation if its HTTP response was interrupted by that replacement.
    try { await request(action,{url,nickname:nickname??'',mirrors:mirrors??[],ticket,route}); }
    catch(error) { if (error.status || error.code==='invalid_request') throw error; }
    let deadline = Date.now()+120000;
    let restarted = false, reconnect = false;
    while(Date.now()<deadline) {
      await new Promise(resolve=>setTimeout(resolve,350));
      let result;
      try {
        if (reconnect) { await bootstrap(); reconnect=false; }
        result = await request('result',{ticket});
      } catch {
        restarted = reconnect = true;
        continue;
      }
      if (result === 'pending') continue;
      if (route==='fingerprint') {
        if (!result.ok || result.fingerprint===undefined) throw Error('Fingerprint unavailable.');
        return result.fingerprint;
      }
      if (result.prompt) {
        const prompt=result.prompt;
        const choice=await present?.(prompt) ?? 'cancel';
        await request('identity',{url,ticket:crypto.randomUUID().replaceAll('-',''),
          route:'trust-reply/'+prompt.id+'/'+choice});
        deadline=Date.now()+120000;
        continue;
      }
      if (restarted || (result.ok && action === 'use')) {
        location.replace('/login');
        return;
      }
      if (!result.ok) throw Error(result.error || 'Server change failed.');
      return serverList();
    }
    throw Error('Server change timed out.');
  }

  browser = {
    get savedServers(){return catalog.entries.map(entry=>entry.url);},
    currentServer:()=>catalog.active,
    onServerTrust(receive){
      present=receive;
      if(catalog.active)void serverChange('identity',catalog.active,undefined,undefined,'startup')
        .catch(()=>{}); // Offline at startup. Selecting the server can retry.
      return ()=>{present=undefined;};
    },
    serverFingerprint:url=>serverChange('identity',url,undefined,undefined,'fingerprint'),
    serverList,
    serverChange,
    serverStatus:url=>request('check',{url}),
    routeStatus:(url,route)=>request('check',{url,route}),
    async serverHistory(){
      const history=await request('history');
      const days={};
      for(const [url,{overall,routes}] of Object.entries(history)){
        if(!overall?.length)continue;
        const links={};
        if(Object.keys(routes).length){
          links[url]=dailyHistory(overall.map(([at,state])=>[at,state==='primary'?'primary':'failed']));
          for(const [route,samples] of Object.entries(routes))links[route]=dailyHistory(samples??[]);
        }
        days[url]={overall:dailyHistory(overall),routes:links};
      }
      return days;
    },
  };
}
