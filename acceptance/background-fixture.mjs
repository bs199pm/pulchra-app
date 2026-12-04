import {readRuntime} from './fixtures/legacy-runtime-client.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import {_electron as electron} from 'playwright-core';

// Own the separate service explicitly in acceptance tests. Desktop close/reopen
// must never leave an untracked background process or credential namespace.
export async function launchBackground({executablePath,args=[],env,readyTimeoutMs=30000}) {
  const background=await electron.launch({executablePath,args:[...args,'--background-host'],env,timeout:30000});
  try {
    const deadline=Date.now()+readyTimeoutMs;
    while(Date.now()<deadline) {
      try {await readRuntime(path.dirname(env.PULCHRA_DESKTOP_DATA_ROOT));return background;}catch{}
      await delay(250);
    }
    throw new Error('Background service did not become ready.');
  } catch(error) {await background.close();throw error;}
}
