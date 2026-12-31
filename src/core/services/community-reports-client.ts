import {CommunityCapabilitiesClient,type ManagementCapabilities} from './community-capabilities-client';
import type {CasePunishment} from '@core/interfaces/community-reports-api';
import type {DefinitionReference} from '@core/interfaces/community-moderation-api';
import {fileBase64} from './browser-files';
import {reportError} from '@core/services/report-error';
import {inject, Injectable, InjectionToken} from '@angular/core';
import {centralHost} from '@core/runtime/central-host.mjs';
import {accountTransition} from './standard-library-bridge';
export const COMMUNITY_REPORTS_API = new InjectionToken<Pick<ReturnType<typeof centralHost>['report'],'capture'|'send'|'catalog'|'open'|'prepare'|'image'|'finish'|'status'|'review'|'action'|'discussion'|'acknowledgeWarning'> & {upload:ReturnType<typeof centralHost>['file']['upload'];download:ReturnType<typeof centralHost>['file']['download'];content:ReturnType<typeof centralHost>['file']['content']}>('COMMUNITY_REPORTS_API',{providedIn:'root',factory:()=>({acknowledgeWarning:(...args)=>centralHost().report.acknowledgeWarning(...args),discussion:(...args)=>centralHost().report.discussion(...args),action:(...args)=>centralHost().report.action(...args),status:(...args)=>centralHost().report.status(...args),review:(...args)=>centralHost().report.review(...args),download:(...args)=>centralHost().file.download(...args),content:(...args)=>centralHost().file.content(...args),image:(...args)=>centralHost().report.image(...args),finish:(...args)=>centralHost().report.finish(...args),upload:(...args)=>centralHost().file.upload(...args),capture:(...args)=>centralHost().report.capture(...args),send:(...args)=>centralHost().report.send(...args),catalog:(...args)=>centralHost().report.catalog(...args),open:(...args)=>centralHost().report.open(...args),prepare:(...args)=>centralHost().report.prepare(...args)})});
import {validateBotEmbed} from '@core/interfaces/bot-embed';

import {CommunityModerationClient} from './community-moderation-client';
import {ReportOperation, ReportResult, ReportRow, ReportTarget} from '@core/interfaces/community-reports-api';
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const id = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const decimal = (v: unknown): v is string => typeof v === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(v) && BigInt(v) <= 9223372036854775807n;
const text = (v: unknown, max: number): v is string => typeof v === 'string' && new TextEncoder().encode(v).length <= max;
const states = ['pending', 'sustained', 'dismissed'];
export function noticeBody(text:string):{reason:string;note?:number;source?:number}{
  let value:unknown;
  try{value=JSON.parse(text);}catch{return {reason:text};}
  if(!object(value)||value['format']!=='pulchra-notice-v1')return {reason:text};
  const {reason,note,source}=value;
  if(typeof reason!=='string'||[note,source].some(n=>n!==undefined&&!(typeof n==='number'&&Number.isInteger(n)&&n>0&&n<=128)))throw Error('Invalid encrypted notice');
  return {reason,note:note as number|undefined,source:source as number|undefined};
}
export function noticeAction(rule?:NonNullable<Extract<Awaited<ReturnType<ReturnType<typeof centralHost>['report']['open']>>,{kind:unknown}>['rule']>|null):CasePunishment['action']{
  if(!rule)return {kind:'warning'};
  if(rule.kind==='hide_content'||rule.kind==='request_suspension'||rule.kind==='request_removal')return rule;
  if(rule.kind==='restriction')return {...rule,duration_seconds:rule.duration_seconds??null,channel:rule.channel??null};
  if(rule.kind==='channel_ban')return {...rule,duration_seconds:rule.duration_seconds??null};
  throw Error('Invalid notice rule');
}
@Injectable({providedIn: 'root'})
export class CommunityReportsClient {
  private readonly capabilities=inject(CommunityCapabilitiesClient);
  private readonly moderation = inject(CommunityModerationClient);
  private readonly reports = inject(COMMUNITY_REPORTS_API);
  async request(communityId: string, operation: ReportOperation): Promise<ReportResult> {
    if(operation.kind==='punishment_page')return this.punishmentPage(communityId,operation);
    if(operation.kind==='apply_punishment'&&operation.report_id===null){
      const epoch=accountTransition;
      if(!operation.subject||!/^pid_[a-z2-7]{51}[aq]$/.test(operation.subject)||!id(operation.operation_id)||!id(operation.action_id))return {kind:'error',code:'invalid_input'};
      try{
        const captureId=operation.action_id.slice(0,32);
        const draft=await this.reports.capture({requestId:captureId,rootScopeId:communityId,directAction:true,sources:[{kind:'member',scopeId:communityId,targetId:operation.subject,includeText:false}],reason:'Direct moderation action'});
        if(epoch!==accountTransition)return {kind:'error',code:'unauthorized'};
        const sent=await this.reports.send({requestId:operation.action_id.slice(32),captureRequestId:captureId,imageCount:0});
        if(epoch!==accountTransition||sent.reportId!==draft.reportId)return {kind:'error',code:'unavailable'};
        if(sent.status!=='submitted')return {kind:'error',code:'commit_ambiguous'};
        return this.casePunishment(communityId,{...operation,report_id:draft.reportId,expected_head:'1'});
      }catch(error){reportError(error,'central direct punishment');return {kind:'error',code:(error as {status?:number}).status===403?'unauthorized':'unavailable'};}
    }
    if(operation.kind==='punishments'||operation.kind==='apply_punishment'||operation.kind==='revoke_punishment'){
      return this.casePunishment(communityId,operation);
    }
    if(operation.kind==='discussion'){
      const epoch=accountTransition;
      if(!/^scope_[a-z2-7]{51}[aq]$/.test(communityId)||!/^report_[a-z2-7]{51}[aq]$/.test(operation.report_id)||!id(operation.operation_id))return {kind:'error',code:'invalid_input'};
      try{
        const status=await this.reports.status({reportId:operation.report_id});if(epoch!==accountTransition||status.rootScopeId!==communityId||!status.sections.includes(1))return {kind:'error',code:'unauthorized'};
        const opened=await this.reports.discussion({requestId:operation.operation_id.slice(0,32),reportId:operation.report_id});
        if(epoch!==accountTransition||opened.reportId!==operation.report_id)return {kind:'error',code:'unavailable'};
        if(opened.status==='pending_client_grant')return {kind:'error',code:'commit_ambiguous'};
        if(opened.status!=='available')return {kind:'error',code:'unavailable'};
        return {kind:'discussion',report_id:operation.report_id,channel_id:opened.scopeId};
      }catch(error){reportError(error,'central report discussion');return {kind:'error',code:(error as {status?:number}).status===403?'unauthorized':'unavailable'};}
    }
    if(operation.kind==='offences'){
      const rows: import('../interfaces/community-reports-api').ReportOffence[]=[];let cursor:string|null=null;
      do{
        const page=await this.moderation.request(communityId,{kind:'list',definition_kind:'offence',enabled:true,cursor,limit:100});
        if(page.kind!=='page')return page.kind==='error'?page:{kind:'error',code:'unavailable'};
        for(const row of page.rows)if(row.details.kind==='offence'&&row.details.targets.includes(operation.target_kind))rows.push({id:row.id,version:row.version,name:row.name,description:row.description,targets:row.details.targets});
        if(rows.length>128)return {kind:'error',code:'unavailable'};
        if(page.next_cursor===cursor&&cursor!==null)return {kind:'error',code:'unavailable'};cursor=page.next_cursor;
      }while(cursor);
      return {kind:'offences',rows};
    }

    if(operation.kind==='submit')return this.submit(communityId,operation);
    if(operation.kind==='list')return this.list(communityId,operation);
    if(operation.kind==='detail'||operation.kind==='image')return this.readCentral(communityId,operation);
    if(operation.kind==='review')return this.reviewCentral(communityId,operation);
    return {kind:'error',code:'invalid_input'};
  }
  private async punishmentPage(scopeId:string,operation:Extract<ReportOperation,{kind:'punishment_page'}>):Promise<ReportResult>{
    const epoch=accountTransition;
    if(!Number.isInteger(operation.limit)||operation.limit<1||operation.limit>25)return {kind:'error',code:'invalid_input'};
    const resume=operation.cursor&&/^(report_[a-z2-7]{51}[aq]):([1-9][0-9]{0,2})$/.exec(operation.cursor);
    if(operation.cursor&&!resume&&!/^report_[a-z2-7]{51}[aq]$/.test(operation.cursor))return {kind:'error',code:'invalid_input'};
    try{
      const access=await this.capabilities.read(scopeId);
      if(access.kind!=='capabilities'||(BigInt(access.effective_permissions)&(1n<<28n))===0n)return {kind:'error',code:'unauthorized'};
      const page=await this.reports.catalog({scopeId,after:resume?resume[1]:operation.cursor??'',limit:operation.limit});
      if(epoch!==accountTransition)return {kind:'error',code:'unauthorized'};
      const cases=page.items.filter(item=>item.sections.includes(1)&&item.sections.includes(4)).map(item=>item.reportId);
      if(resume)cases.unshift(resume[1]);
      const rows:CasePunishment[]=[];
      for(const reportId of cases){
        const found=await this.casePunishment(scopeId,{kind:'punishments',report_id:reportId},access);
        if(found.kind!=='punishments')return found.kind==='error'?found:{kind:'error',code:'unavailable'};
        for(const row of found.rows){
          if(resume&&reportId===resume[1]&&Number(row.id.split(':')[1])<=Number(resume[2]))continue;
          if(operation.subject&&row.subject!==operation.subject||operation.state&&row.state!==operation.state)continue;
          rows.push(row);
          if(epoch!==accountTransition)return {kind:'error',code:'unauthorized'};
          if(rows.length===operation.limit)return {kind:'punishment_page',rows,next_cursor:row.id,revision:page.moderationRevision};
        }
      }
      if(epoch!==accountTransition)return {kind:'error',code:'unauthorized'};
      return {kind:'punishment_page',rows,next_cursor:page.next??null,revision:page.moderationRevision};
    }catch(error){reportError(error,'central punishment catalog');return {kind:'error',code:'unavailable'};}
  }
  private async casePunishment(scopeId:string,operation:Extract<ReportOperation,{kind:'punishments'|'apply_punishment'|'revoke_punishment'}>,access?:ManagementCapabilities):Promise<ReportResult>{
    const epoch=accountTransition;
    const current=()=>{if(epoch!==accountTransition)throw Error('Account changed');};
    const ref=operation.kind==='revoke_punishment'?/^(report_[a-z2-7]{51}[aq]):([1-9][0-9]{0,2})$/.exec(operation.action_id):null;
    const reportId=operation.kind==='revoke_punishment'?ref?.[1]:operation.report_id;
    if(!reportId||!/^report_[a-z2-7]{51}[aq]$/.test(reportId))return {kind:'error',code:'invalid_input'};
    try{
      const status=await this.reports.status({reportId});current();
      if(status.rootScopeId!==scopeId||!status.sections.includes(1))return {kind:'error',code:'unauthorized'};
      const permissions=access??await this.capabilities.read(scopeId);current();
      if(permissions.kind==='error')return permissions;
      if(operation.kind==='punishments'){
        const rows:CasePunishment[]=[];
        const packets=status.packets.filter(p=>p.section===4&&!p.reverses);
        const initial=packets.length?await this.reports.open({reportId}):null;current();
        for(const packet of packets){
          if(!initial||!('sources'in initial)||!initial.subjectIdentity)throw Error('Missing case subject');
          const opened=await this.reports.open({reportId,sequence:Number(packet.sequence)});current();
          if(!('kind'in opened)||!opened.createdAtMs||!['warning','restrict'].includes(opened.kind))throw Error('Invalid case sanction');
          const notice=noticeBody(opened.text);
          let private_note='',defaultRef:DefinitionReference|null=null;
          for(const [sequence,isDefault] of [[notice.note,false],[notice.source,true]] as const){
            if(sequence===undefined)continue;
            if(sequence>=Number(packet.sequence))throw Error('Invalid staff reference');
            const entry=await this.reports.open({reportId,sequence});current();
            if(!('kind'in entry)||entry.kind!=='note'||entry.authorIdentity!==opened.authorIdentity)throw Error('Invalid staff note');
            if(isDefault){const ref:unknown=JSON.parse(entry.text);if(!object(ref)||typeof ref['id']!=='string'||!/^template_[a-z2-7]{51}[aq]$/.test(ref['id'])||!decimal(ref['version']))throw Error('Invalid template reference');defaultRef={id:ref['id'],version:ref['version']};}
            else private_note=entry.text;
          }
          let reversal_reason=null;
          if(packet.reversedBy){const reversal=await this.reports.open({reportId,sequence:Number(packet.reversedBy)});current();if(!('kind'in reversal)||reversal.kind!=='revoke'||reversal.decision!==Number(packet.sequence))throw Error('Invalid reversal');reversal_reason=reversal.text;}
          rows.push({id:reportId+':'+packet.sequence,report_id:status.directAction?null:reportId,actor:opened.authorIdentity,subject:initial.subjectIdentity,action:noticeAction(opened.rule),reason:notice.reason,private_note,default:defaultRef,starts_ms:opened.createdAtMs,expires_ms:packet.expiresAtMs??null,state:packet.reversedBy||status.appeal===3&&status.appealTarget===packet.sequence?'revoked':packet.expired?'expired':'active',head:status.revision,reversal_reason});
        }
        return {kind:'punishments',can_revoke:status.canReview && (BigInt(permissions.effective_permissions) & (1n << 32n)) !== 0n,report_id:reportId,rows,policy_revision:permissions.policy_revision,revision:status.revision};
      }
      if(!id(operation.operation_id)||!operation.expected_head||!decimal(operation.expected_head))return {kind:'error',code:'invalid_input'};
      let revision=Number(operation.expected_head);
      const write=async(kind:string,requestId:string,message:string,extra:Partial<Parameters<typeof this.reports.action>[0]>={})=>{
        const receipt=await this.reports.action({requestId,reportId,revision,kind,text:message,...extra});current();
        if(receipt.status!=='submitted'||!receipt.revision)return false;
        revision=Number(receipt.revision);return true;
      };
      if(operation.kind==='revoke_punishment'){
        if(!ref||!await write('revoke',operation.operation_id.slice(0,32),operation.reason,{decision:Number(ref[2])}))return {kind:'error',code:'commit_ambiguous'};
      }else{
        if(!id(operation.action_id)||status.reportId!==reportId||!decimal(operation.expected_policy_revision)||
          BigInt(operation.expected_policy_revision)>BigInt(permissions.policy_revision))return {kind:'error',code:'conflict'};
        // The case head is checked on every write, including replay of a partially submitted action.
        const required=operation.action.kind==='warning'?29n:['request_suspension','request_removal'].includes(operation.action.kind)?31n:30n;
        if(!status.canReview||status.ownSubject||(BigInt(permissions.effective_permissions)&(1n<<required))===0n)return {kind:'error',code:'unauthorized'};
        if(!['warning','hide_content','restriction','channel_ban','request_suspension','request_removal'].includes(operation.action.kind))return {kind:'error',code:'unavailable'};
        let note:number|undefined,source:number|undefined;
        if(operation.private_note){if(!await write('note',operation.operation_id.slice(32),operation.private_note))return {kind:'error',code:'commit_ambiguous'};note=revision;}
        if(operation.default){if(!await write('note',operation.action_id.slice(32),JSON.stringify(operation.default)))return {kind:'error',code:'commit_ambiguous'};source=revision;}
        const message=JSON.stringify({format:'pulchra-notice-v1',reason:operation.reason,note,source});
        const warning=operation.action.kind==='warning';
        if(!await write(warning?'warning':'restrict',operation.operation_id.slice(0,32),message,warning?{}:{rule:operation.action}))return {kind:'error',code:'commit_ambiguous'};
      }
      return {kind:'action_saved',operation_id:operation.operation_id,action_id:operation.action_id,revision:String(revision),head:String(revision),exact_replay:false};
    }catch(error){reportError(error,'central case punishment');return {kind:'error',code:(error as {status?:number}).status===403?'unauthorized':'unavailable'};}
  }
  private async readCentral(scopeId:string,operation:Extract<ReportOperation,{kind:'detail'|'image'}>):Promise<ReportResult>{
    const epoch=accountTransition,current=()=>{if(epoch!==accountTransition)throw Error('Account changed');};
    if(!/^scope_[a-z2-7]{51}[aq]$/.test(scopeId)||!/^report_[a-z2-7]{51}[aq]$/.test(operation.report_id))return {kind:'error',code:'invalid_input'};
    try{
      const item=await this.reports.status({reportId:operation.report_id});current();
      if(item.rootScopeId!==scopeId)return {kind:'error',code:'unauthorized'};
      if(item.ownSubject){if(operation.kind==='image')return {kind:'error',code:'unauthorized'};return this.subjectDetail(scopeId,item);}
      if(!item.sections.includes(0))return {kind:'error',code:'unauthorized'};
      const opened=await this.reports.open({reportId:item.reportId});current();
      if(!('sources' in opened)||!opened.offence||!opened.submittedAtMs)throw Error('Missing report disclosure');
      const primary=opened.sources[0];if(!primary)throw Error('Missing report source');
      const files:string[]=[];let decision:string|null=null;
      if(item.canReview){
        const revision=Number(item.revision);if(!Number.isSafeInteger(revision)||revision<1||revision>128)throw Error('Invalid report revision');
        for(const entry of item.packets.filter(packet=>packet.section===0||packet.section===1)){
          const sequence=Number(entry.sequence);if(sequence===1)continue;if(!Number.isSafeInteger(sequence)||sequence<2||sequence>revision)throw Error('Invalid report packet');
          const packet=await this.reports.open({reportId:item.reportId,sequence});current();
          if('files' in packet)files.push(...packet.files);
          if('kind' in packet&&packet.kind==='resolve')decision=packet.text;
        }
      }
      if(files.length>4||new Set(files).size!==files.length)throw Error('Invalid report images');
      const images:import('../interfaces/community-reports-api').ReportImage[]=[];
      if(operation.kind==='image'&&(!Number.isSafeInteger(operation.index)||operation.index<0||operation.index>=files.length||!Number.isSafeInteger(operation.offset)||operation.offset<0))return {kind:'error',code:'invalid_input'};
      for(const [index,file] of files.entries()){
        if(operation.kind==='image'&&index!==operation.index)continue;
        await this.reports.download(file);current();const content=await this.reports.content(file);current();
        if(content.fileId!==file||!['image/webp','image/png'].includes(content.mimeType)||content.contentBase64.length>11184812)throw Error('Invalid report image');
        const raw=atob(content.contentBase64);if(raw.length<1||raw.length>8*1024*1024)throw Error('Invalid report image size');
        if(operation.kind==='image'){
          if(operation.offset>=raw.length)return {kind:'error',code:'invalid_input'};
          return {kind:'image',report_id:item.reportId,index,offset:operation.offset,total:raw.length,bytes:Array.from(raw.slice(operation.offset),c=>c.charCodeAt(0))};
        }
        images.push({index,display_name:content.filename,media_type:content.mimeType as 'image/webp'|'image/png',byte_length:raw.length});
      }
      if(operation.kind==='image')return {kind:'error',code:'unavailable'};
      const state=states[item.state] as ReportRow['state'];if(!state)throw Error('Invalid report state');
      const canonical=item.decisionReportId&&item.decisionReportId!==item.reportId?await this.reports.status({reportId:item.decisionReportId}):item;current();
      if(canonical.rootScopeId!==scopeId)throw Error('Invalid decision scope');
      if(item.canReview&&canonical.reportId!==item.reportId&&canonical.sections.includes(0)){
        await this.reports.open({reportId:canonical.reportId});current();
        for(const entry of canonical.packets.filter(entry=>entry.section===1)){
          const packet=await this.reports.open({reportId:canonical.reportId,sequence:Number(entry.sequence)});current();
          if('kind' in packet&&packet.kind==='resolve')decision=packet.text;
        }
      }

      const row:ReportRow={id:item.reportId,case_key:primary.kind==='member'?item.reportId:JSON.stringify([scopeId,primary.kind,primary.scopeId,primary.targetId,...(primary.fileId?[primary.fileId]:[])]),head:item.revision,reporter:opened.reporterIdentity,subject:opened.subjectIdentity??null,offence:{id:opened.offence.id,version:String(opened.offence.version)},offence_name:opened.offence.name,submitted_ms:opened.submittedAtMs,state,appeal_status:item.appeal===1?'pending':item.appeal===2?'upheld':item.appeal===3?'overturned':state==='sustained'?'not_appealed':'not_appealable'};
      return {kind:'detail',case_report_id:canonical.reportId,case_head:canonical.revision,row,reporter:opened.reporterIdentity,information:opened.reason,images,sources:opened.sources.map(source=>{
        if(source.kind==='attachment'&&source.fileId)return {target:{kind:'attachment',post:source.targetId,id:source.fileId,scope_id:source.scopeId,expected_revision:source.objectRevision},channel:source.scopeId,subject:null,revision:source.objectRevision,text:null};
        const kind=source.kind==='message'?'post':source.kind;if(kind!=='post'&&kind!=='channel'&&kind!=='member')throw Error('Unsupported disclosed source');
        return {target:kind==='member'?{kind,id:source.targetId}:{kind,id:source.targetId,scope_id:source.scopeId,expected_revision:source.objectRevision},channel:source.scopeId,subject:null,revision:source.objectRevision,text:source.text??null};
      }),notes:[],decision_reason:decision,can_review:item.canReview&&canonical.canReview};
    }catch(error){if(error instanceof Error&&'status' in error&&error.status===403)return {kind:'error',code:'unauthorized'};reportError(error,'central report detail');return {kind:'error',code:'unavailable'};}
  }
  private async subjectDetail(scopeId:string,item:Awaited<ReturnType<ReturnType<typeof centralHost>['report']['status']>>):Promise<ReportResult>{
    const epoch=accountTransition;
    const canonical=item.decisionReportId&&item.decisionReportId!==item.reportId?await this.reports.status({reportId:item.decisionReportId}):item;
    if(epoch!==accountTransition||!canonical.ownSubject||canonical.rootScopeId!==scopeId||!canonical.subjectIdentity)return {kind:'error',code:'unauthorized'};
    const entry=canonical.packets.filter(p=>p.section===2).at(-1);if(!entry)return {kind:'error',code:'commit_ambiguous'};
    const packet=await this.reports.open({reportId:canonical.reportId,sequence:Number(entry.sequence)});
    if(epoch!==accountTransition||!('kind'in packet)||packet.kind!=='outcome')return {kind:'error',code:'unavailable'};
    const outcome:unknown=JSON.parse(packet.text);
    if(!object(outcome)||outcome['version']!==1||!text(outcome['reason'],4096)||!decimal(outcome['submittedAtMs'])||!object(outcome['offence']))return {kind:'error',code:'unavailable'};
    const offence=outcome['offence'];if(typeof offence['id']!=='string'||!/^offence_[a-z2-7]{51}[aq]$/.test(offence['id'])||!Number.isSafeInteger(offence['version'])||Number(offence['version'])<1||!text(offence['name'],128))return {kind:'error',code:'unavailable'};
    let ownAppeal:string|null=null;
    const appeal=canonical.packets.filter(p=>p.section===3).at(-1);if(appeal){const opened=await this.reports.open({reportId:canonical.reportId,sequence:Number(appeal.sequence)});if(epoch!==accountTransition||!('kind'in opened)||opened.kind!=='appeal')return {kind:'error',code:'unavailable'};ownAppeal=opened.text;}
    const state=states[item.state] as ReportRow['state'];if(!state)return {kind:'error',code:'unavailable'};
    const row:ReportRow={id:item.reportId,case_key:canonical.reportId,head:item.revision,reporter:null,subject:canonical.subjectIdentity,offence:{id:offence['id'],version:String(offence['version'])},offence_name:offence['name'],submitted_ms:outcome['submittedAtMs'],state,appeal_status:item.appeal===1?'pending':item.appeal===2?'upheld':item.appeal===3?'overturned':state==='sustained'?'not_appealed':'not_appealable'};
    return {kind:'detail',row,case_report_id:canonical.reportId,case_head:canonical.revision,reporter:null,information:null,images:[],sources:[],notes:[],decision_reason:outcome['reason'],can_review:false,own_appeal_information:ownAppeal};
  }
  private async reviewCentral(scopeId:string,operation:Extract<ReportOperation,{kind:'review'}>):Promise<ReportResult>{
    const epoch=accountTransition;
    if(!id(operation.operation_id)||!/^report_[a-z2-7]{51}[aq]$/.test(operation.report_id)||!decimal(operation.expected_head)||Number(operation.expected_head)<1||Number(operation.expected_head)>=128)return {kind:'error',code:'invalid_input'};
    try{
      const status=await this.reports.status({reportId:operation.report_id});
      if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
      if(status.rootScopeId!==scopeId||!status.canReview)return {kind:'error',code:'unauthorized'};
      if(operation.action.kind==='resolve'&&status.decisionReportId&&status.decisionReportId!==operation.report_id)return {kind:'error',code:'conflict'};
      const action=operation.action,text=action.kind==='note'?action.text:action.reason|| (action.sustained?'Report sustained.':'Report dismissed.');
      const receipt=await this.reports.action({requestId:operation.operation_id.slice(0,32),reportId:operation.report_id,revision:Number(operation.expected_head),kind:action.kind==='note'?'note':'resolve',...(action.kind==='resolve'?{decision:action.sustained?1:2}:{}),text});
      if(receipt.status==='pending_reviewers')return {kind:'error',code:'commit_ambiguous'};
      if(epoch!==accountTransition||receipt.reportId!==operation.report_id||!receipt.revision)return {kind:'error',code:'unavailable'};
      return {kind:'saved',operation_id:operation.operation_id,report_id:receipt.reportId,head:receipt.revision,catalog_revision:receipt.revision,exact_replay:false};
    }catch(error){reportError(error,'central report review');return {kind:'error',code:'unavailable'};}
  }
  private async list(scopeId:string,operation:Extract<ReportOperation,{kind:'list'}>):Promise<ReportResult>{
    const epoch=accountTransition;
    if(!/^scope_[a-z2-7]{51}[aq]$/.test(scopeId)||!Number.isInteger(operation.limit)||operation.limit<1||operation.limit>50
      ||operation.cursor!==null&&!/^report_[a-z2-7]{51}[aq]$/.test(operation.cursor))return {kind:'error',code:'invalid_input'};
    try{
      // Existing list refreshes service bounded reviewer key preparation; no new
      // polling loop or browser-owned key material is introduced.
      if(operation.cursor===null){
        try{await this.reports.prepare(scopeId);}catch(error){if(!(error instanceof Error)||!('status' in error)||error.status!==403)throw error;}
        if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
      }
      const page=await this.reports.catalog({scopeId,after:operation.cursor??'',limit:operation.limit});
      if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
      const contentKey=(disclosure:Awaited<ReturnType<typeof this.reports.open>>):string=>{
        if(!('sources' in disclosure)||!disclosure.sources.length)throw Error('Missing verified report source');
        const primary=disclosure.sources[0];
        // Presentation grouping only: the server owns decisions/authorization.
        return primary.kind==='member'?disclosure.reportId:JSON.stringify([scopeId,primary.kind,primary.scopeId,primary.targetId,...(primary.fileId?[primary.fileId]:[])]);
      };
      const related=operation.related_to?contentKey(await this.reports.open({reportId:operation.related_to})):null;
      if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
      const rows:ReportRow[]=[];
      for(const item of page.items){
        if(item.directAction)continue;
        if(item.rootScopeId!==scopeId)throw Error('Report catalog scope mismatch');
        // Subject notices use the separate outcome/appeal path, never section zero.
        if(!item.sections.includes(0)){
          if(!operation.subject)continue;const status=await this.reports.status({reportId:item.reportId});
          if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};if(!status.ownSubject||status.subjectIdentity!==operation.subject)continue;
          const detail=await this.subjectDetail(scopeId,status);if(detail.kind!=='detail')return detail;
          if(!operation.state||detail.row.state===operation.state)rows.push(detail.row);continue;
        }
        const opened=await this.reports.open({reportId:item.reportId});
        if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
        if(!('sources' in opened)||opened.reportId!==item.reportId||!opened.offence||!opened.submittedAtMs)throw Error('Report presentation metadata unavailable');
        const key=contentKey(opened);if(related!==null&&key!==related)continue;
        if(operation.mine&&!opened.ownSubmission)continue;
        const state=states[item.state] as ReportRow['state'];
        if(!state||item.appeal>3)throw Error('Invalid report state');
        if(operation.state&&state!==operation.state||operation.subject&&opened.subjectIdentity!==operation.subject)continue;
        rows.push({id:item.reportId,case_key:key,head:item.revision,reporter:opened.reporterIdentity,subject:opened.subjectIdentity??null,
          offence:{id:opened.offence.id,version:String(opened.offence.version)},offence_name:opened.offence.name,submitted_ms:opened.submittedAtMs,state,
          appeal_status:item.appeal===1?'pending':item.appeal===2?'upheld':item.appeal===3?'overturned':state==='sustained'?'not_appealed':'not_appealable'});
      }
      // Central cursors order case IDs; there is no global catalog revision.
      return {kind:'cases',rows,next_cursor:page.next??null,catalog_revision:null};
    }catch(error){reportError(error,'central report catalog');return {kind:'error',code:'unavailable'};}
  }
  private async submit(scopeId:string,operation:Extract<ReportOperation,{kind:'submit'}>):Promise<ReportResult>{
    const epoch=accountTransition;
    if(!/^scope_[a-z2-7]{51}[aq]$/.test(scopeId)||!id(operation.operation_id)||(operation.images?.length??0)>4||operation.images?.some(image=>!(image.source_file instanceof File)))return {kind:'error',code:'unavailable'};
    try{
      const selected=await this.moderation.request(scopeId,{kind:'read_version',definition_kind:'offence',reference:operation.offence});
      if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
      if(selected.kind!=='version'||!selected.value.enabled||selected.value.details.kind!=='offence'||!selected.value.details.targets.includes(operation.target.kind))return {kind:'error',code:'conflict'};
      const targets=[operation.target,...operation.evidence];
      const sources=targets.map(target=>{
        if(target.kind==='member'&&/^pid_[a-z2-7]{51}[aq]$/.test(target.id))return {kind:'member',scopeId,targetId:target.id,includeText:false};
        if(target.kind==='channel'&&/^scope_[a-z2-7]{51}[aq]$/.test(target.id))return {kind:'channel',scopeId:target.id,targetId:target.id,includeText:false};
        if(target.kind==='post'&&/^op_[a-z2-7]{51}[aq]$/.test(target.id)&&target.scope_id&&/^scope_[a-z2-7]{51}[aq]$/.test(target.scope_id))return {kind:'message',scopeId:target.scope_id,targetId:target.id,includeText:true};
        if(target.kind==='attachment'&&target.scope_id&&/^scope_[a-z2-7]{51}[aq]$/.test(target.scope_id)&&/^op_[a-z2-7]{51}[aq]$/.test(target.post)&&/^blob_[a-z2-7]{51}[aq]$/.test(target.id))return {kind:'attachment',scopeId:target.scope_id,targetId:target.post,fileId:target.id,includeText:false};
        throw Error('Unsupported report evidence source');
      });
      const captureRequestId=operation.operation_id.slice(0,32),requestId=operation.operation_id.slice(32);
      const captured=await this.reports.capture({requestId:captureRequestId,rootScopeId:scopeId,sources,reason:operation.information||selected.value.name,offence:{id:operation.offence.id,version:Number(operation.offence.version)}});
      if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
      if(captured.sources.length!==targets.length||captured.sources.some((source,index)=>targets[index].kind!=='member'&&source.objectRevision!==(targets[index] as Exclude<ReportTarget,{kind:'member'}>).expected_revision))return {kind:'error',code:'conflict'};
      let receipt=await this.reports.send({requestId,captureRequestId,...(operation.images?.length?{imageCount:operation.images.length}:{})});
      if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
      if(receipt.reportId!==captured.reportId)return {kind:'error',code:'unavailable'};
      if(receipt.status==='pending_reviewers')return {kind:'error',code:'commit_ambiguous'};
      if(operation.images?.length){
        const files:string[]=[];
        const childId=(index:number)=>((BigInt('0x'+requestId)+BigInt(index+1))%(1n<<128n)).toString(16).padStart(32,'0');
        for(const [index,image] of operation.images.entries()){
          const contentBase64=await fileBase64(image.source_file!,8*1024*1024);
          if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
          const created=await this.reports.image({requestId:childId(index),reportId:receipt.reportId,keyRequestId:requestId,contentBase64});
          for(let attempt=0;attempt<12;attempt++){
            if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
            const uploaded=await this.reports.upload(created.fileId);
            if(uploaded.availableRemotely)break;
            if(attempt===11)return {kind:'error',code:'commit_ambiguous'};
          }
          files.push(created.fileId);
        }
        if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
        receipt=await this.reports.finish({requestId:childId(4),sendRequestId:requestId,files});
        if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
        if(receipt.status==='pending_reviewers')return {kind:'error',code:'commit_ambiguous'};
      }
      if(!receipt.revision)return {kind:'error',code:'unavailable'};
      return {kind:'saved',operation_id:operation.operation_id,report_id:receipt.reportId,head:receipt.revision,catalog_revision:receipt.revision,exact_replay:false};
    }catch(error){reportError(error,'central report submission');return {kind:'error',code:'unavailable'};}
  }
}
