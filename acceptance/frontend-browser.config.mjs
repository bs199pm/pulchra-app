import {readFile,appendFile} from 'node:fs/promises';
import {defineConfig} from 'vitest/config';
import {playwright} from '@vitest/browser-playwright';
import {resolveLinkPreview} from '../desktop/link-preview.mjs';

const file=process.env.PULCHRA_FE_FIXTURE;
if(!file)throw Error('Run this fixture through acceptance/frontend-bootstrap.mjs');
const fixture=JSON.parse(await readFile(file,'utf8'));
// Test-only user handoff/barriers. No host calls, signing or authorization here.
const messages=new Map(),waiting=new Map();
const exchange=async(context,key,value)=>{
 const writers={invitation:'owner',joined:'destination',phase2:'owner',phase3:'destination',phase4:'owner',phase5:'destination',approved:'owner',destinationReady:'destination'};
 if(!fixture.pairedDevice||!Object.hasOwn(writers,key))throw Error('Unknown pairing checkpoint');
 if(value!==undefined){
  if(context.project.name!==writers[key]||typeof value!=='string'||value.length>16384||messages.has(key))throw Error('Invalid pairing checkpoint');
  messages.set(key,value);waiting.get(key)?.(value);return value;
 }
 if(messages.has(key))return messages.get(key);
 return await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{waiting.delete(key);reject(Error('Pairing checkpoint deadline: '+key));},90000);waiting.set(key,value=>{clearTimeout(timer);waiting.delete(key);resolve(value);});});
};
export default defineConfig({test:{
  ...(fixture.pairedDevice?{maxWorkers:2,fileParallelism:true}:{}),
  provide:{centralFrontend:fixture},
  browser:{enabled:true,headless:true,
    ...(fixture.linkPreview?{commands:{async fetchLinkPreview(_context,url){return resolveLinkPreview(url);}}}:{}),
    ...(fixture.admissionView?{commands:{async waitForBotConnected(){
      for(let attempt=0;attempt<120;attempt++){
        try{if(await readFile(file+'.connected','utf8')==='connected')return;}catch(error){if(error.code!=='ENOENT')throw error;}
        await new Promise(resolve=>setTimeout(resolve,250));
      }
      throw Error('Morsbot did not report Connected to community');
    }}}:{}),
    ...(fixture.pairedDevice?{commands:{pairingExchange:exchange}}:{}),
    ...(fixture.pingBenchmark?{commands:{async recordPingSample(_context,ms,receivedMs,clickAt,submitAt,overlap,view){
      if(!Number.isSafeInteger(ms)||ms<0)throw Error('Invalid latency sample');
      await appendFile(process.env.MORSBOT_PING_OUTPUT || file+'.ping-ms',JSON.stringify({ms,receivedMs,clickAt,submitAt,overlap,view})+'\n');
    }}}:{}),
    api:{host:'127.0.0.1',port:fixture.browserPort,strictPort:true},
    provider:playwright({launchOptions:{executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      ...(fixture.voiceMemo || fixture.music || (fixture.ownerStartup && fixture.pin)?{args:['--autoplay-policy=no-user-gesture-required','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--allow-loopback-in-peer-connection']}:{} )}}),
    instances:fixture.pairedDevice?[{browser:'chromium',name:'owner',provide:{centralFrontend:{...fixture,pairingRole:'owner'}}},{browser:'chromium',name:'destination',provide:{centralFrontend:{...fixture.pairedDevice,browserPort:fixture.browserPort,pairingRole:'destination'}}}]:[{browser:'chromium'}]},
}});
