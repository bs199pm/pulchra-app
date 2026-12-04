import {readFileSync,writeFileSync,renameSync} from 'node:fs';

// Presentation-only IDs, scoped by network/account/community. Never a source
// of membership or channel permissions.
export function channelSelections(filename) {
  let entries=new Map();
  const valid=(key,value)=>typeof key==='string'&&key.length<=512&&typeof value==='string'&&value.length>0&&value.length<=128;
  try {
    const saved=JSON.parse(readFileSync(filename,'utf8'));
    if(Array.isArray(saved))entries=new Map(saved.filter(row=>Array.isArray(row)&&row.length===2&&valid(...row)).slice(-1000));
  }
  catch { /* A missing or unreadable preference must not prevent startup. */ }
  return {
    read:key=>entries.get(key)??null,
    save(key,value){
      if(!valid(key,value))return false;
      const next=new Map(entries);next.delete(key);next.set(key,value);
      while(next.size>1000)next.delete(next.keys().next().value);
      writeFileSync(filename+'.new',JSON.stringify([...next]),{mode:0o600});
      renameSync(filename+'.new',filename);entries=next;return true;
    },
  };
}
