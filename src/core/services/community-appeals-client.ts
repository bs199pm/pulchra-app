import {reportError} from '@core/services/report-error';
import {inject, Injectable} from '@angular/core';
import {accountTransition} from './standard-library-bridge';
import {COMMUNITY_REPORTS_API,noticeBody,noticeAction} from './community-reports-client';

import {AppealOperation, AppealResult, CommunityAppeal, CommunityNotice} from '@core/interfaces/community-appeals-api';
const id=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
const noticeLocator=/^(report_[a-z2-7]{51}[aq]):([1-9][0-9]{0,2})$/;
@Injectable({providedIn: 'root'})
export class CommunityAppealsClient {
  private readonly reports = inject(COMMUNITY_REPORTS_API);
  async request(communityId: string, operation: AppealOperation): Promise<AppealResult> {
    if(operation.kind==='notices'||operation.kind==='acknowledge')return this.warningNotices(communityId,operation);
    return this.central(communityId,operation);
  }
  private async warningNotices(scopeId:string,operation:Extract<AppealOperation,{kind:'notices'|'acknowledge'}>):Promise<AppealResult>{
    const epoch=accountTransition;
    const locator=noticeLocator;
    if(!/^scope_[a-z2-7]{51}[aq]$/.test(scopeId))return {kind:'error',code:'invalid_input'};
    try{
      if(operation.kind==='acknowledge'){
        const ref=locator.exec(operation.action_id);
        if(!ref||!id(operation.operation_id)||ref[2]!==operation.expected_revision)return {kind:'error',code:'invalid_input'};
        const status=await this.reports.status({reportId:ref[1]});
        if(epoch!==accountTransition||status.rootScopeId!==scopeId||!status.ownSubject)return {kind:'error',code:'unauthorized'};
        const receipt=await this.reports.acknowledgeWarning({reportId:ref[1],sequence:Number(ref[2])});
        if(epoch!==accountTransition||!receipt.acknowledged||receipt.sequence!==ref[2])throw Error('Invalid warning receipt');
        return {kind:'saved',operation_id:operation.operation_id,action_id:operation.action_id,appeal_id:null,head:receipt.sequence,exact_replay:false};
      }
      if(!Number.isInteger(operation.limit)||operation.limit<1||operation.limit>25)return {kind:'error',code:'invalid_input'};
      const resume=operation.cursor && locator.exec(operation.cursor);
      if(operation.cursor&&!resume&&!/^report_[a-z2-7]{51}[aq]$/.test(operation.cursor))return {kind:'error',code:'invalid_input'};
      const page=await this.reports.catalog({scopeId,after:resume?resume[1]:operation.cursor??'',limit:operation.limit});
      const cases=page.items.filter(item=>item.sections.includes(4)||item.directAction&&!item.sections.includes(1)).map(item=>item.reportId);
      if(resume)cases.unshift(resume[1]);
      const rows:CommunityNotice[]=[];
      for(const reportId of cases){
        const status=await this.reports.status({reportId});
        if(epoch!==accountTransition||status.rootScopeId!==scopeId)throw Error('Warning scope changed');
        if(!status.ownSubject)continue;
        for(const entry of status.packets.filter(p=>p.section===4&&!p.reverses)){
          const sequence=Number(entry.sequence);
          if(resume&&reportId===resume[1]&&sequence<=Number(resume[2]))continue;
          const opened=await this.reports.open({reportId,sequence});
          if(epoch!==accountTransition||!('kind'in opened)||!['warning','restrict'].includes(opened.kind)||!opened.createdAtMs||typeof entry.acknowledged!=='boolean')throw Error('Invalid warning');
          const action_id=reportId+':'+entry.sequence;
          let reversal_reason=null;
          if(entry.reversedBy){const reversed=await this.reports.open({reportId,sequence:Number(entry.reversedBy)});if(epoch!==accountTransition||!('kind'in reversed)||reversed.kind!=='revoke'||reversed.decision!==sequence)throw Error('Invalid reversal');reversal_reason=reversed.text;}
          let appeal:CommunityAppeal|null=null;
          if(status.appealTarget===entry.sequence&&status.appeal){
            const submission=status.packets.filter(p=>p.section===3).at(-1);if(!submission)throw Error('Missing linked appeal');
            const packet=await this.reports.open({reportId,sequence:Number(submission.sequence)});
            if(epoch!==accountTransition||!('kind'in packet)||packet.kind!=='appeal'||!packet.createdAtMs||!status.subjectIdentity)throw Error('Invalid appeal disclosure');
            let reason:string|null=null;
            if(status.appeal>1){
              const outcome=status.packets.filter(p=>p.section===2&&Number(p.sequence)>Number(submission.sequence)).at(-1);
              if(outcome){const reply=await this.reports.open({reportId,sequence:Number(outcome.sequence)});if(epoch!==accountTransition||!('kind'in reply)||reply.kind!=='outcome')throw Error('Invalid appeal outcome');const body=JSON.parse(reply.text);if(typeof body.reason!=='string')throw Error('Invalid appeal reason');reason=body.reason;}
            }
            appeal={id:reportId,action_id,subject:status.subjectIdentity,information:packet.text,submitted_ms:packet.createdAtMs,state:status.appeal===1?'pending':status.appeal===2?'upheld':'overturned',head:status.revision,reason,can_decide:false};
            if(appeal.state==='overturned')reversal_reason=reason;
          }
          rows.push({action_id,action:noticeAction(opened.rule),reason:noticeBody(opened.text).reason,starts_ms:opened.createdAtMs,expires_ms:entry.expiresAtMs??null,state:entry.reversedBy||appeal?.state==='overturned'?'revoked':entry.expired?'expired':'active',reversal_reason,revision:entry.sequence,received:entry.acknowledged,appeal,can_appeal:entry.canAppeal===true});
          if(rows.length===operation.limit)return {kind:'notices',rows,next_cursor:action_id};
        }
      }
      if(epoch!==accountTransition)throw Error('Account changed');
      return {kind:'notices',rows,next_cursor:page.next??null};
    }catch(error){reportError(error,'central warning notices');return {kind:'error',code:(error as {status?:number}).status===403?'unauthorized':'unavailable'};}
  }
  private async central(scopeId:string,operation:Extract<AppealOperation,{kind:'queue'|'submit_report'|'submit'|'decide'}>):Promise<AppealResult>{
    const epoch=accountTransition,current=()=>epoch===accountTransition;
    if(!/^scope_[a-z2-7]{51}[aq]$/.test(scopeId))return {kind:'error',code:'invalid_input'};
    try{
      if(operation.kind==='queue'){
        if(!Number.isInteger(operation.limit)||operation.limit<1||operation.limit>25||operation.cursor!==null&&!/^report_[a-z2-7]{51}[aq]$/.test(operation.cursor))return {kind:'error',code:'invalid_input'};
        const page=await this.reports.catalog({scopeId,after:operation.cursor??'',limit:operation.limit});if(!current())return {kind:'error',code:'unavailable'};
        const rows:CommunityAppeal[]=[];const seen=new Set<string>();
        for(const item of page.items){
          if(item.appeal===0||operation.pending_only&&item.appeal!==1||!item.sections.includes(1))continue;
          let status=await this.reports.status({reportId:item.reportId});if(!current())return {kind:'error',code:'unavailable'};
          if(status.decisionReportId&&status.decisionReportId!==status.reportId)status=await this.reports.status({reportId:status.decisionReportId});
          if(!current()||status.rootScopeId!==scopeId)return {kind:'error',code:'unavailable'};if(seen.has(status.reportId))continue;seen.add(status.reportId);
          const disclosure=await this.reports.open({reportId:status.reportId});if(!current()||!('sources'in disclosure))return {kind:'error',code:'unavailable'};
          const entry=status.packets.filter(p=>p.section===3).at(-1);if(!entry)return {kind:'error',code:'unavailable'};
          const appeal=await this.reports.open({reportId:status.reportId,sequence:Number(entry.sequence)});if(!current()||!('kind'in appeal)||appeal.kind!=='appeal'||!appeal.createdAtMs)return {kind:'error',code:'unavailable'};
          let reason:string|null=null,actionReason='';
          for(const entry of status.packets.filter(p=>p.section===1)){
            const packet=await this.reports.open({reportId:status.reportId,sequence:Number(entry.sequence)});if(!current()||!('kind'in packet))return {kind:'error',code:'unavailable'};
            if(packet.kind==='resolve')actionReason=packet.text;if(packet.kind==='appeal-resolve')reason=packet.text;
          }
          if(status.appealTarget){
            const sanction=await this.reports.open({reportId:status.reportId,sequence:Number(status.appealTarget)});
            if(!current()||!('kind'in sanction)||!['warning','restrict'].includes(sanction.kind))throw Error('Invalid appealed sanction');
            actionReason=noticeBody(sanction.text).reason;
          }
          rows.push({id:status.reportId,report_id:status.directAction?undefined:status.reportId,action_id:status.appealTarget?status.reportId+':'+status.appealTarget:null,subject:disclosure.subjectIdentity??appeal.authorIdentity,information:appeal.text,submitted_ms:appeal.createdAtMs,state:status.appeal===1?'pending':status.appeal===2?'upheld':'overturned',head:status.revision,reason,action_reason:actionReason,can_decide:status.canDecideAppeal});
        }
        return {kind:'queue',rows,next_cursor:page.next??null};
      }
      const target=operation.kind==='submit'?noticeLocator.exec(operation.action_id):null;
      const reportId=operation.kind==='submit_report'?operation.report_id:operation.kind==='submit'?target?.[1]:operation.appeal_id;
      if(!reportId||!/^report_[a-z2-7]{51}[aq]$/.test(reportId)||!id(operation.operation_id))return {kind:'error',code:'invalid_input'};
      const status=await this.reports.status({reportId});if(!current())return {kind:'error',code:'unavailable'};
      if(status.rootScopeId!==scopeId||operation.kind!=='decide'&&!status.ownSubject||operation.kind==='decide'&&(!status.canReview||status.appeal===1&&!status.canDecideAppeal))return {kind:'error',code:'unauthorized'};
      const result=await this.reports.action({requestId:operation.operation_id.slice(0,32),reportId,revision:Number(operation.kind==='submit'?target?.[2]:operation.expected_head),...(target?{actionSequence:Number(target[2])}:{}),kind:operation.kind==='decide'?'appeal-resolve':'appeal',text:operation.kind==='decide'?operation.reason:operation.information,...(operation.kind==='decide'?{decision:operation.overturn?3:2}:{})});
      if(!current())return {kind:'error',code:'unavailable'};if(result.status==='pending_reviewers')return {kind:'error',code:'commit_ambiguous'};
      if(!result.revision||result.reportId!==reportId)return {kind:'error',code:'unavailable'};
      return {kind:'saved',operation_id:operation.operation_id,report_id:reportId,action_id:operation.kind==='submit'?operation.action_id:status.appealTarget?reportId+':'+status.appealTarget:null,appeal_id:reportId,head:result.revision,exact_replay:false};
    }catch(error){if(error instanceof Error&&'status'in error&&error.status===403)return {kind:'error',code:'unauthorized'};reportError(error,'central appeals');return {kind:'error',code:'unavailable'};}
  }

}
