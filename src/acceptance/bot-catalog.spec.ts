import {ApplicationRef,createComponent,EnvironmentInjector} from '@angular/core';
import {connectCentralHost,newRequestId} from '@pulchra/standard-library/central';
import {TestBed} from '@angular/core/testing';
import {Router} from '@angular/router';
import {inject as fixtureValue} from 'vitest';
import {MessageBoardService} from '@core/services/message-board.service';
import {BotCommandTimelineService} from '@core/services/bot-command-timeline.service';
import {BotCommandsService} from '@core/services/bot-commands.service';
import {BotEmbed} from '@shared/components/bot-embed/bot-embed.component';
import {AppShell} from '@shared/layout/app-shell/app-shell.component';
import {ChannelCallTab} from '@shared/components/channel-display/channel-call-tab/channel-call-tab.component';
import {CallAudioPlaybackService} from '@core/services/call-audio-playback.service';
import {ChannelList} from '@shared/components/channel-list/channel-list.component';
import {SendMessage} from '@shared/components/send-message/send-message.component';
import {appStandardLibraryConfig} from '@core/providers/app.config.standard-library';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {commands} from 'vitest/browser';
declare module 'vitest/internal/browser' {interface BrowserCommands {recordPingSample(ms:number,receivedMs:number|null,clickAt:number,submitAt:number,overlap:{path:string,endAfterSubmit:number|null}[],view?:{rows:number,watches:number}):Promise<void>}}
type BotFixture={publicLeaderboard?:boolean;endurance?:string;sampleCount:number;trafficChannels:string[];pingBenchmark?:boolean;morsbot?:boolean;hostOrigin:string;token:string;username:string;password:string;botCatalog:{scopeId:string;channelId:string;callerIdentity:string;callerDevice:string;botIdentity:string;ownerIdentity:string;owner:{endpoint:string;token:string};bot:{endpoint:string;token:string}}};
describe.skipIf(!fixtureValue('centralFrontend'))('retained central bot command picker',()=>{
 it('loads actual encrypted commands through installed SDK without private key references',async()=>{
  const fixture=fixtureValue('centralFrontend') as unknown as BotFixture;
  // Local timings are opt-in. Keep route labels and durations only.
  const localRequests:{start:number;end?:number;path:string;status?:number}[]=[];
  if(fixture.pingBenchmark && !fixture.endurance){
   const fetch=window.fetch.bind(window);
   vi.spyOn(window,'fetch').mockImplementation(async(input,init)=>{
    const url=new URL(input instanceof Request?input.url:String(input),location.href);
    if(url.origin!==fixture.hostOrigin)return fetch(input,init);
    const route=url.pathname.replace(/(?:scope|op|pid|pdev|obj|blob|prekey)_[a-z2-7]+|[a-f0-9]{32,}/g,':id');
    const projected=route==='/v1/sync' && typeof init?.body==='string' && JSON.parse(init.body).projectAfter!==undefined;
    const row:typeof localRequests[number]={start:Date.now(),path:projected?route+' (message page)':route};
    localRequests.push(row);
    try{const response=await fetch(input,init);row.status=response.status;return response;}
    finally{row.end=Date.now();}
   });
  }
  Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:fixture.hostOrigin,hostToken:fixture.token,onOpenLink:()=>()=>{}}});
  TestBed.configureTestingModule({providers:[...appStandardLibraryConfig.providers]});
  const app=TestBed.createComponent(AppShell);let composer:ReturnType<typeof TestBed.createComponent<SendMessage>>|undefined;
  try{
   app.detectChanges();await TestBed.inject(Router).navigateByUrl('/login');
   await vi.waitFor(()=>expect(document.querySelector('#account-title')?.textContent?.trim()).toBe('Sign in'),{timeout:10000});
   for(const [selector,value] of [['#login-username',fixture.username],['#login-passphrase',fixture.password]]){
    const input=document.querySelector<HTMLInputElement>(selector)!;expect(input).toBeTruthy();input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
   }
   app.detectChanges();await app.whenStable();(document.querySelector('.account-form button[type="submit"]') as HTMLButtonElement).click();
   await vi.waitFor(()=>expect(document.querySelector('#login-passphrase')).toBeNull(),{timeout:15000});
   const coordinator=TestBed.inject(PrototypeCoordinator);await coordinator.selectCommunity(fixture.botCatalog.scopeId);
   await vi.waitFor(()=>{app.detectChanges();expect(TestBed.inject(UiCoordinator).unlocked()).toBe(true);},{timeout:10000});
   const boards=TestBed.inject(MessageBoardService);await boards.initialize();
   await vi.waitFor(()=>{app.detectChanges();expect(boards.boardChannels().find(row=>row.channelID===fixture.botCatalog.channelId)).toBeTruthy();},{timeout:15000});
   boards.selectChannel(boards.boardChannels().find(row=>row.channelID===fixture.botCatalog.channelId)!);
   await vi.waitFor(()=>{app.detectChanges();expect(boards.canSendMessages()).toBe(true);},{timeout:15000});
   composer=TestBed.createComponent(SendMessage);if(!app.nativeElement.isConnected)document.body.appendChild(app.nativeElement);
   composer.componentRef.setInput('channelID',fixture.botCatalog.channelId);composer.detectChanges();
   if(fixture.pingBenchmark){
    await TestBed.inject(Router).navigateByUrl('/a/c/'+fixture.botCatalog.scopeId);
    const samples:number[]=[];
    const prepared=vi.spyOn(TestBed.inject(BotCommandsService),'prepare');
    const traffic=connectCentralHost({endpoint:fixture.hostOrigin,token:fixture.token});
    let issued=0,accepted=0,errors=0,misses=0;
    let inflight:Promise<void>|undefined;
    let timer:ReturnType<typeof setInterval>|undefined;
    try {
    for(let i=0;i<(fixture.endurance?fixture.sampleCount:6);i++){
      if(fixture.endurance==='mixed' && i===1){
        timer=setInterval(()=>{
          if(inflight)return;
          const scopeId=fixture.trafficChannels[issued % fixture.trafficChannels.length];
          issued++;
          inflight=traffic.message.send({scopeId,requestId:newRequestId(),text:'Traffic '+issued})
            .then(()=>{accepted++;},()=>{errors++;}).finally(()=>{inflight=undefined;});
        },1000);
      }
      if(i===fixture.sampleCount-Math.min(100,Math.floor(fixture.sampleCount/10)) && timer){clearInterval(timer);await inflight;}

      composer.detectChanges();
      const editor=composer.nativeElement.querySelector('[contenteditable="true"]') as HTMLElement;
      editor.focus();editor.textContent='/morsbot ping';editor.dispatchEvent(new Event('input',{bubbles:true}));
      const option=()=>Array.from(composer!.nativeElement.querySelectorAll('[aria-label="Bot commands"] [role="option"]') as NodeListOf<HTMLButtonElement>).find(n=>n.textContent?.includes('morsbot ping'));
      await vi.waitFor(()=>{composer!.detectChanges();expect(option()).toBeTruthy();},{timeout:15000});
      option()!.click();composer.detectChanges();
      const fulfilled=()=>Array.from(app.nativeElement.querySelectorAll('[data-message-id]') as NodeListOf<HTMLElement>).filter(row=>row.textContent?.includes('Morsbot received:') && row.getBoundingClientRect().height>0);
      const previous=fixture.endurance?null:new Set(fulfilled().map(row=>row.dataset['messageId']));
      const timeline=TestBed.inject(BotCommandTimelineService);
      const matched=()=>{
        if(previous)return fulfilled().find(row=>!previous.has(row.dataset['messageId']));
        const invocation=prepared.mock.results.at(-1)?.value?.operation_id;
        const item=timeline['visible']().find(row=>row.id===invocation)?.message;
        if(!item)return undefined;
        const row=app.nativeElement.querySelector('[data-message-id="'+CSS.escape(item.messageID)+'"]') as HTMLElement|null;
        return row?.textContent?.includes('Morsbot received:') && row.getBoundingClientRect().height>0 ?row:undefined;
      };
      const start=performance.now();
      const clickAt=Date.now();
      (composer.nativeElement.querySelector('[aria-label="Send message"]') as HTMLButtonElement).click();
      try {
        await vi.waitFor(()=>{app.detectChanges();expect(Boolean(matched())).toBe(true);},{timeout:20000,interval:10});
      } catch(error) {
        if(fixture.endurance){
          await commands.recordPingSample(0,null,clickAt,issued,[{path:'accepted',endAfterSubmit:accepted},{path:'errors',endAfterSubmit:errors}]);
          if(++misses>=3)throw Error('Three consecutive commands failed to render within 20 seconds at sample '+(i+1));
          continue;
        }
        const timeline=TestBed.inject(BotCommandTimelineService);
        const last=timeline.timeline(fixture.botCatalog.channelId).at(-1);
        const calls=localRequests.filter(r=>r.path==='/v1/bots/calls' && r.start>=clickAt);
        const submit=calls[0];
        const overlapping=submit?localRequests.filter(r=>r!==submit && r.start<=(submit.end??Date.now()) && (r.end??Date.now())>=submit.start).map(r=>r.path):[];
        throw Error('Ping '+(i+1)+' did not render after click at '+clickAt+'. Timeline state '+last?.state+', command state '+last?.localCommandState+', body '+last?.message.slice(0,96)+', host submission '+JSON.stringify(submit)+', overlapping routes '+JSON.stringify(overlapping),{cause:error});
      }
      await new Promise<void>(done=>requestAnimationFrame(()=>done()));
      samples.push(Math.round(performance.now()-start));
      const arrived=matched()?.textContent?.match(/Morsbot received: ~([0-9.]+) ms/);
      const requestedAt=prepared.mock.results.at(-1)?.value?.action.requestedAtMs;
      expect(requestedAt).toBeGreaterThanOrEqual(clickAt);
      if(fixture.endurance){
        misses=0;
        const view=(i+1)%100===0?{rows:app.nativeElement.querySelectorAll('[data-message-id]').length,watches:timeline['receiptWatches'].size}:undefined;
        await commands.recordPingSample(samples.at(-1)!,arrived?Number(arrived[1])+(requestedAt!-clickAt):null,clickAt,issued,[{path:'accepted',endAfterSubmit:accepted},{path:'errors',endAfterSubmit:errors}],view);
        continue;
      }
      const submission=localRequests.find(row=>row.start>=clickAt && row.path==='/v1/bots/calls');
      expect(submission).toBeDefined();
      await commands.recordPingSample(samples[samples.length-1],arrived?Number(arrived[1])+(requestedAt!-clickAt):null,clickAt,submission!.start,
        localRequests.filter(row=>(row.end??Infinity)>=submission!.start)
          .map(row=>({path:row.path,status:row.status,startAfterSubmit:row.start-submission!.start,endAfterSubmit:row.end===undefined?null:row.end-submission!.start})));
      const timings=performance.getEntriesByType('resource')
        .filter(entry=>entry.startTime>=start && entry.name.startsWith(fixture.hostOrigin+'/v1/bots/'))
        .map(entry=>[new URL(entry.name).pathname.split('/').at(-1),Math.round(entry.startTime-start),Math.round(entry.duration)]);
      console.log('PING_HOST_REQUESTS '+samples.length+' '+JSON.stringify(timings));
      console.log('PING_SAMPLE '+samples.length+' '+samples.at(-1)+' '+matched()?.textContent?.match(/Morsbot received: ~?[0-9.]+ ms/));
    }
    } finally {clearInterval(timer);await inflight;traffic.disconnect();}
    console.log('PING_BENCHMARK '+JSON.stringify(samples));
    return;
   }
   if((fixture as BotFixture & {music?:boolean}).music){
    const routes=new Map<string,number>();
    const connections:RTCPeerConnection[]=[];
    const NativeConnection=window.RTCPeerConnection;
    class ObservedConnection extends NativeConnection{
      constructor(config?:RTCConfiguration){super(config);connections.push(this);}
    }
    vi.stubGlobal('RTCPeerConnection',ObservedConnection);
    const originalFetch=window.fetch.bind(window);
    const traffic=vi.spyOn(window,'fetch').mockImplementation(async(...args)=>{
      const response=await originalFetch(...args);
      const url=new URL(response.url,location.href);
      if(url.pathname.includes('/media/') || url.pathname.startsWith('/v1/bots/calls') || url.pathname.includes('/prekeys/')){
        const key=url.pathname.replace(/call_[a-z2-7]+/g,'call').replace(/scope_[a-z2-7]+/g,'scope')+' '+response.status;
        routes.set(key,(routes.get(key)??0)+1);
      }
      return response;
    });
    const tab=TestBed.createComponent(ChannelCallTab);tab.componentRef.setInput('channelID',fixture.botCatalog.channelId);
    const sidebar=TestBed.createComponent(ChannelList);sidebar.detectChanges();
    document.body.appendChild(tab.nativeElement);
    const audio=new AudioContext(),analyser=audio.createAnalyser(),samples=new Float32Array(analyser.fftSize);
    const playback=TestBed.inject(CallAudioPlaybackService),attach=playback.attach.bind(playback);
    const tap=vi.spyOn(playback,'attach').mockImplementation(element=>{
      const sink=attach(element);
      return {...sink,setStream(stream){sink.setStream(stream);audio.createMediaStreamSource(stream).connect(analyser);}};
    });
    const command=async(name:string)=>{
      const editor=composer!.nativeElement.querySelector('[contenteditable="true"]') as HTMLElement;
      editor.focus();editor.textContent='/'+name;editor.dispatchEvent(new Event('input',{bubbles:true}));
      const option=()=>Array.from(composer!.nativeElement.querySelectorAll('[aria-label="Bot commands"] [role="option"]') as NodeListOf<HTMLButtonElement>).find(n=>n.textContent?.includes(name));
      await vi.waitFor(()=>{composer!.detectChanges();expect(option()).toBeTruthy();},{timeout:15000});
      option()!.click();composer!.detectChanges();
      const send=composer!.nativeElement.querySelector('[aria-label="Send message"]') as HTMLButtonElement;expect(send.disabled).toBe(false);send.click();
    };
    try{
      await command('music join');
      console.info('Music acceptance: submitted music before joining voice');
      const timeline=TestBed.inject(BotCommandTimelineService);
      const replies=()=>timeline.timeline(fixture.botCatalog.channelId).filter(m=>m.userID===fixture.botCatalog.botIdentity).map(m=>m.message?.slice(0,160));
      await vi.waitFor(()=>{app.detectChanges();composer!.detectChanges();expect(replies(),JSON.stringify({routes:Object.fromEntries(routes),replies:replies()})).toContain('Started playing radio audio in the configured voice channel.');},{timeout:45000});
      await vi.waitFor(()=>{sidebar.detectChanges();expect(sidebar.componentInstance.voiceParticipants().get(fixture.botCatalog.channelId)).toContain(fixture.botCatalog.botIdentity);},{timeout:15000});
      const observer=connectCentralHost({endpoint:fixture.hostOrigin,token:fixture.token});
      try{await vi.waitFor(async()=>expect((await observer.signals.list({scopeId:fixture.botCatalog.botIdentity,kind:'presence',after:''})).items.some(row=>row.presence==='busy')).toBe(true),{timeout:15000});}finally{observer.disconnect();}
      const join=()=>Array.from(tab.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find(b=>b.textContent?.includes('Join call'));
      await vi.waitFor(()=>{tab.detectChanges();expect(join()?.disabled).toBe(false);},{timeout:20000});
      console.info('Music acceptance: rendered Join call enabled');
      join()!.click();await Promise.race([audio.resume(),new Promise((_,reject)=>setTimeout(()=>reject(Error('Audio activation deadline')),5000))]);
      await vi.waitFor(()=>expect(tab.componentInstance.calls.inCall()).toBe(true),{timeout:15000});
      console.info('Music acceptance: joined the bot’s existing voice call');
      await vi.waitFor(()=>{
        tab.detectChanges();app.detectChanges();
        expect(tab.componentInstance.calls.peerViews().some(peer=>peer.participant.identityID===fixture.botCatalog.botIdentity)).toBe(true);
        expect(tab.nativeElement.textContent).not.toContain('Waiting for participants');
        sidebar.detectChanges();
        expect(sidebar.componentInstance.voiceParticipants().get(fixture.botCatalog.channelId)).toContain(fixture.botCatalog.botIdentity);
        expect(sidebar.nativeElement.querySelectorAll('.voice-participant').length).toBe(2);
      },{timeout:20000});
      await vi.waitFor(()=>{
        tab.detectChanges();
        expect(tab.nativeElement.querySelector('call-activity-panel iframe')).toBeTruthy();
      },{timeout:45000});
      console.info('Music acceptance: bot participant and Radio activity rendered');
      await vi.waitFor(()=>{analyser.getFloatTimeDomainData(samples);expect(samples.some(x=>Math.abs(x)>.005),JSON.stringify({routes:Object.fromEntries(routes),sinks:tap.mock.calls.length,context:audio.state,ice:connections.map(pc=>[pc.iceConnectionState,pc.connectionState])})).toBe(true);},{timeout:25000});
      await command('music leave');
      const client=connectCentralHost({endpoint:fixture.hostOrigin,token:fixture.token});
      try{await vi.waitFor(async()=>{const voice=await client.media.active(fixture.botCatalog.channelId);expect(voice.callId).toBeTruthy();
        expect((await client.media.roster(voice.callId!)).musicStreams?.length??0).toBe(0);},{timeout:15000});}finally{client.disconnect();}
    }finally{console.info('Radio host requests',JSON.stringify(Object.fromEntries(routes)));traffic.mockRestore();vi.stubGlobal('RTCPeerConnection',NativeConnection);await tab.componentInstance.calls.leaveCall();sidebar.destroy();tab.destroy();tap.mockRestore();await audio.close();}
    return;
   }
   if(fixture.publicLeaderboard){
    const editor=composer.nativeElement.querySelector('[contenteditable="true"]') as HTMLElement;
    editor.focus();editor.textContent='/leaderboard';editor.dispatchEvent(new Event('input',{bubbles:true}));
    const option=()=>Array.from(composer!.nativeElement.querySelectorAll('[aria-label="Bot commands"] [role="option"]') as NodeListOf<HTMLButtonElement>).find(node=>node.textContent?.includes('leaderboard'));
    await vi.waitFor(()=>{composer!.detectChanges();expect(option()).toBeTruthy();},{timeout:15000});
    option()!.click();composer.detectChanges();
    (composer.nativeElement.querySelector('[aria-label="Send message"]') as HTMLButtonElement).click();
    const timeline=TestBed.inject(BotCommandTimelineService);
    const rows=()=>timeline.timeline(fixture.botCatalog.channelId).filter(row=>row.userID===fixture.botCatalog.botIdentity);
    await vi.waitFor(()=>{app.detectChanges();expect(rows().filter(row=>row.embed)).toHaveLength(1);},{timeout:20000});
    await vi.waitFor(()=>{app.detectChanges();expect(rows()).toHaveLength(1);},{timeout:15000});
    expect(rows()[0].localCommandState).toBeUndefined();
    expect(rows()[0].ephemeral).not.toBe(true);
    expect(rows()[0].commandInvocation?.name).toBe('leaderboard');
    const card=TestBed.createComponent(BotEmbed);document.body.appendChild(card.nativeElement);
    try{
      card.componentRef.setInput('message',rows()[0]);card.detectChanges();
      await vi.waitFor(()=>{card.detectChanges();expect(card.nativeElement.shadowRoot?.textContent).toContain('Leaderboard');});
    }finally{card.destroy();}
    return;
   }
   if(fixture.morsbot){
    const editor=composer.nativeElement.querySelector('[contenteditable="true"]') as HTMLElement;
    editor.focus();editor.textContent='/levels view';editor.dispatchEvent(new Event('input',{bubbles:true}));
    await vi.waitFor(()=>{composer!.detectChanges();expect(composer!.nativeElement.querySelector('[aria-label="Bot commands"]')?.textContent).toContain('levels view');},{timeout:15000});
    const option=Array.from(composer.nativeElement.querySelectorAll('[aria-label="Bot commands"] [role="option"]') as NodeListOf<HTMLButtonElement>).find(n=>n.textContent?.includes('levels view'));
    expect(option).toBeTruthy();option!.click();composer.detectChanges();
    (composer.nativeElement.querySelector('button[aria-label="user"]') as HTMLButtonElement).click();
    const memberChoice=()=>Array.from(document.querySelectorAll<HTMLElement>('.choice-item')).find(item=>item.textContent?.includes('XP owner'));
    await vi.waitFor(()=>{composer!.detectChanges();expect(memberChoice()).toBeTruthy();},{timeout:12000});
    memberChoice()!.click();composer.detectChanges();
    expect(composer.componentInstance.commandArguments()?.['user']).toMatch(/^pid_/);
    const send=composer.nativeElement.querySelector('[aria-label="Send message"]') as HTMLButtonElement;
    expect(send.disabled).toBe(false);send.click();
    const timeline=TestBed.inject(BotCommandTimelineService);
    const result=()=>timeline.timeline(fixture.botCatalog.channelId).find(row=>row.userID===fixture.botCatalog.botIdentity && row.embed);
    await vi.waitFor(()=>{app.detectChanges();expect(result()).toBeTruthy();},{timeout:20000});
    const card=TestBed.createComponent(BotEmbed);document.body.appendChild(card.nativeElement);
    try{
      card.componentRef.setInput('message',result());card.detectChanges();
      await vi.waitFor(()=>{card.detectChanges();expect(card.nativeElement.shadowRoot?.textContent).toContain('0 total XP');});
      await vi.waitFor(()=>{
        card.detectChanges();
        const portrait=card.nativeElement.shadowRoot?.querySelector('img') as HTMLImageElement|null;
        expect(portrait?.naturalWidth).toBeGreaterThan(0);
        expect(card.nativeElement.shadowRoot?.querySelector('member-name embed-member-name')?.shadowRoot?.textContent).toContain('XP owner');
      },{timeout:8000});
    }finally{card.destroy();}
    composer.detectChanges();
    const nextEditor=composer.nativeElement.querySelector('[contenteditable="true"]') as HTMLElement;
    nextEditor.focus();nextEditor.textContent='/clean_streaks manage';nextEditor.dispatchEvent(new Event('input',{bubbles:true}));
    const findStreakOption=()=>Array.from(composer!.nativeElement.querySelectorAll('[aria-label="Bot commands"] [role="option"]') as NodeListOf<HTMLButtonElement>).find(n=>n.textContent?.includes('clean_streaks manage'));
    await vi.waitFor(()=>{composer!.detectChanges();expect(findStreakOption()).toBeTruthy();},{timeout:15000});
    findStreakOption()!.click();composer.detectChanges();(composer.nativeElement.querySelector('[aria-label="Send message"]') as HTMLButtonElement).click();
    const streak=()=>timeline.timeline(fixture.botCatalog.channelId).find(row=>row.commandInvocation?.name==='clean_streaks manage' && row.embed);
    const manager=TestBed.createComponent(BotEmbed);document.body.appendChild(manager.nativeElement);
    try{
      const refresh=()=>{app.detectChanges();const message=streak();if(message){manager.componentRef.setInput('message',message);manager.detectChanges();}};
      const newButton=()=>Array.from(manager.nativeElement.shadowRoot?.querySelectorAll('button')??[]).find(b=>(b as HTMLButtonElement).textContent?.includes('New clean streak')) as HTMLButtonElement|undefined;
      await vi.waitFor(()=>{refresh();expect(newButton()).toBeTruthy();},{timeout:20000});
      newButton()!.click();
      await vi.waitFor(()=>{refresh();expect(manager.nativeElement.shadowRoot?.textContent).toContain('What are you tracking?');},{timeout:20000});
    }finally{manager.destroy();}
    await TestBed.inject(Router).navigateByUrl('/a/c/'+fixture.botCatalog.scopeId);
    app.detectChanges();
    const pingEditor=composer.nativeElement.querySelector('[contenteditable="true"]') as HTMLElement;
    pingEditor.focus();pingEditor.textContent='/morsbot ping';pingEditor.dispatchEvent(new Event('input',{bubbles:true}));
    const pingOption=()=>Array.from(composer!.nativeElement.querySelectorAll('[aria-label="Bot commands"] [role="option"]') as NodeListOf<HTMLButtonElement>).find(n=>n.textContent?.includes('morsbot ping'));
    await vi.waitFor(()=>{composer!.detectChanges();expect(pingOption()).toBeTruthy();},{timeout:10000});
    pingOption()!.click();composer.detectChanges();
    const sendPing=composer.nativeElement.querySelector('[aria-label="Send message"]') as HTMLButtonElement;
    const issuedAt=performance.now();
    sendPing.click();
    const pingReply=()=>timeline.timeline(fixture.botCatalog.channelId).find(row=>row.commandInvocation?.name==='morsbot ping');
    await vi.waitFor(()=>{
      app.detectChanges();
      const rows=Array.from(app.nativeElement.querySelectorAll('[data-message-id]') as NodeListOf<HTMLElement>);
      expect(rows.some(row=>row.getAttribute('data-message-id')===pingReply()?.messageID
        && row.textContent?.includes('Morsbot received:') && row.getBoundingClientRect().height>0)).toBe(true);
    },{timeout:15000,interval:20});
    await new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())));
    const pingElapsedMs=performance.now()-issuedAt;
    const replyId=pingReply()!.messageID;
    app.componentInstance['shieldWhenWindowLosesFocus'](true);
    app.detectChanges();
    expect(app.nativeElement.querySelector('focus-lock-screen')).toBeTruthy();
    const client=connectCentralHost({endpoint:fixture.hostOrigin,token:fixture.token});
    try {
      await vi.waitFor(async()=>expect((await client.account.session()).phase).toBe('focus_required'));
      await timeline.refresh();
      await app.componentInstance['restoreWhenWindowRegainsFocus']();
      await vi.waitFor(()=>{app.detectChanges();expect(app.nativeElement.querySelector('focus-lock-screen')).toBeNull();
        expect(pingReply()?.messageID).toBe(replyId);expect(pingReply()?.message).toMatch(/Morsbot received: ~/);},{timeout:15000});
    }finally{client.disconnect();}
    expect(pingElapsedMs,'Send to visible fulfilled ping in milliseconds').toBeLessThan(1000);
    return;
   }
   await vi.waitFor(()=>{composer!.detectChanges();expect(composer!.componentInstance.commands().map(command=>command.name)).toEqual(['ping']);},{timeout:15000});
   const editor=composer.nativeElement.querySelector('[contenteditable="true"]') as HTMLElement;expect(editor).toBeTruthy();editor.focus();editor.textContent='/';editor.dispatchEvent(new Event('input',{bubbles:true}));
   await vi.waitFor(()=>{composer!.detectChanges();expect(composer!.nativeElement.querySelector('[aria-label="Bot commands"]')?.textContent).toContain('ping');},{timeout:10000});
   expect(composer.nativeElement.textContent).toContain('Encrypted command from the actual bot');
   const context=fixture.botCatalog,owner=connectCentralHost(context.owner),bot=connectCentralHost(context.bot);
   const calls:{requestId:string;scopeId:string}[]=[],originalFetch=window.fetch.bind(window);
   const observe=vi.spyOn(window,'fetch').mockImplementation(async(input,init)=>{
    const response=await originalFetch(input,init);
    if(String(input)===fixture.hostOrigin+'/v1/bots/calls'&&response.ok){const body=JSON.parse(String(init?.body));calls.push({requestId:body.requestId,scopeId:(await response.clone().json()).scopeId});}return response;
   });
   let card:ReturnType<typeof createComponent<BotEmbed>>|undefined;const cardElement=document.createElement('div'),application=TestBed.inject(ApplicationRef);
   try{
    (composer.nativeElement.querySelector('[aria-label="Bot commands"] [role="option"]') as HTMLButtonElement).click();composer.detectChanges();
    const send=composer.nativeElement.querySelector('[aria-label="Send message"]') as HTMLButtonElement;expect(send).toBeTruthy();expect(send.disabled).toBe(false);send.click();
    await vi.waitFor(()=>expect(calls).toHaveLength(1),{timeout:15000});
    const opened=await bot.bot.openCall({scopeId:calls[0].scopeId});expect(JSON.parse(opened.arguments)).toEqual({});
    await expect(owner.bot.openCall({scopeId:calls[0].scopeId})).rejects.toMatchObject({status:403});
    const form={format:'pulchra.bot-form.v1',title:'Private browser form',fields:{note:{kind:'text',required:true,maxLength:128},enabled:{kind:'boolean',required:true},count:{kind:'integer',required:true,min:0,max:5},choice:{kind:'select',required:true,options:['yes','no']}},values:{}};
    await bot.message.send({requestId:newRequestId(),scopeId:calls[0].scopeId,text:JSON.stringify(form)});
    await bot.message.sync(calls[0].scopeId);const reply=(await bot.message.read(calls[0].scopeId)).messages[0];expect(reply.operationId).toMatch(/^op_/);
    const actionId='action_'+'a'.repeat(52);
    await bot.bot.replyAction({requestId:newRequestId(),scopeId:calls[0].scopeId,operationId:reply.operationId,change:{kind:'controls',objectRevision:1,actions:[{actionId,permissions:0}]}});
    const timeline=TestBed.inject(BotCommandTimelineService);
    await vi.waitFor(()=>{app.detectChanges();expect(timeline.timeline(context.channelId).find(row=>row.messageID===reply.operationId)?.embed).toBeTruthy();},{timeout:15000});
    document.body.appendChild(cardElement);card=createComponent(BotEmbed,{environmentInjector:TestBed.inject(EnvironmentInjector),hostElement:cardElement});application.attachView(card.hostView);
    card.setInput('message',timeline.timeline(context.channelId).find(row=>row.messageID===reply.operationId)!);card.changeDetectorRef.detectChanges();
    await vi.waitFor(()=>{card!.changeDetectorRef.detectChanges();expect(cardElement.shadowRoot?.textContent).toContain('Private browser form');});
    const shadow=cardElement.shadowRoot!;
    for(const [selector,value] of [['input[type="text"]','Private browser values'],['input[type="number"]','2'],['select','yes']]){const field=shadow.querySelector<HTMLInputElement|HTMLSelectElement>(selector)!;expect(field).toBeTruthy();field.value=value;field.dispatchEvent(new Event('input',{bubbles:true}));field.dispatchEvent(new Event('change',{bubbles:true}));}
    (shadow.querySelector('input[type="checkbox"]') as HTMLInputElement).click();
    await bot.prekey.publish({requestId:newRequestId(),scopeId:context.channelId,senderIdentity:context.callerIdentity,senderDevice:context.callerDevice});
    const submit=Array.from(shadow.querySelectorAll('button')).find(button=>button.textContent==='Submit');expect(submit).toBeTruthy();submit!.click();
    await vi.waitFor(()=>expect(calls).toHaveLength(2),{timeout:15000});
    expect(JSON.parse((await bot.bot.openCall({scopeId:calls[1].scopeId})).arguments)).toEqual({note:'Private browser values',enabled:true,count:2,choice:'yes'});
    await bot.message.send({requestId:newRequestId(),scopeId:calls[1].scopeId,text:'Private form accepted'});
    await vi.waitFor(()=>{card!.changeDetectorRef.detectChanges();expect(card!.instance.busy()).toBe(false);},{timeout:10000});
    expect(card.instance.status()).toBe('');
   }finally{owner.disconnect();bot.disconnect();observe.mockRestore();if(card){application.detachView(card.hostView);card.destroy();}cardElement.remove();}

  }finally{composer?.destroy();app.destroy();window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;vi.restoreAllMocks();}
 },(fixtureValue('centralFrontend') as unknown as BotFixture)?.endurance?3600000:120000);
});
