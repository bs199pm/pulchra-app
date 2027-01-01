import type {centralHost} from '@core/runtime/central-host.mjs';
import {accountTransition} from './standard-library-bridge';

// Capabilities come from the server. Role membership comes from the host's verified history.
export async function currentRoleAccess(host:ReturnType<typeof centralHost>,community:string,channel:string,signal?:AbortSignal){
  const epoch=accountTransition;
  const read=()=>Promise.all([host.roles.list(community,{signal}),host.channel.capabilities(channel,{signal})]);
  let [roles,capabilities]=await read();
  signal?.throwIfAborted();
  if(epoch===accountTransition&&roles.scopeId===community&&capabilities.scopeId===channel&&roles.revision!==capabilities.communityRevision){
    if(BigInt(roles.revision)<BigInt(capabilities.communityRevision))await host.message.sync(community,{catchUp:true,signal});
    signal?.throwIfAborted();
    if(epoch!==accountTransition)return null;
    [roles,capabilities]=await read();
  }
  if(epoch!==accountTransition||roles.scopeId!==community||capabilities.scopeId!==channel||roles.revision!==capabilities.communityRevision)return null;
  return {roles,capabilities};
}
