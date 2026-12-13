import {createPrivateKey, createPublicKey, generateKeyPairSync, sign} from 'node:crypto';
import {readFile, writeFile, stat} from 'node:fs/promises';
import path from 'node:path';
import {sha256} from './release-files.mjs';
import {signatureMessage} from '../desktop/update-metadata.mjs';

const [mode,...files]=process.argv.slice(2);
const passphrase=process.env.PULCHRA_APP_UPDATE_PASSPHRASE;
const secret=path.join(process.env.PULCHRA_APP_SIGNING_DIRECTORY,'update-ml-dsa-65.pk8');
const pin=new URL('../desktop/update-ml-dsa-65.pub',import.meta.url);
if(mode==='initialize'){
  const {privateKey,publicKey}=generateKeyPairSync('ml-dsa-65');
  await writeFile(secret,privateKey.export({format:'pem',type:'pkcs8',cipher:'aes-256-cbc',passphrase}),{flag:'wx',mode:0o600});
  await writeFile(pin,publicKey.export({format:'pem',type:'spki'}),{flag:'wx'});
}else if(mode==='sign' && files.length){
  const privateKey=createPrivateKey({key:await readFile(secret),passphrase});
  if(privateKey.asymmetricKeyType!=='ml-dsa-65' || !createPublicKey(privateKey).equals(createPublicKey(await readFile(pin))))
    throw Error('Incorrect Pulchra Desktop release key');
  for(const file of files){
    const message=signatureMessage(path.basename(file),(await stat(file)).size,await sha256(file));
    await writeFile(file+'.sig',sign(null,message,privateKey));
  }
}else throw Error('Expected initialize or sign and package paths');
