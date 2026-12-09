import {computed,effect,inject,Injectable,signal} from '@angular/core';
import {ADMIN_HOST} from './community-admin-client';
import {MessageBoardService} from './message-board.service';
import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import {UiCoordinator} from './orchestration/ui-coordinator';
import type {BoardUser} from '../interfaces/message-board';

/** The server filters the roster using the same authority as channel content. */
@Injectable()
export class ChannelMembersService {
  private readonly host=inject(ADMIN_HOST);
  private readonly boards=inject(MessageBoardService);
  private readonly prototype=inject(PrototypeCoordinator);
  private readonly ui=inject(UiCoordinator);
  private readonly rows=signal<readonly BoardUser[]>([]);
  readonly loading=signal(true);
  readonly failed=signal(false);
  private reload?:()=>Promise<void>;
  readonly users=computed(()=>{
    const community=new Map(this.boards.communityUsers().map(user=>[user.userID,user]));
    return this.rows().map(user=>{
      const member=community.get(user.userID);
      return {...user, username:user.username || member?.username || '',
        displayName:user.displayName || member?.displayName || '', status:member?.status ?? user.status};
    });
  });
  constructor(){
    effect(onCleanup=>{
      const channel=this.boards.selectedChannel()?.channelID;
      const community=this.prototype.activeCommunity()?.community_id;
      const identity=this.prototype.profile()?.identity_id;
      const unlocked=this.ui.unlocked();
      this.rows.set([]);this.failed.set(false);this.loading.set(!!channel&&unlocked);
      if(!channel||!community||!identity||!unlocked)return;
      const controller=new AbortController(),options={signal:controller.signal};
      let generation=0;
      const load=async()=>{
        const run=++generation;this.loading.set(true);this.failed.set(false);
        const current=()=>!controller.signal.aborted&&run===generation;
        try{
          let after='',revision:string|undefined;const users=new Map<string,BoardUser>();
          do{
            const page=await this.host.community.members({scopeId:channel,after},options);
            if(!current())return;
            if(page.scopeId!==channel||revision&&revision!==page.communityRevision)throw Error('Channel roster changed during loading');
            revision=page.communityRevision;
            for(const row of page.items)if(row.state==='active'&&!row.banned)users.set(row.identityId,{
              userID:row.identityId,username:row.profile?.username??'',displayName:row.profile?.displayName||row.profile?.username||'',status:'unknown',
            });
            if(!page.hasMore)break;
            if(!page.next||page.next===after)throw Error('Channel roster continuation did not advance');
            after=page.next;
          }while(current());
          if(current())this.rows.set([...users.values()]);
        }catch{if(current()){this.rows.set([]);this.failed.set(true);}}
        finally{if(current())this.loading.set(false);}
      };
      this.reload=load;void load();
      void (async()=>{
        try{for await(const scopes of this.host.notification.scopeChanges(options)){
          if(controller.signal.aborted)return;
          if(scopes===null||scopes.includes(channel)||scopes.includes(community))await load();
        }}catch{if(!controller.signal.aborted){this.rows.set([]);this.failed.set(true);this.loading.set(false);}}
      })();
      onCleanup(()=>{controller.abort();this.reload=undefined;});
    });
  }
  retry():void{void this.reload?.();}
}
