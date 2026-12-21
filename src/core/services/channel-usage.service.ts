import {DOCUMENT} from '@angular/common';
import {DestroyRef, Injectable, effect, inject, signal} from '@angular/core';
import {Router} from '@angular/router';
import {ADMIN_HOST} from './community-admin-client';
import {accountTransition} from './standard-library-bridge';
import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import {UiCoordinator} from './orchestration/ui-coordinator';
import {PresenceVisibilityService} from './presence-visibility.service';
import {CallRuntimeService} from './call-runtime.service';
import {BotCommandTimelineService} from './bot-command-timeline.service';
export interface ChannelUsageDay {day_ms:number;unique_views:number|null;total_ms:number|null;messages:number|null;reactions:number|null}
// Only the coarse category leaves the renderer. Browser and OS versions
// aren't part of the activity report.
export function usagePlatform(desktop: string | undefined, userAgent: string, touchPoints: number): string {
  if (desktop) {
    switch (desktop) {
      case 'win32': return 'windows';
      case 'darwin': return 'macos';
      case 'linux': return 'linux';
      default: return 'other';
    }
  }
  if (/Android/i.test(userAgent)) return 'android_web';
  if (/iPhone|iPod|iPad/i.test(userAgent) || (/Macintosh/i.test(userAgent) && touchPoints > 1)) return 'ios_web';
  if (/CrOS/i.test(userAgent)) return 'chromeos_web';
  if (/Windows/i.test(userAgent)) return 'windows_web';
  if (/Macintosh|Mac OS X/i.test(userAgent)) return 'macos_web';
  if (/Linux/i.test(userAgent)) return 'linux_web';
  return 'other_web';
}

@Injectable({providedIn:'root'})
export class ChannelUsageService {
  private readonly host=inject(ADMIN_HOST);
  private readonly prototype=inject(PrototypeCoordinator);
  private readonly ui=inject(UiCoordinator);
  private readonly presence=inject(PresenceVisibilityService);
  private readonly calls=inject(CallRuntimeService);
  private readonly commands=inject(BotCommandTimelineService);
  private readonly document=inject(DOCUMENT);
  private readonly router=inject(Router);
  private readonly platform=usagePlatform(window.pulchraDesktop?.platform, navigator.userAgent, navigator.maxTouchPoints);
  private readonly viewing=signal<{channel:string;community:string|undefined}|null>(null);
  private previous:{community:string;channel:string;identity:string;at:number;last:number;session:number}|null=null;
  private previousVoice:{community:string;channel:string;at:number;last:number;session:number}|null=null;
  private publication=Promise.resolve();
  private resumePublication?:()=>void;
  private destroyed=false;
  constructor() {
    const destroy=inject(DestroyRef);
    effect(()=>{if(!this.commands.pending()) {this.resumePublication?.();this.resumePublication=undefined;}});
    destroy.onDestroy(()=>{this.destroyed=true;this.resumePublication?.();});
    const tick=()=>this.tick();
    effect(()=>{this.viewing();this.prototype.activeCommunity();this.prototype.profile();this.ui.view.lock();this.ui.changingCommunity?.();this.presence.visible();this.calls.phase();this.calls.activeChannelID();this.tick();});
    this.document.defaultView?.addEventListener('focus',tick);
    this.document.defaultView?.addEventListener('blur',tick);
    this.document.addEventListener('visibilitychange',tick);
    const routes=this.router.events.subscribe(tick);
    const timer=setInterval(tick,5000);
    destroy.onDestroy(()=>{clearInterval(timer);routes.unsubscribe();this.document.defaultView?.removeEventListener('focus',tick);this.document.defaultView?.removeEventListener('blur',tick);this.document.removeEventListener('visibilitychange',tick);});
  }
  view(channel:string):()=>void {
    const value={channel:channel.replace(/^channel05_/,''),community:this.prototype.activeCommunity()?.community_id};this.viewing.set(value);
    return ()=>{if(this.viewing()===value)this.viewing.set(null);};
  }
  private tick():void {
    const profile=this.prototype.profile(),community=this.prototype.activeCommunity()?.community_id;
    const channel=this.viewing()?.channel,now=Date.now();
    const voice=this.calls.phase()==='active' && community && this.calls.activeChannelID()
      ? {community,channel:this.calls.activeChannelID()!.replace(/^channel05_/,''),at:now,last:now,session:accountTransition}:null;
    const previousVoice=this.previousVoice;
    const voiceContinuous=previousVoice && previousVoice.session===accountTransition && now>=previousVoice.last && now-previousVoice.last<=15000;
    const keepVoice=voiceContinuous && voice && previousVoice.community===voice.community && previousVoice.channel===voice.channel && now-previousVoice.at<60000;
    if(previousVoice && previousVoice.session===accountTransition && !keepVoice) this.record(previousVoice.channel,previousVoice.at,voiceContinuous?now:previousVoice.last,'record_voice');
    this.previousVoice=keepVoice?{...previousVoice,last:now}:voice;
    const current=!this.ui.changingCommunity?.() && this.viewing()?.community===community && profile?.state==='ready' && profile.identity_id && community && channel && /^\/(?:a\/c\/[^/?#]+|message-boards)(?:[?#]|$)/u.test(this.router.url)
      && !this.document.hidden && this.document.hasFocus() && this.ui.view.lock().phase==='unlocked' && this.presence.visible()===true
      ? {community,channel,identity:profile.identity_id,at:now,last:now,session:accountTransition}:null;
    const previous=this.previous;
    // Check focus locally every five seconds. Publish only on a transition or
    // after one continuous minute; a suspended window contributes no gap time.
    const continuous=previous && previous.session===accountTransition && now>=previous.last && now-previous.last<=15000;
    const keepViewing=continuous && current && previous.community===current.community && previous.channel===current.channel && previous.identity===current.identity && now-previous.at<60000;
    if(previous && previous.session===accountTransition && !keepViewing) this.record(previous.channel,previous.at,continuous?now:previous.last);
    this.previous=keepViewing?{...previous,last:now}:current;
  }
  private record(channel:string,start:number,end:number,kind='record'):void {
    if(!/^scope_[a-z2-7]{51}[aq]$/.test(channel))return;
    const session=accountTransition;
    const request={scopeId:channel,startMs:start,endMs:end,voice:kind==='record_voice'};
    this.publication=this.publication.then(async()=>{
      // Keep the original observation and scope, but do not start optional
      // durable analytics writes while an interactive result is outstanding.
      // A signal change resumes this single serialized publisher; no polling.
      while(!this.destroyed && this.commands.pending()) {
        await new Promise<void>(resolve=>{this.resumePublication=resolve;});
      }
      if(this.destroyed||session!==accountTransition)return;
      if(Date.now()-start>120000)return;
      const observation={...request,platform:this.platform};
      try {await this.host().insights.observe(observation);}
      catch(error) { // Union semantics make one retry safe after a lost acknowledgement, not a denial.
        const {status,code}=error as {status?:number;code?:string};
        if(status===401 || status===403)return;
        if(session===accountTransition && Date.now()-start<120000)try {
          // Older SDKs reject the extra field locally before transmission.
          await this.host().insights.observe(code==='invalid_request' ? request : observation);
        }catch {}
      }
    });
  }
  async read(channel:string):Promise<ChannelUsageDay[]|'unauthorized'|null> {
    try {
      const value=await this.host().insights.channelUsage(channel);
      if(!Array.isArray(value?.days)||value.days.length!==14)return null;
      if(!value.days.every((day,index)=>Number.isSafeInteger(day.day_ms)&&day.day_ms%86400000===0 && (index===0||day.day_ms===value.days[index-1].day_ms+86400000)
        && [day.unique_views,day.total_ms,day.messages,day.reactions].every(v=>v==null||Number.isSafeInteger(v)&&v>=0)))return null;
      return value.days.map(day=>({...day,unique_views:day.unique_views??null,total_ms:day.total_ms??null,messages:day.messages??null,reactions:day.reactions??null}));
    } catch(error) {return (error as {status?:number}).status===403?'unauthorized':null;}
  }
}
