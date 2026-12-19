import {computed, inject, Injectable, signal} from '@angular/core';
import {accountTransition} from '../standard-library-bridge';
import {centralHost} from '@core/runtime/central-host.mjs';
import {ApiService} from '../api.service';
import {PrototypeCoordinator} from '../orchestration/prototype-coordinator';
import {reportError} from '../report-error';
import type {ForwardDestination} from '../../../shared/components/forward-destination-picker/forward-destination-picker.component';

type Destination = ForwardDestination & {communityID:string;scopeId:string};
@Injectable({providedIn:'root'})
export class PostShareDestinations {
  private readonly api=inject(ApiService);
  private readonly catalog=signal<{session:string|null;rows:Destination[]}>({session:null,rows:[]});
  private readonly prototype=inject(PrototypeCoordinator);
  readonly destinations=computed(()=>{
    const {session,rows}=this.catalog();
    if(session!==this.api.sessionToken() || !rows.length)return [];
    const avatars=new Map(this.prototype.communities().map(c=>[c.community_id,c.avatar_url]));
    return rows.map(row=>({...row,communityAvatarUrl:avatars.get(row.communityID) ?? null}));
  });
  readonly loading=signal(false);
  readonly error=signal('');
  private generation=0;
  async refresh():Promise<void>{
    const generation=++this.generation,session=this.api.sessionToken(),transition=accountTransition;
    const current=()=>generation===this.generation&&session===this.api.sessionToken()&&transition===accountTransition;
    this.loading.set(true);this.error.set('');this.catalog.set({session,rows:[]});
    try{
      const host=centralHost(),catalog=await host.community.list(),rows:Destination[]=[];
      for(const community of catalog.communities.filter(row=>row.kind==='community'&&row.status==='accepted')){
        let after=0;
        for(let page=0;page<=2500;page++){
          if(!current())return;
          const result=await host.channel.list({parentScopeId:community.scopeId,after});
          for(const channel of result.channels){
            if(channel.keyStatus!=='available'||!('name' in channel))continue;
            const capabilities=await host.channel.capabilities(channel.scopeId);
            if((capabilities.permissions&3)!==3)continue;
            rows.push({id:`community_${community.scopeId}/${channel.scopeId}`,scopeId:channel.scopeId,communityID:community.scopeId,
              iconFileID:channel.iconStillFileId ?? channel.iconFileId ?? null,
              name:channel.name,subtitle:community.name??'',keywords:community.name??'',communityChannel:true});
          }
          if(!result.hasMore)break;
          if(result.next<=after||page===2500)throw Error('Channel catalog exceeded its bounded continuation.');
          after=result.next;
        }
      }
      if(current())this.catalog.set({session,rows});
    }catch(error){reportError(error,'post-share-destinations');if(current())this.error.set('Could not load community channels. Please retry.');}
    finally{if(generation===this.generation)this.loading.set(false);}
  }
  scope(destinationID:string):string{
    const destination=this.destinations().find(row=>row.id===destinationID);
    if(!destination)throw Error('Choose an available destination again.');return destination.scopeId;
  }
}
