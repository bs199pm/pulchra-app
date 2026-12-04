import { UUID, UUIDv4, UUIDv7 } from '../types/id.types';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const UUID_V7_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function toUUIDv4(value: string): UUIDv4 {
  if (!UUID_V4_REGEX.test(value) && !/^(?:scope|blob)_[a-z2-7]{51}[aq]$/.test(value) && !/^(?:channel05_|resource_)[0-9a-f]{64}$/i.test(value)) {
    throw new Error(`Invalid UUIDv4. Received: ${value}`);
  }

  return value.toLowerCase() as UUIDv4;
}

export function toUUID(value: string): UUID {
  if (!UUID_REGEX.test(value) && !/^(?:profile05_)?[0-9a-f]{64}$/i.test(value) && !/^pid_[a-z2-7]{51}[aq]$/.test(value)) {
    throw new Error(`Invalid UUID. Received: ${value}`);
  }

  return value.toLowerCase() as UUID;
}

export function toUUIDv7(value: string): UUIDv7 {
  if (!UUID_V7_REGEX.test(value) && !/^op_[a-z2-7]{51}[aq]$/.test(value)) {
    throw new Error(`Invalid UUIDv7. Received: ${value}`);
  }

  return value.toLowerCase() as UUIDv7;
}

export function createUUIDv4(): UUIDv4 {
  return toUUIDv4(crypto.randomUUID());
}

export function centralId(prefix:string,bytes:Uint8Array):string{
 const alphabet='abcdefghijklmnopqrstuvwxyz234567';let value=0,bits=0,result=prefix;
 for(const byte of bytes){value=(value<<8)|byte;bits+=8;while(bits>=5){bits-=5;result+=alphabet[(value>>>bits)&31];}value&=(1<<bits)-1;}
 if(bits)result+=alphabet[(value<<(5-bits))&31];return result;
}

/** The embed authoring format carries the same 32 identity bytes as lowercase hex. */
export function embedProfileId(member:string):string {
  const hex=member.replace(/^profile05_/, '');
  if(!/^[0-9a-f]{64}$/.test(hex))throw Error('Invalid embed member.');
  return centralId('pid_',Uint8Array.from(hex.match(/../g)!,pair=>Number.parseInt(pair,16)));
}

export function embedIdentityHex(id:string):string {
  if(!/^(?:pid|role)_[a-z2-7]{51}[aq]$/.test(id))throw Error('Invalid embed identity.');
  const bits=Array.from(id.slice(id.indexOf('_')+1),char=>'abcdefghijklmnopqrstuvwxyz234567'.indexOf(char).toString(2).padStart(5,'0')).join('');
  return bits.slice(0,256).match(/.{8}/g)!.map(byte=>parseInt(byte,2).toString(16).padStart(2,'0')).join('');
}
