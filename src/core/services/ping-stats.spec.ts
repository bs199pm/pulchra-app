import {ApplicationRef, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {Subject} from 'rxjs';
import {BOT_COMMAND_EVENT_LISTEN, BotCommandTimelineService} from './bot-command-timeline.service';
import {BotCommandsService, BotCommandSubmission} from './bot-commands.service';
import {MessageBoardService} from './message-board.service';
import {MESSAGE_BOARD_NATIVE_CHANGES} from './message-board-native-changes';
import {commandTrace} from './command-trace';


it('timestamps the final ping report locally without requesting legacy host statistics', async () => {
  const command={bot:'ab'.repeat(32),revision:'ef'.repeat(32),name:'morsbot ping',description:'Ping',options:[]};
  const request:BotCommandSubmission={kind:'write',operation_id:'cd'.repeat(32),channel_id:'channel',
    action:{kind:'invoke',bot:command.bot,catalog_revision:command.revision,name:command.name,arguments:{},expires_at_ms:Date.now()+60000}};
  const submit=vi.fn().mockResolvedValue(request.operation_id);
  const traceStats=vi.fn().mockResolvedValue('Your native host\n17 | 52 | 8 | replication.capture');
  const result={state:'completed',responseID:null,reply:{id:'12'.repeat(32),bot:command.bot,scopeId:'private-reply',
    body:'Waiting for your client to confirm this response is visible.',commandInvocation:{userID:'owner',name:command.name}}};
  let publishEdit!: () => void;
  const edited = new Promise<void>(resolve => { publishEdit = resolve; });
  async function* watchSubmitted() {
    yield structuredClone(result);
    await edited;
    yield structuredClone(result);
  }
  const displayed=vi.fn(()=>new Promise<void>(()=>{}));
  const boards={prototype:{profile:signal({identity_id:'owner',device_id:'device',network_id:'network'})},
    ui:{unlocked:signal(true),unlockReceipt:signal(1)},messages:signal([]),currentUser:()=>({userID:'owner'})};
  TestBed.configureTestingModule({providers:[{provide:BOT_COMMAND_EVENT_LISTEN,useValue:async()=>()=>{}},
    {provide:BotCommandsService,useValue:{submit,watchSubmitted,traceStats,displayed}},
    {provide:MessageBoardService,useValue:boards},{provide:MESSAGE_BOARD_NATIVE_CHANGES,useValue:new Subject<void>()}]});
  try {
    const service=TestBed.inject(BotCommandTimelineService);
    await TestBed.inject(ApplicationRef).whenStable();
    await service.submit(request,'channel',command);
    await vi.waitFor(() => expect(service.timeline('channel')[0]?.message).toContain('Waiting for your client'));
    expect(service.timeline('channel')).toHaveLength(1);
    service.displayed(service.timeline('channel')[0]);
    const first=service.timeline('channel')[0];
    expect(first.message).toMatch(/Total request to first reply visible: \d+ ms/);
    expect(displayed).toHaveBeenCalledOnce();
    result.reply.body=first.message.trim();
    publishEdit();
    await vi.waitFor(() => expect(service.timeline('channel')[0]?.message).toContain('Final report received'));
    const reply=service.timeline('channel')[0];
    expect(reply.message).toContain('Final report received by your client:');
    expect(reply.message).not.toContain('Your renderer:');
    expect(reply.ephemeral).toBe(true);
    await service.refresh();
    expect(traceStats).not.toHaveBeenCalled();
    expect(submit).toHaveBeenCalledOnce();
    expect(commandTrace.active).toBe(false);
  } finally {commandTrace.stop();TestBed.resetTestingModule();}
});
