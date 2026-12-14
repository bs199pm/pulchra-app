import {inject, Injectable} from '@angular/core';
import {ADMIN_HOST} from './community-admin-client';
import type {CommunityAdminErrorCode} from '@core/interfaces/community-admin-api';

export type AuditCategory = 'all' | 'roles' | 'channels' | 'invites' | 'community';
export type AuditSort = 'newest' | 'type' | 'action' | 'user' | 'target';
export interface AuditQuery {search: string; sort_by: AuditSort; sort_descending: boolean; actor_labels: {member_id: string; text: string}[]}
export interface AuditFilter {actor_id: string | null; category: AuditCategory; query?: AuditQuery}
export interface AuditRow {operation_id: string; actor_id: string; action: string; target_id: string | null; target_label: string; acceptedMs?:number}
export interface AuditPage {kind: 'audit'; rows: AuditRow[]; next_cursor: string | null; coverage_limited: boolean; total_matches: number; actor_ids: string[]}
export type AuditResult = AuditPage | {kind: 'error'; code: CommunityAdminErrorCode};
const actorId = /^pid_[a-z2-7]{52}$/;
const categories: Record<string,AuditCategory> = {invite:'invites',role:'roles',channel:'channels',category:'channels'};

@Injectable({providedIn:'root'})
export class CommunityAuditClient {
  private readonly host=inject(ADMIN_HOST);
  async read(scope:string,filter:AuditFilter,next:string|null=null):Promise<AuditResult>{
    const query=filter.query;
    if ((filter.actor_id!==null&&!actorId.test(filter.actor_id)) || (next!==null&&!/^\d+$/.test(next))
      || (query && new TextEncoder().encode(query.search).length>512)) return {kind:'error',code:'invalid_input'};
    try{
      const labels=new Map(query?.actor_labels.map(label=>[label.member_id,label.text]));
      const rows:AuditRow[]=[];
      const actors=new Set<string>();
      let before:string|null=null;
      do {
        const page=await this.host().audit.read(scope,before);
        for(const item of page.items){
          if(!actorId.test(item.actor)||!/^op_[a-z2-7]{52}$/.test(item.operation)||!Number.isSafeInteger(Number(item.acceptedMs)))throw Error('Invalid history entry');
          actors.add(item.actor);
          const subject=item.action.split('.')[0];
          if(filter.actor_id && item.actor!==filter.actor_id || filter.category!=='all' && (categories[subject]??'community')!==filter.category)continue;
          const haystack=[item.action,item.target,item.actor,labels.get(item.actor)].join(' ').toLowerCase();
          if(query?.search && !query.search.toLowerCase().split(/\s+/).every(word=>haystack.includes(word)))continue;
          rows.push({operation_id:item.operation,actor_id:item.actor,action:item.action,target_id:item.target,target_label:item.target,
            acceptedMs:Number(item.acceptedMs)});
        }
        if(page.next && (!/^[1-9]\d*$/.test(page.next)||before!==null&&BigInt(page.next)>=BigInt(before)))throw Error('Invalid history cursor');
        before=page.next??null;
      }while(before);
      if(query && query.sort_by!=='newest'){
        const key=(row:AuditRow)=>query.sort_by==='target'?row.target_label:query.sort_by==='user'?labels.get(row.actor_id)??row.actor_id:
          query.sort_by==='type'?row.action.split('.')[0]:row.action.split('.')[1];
        rows.sort((a,b)=>key(a).localeCompare(key(b))*(query.sort_descending?-1:1));
      }
      const offset=Number(next??0);
      return {kind:'audit',rows:rows.slice(offset,offset+25),next_cursor:offset+25<rows.length?String(offset+25):null,
        total_matches:rows.length,actor_ids:[...actors],coverage_limited:false};
    }catch(error){return {kind:'error',code:(error as {status?:number})?.status===403?'unauthorized':'unavailable'};}
  }
}
