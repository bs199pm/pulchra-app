export const decode64 = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));
export const encode64 = bytes => {let value=''; for (const byte of bytes) value+=String.fromCharCode(byte); return btoa(value);};
export const text = bytes => new TextDecoder().decode(bytes);
export const concat = chunks => {const bytes=new Uint8Array(chunks.reduce((size,chunk)=>size+chunk.length,0));let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}return bytes;};
export function delay(ms, value, {signal} = {}) {
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(signal.reason);return;}
    const abort=()=>{clearTimeout(timer);reject(signal.reason);};
    const timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve(value);},ms);
    signal?.addEventListener('abort',abort,{once:true});
  });
}
