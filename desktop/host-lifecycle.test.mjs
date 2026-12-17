import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {ensureHost} from './host-lifecycle.mjs';

test('host reuse authenticates locally without requesting protected account storage',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'pulchra-probe-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const binary=await realpath(process.execPath);
  const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
  const sha256=hash(await readFile(binary));
  const config=path.join(await realpath(directory),'host.json');
  const stateFile=path.join(directory,'session.json');
  const settings=JSON.stringify({bind:'127.0.0.1:14318',local_token_stdin:true,data_dir:directory});
  await writeFile(config,settings);
  await writeFile(stateFile,JSON.stringify({version:1,binary,sha256,config,configHash:hash(settings),
    endpoint:'http://127.0.0.1:14318',pid:process.pid,protectedToken:'dGVzdA=='}));
  let decryptions=0;
  const safeStorage={isEncryptionAvailable:()=>true,decryptString:()=>{decryptions++;return 'a'.repeat(64);}};
  const options={binary,sha256,config,stateFile,safeStorage};
  const request=t.mock.method(globalThis,'fetch',async(_url,options)=>{
    assert.equal(_url.href,'http://127.0.0.1:14318/v1/server');
    assert.equal(options.method,'GET');
    assert.equal(options.headers.Authorization,'Bearer '+'a'.repeat(64));
    return Response.json({serverUrl:null,source:'unconfigured',pinnedNetworkId:null,wireVersion:null});
  });
  assert.equal((await ensureHost(options)).reused,true);
  assert.equal(request.mock.callCount(),1);
  assert.equal(decryptions,1);
  request.mock.mockImplementation(async()=>new Response(null,{status:403}));
  await assert.rejects(ensureHost(options),/refusing a competing process/);
  assert.equal(request.mock.callCount(),2);
});
