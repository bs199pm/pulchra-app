import {computed,effect,inject,Injectable,signal} from '@angular/core';
import {defer, retry, timer} from 'rxjs';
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
  readonly users=computed(()=>{
    const community=new Map(this.boards.communityUsers().map(user=>[user.userID,user]));
    return this.rows().map(user=>{
      const member=community.get(user.userID);
      return {...user, username:user.username || member?.username || '',
        displayName:user.displayName || member?.displayName || '', status:member?.status ?? user.status};
    });
  });
  constructor(){
    // Unread counts, artwork and posting badges replace the directory rows
    // during login. They don't change which roster this subscription owns.
    const channelID=computed(()=>this.boards.selectedChannel()?.channelID);
    const communityID=computed(()=>this.prototype.activeCommunity()?.community_id);
    const identityID=computed(()=>this.prototype.profile()?.identity_id);
    effect(onCleanup=>{
      const channel=channelID();
      const community=communityID();
      const identity=identityID();
      const unlocked=this.ui.unlocked();
      this.rows.set([]);this.failed.set(false);this.loading.set(!!channel&&unlocked);
      if(!channel||!community||!identity||!unlocked)return;
      const controller=new AbortController(),options={signal:controller.signal};
      let generation=0;
      let retryTimer: ReturnType<typeof setTimeout> | undefined;
      let delay = 1000;
      const load=async()=>{
        clearTimeout(retryTimer);
        const run=++generation;this.loading.set(true);
        const current=()=>!controller.signal.aborted&&run===generation;
        try{
          let after='',total:number|undefined;const users=new Map<string,BoardUser>();
          do{
            const page=await this.host().community.members({scopeId:channel,after},options);
            if(!current())return;
            if(page.scopeId!==channel||total!==undefined&&total!==page.totalMatches)throw Error('Channel roster changed during loading');
            total=page.totalMatches;
            for(const row of page.items)if(row.state==='active'&&!row.banned)users.set(row.identityId,{
              userID:row.identityId,username:row.profile?.username??'',displayName:row.profile?.displayName||row.profile?.username||'',status:'unknown',
            });
            if(!page.hasMore)break;
            if(!page.next||page.next===after)throw Error('Channel roster continuation did not advance');
            after=page.next;
          }while(current());
          if(total!==undefined&&users.size!==total)throw Error('Incomplete channel roster');
          if(current()){
            this.rows.set([...users.values()]);
            this.failed.set(false);
            delay=1000;
          }
        }catch{
          if(current()){
            this.rows.set([]);
            this.failed.set(true);
            retryTimer=setTimeout(load,delay);
            delay=Math.min(delay*2,30000);
          }
        }
        finally{if(current())this.loading.set(false);}
      };
      void load();
      const watch=defer(async()=>{
        for await(const scopes of this.host().notification.scopeChanges(options)){
          if(controller.signal.aborted)return;
          if(scopes===null||scopes.includes(channel)||scopes.includes(community))await load();
        }
      }).pipe(retry({delay:(_,attempt)=>timer(Math.min(1000*2**(attempt-1),30000))})).subscribe();
      onCleanup(()=>{controller.abort();watch.unsubscribe();clearTimeout(retryTimer);});
    });
  }
}
