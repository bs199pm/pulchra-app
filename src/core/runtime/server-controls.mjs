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

  async function serverChange(action, url, nickname, mirrors) {
    const ticket = crypto.randomUUID().replaceAll('-','');
    // Switching replaces the process serving this page. Never replay the
    // mutation if its HTTP response was interrupted by that replacement.
    try { await request(action,{url,nickname:nickname??'',mirrors:mirrors??[],ticket}); }
    catch(error) { if (error.status) throw error; }
    const deadline = Date.now()+120000;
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
