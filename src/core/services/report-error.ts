// Record caught UI failures before a component converts them to fallback state.
// Keep request objects out of diagnostics. Only bounded diagnostic fields are recorded.
const reported=new WeakSet<object>();
function describe(error:unknown,depth=0):Record<string,unknown>{
  if(depth>=4)return {message:'[cause depth limit]'};
  if(error===null||typeof error!=='object')return {message:String(error)};
  const source=error as Record<string,unknown>,value:Record<string,unknown>={};
  for(const key of ['name','message','stack','code','status','correlation_id','display_code','field_path','diagnosticCode','registrationReason','uncertain']){
    if(key==='uncertain' && typeof source[key]==='boolean')value[key]=source[key];
    if(typeof source[key]==='string'||typeof source[key]==='number')value[key]=typeof source[key]==='string'?(source[key] as string).slice(0,2048):source[key];
  }
  if(source['cause']!==undefined)value['cause']=describe(source['cause'],depth+1);
  return value;
}
export function reportError(error:unknown,operation:string):void{
  if(error!==null&&typeof error==='object'){
    if(reported.has(error))return;
    reported.add(error);
  }
  const diagnostic=describe(error);
  console.error('Pulchra UI error',operation.slice(0,96),JSON.stringify(diagnostic));
}
