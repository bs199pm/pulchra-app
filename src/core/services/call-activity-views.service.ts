import {DOCUMENT} from '@angular/common';
import {Injectable, OnDestroy, afterEveryRender, effect, inject, signal} from '@angular/core';
import {NavigationStart, Router} from '@angular/router';
import type {CallActivity} from '@core/interfaces/call-activity-view';
import {CallRuntimeService} from './call-runtime.service';
import {CallAudioPlaybackService} from './call-audio-playback.service';
import {connectActivityFrame} from './call-activity-frame';

interface ActivityView {
  frame: HTMLIFrameElement;
  slots: Set<HTMLElement>;
  stream: MediaStream | null;
  publish?: (levels: number[]) => void;
  stopAudio?: () => void;
  disconnect?: () => void;
}

/** The call owns the document; tiles and the mini preview only host it. */
@Injectable({providedIn:'root'})
export class CallActivityViewsService implements OnDestroy {
  private readonly document=inject(DOCUMENT);
  private readonly calls=inject(CallRuntimeService);
  private readonly playback=inject(CallAudioPlaybackService);
  private readonly views=new Map<CallActivity,ActivityView>();
  private readonly revision=signal(0);
  private readonly parking=this.document.createElement('div');
  private readonly navigation=inject(Router,{optional:true})?.events.subscribe(event=>{
    if(event instanceof NavigationStart)this.parkWithin(this.document.body);
  });

  constructor(){
    this.parking.hidden=true;
    this.document.body.append(this.parking);
    afterEveryRender(()=>{
      for(const view of this.views.values()){
        const slot=[...view.slots].reverse().find(slot=>slot.isConnected);
        if(slot && view.frame.parentElement!==slot)this.move(slot,view.frame);
      }
    });
    effect(()=>{
      this.revision();
      if(!this.views.size)return;
      const live=new Set(this.calls.peerViews().map(peer=>peer.activity));
      for(const [activity,view] of this.views)if(!live.has(activity)){
        view.disconnect?.();view.stopAudio?.();view.frame.remove();this.views.delete(activity);
      }
    });
  }

  private move(parent:HTMLElement,frame:HTMLIFrameElement):void{
    // Atomic moves preserve the browsing context; ordinary insertion reloads it.
    const target=parent as HTMLElement & {moveBefore?: (node:Node,before:Node|null)=>void};
    if(target.moveBefore)target.moveBefore(frame,null);
    else parent.append(frame);
  }

  parkWithin(parent:HTMLElement):void{
    for(const view of this.views.values())if(parent.contains(view.frame) && view.frame.parentElement!==this.parking){
      this.move(this.parking,view.frame);
    }
  }

  host(activity:CallActivity,slot:HTMLElement,stream:MediaStream|null):()=>void{
    let view=this.views.get(activity);
    if(!view){
      const frame=this.document.createElement('iframe');
      frame.src='/call-activity/index.html';
      frame.setAttribute('sandbox','allow-scripts allow-forms');
      frame.referrerPolicy='no-referrer';
      frame.title=activity.page?.title??'Call activity';
      frame.style.cssText='display:block;width:100%;height:100%;border:0;background:#100b1c';
      view={frame,slots:new Set(),stream};
      const current=view;
      frame.addEventListener('load',()=>{
        if(current.disconnect || !activity.page)return;
        current.disconnect=connectActivityFrame(frame,activity,publish=>{
          current.publish=publish;this.observe(current);
          return ()=>{current.stopAudio?.();current.stopAudio=undefined;current.publish=undefined;};
        });
      });
      this.views.set(activity,view);this.revision.update(value=>value+1);
      this.parking.append(frame);
    }
    if(view.stream!==stream){view.stream=stream;this.observe(view);}
    view.slots.add(slot);
    return ()=>{
      view.slots.delete(slot);
      if(view.frame.parentElement===slot)this.move(this.parking,view.frame);
    };
  }

  private observe(view:ActivityView):void{
    view.stopAudio?.();view.stopAudio=undefined;
    if(view.stream && view.publish)view.stopAudio=this.playback.observeActivity(view.stream,view.publish);
  }

  ngOnDestroy():void{
    this.navigation?.unsubscribe();
    for(const view of this.views.values()){view.disconnect?.();view.stopAudio?.();view.frame.remove();}
    this.views.clear();this.parking.remove();
  }
}
